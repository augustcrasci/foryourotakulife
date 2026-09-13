import path from 'node:path';

import { loadLocalEnv, sanitizeFilename } from './onsen-utils.mjs';

export const CULUCHERA_ORIGIN = 'https://culuchera.stores.play.jp';
export const CULUCHERA_ENV_FILE = path.join(process.cwd(), '.env');

export function getCulucheraProgramSlug(playlistId) {
  return `culuchera-${playlistId}`;
}

export function getCulucheraProgramMetadataPath(
  slug,
  baseDir = path.join(process.cwd(), 'data', 'culuchera', 'programs'),
) {
  return path.join(baseDir, `${slug}.json`);
}

export function getCulucheraProgramFolderName(program) {
  const title = sanitizeFilename(program.title || program.slug || 'culuchera-program', 'culuchera-program');
  const slug = sanitizeFilename(program.slug || getCulucheraProgramSlug(program.playlistId || 'unknown'), 'unknown');
  return `${title} [${slug}]`;
}

export function getCulucheraCookie() {
  loadLocalEnv();
  return String(process.env.CULUCHERA_COOKIE || '').trim() || null;
}

export function getCulucheraTokenKey() {
  loadLocalEnv();
  const rawValue = String(process.env.CULUCHERA_TOKENKEY_JSON || '').trim();
  if (!rawValue) {
    return null;
  }

  if (!rawValue.startsWith('{')) {
    return {
      token: rawValue,
      raw: rawValue,
    };
  }

  try {
    const payload = JSON.parse(rawValue);
    return {
      ...payload,
      token: String(payload.token || payload.accessToken || '').trim() || null,
      raw: rawValue,
    };
  } catch {
    return {
      token: null,
      raw: rawValue,
    };
  }
}

export async function fetchCulucheraHtml(url, cookieHeader = getCulucheraCookie()) {
  const response = await fetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0',
      accept: 'text/html,application/xhtml+xml',
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch ${url}: ${response.status} ${response.statusText}`);
  }

  return response.text();
}

export function decodeCulucheraEscapedText(value) {
  return String(value || '')
    .replace(/\\u0026/g, '&')
    .replace(/\\u003d/g, '=')
    .replace(/\\u002f/gi, '/')
    .replace(/\\\//g, '/')
    .replace(/&amp;/g, '&');
}

export function extractCulucheraManifestUrl(html) {
  const decodedHtml = decodeCulucheraEscapedText(html);
  const directPatterns = [
    /https:\/\/manifest\.streaks\.jp\/[^"'\\\s<]+manifest\.m3u8\?token=[^"'\\\s<]+/i,
    /https:\/\/variants\.streaks\.jp\/[^"'\\\s<]+\.m3u8\?(?:vt|token)=[^"'\\\s<]+/i,
  ];

  for (const pattern of directPatterns) {
    const match = decodedHtml.match(pattern);
    if (match?.[0]) {
      return match[0];
    }
  }

  const resourceMatch = decodedHtml.match(/resource=([^"'\\\s<]+)/i);
  if (resourceMatch?.[1]) {
    try {
      const resourceUrl = decodeURIComponent(resourceMatch[1]);
      if (/https:\/\/manifest\.streaks\.jp\//i.test(resourceUrl)) {
        return resourceUrl;
      }
    } catch {
      // ignore malformed encoded resource values
    }
  }

  return null;
}

export function extractCulucheraAppState(html) {
  const match = String(html || '').match(/window\.app=(\{.*\});<\/script>/s);
  if (!match?.[1]) {
    return null;
  }

  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

function readCulucheraAtomValue(node) {
  if (node && typeof node === 'object' && 'value' in node) {
    return node.value;
  }
  return node ?? null;
}

export function extractCulucheraPlaybackContext(html, fallbackContentId = null) {
  const appState = extractCulucheraAppState(html);
  const falcorCache = appState?.falcorCache || {};
  const byContentId = falcorCache?.query?.medias?.byContentId || {};
  const contentId = fallbackContentId || Object.keys(byContentId)[0] || null;
  if (!contentId) {
    return null;
  }

  const mediaRef = byContentId?.[contentId]?.['0']?.value;
  const mediaKey = Array.isArray(mediaRef) && mediaRef[0] === 'media' ? mediaRef[1] : null;
  const mediaNode = mediaKey ? falcorCache?.media?.[mediaKey] || null : null;
  const playbackConfig = appState?.reactContext?.models?.config?.data?.pvsStore?.streaks_service?.playback || {};

  return {
    contentId,
    mediaKey,
    mediaId: readCulucheraAtomValue(mediaNode?.mediaId),
    refId: readCulucheraAtomValue(mediaNode?.refId),
    mediaType: readCulucheraAtomValue(mediaNode?.type),
    playbackEndpoint: playbackConfig.endpoint || null,
  };
}

export function parseCulucheraDate(value) {
  const text = String(value || '').trim();
  if (!text) {
    return null;
  }

  const match = text.match(/(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/);
  if (match) {
    const [, year, month, day] = match;
    return new Date(`${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00:00+09:00`);
  }

  const fallback = new Date(text);
  return Number.isNaN(fallback.getTime()) ? null : fallback;
}

export function formatCulucheraDeliveryDateText(value) {
  const date = parseCulucheraDate(value);
  if (!date) {
    return null;
  }
  return `${date.getMonth() + 1}/${date.getDate()}`;
}

export function inferCulucheraPerformers(title, description = '') {
  const names = new Map();
  const normalizedTitle = String(title || '').normalize('NFKC').trim();
  const normalizedDescription = String(description || '').normalize('NFKC').trim();

  const pairLead = normalizedTitle.match(/^([^\s]+(?:・[^\s]+)+)の/);
  if (pairLead) {
    for (const name of pairLead[1].split('・').map((item) => item.trim()).filter(Boolean)) {
      names.set(name, name);
    }
  } else {
    const lead = normalizedTitle.match(/^([^\s]+)の/);
    if (lead && !/(ラジオ|チャンネル|イベント|アーカイブ|番組)$/u.test(lead[1])) {
      names.set(lead[1], lead[1]);
    }
  }

  const castBlock = normalizedDescription.match(/▼出演\s*([^▼]+)/u);
  if (castBlock) {
    for (const token of castBlock[1].split(/[\s、,\/]+/).map((item) => item.trim()).filter(Boolean)) {
      if (!/(ラジオ|チャンネル|イベント|アーカイブ|番組)$/u.test(token)) {
        names.set(token, token);
      }
    }
  }

  return [...names.values()].map((name, index) => ({
    id: `culuchera-performer-${index + 1}-${sanitizeFilename(name, 'performer')}`,
    name,
  }));
}


