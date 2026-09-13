import { readFileSync } from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { sanitizeFilename } from './onsen-utils.mjs';

const DEFAULT_YOUTUBE_CHANNEL_SOURCES = [
  {
    id: 'youtube-agqr',
    slug: 'youtube-agqr',
    url: 'https://www.youtube.com/@agqr/videos',
    title: '文化放送A&G',
  },
  {
    id: 'youtube-cueon',
    slug: 'youtube-cueon',
    url: 'https://www.youtube.com/@CueOn.Radiostation/videos',
    title: 'CueOn / 声優ラジオチャンネル',
  },
  {
    id: 'youtube-voice-lounge',
    slug: 'youtube-voice-lounge',
    url: 'https://www.youtube.com/@voice-lounge/videos',
    title: 'Voice Lounge Channel',
  },
];

function loadDotEnvValues() {

  const envPath = path.join(process.cwd(), '.env');
  let rawText = '';
  try {
    rawText = readFileSync(envPath, 'utf8');
  } catch {
    return {};
  }

  const values = {};
  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) {
      continue;
    }
    const [key, ...rest] = rawLine.split('=');
    values[key.trim()] = rest.join('=').trim().replace(/^['"]|['"]$/g, '');
  }
  return values;
}

function normalizeYoutubeChannelUrl(rawValue) {
  let value = String(rawValue || '').trim();
  if (!value) {
    return '';
  }

  if (!/^https?:\/\//i.test(value)) {
    value = value.startsWith('@')
      ? `https://www.youtube.com/${value}`
      : `https://www.youtube.com/@${value}`;
  }

  const url = new URL(value);
  if (url.hostname === 'youtube.com') {
    url.hostname = 'www.youtube.com';
  }
  if (!url.pathname.endsWith('/videos')) {
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/videos`;
  }
  return url.toString();
}

function buildYoutubeChannelConfig(rawSpec, index) {
  const [rawSource, rawTitle] = String(rawSpec || '').split('|');
  const url = normalizeYoutubeChannelUrl(rawSource);
  if (!url) {
    return null;
  }

  const parsedUrl = new URL(url);
  const handleMatch = parsedUrl.pathname.match(/\/@([^/]+)/);
  const fallbackSlug = sanitizeFilename(
    (handleMatch?.[1] || parsedUrl.pathname || `channel-${index + 1}`)
      .replace(/^\/+|\/+$/g, '')
      .replace(/\//g, '-')
      .toLowerCase(),
    `channel-${index + 1}`,
  );
  const slug = `youtube-${fallbackSlug}`;

  return {
    id: slug,
    slug,
    url,
    title: String(rawTitle || handleMatch?.[1] || slug).trim(),
  };
}

function parseYoutubeChannelSources() {
  const dotenvValues = loadDotEnvValues();
  const rawSources = process.env.YOUTUBE_CHANNEL_SOURCES || dotenvValues.YOUTUBE_CHANNEL_SOURCES || '';
  const specs = rawSources
    .split(/[\r\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);

  const parsedChannels = specs
    .map((item, index) => buildYoutubeChannelConfig(item, index))
    .filter(Boolean);

  const mergedChannels = [];
  const seenKeys = new Set();
  for (const channel of [...DEFAULT_YOUTUBE_CHANNEL_SOURCES, ...parsedChannels]) {
    const dedupeKey = normalizeYoutubeChannelUrl(channel?.url || '') || channel?.slug || '';
    if (!dedupeKey || seenKeys.has(dedupeKey)) {
      continue;
    }
    seenKeys.add(dedupeKey);
    mergedChannels.push(channel);
  }

  return mergedChannels.length ? mergedChannels : DEFAULT_YOUTUBE_CHANNEL_SOURCES;
}

export const YOUTUBE_CHANNELS = parseYoutubeChannelSources();
function getYtDlpCandidates() {
  const candidates = [
    process.env.YTDLP_PATH,
    'C:\\ffmpeg\\eplus\\yt-dlp.exe',
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python312', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python311', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Python', 'Python310', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.USERPROFILE || '', 'AppData', 'Local', 'Programs', 'Python', 'Python312', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.USERPROFILE || '', 'AppData', 'Local', 'Programs', 'Python', 'Python311', 'Scripts', 'yt-dlp.exe'),
    path.join(process.env.USERPROFILE || '', 'AppData', 'Local', 'Programs', 'Python', 'Python310', 'Scripts', 'yt-dlp.exe'),
    'yt-dlp.exe',
    'yt-dlp',
  ].filter(Boolean);
  return [...new Set(candidates)];
}

const YTDLP_CANDIDATES = getYtDlpCandidates();
const disabledYoutubeCookieAttemptLabels = new Set();
const warnedYoutubeCookieAttemptLabels = new Set();
let youtubeAuthSuppressedForRun = /^(?:1|true|yes)$/i.test(String(process.env.YOUTUBE_SKIP_AUTH || ''));

function getYoutubeCookieConfig() {
  const dotenvValues = loadDotEnvValues();
  const browser = String(process.env.YOUTUBE_COOKIES_FROM_BROWSER || dotenvValues.YOUTUBE_COOKIES_FROM_BROWSER || '').trim();
  const cookieFile = String(process.env.YOUTUBE_COOKIES_FILE || dotenvValues.YOUTUBE_COOKIES_FILE || '').trim();
  return {
    browser,
    cookieFile,
  };
}

function buildYoutubeCookieArgs() {
  const config = getYoutubeCookieConfig();
  if (config.cookieFile) {
    return ['--cookies', config.cookieFile];
  }
  if (config.browser) {
    return ['--cookies-from-browser', config.browser];
  }
  return [];
}
function buildYoutubeExtractorArgs() {
  return ['--extractor-args', 'youtube:lang=ja'];
}
const TITLE_NOISE_PATTERNS = [
  /^\s*[【\[](?:初回公開版|初回生配信|おまけ付き[！!]?|タイトル決定[！!]?)\s*[】\]]\s*/giu,
  /\s*\[(?:Members-only video|メンバー限定動画|Digest)\]\s*/giu,
  /\s*\|\s*Voice\s+Lounge\s+Channel.*$/iu,
  /\s*[\(\[【](?:20\d{2}[./-]\d{1,2}[./-]\d{1,2}|20\d{2}年\d{1,2}月\d{1,2}日[^\)\]】]*)[\)\]】]\s*$/giu,
  /\s*\[(?:MC|Guest|ゲスト|出演)\s*[:：][^\]]+\]/giu,
  /\s*[【\[](?:MC|ゲスト|Guest|出演)[:：][^】\]]+[】\]]\s*$/giu,
];

const PERFORMER_SPLIT_PATTERN = /(?:\s*[、,，/／・･＆&＋+×]\s*|\s{2,})/u;
const JAPANESE_NAME_PATTERN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]{2,20}$/u;
const YOUTUBE_PERFORMER_NOISE_PATTERN = /^(?:voice\s*lounge|channel|radio|event|mc|guest|出演)$/iu;

function splitYoutubePerformerNames(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[【】\[\]()（）「」『』]/g, ' ')
    .split(PERFORMER_SPLIT_PATTERN)
    .map((item) => item.trim())
    .filter(Boolean)
    .filter((item) => item.length <= 24)
    .filter((item) => JAPANESE_NAME_PATTERN.test(item))
    .filter((item) => !YOUTUBE_PERFORMER_NOISE_PATTERN.test(item));
}

export function normalizeYoutubeProgramTitle(rawTitle, fallbackTitle = 'YouTube Program') {
  const options = arguments[2] || {};
  let title = String(rawTitle || '').normalize('NFKC').trim();
  const description = String(options.description || '').normalize('NFKC').trim();
  const channelSlug = String(options.channelSlug || '').trim();

  if (channelSlug === 'youtube-cueon' && description) {
    const cueonMatch = description.match(/お送りする(?:の)?[「『]([^」』]+)[」』]/u);
    if (cueonMatch?.[1]) {
      const extractedTitle = cueonMatch[1].trim();
      if (extractedTitle) {
        title = extractedTitle;
      }
    }
  }

  for (const pattern of TITLE_NOISE_PATTERNS) {
    title = title.replace(pattern, ' ').trim();
  }

  const comparableTitle = title;

  if (/(?:Seiyuu\s+Encounter|声優\s*縁かうんと)/iu.test(comparableTitle)) {
    if (/(?:after-?talk|アフタートーク|Bonus)/iu.test(comparableTitle)) {
      return '声優 縁かうんと アフタートーク';
    }
    if (/イベント/iu.test(comparableTitle)) {
      return '声優 縁かうんと イベント';
    }
    return '声優 縁かうんと';
  }

  if (/声優\s*おた雑談/iu.test(comparableTitle)) {
    if (/(?:after-?talk|アフタートーク|メンバー限定動画)/iu.test(comparableTitle)) {
      return '声優おた雑談 アフタートーク';
    }
    if (/(?:切り抜き|digest|ダイジェスト)/iu.test(comparableTitle)) {
      return '声優おた雑談 切り抜き';
    }
    if (/イベント/iu.test(comparableTitle)) {
      return '声優おた雑談 イベント';
    }
    return '声優おた雑談';
  }

  if (/(?:Yukinchi|ゆうきんち)/iu.test(comparableTitle)) {
    if (/(?:SunoAI|Song|Ending\s*Theme)/iu.test(comparableTitle)) {
      return 'ゆうきんち Song / SunoAI';
    }
    if (/イベント/iu.test(comparableTitle)) {
      return 'ゆうきんち イベント';
    }
    return 'ゆうきんち';
  }

  if (/(?:AVIOT\s*Radio|AVIOTラジオ)/iu.test(comparableTitle) && /若山詩音/u.test(comparableTitle)) {
    return '若山詩音のAVIOTラジオ';
  }

  if (/(?:Blue\s*Archive\s*Radio|ブルアカらじお)/iu.test(comparableTitle)) {
    return 'ブルアカらじお!';
  }

  if (/花澤香菜.*ひとりでできるかな/u.test(comparableTitle)) {
    return '明治 presents花澤香菜のひとりでできるかな?';
  }

  if (/本渡.*上陸作戦/u.test(comparableTitle)) {
    return '本渡楓と天津飯大郎の「本渡上陸作戦」';
  }

  if (/田所あずさ.*早く寝てください/u.test(comparableTitle)) {
    return '田所あずさの早く寝てください';
  }

  title = title
    .replace(/^\s*[「『"“【\[]+|[」』"”】\]]+\s*$/gu, '')
        .replace(/\s*[#＃]\d+(?:\.\d+)?(?:\s|$).*/u, '')
    .replace(/\s*[\(\[【](?:ゲスト|Guest|MC|出演)[:：][^\)\]】]+[\)\]】]\s*$/giu, '')
    .replace(/\s*[\(\[【](?:20\d{2}[./-]\d{1,2}[./-]\d{1,2}|20\d{2}年\d{1,2}月\d{1,2}日[^\)\]】]*)[\)\]】]\s*$/giu, '')
    .replace(/\s+/g, ' ')
    .trim();

  const numberedMatch = title.match(/^(.+?)\s*[#＃]\d+(?:\.\d+)?$/u);
  if (numberedMatch?.[1]) {
    title = numberedMatch[1].trim();
  }

  return title || fallbackTitle;
}

export function inferYoutubePerformers(title) {
  const normalized = String(title || '').normalize('NFKC').trim();
  const names = new Set();

  for (const match of normalized.matchAll(/(?:ゲスト|Guest|MC|出演)[:：]\s*([^\]】\)]+)(?=$|[\]】\)]|\s{2,})/giu)) {
    for (const token of splitYoutubePerformerNames(match[1] || '')) {
      names.add(token);
    }
  }

  const pairMatch = normalized.match(/^([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]{2,20})・([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]{2,20})/u);
  if (pairMatch?.[1]) {
    names.add(pairMatch[1]);
  }
  if (pairMatch?.[2]) {
    names.add(pairMatch[2]);
  }

  const duoMatch = normalized.match(/^([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]{2,20})と([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]{2,20})の/u);
  if (duoMatch?.[1]) {
    names.add(duoMatch[1]);
  }
  if (duoMatch?.[2]) {
    names.add(duoMatch[2]);
  }

  const noMatch = normalized.match(/^([\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]{2,20})の/u);
  if (noMatch?.[1]) {
    names.add(noMatch[1]);
  }

  return [...names]
    .filter((name) => JAPANESE_NAME_PATTERN.test(name))
    .filter((name) => !YOUTUBE_PERFORMER_NOISE_PATTERN.test(name))
    .map((name, index) => ({
      id: `${sanitizeFilename(name, `youtube-person-${index + 1}`)}-${index + 1}`,
      name,
    }));
}

export function getYoutubeProgramMetadataPath(
  slug,
  baseDir = path.join(process.cwd(), 'data', 'youtube', 'programs'),
) {
  return path.join(baseDir, `${slug}.json`);
}

export function getYoutubeProgramFolderName(program) {
  const title = sanitizeFilename(program.title || program.slug || 'youtube-program', 'youtube-program');
  const slug = sanitizeFilename(program.slug || 'youtube-program', 'youtube-program');
  return `${title} [${slug}]`;
}

export function getYoutubeChannelSource(channelSlug) {
  return YOUTUBE_CHANNELS.find((channel) => channel.slug === channelSlug)
    || YOUTUBE_CHANNELS[0];
}

export function formatYoutubeDisplayDate(uploadDate) {
  const text = String(uploadDate || '').trim();
  const match = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!match) {
    return null;
  }
  return `${Number(match[2])}/${Number(match[3])}`;
}

export function parseYoutubeUploadDate(uploadDate) {
  const text = String(uploadDate || '').trim();
  const match = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!match) {
    return null;
  }
  return new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00+09:00`);
}
export function buildYoutubeProgramSlug(channelSlug, title) {
  const titleSlug = sanitizeFilename(
    String(title || '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^0-9a-z\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}_-]+/gu, '-'),
    'program',
  ).replace(/-+/g, '-').replace(/^-|-$/g, '');

  return `${channelSlug}-${titleSlug || 'program'}`.slice(0, 180);
}

function runYtDlp(args, { mode = 'capture', candidateIndex = 0, allowNonZero = false } = {}) {
  const command = YTDLP_CANDIDATES[candidateIndex] || 'yt-dlp';

  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;

    const child = spawn(command, args, {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PYTHONIOENCODING: 'utf-8',
        PYTHONUTF8: '1',
      },
      stdio: mode === 'inherit' ? ['ignore', 'inherit', 'pipe'] : ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    if (child.stdout) {
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk);
      });
    }
    if (child.stderr) {
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
        if (mode === 'inherit') {
          process.stderr.write(chunk);
        }
      });
    }

    const finish = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      if (error) {
        reject(error);
      } else {
        resolve(stdout);
      }
    };

    child.on('error', (error) => {
      if (error.code === 'ENOENT' && candidateIndex + 1 < YTDLP_CANDIDATES.length) {
        runYtDlp(args, { mode, candidateIndex: candidateIndex + 1, allowNonZero }).then(resolve, reject);
        settled = true;
        return;
      }
      finish(error);
    });

    child.on('exit', (code) => {
      if (code === 0 || allowNonZero) {
        finish(null);
        return;
      }
      finish(new Error(`yt-dlp exited with code ${code}: ${stderr.trim() || command}`));
    });
  });
}

function isYoutubeCookieDatabaseError(error) {
  const message = String(error?.message || error || '');
  return /Could not copy .*cookie database/i.test(message);
}

async function runYoutubeMetadataWithCookieFallback(args) {
  if (youtubeAuthSuppressedForRun) {
    return await runYtDlp([
      ...buildYoutubeExtractorArgs(),
      ...args,
    ], { allowNonZero: true });
  }

  const config = getYoutubeCookieConfig();
  const attempts = [];
  if (config.cookieFile) {
    attempts.push({
      label: `cookies.txt (${config.cookieFile})`,
      cookieArgs: ['--cookies', config.cookieFile],
    });
  }
  if (config.browser) {
    attempts.push({
      label: `browser cookies (${config.browser})`,
      cookieArgs: ['--cookies-from-browser', config.browser],
    });
  }

  for (const attempt of attempts) {
    if (disabledYoutubeCookieAttemptLabels.has(attempt.label)) {
      continue;
    }
    const stdout = await runYtDlp([
      ...attempt.cookieArgs,
      ...buildYoutubeExtractorArgs(),
      ...args,
    ], { allowNonZero: true });
    if (stdout.trim()) {
      return stdout;
    }
    disabledYoutubeCookieAttemptLabels.add(attempt.label);
    youtubeAuthSuppressedForRun = true;
    process.env.YOUTUBE_SKIP_AUTH = '1';
    if (!warnedYoutubeCookieAttemptLabels.has(attempt.label)) {
      warnedYoutubeCookieAttemptLabels.add(attempt.label);
      console.warn(`YouTube ${attempt.label} returned no metadata; disabling YouTube auth attempts for this run and falling back to public metadata.`);
    }
    break;
  }

  return await runYtDlp([
    ...buildYoutubeExtractorArgs(),
    ...args,
  ], { allowNonZero: true });
}


export async function fetchYoutubeVideoEntries(channelUrl, limit) {
  const stdout = await runYoutubeMetadataWithCookieFallback([
    '--flat-playlist',
    '--dump-json',
    '--skip-download',
    '--ignore-errors',
    '--no-warnings',
    '--playlist-end',
    String(limit),
    channelUrl,
  ]);

  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter((item) => item?.id && item?.title);
}

export async function fetchYoutubeDetailedEntries(channelUrl, limit) {
  const stdout = await runYoutubeMetadataWithCookieFallback([
    '--dump-json',
    '--skip-download',
    '--ignore-errors',
    '--no-warnings',
    '--playlist-end',
    String(limit),
    channelUrl,
  ], { allowNonZero: true });

  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter((item) => item?.id && item?.title);
}

export async function fetchYoutubeEntriesByUrls(videoUrls) {
  const urls = [...new Set((videoUrls || []).filter(Boolean))];
  if (!urls.length) {
    return [];
  }

  const stdout = await runYoutubeMetadataWithCookieFallback([
    '--dump-json',
    '--skip-download',
    '--ignore-errors',
    '--no-warnings',
    '--no-playlist',
    ...urls,
  ], { allowNonZero: true });

  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter((item) => item?.id && item?.title);
}

export async function downloadYoutubeVideo(videoUrl, outputTemplate) {
  await runYtDlp([
    ...buildYoutubeCookieArgs(),
    ...buildYoutubeExtractorArgs(),
    '--no-playlist',
    '--no-warnings',
    '-f',
    'bv*+ba/bestvideo*+bestaudio/best/bestaudio',
    '--merge-output-format',
    'mp4',
    '-o',
    outputTemplate,
    videoUrl,
  ], { mode: 'inherit' });
}





































