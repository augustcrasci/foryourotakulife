import { readFileSync } from 'node:fs';
import path from 'node:path';

const FANBOX_API_ORIGIN = 'https://api.fanbox.cc';
const FANBOX_WEB_ORIGIN = 'https://www.fanbox.cc';
const DEFAULT_USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

function loadDotEnvValues() {
  const envPath = path.join(process.cwd(), '.env');
  let rawText = '';
  try {
    rawText = readFileSync(envPath, 'utf8');
  } catch {
    return {};
  }

  const values = {};
  for (const rawLine of rawText.split(/\r?\n/u)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) {
      continue;
    }
    const [key, ...rest] = rawLine.split('=');
    values[key.trim().replace(/^\uFEFF/u, '')] = rest.join('=').trim().replace(/^['"]|['"]$/gu, '');
  }
  return values;
}

function normalizeCookieHeader(rawValue) {
  const value = String(rawValue || '').trim().replace(/^['"]|['"]$/gu, '');
  if (!value) {
    return '';
  }
  return value.includes('=') ? value : `FANBOXSESSID=${value}`;
}

function readFanboxCookieFromNetscapeFile(filePath) {
  if (!filePath) {
    return '';
  }

  let rawText = '';
  try {
    rawText = readFileSync(filePath, 'utf8');
  } catch {
    return '';
  }

  const cookies = [];
  for (const rawLine of rawText.split(/\r?\n/u)) {
    const line = rawLine.startsWith('#HttpOnly_') ? rawLine.slice('#HttpOnly_'.length) : rawLine;
    if (!line.trim() || line.trimStart().startsWith('#')) {
      continue;
    }
    const fields = line.split('\t');
    if (fields.length < 7) {
      continue;
    }
    const [domain, , , , , name, value] = fields;
    if (!/(?:^|\.)fanbox\.cc$/iu.test(String(domain || '').replace(/^\./u, ''))) {
      continue;
    }
    if (name === 'FANBOXSESSID' && value) {
      cookies.push(`${name}=${value}`);
    }
  }
  return [...new Set(cookies)].join('; ');
}

export function getFanboxCookieConfig() {
  const dotenvValues = loadDotEnvValues();
  const directCookie = normalizeCookieHeader(
    process.env.FANBOX_COOKIE || dotenvValues.FANBOX_COOKIE || '',
  );
  if (directCookie) {
    return {
      cookieHeader: directCookie,
      source: 'FANBOX_COOKIE',
    };
  }

  const cookieFile = String(
    process.env.FANBOX_COOKIES_FILE
      || dotenvValues.FANBOX_COOKIES_FILE
      || process.env.YOUTUBE_COOKIES_FILE
      || dotenvValues.YOUTUBE_COOKIES_FILE
      || '',
  ).trim();
  const cookieHeader = readFanboxCookieFromNetscapeFile(cookieFile);
  return {
    cookieHeader,
    cookieFile,
    source: cookieHeader ? 'cookies.txt' : '',
  };
}

function normalizeApiUrl(rawUrl) {
  const value = String(rawUrl || '').trim();
  const url = new URL(value.startsWith('//') ? `https:${value}` : value, FANBOX_API_ORIGIN);
  if (url.protocol !== 'https:' || url.hostname !== 'api.fanbox.cc') {
    throw new Error(`허용되지 않은 FANBOX API URL입니다: ${url.toString()}`);
  }
  return url.toString();
}

async function fetchFanboxJson(rawUrl, cookieHeader = '') {
  const url = normalizeApiUrl(rawUrl);
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json, text/plain, */*',
      Origin: FANBOX_WEB_ORIGIN,
      Referer: `${FANBOX_WEB_ORIGIN}/`,
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'same-site',
      'User-Agent': DEFAULT_USER_AGENT,
      ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    },
  });
  const responseText = await response.text();
  if (!response.ok) {
    throw new Error(`FANBOX API 요청 실패 (${response.status}): ${url}`);
  }
  try {
    return JSON.parse(responseText);
  } catch {
    throw new Error(`FANBOX API가 JSON 대신 다른 응답을 반환했습니다: ${url}`);
  }
}

function unwrapPost(payload) {
  return payload?.body?.post || payload?.body || payload?.post || null;
}

function unwrapPostList(payload) {
  const body = payload?.body;
  if (Array.isArray(body)) {
    return body;
  }
  if (Array.isArray(body?.items)) {
    return body.items;
  }
  return [];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function fetchFanboxCreatorPosts(
  creatorId,
  { cookieHeader = '', titlePattern = '', delayMs = 150 } = {},
) {
  const safeCreatorId = String(creatorId || '').trim();
  if (!/^[A-Za-z0-9_-]+$/u.test(safeCreatorId)) {
    throw new Error('FANBOX creatorId가 올바르지 않습니다.');
  }
  const titleMatcher = titlePattern ? new RegExp(titlePattern, 'iu') : null;
  const paginationPayload = await fetchFanboxJson(
    `${FANBOX_API_ORIGIN}/post.paginateCreator?creatorId=${encodeURIComponent(safeCreatorId)}`,
    cookieHeader,
  );
  const pageUrls = Array.isArray(paginationPayload?.body) ? paginationPayload.body : [];
  const summaries = [];

  for (const pageUrl of pageUrls) {
    const pagePayload = await fetchFanboxJson(pageUrl, cookieHeader);
    summaries.push(...unwrapPostList(pagePayload));
  }

  const posts = [];
  for (const summary of summaries) {
    if (!summary?.id || (titleMatcher && !titleMatcher.test(String(summary.title || '')))) {
      continue;
    }
    if (delayMs > 0 && posts.length) {
      await sleep(delayMs);
    }
    const detailPayload = await fetchFanboxJson(
      `${FANBOX_API_ORIGIN}/post.info?postId=${encodeURIComponent(summary.id)}`,
      cookieHeader,
    );
    const post = unwrapPost(detailPayload);
    if (post) {
      posts.push(post);
    }
  }

  return posts;
}

export function extractFanboxYoutubeRecords(post, creatorId) {
  const body = post?.body;
  if (!body) {
    return [];
  }

  const embeds = [];
  if (body.video) {
    embeds.push(body.video);
  }
  if (body.embedMap && typeof body.embedMap === 'object') {
    embeds.push(...Object.values(body.embedMap));
  }

  const records = [];
  for (const embed of embeds) {
    if (String(embed?.serviceProvider || '').toLowerCase() !== 'youtube') {
      continue;
    }
    const videoId = String(embed?.videoId || embed?.contentId || '').trim();
    if (!/^[A-Za-z0-9_-]{6,20}$/u.test(videoId)) {
      continue;
    }
    records.push({
      postId: String(post.id),
      title: String(post.title || videoId).trim(),
      publishedDatetime: post.publishedDatetime || null,
      updatedDatetime: post.updatedDatetime || null,
      feeRequired: Number(post.feeRequired || 0),
      videoId,
      webpageUrl: `https://www.youtube.com/watch?v=${videoId}`,
      fanboxUrl: `https://${creatorId}.fanbox.cc/posts/${post.id}`,
    });
  }
  return records;
}
