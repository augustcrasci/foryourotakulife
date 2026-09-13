import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { loadLocalEnv } from './onsen-utils.mjs';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

export const RADIKO_ORIGIN = 'https://radiko.jp';
export const RADIKO_AUTH1_URL = `${RADIKO_ORIGIN}/v2/api/auth1`;
export const RADIKO_AUTH2_URL = `${RADIKO_ORIGIN}/v2/api/auth2`;
export const RADIKO_STATION_REGION_XML_URL = `${RADIKO_ORIGIN}/v3/station/region/full.xml`;
export const RADIKO_VARIANTS_PATH = path.join(process.cwd(), 'data', 'radiko_variants.json');
export const RADIKO_ARCHIVE_INDEX_PATH = path.join(process.cwd(), 'data', 'private', 'radiko_archive_index.json');
export const RAJIKO_STATIC_PATH = path.join(process.cwd(), 'data', 'private', 'rajiko-static.js');

const PROGRAM_DIRS = [
  { source: 'onsen', dirPath: path.join(process.cwd(), 'data', 'programs') },
  { source: 'qlover', dirPath: path.join(process.cwd(), 'data', 'qlover', 'programs') },
  { source: 'culuchera', dirPath: path.join(process.cwd(), 'data', 'culuchera', 'programs') },
  { source: 'youtube', dirPath: path.join(process.cwd(), 'data', 'youtube', 'programs') },
  { source: 'radiko', dirPath: path.join(process.cwd(), 'data', 'radiko', 'programs') },
  { source: 'audee', dirPath: path.join(process.cwd(), 'data', 'audee', 'programs') },
];

const AREA_NAMES = [
  '北海道', '青森', '岩手', '宮城', '秋田', '山形', '福島', '茨城', '栃木', '群馬',
  '埼玉', '千葉', '東京', '神奈川', '新潟', '富山', '石川', '福井', '山梨', '長野',
  '岐阜', '静岡', '愛知', '三重', '滋賀', '京都', '大阪', '兵庫', '奈良', '和歌山',
  '鳥取', '島根', '岡山', '広島', '山口', '徳島', '香川', '愛媛', '高知', '福岡',
  '佐賀', '長崎', '熊本', '大分', '宮崎', '鹿児島', '沖縄',
];

const APP_ID = 'aSmartPhone8';
const APP_VERSION = '8.2.4';
const APP_DEVICE = '24.Pixel 6';
const APP_USER_AGENT = 'Mozilla/5.0';
const SUPPORTED_TIMEFREE_HOST_PATTERNS = [
  'dr-wowza.radiko-cf.com',
  'rd-wowza-radiko.radiko-cf.com',
  'radiko.jp',
  'f-radiko.smartstream.ne.jp',
];
const UNSUPPORTED_TIMEFREE_HOST_PATTERNS = [
  'c-rpaa.smartstream.ne.jp',
  'si-c-radiko.smartstream.ne.jp',
  'tf-f-rpaa-radiko.smartstream.ne.jp',
  'tf-c-rpaa-radiko.smartstream.ne.jp',
  'si-f-radiko.smartstream.ne.jp',
  'rpaa.smartstream.ne.jp',
];

let stationAreaMapPromise = null;
let rajikoStaticCache = null;
let rajikoCoordinatesCache = null;

function randomHex(length) {
  return randomBytes(Math.ceil(length / 2)).toString('hex').slice(0, length);
}

function normalizeText(value) {
  return String(value || '').normalize('NFKC').trim();
}

function normalizeLookupKey(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[!\uFF01?\uFF1F\u30FB~\u301C\uFF5E\u300C\u300D\u300E\u300F\u3010\u3011()\uFF08\uFF09:\uFF1A'".,\u3001\u3002]/g, '')
    .trim();
}

export function extractComparableProgramTitle(entry) {
  const source = entry?.source || 'onsen';
  let title = normalizeText(entry?.title || '');
  if (!title) {
    return '';
  }

  if (source === 'youtube') {
    title = title
      .replace(/\s*[\uFF08(]\d{4}\u5E74\d{1,2}\u6708\d{1,2}\u65E5.*?[\u0029\uFF09]\s*$/u, '')
      .replace(/\s+\d{4}\u5E74\d{1,2}\u6708\d{1,2}\u65E5.*$/u, '')
      .trim();
  }

  return title
    .replace(/\s*[\uFF08(]\u30B2\u30B9\u30C8[:\uFF1A]?.*?[\u0029\uFF09]\s*$/u, '')
    .replace(/\s+(?:[#\uFF03]\d+|Level\s*\d+).*$/iu, '')
    .trim();
}

export function buildComparableProgramKey(entry) {
  return normalizeLookupKey(extractComparableProgramTitle(entry));
}

function parseDateTimeToCompact(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) {
    return '';
  }
  return `${match[1]}${match[2]}${match[3]}${match[4]}${match[5]}${match[6]}`;
}

export function buildRadikoContentKey(recentResult) {
  const stationId = String(recentResult?.stationId || '').trim();
  const startAt = parseDateTimeToCompact(recentResult?.startTime);
  const endAt = parseDateTimeToCompact(recentResult?.endTime);
  if (!stationId || !startAt || !endAt) {
    return '';
  }
  return `${stationId}_${startAt}_${endAt}`;
}

export function parseRadikoContentKey(value) {
  const match = String(value || '').trim().match(/^([A-Z0-9-]+)_(\d{14})_(\d{14})$/i);
  if (!match) {
    return null;
  }
  return {
    stationId: match[1],
    startAt: match[2],
    endAt: match[3],
  };
}

function loadRajikoStaticText() {
  if (rajikoStaticCache !== null) {
    return rajikoStaticCache;
  }
  try {
    rajikoStaticCache = readFileSync(RAJIKO_STATIC_PATH, 'utf8');
  } catch {
    rajikoStaticCache = '';
  }
  return rajikoStaticCache;
}

function getRadikoFullKeyBase64() {
  loadLocalEnv();
  const configured = String(process.env.RADIKO_APP_FULLKEY_B64 || '').trim();
  if (configured) {
    return configured;
  }

  const staticText = loadRajikoStaticText();
  const match = staticText.match(/const\s+aSmartPhone8_fullkey_b64\s*=\s*"([^"]+)"/);
  if (!match?.[1]) {
    throw new Error('Rajiko full key를 찾지 못했습니다. data/private/rajiko-static.js 또는 RADIKO_APP_FULLKEY_B64가 필요합니다.');
  }
  return match[1];
}

function getRajikoCoordinatesMap() {
  if (rajikoCoordinatesCache) {
    return rajikoCoordinatesCache;
  }

  const staticText = loadRajikoStaticText();
  const blockMatch = staticText.match(/export const coordinates = \{([\s\S]*?)\n\};/);
  const coordinates = new Map();
  for (const match of blockMatch?.[1]?.matchAll(/"([^"]+)"\s*:\s*\[([0-9.-]+),\s*([0-9.-]+)\]/g) || []) {
    coordinates.set(match[1], [Number(match[2]), Number(match[3])]);
  }
  rajikoCoordinatesCache = coordinates;
  return coordinates;
}

function getAreaName(areaId) {
  const areaNumber = Number(String(areaId || '').replace(/^JP/, ''));
  return Number.isInteger(areaNumber) && areaNumber >= 1 && areaNumber <= AREA_NAMES.length
    ? AREA_NAMES[areaNumber - 1]
    : '東京';
}

function buildRadikoLocation(areaId) {
  const coordinatesMap = getRajikoCoordinatesMap();
  const coordinates = coordinatesMap.get(getAreaName(areaId)) || coordinatesMap.get('東京');
  if (!coordinates) {
    return '35.689488,139.691706,gps';
  }
  const jitteredLat = coordinates[0] + ((Math.random() / 40) * (Math.random() > 0.5 ? 1 : -1));
  const jitteredLng = coordinates[1] + ((Math.random() / 40) * (Math.random() > 0.5 ? 1 : -1));
  return `${jitteredLat.toFixed(6)},${jitteredLng.toFixed(6)},gps`;
}

function parseStationAreaMapFromXml(xmlText) {
  const stationMap = new Map();
  for (const match of xmlText.matchAll(/<station>([\s\S]*?)<\/station>/g)) {
    const block = match[1];
    const stationId = block.match(/<id>([^<]+)<\/id>/)?.[1]?.trim();
    const areaId = block.match(/<area_id>([^<]+)<\/area_id>/)?.[1]?.trim();
    if (stationId && areaId && !stationMap.has(stationId)) {
      stationMap.set(stationId, areaId);
    }
  }
  return stationMap;
}

async function loadStationAreaMap() {
  if (!stationAreaMapPromise) {
    stationAreaMapPromise = fetch(RADIKO_STATION_REGION_XML_URL, {
      headers: {
        'user-agent': APP_USER_AGENT,
        accept: 'application/xml,text/xml,*/*',
      },
    }).then(async (response) => {
      if (!response.ok) {
        throw new Error(`Radiko station region XML fetch failed: ${response.status} ${response.statusText}`);
      }
      return parseStationAreaMapFromXml(await response.text());
    });
  }
  return stationAreaMapPromise;
}

export async function resolveStationAreaId(stationId) {
  const stationMap = await loadStationAreaMap();
  return stationMap.get(String(stationId || '').trim()) || 'JP13';
}

function buildRadikoAuthHeaders(userId) {
  return {
    'X-Radiko-App': APP_ID,
    'X-Radiko-App-Version': APP_VERSION,
    'X-Radiko-Device': APP_DEVICE,
    'X-Radiko-User': userId,
    'User-Agent': APP_USER_AGENT,
  };
}

export async function requestRadikoAuth(areaId) {
  const userId = randomHex(32);
  const auth1Response = await fetch(RADIKO_AUTH1_URL, {
    headers: buildRadikoAuthHeaders(userId),
  });
  if (!auth1Response.ok) {
    throw new Error(`Radiko auth1 failed: ${auth1Response.status} ${auth1Response.statusText}`);
  }

  const authToken = auth1Response.headers.get('x-radiko-authtoken');
  const keyOffset = Number(auth1Response.headers.get('x-radiko-keyoffset'));
  const keyLength = Number(auth1Response.headers.get('x-radiko-keylength'));
  if (!authToken || !Number.isFinite(keyOffset) || !Number.isFinite(keyLength)) {
    throw new Error('Radiko auth1 응답에서 토큰 헤더를 읽지 못했습니다.');
  }

  const fullKeyBytes = Buffer.from(getRadikoFullKeyBase64(), 'base64');
  const partialKey = fullKeyBytes.subarray(keyOffset, keyOffset + keyLength).toString('base64');
  const auth2Response = await fetch(RADIKO_AUTH2_URL, {
    headers: {
      ...buildRadikoAuthHeaders(userId),
      'X-Radiko-AuthToken': authToken,
      'X-Radiko-Partialkey': partialKey,
      'X-Radiko-Location': buildRadikoLocation(areaId),
    },
  });
  const auth2Text = (await auth2Response.text()).trim();
  if (!auth2Response.ok) {
    throw new Error(`Radiko auth2 failed: ${auth2Response.status} ${auth2Text || auth2Response.statusText}`);
  }

  const resolvedAreaId = auth2Text.split(',', 1)[0] || areaId;
  if (resolvedAreaId === 'OUT') {
    throw new Error('Radiko 인증 위치가 일본 권역 밖으로 판정되었습니다.');
  }

  return {
    authToken,
    areaId: resolvedAreaId,
  };
}

function parsePlaylistCreateUrls(xmlText, timefree = true) {
  const targetFlag = timefree ? '1' : '0';
  const urls = [];
  for (const match of xmlText.matchAll(new RegExp(`<url[^>]*timefree="${targetFlag}"[^>]*>([\\s\\S]*?)<\\/url>`, 'g'))) {
    for (const playlistMatch of match[1].matchAll(/<playlist_create_url>([^<]+)<\/playlist_create_url>/g)) {
      if (playlistMatch[1]) {
        urls.push(playlistMatch[1].trim());
      }
    }
  }
  return [...new Set(urls)];
}

function rankPlaylistBaseUrl(rawUrl) {
  try {
    const host = new URL(rawUrl).host;
    if (SUPPORTED_TIMEFREE_HOST_PATTERNS.some((pattern) => host.includes(pattern))) {
      return 0;
    }
    if (UNSUPPORTED_TIMEFREE_HOST_PATTERNS.some((pattern) => host.includes(pattern))) {
      return 2;
    }
    return 1;
  } catch {
    return 9;
  }
}

function buildPlaylistUrl(baseUrl, { stationId, startAt, endAt }) {
  const url = new URL(baseUrl);
  url.searchParams.set('station_id', stationId);
  url.searchParams.set('start_at', startAt);
  url.searchParams.set('ft', startAt);
  url.searchParams.set('end_at', endAt);
  url.searchParams.set('to', endAt);
  url.searchParams.set('seek', startAt);
  url.searchParams.set('l', '15');
  url.searchParams.set('lsid', randomHex(32));
  url.searchParams.set('type', 'b');
  return url.toString();
}

export async function resolveRadikoTimefreeManifestUrls({ stationId, startAt, endAt }) {
  const areaId = await resolveStationAreaId(stationId);
  const auth = await requestRadikoAuth(areaId);
  const streamInfoResponse = await fetch(`${RADIKO_ORIGIN}/v3/station/stream/pc_html5/${encodeURIComponent(stationId)}.xml`, {
    headers: {
      'user-agent': APP_USER_AGENT,
      accept: 'application/xml,text/xml,*/*',
    },
  });
  if (!streamInfoResponse.ok) {
    throw new Error(`Radiko stream XML fetch failed: ${streamInfoResponse.status} ${streamInfoResponse.statusText}`);
  }

  const streamXml = await streamInfoResponse.text();
  const playlistBaseUrls = parsePlaylistCreateUrls(streamXml, true)
    .sort((left, right) => rankPlaylistBaseUrl(left) - rankPlaylistBaseUrl(right));
  if (!playlistBaseUrls.length) {
    throw new Error(`Radiko playlist_create_url을 찾지 못했습니다: ${stationId}`);
  }

  return {
    authToken: auth.authToken,
    areaId: auth.areaId,
    playlistUrls: playlistBaseUrls.map((baseUrl) => buildPlaylistUrl(baseUrl, { stationId, startAt, endAt })),
  };
}

export async function findWorkingRadikoPlaylistUrl(manifestUrls, headers) {
  for (const manifestUrl of manifestUrls) {
    try {
      const response = await fetch(manifestUrl, { headers });
      if (!response.ok) {
        continue;
      }
      const text = await response.text();
      if (!/#EXTM3U/i.test(text)) {
        continue;
      }

      const playlistLines = text
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

      const nestedPlaylistUrl = playlistLines.find((line) => /^https?:\/\//i.test(line));
      if (nestedPlaylistUrl) {
        try {
          const nestedResponse = await fetch(nestedPlaylistUrl, { headers });
          if (nestedResponse.ok) {
            const nestedText = await nestedResponse.text();
            if (/#EXTM3U/i.test(nestedText)) {
              return manifestUrl;
            }
          }
        } catch {
          // fall back to master manifest below
        }
      }
      return manifestUrl;
    } catch {
      // try next candidate
    }
  }
  return null;
}

export function buildRadikoRequestHeaders({ authToken, areaId }) {
  return {
    'User-Agent': APP_USER_AGENT,
    'X-Radiko-AuthToken': authToken,
    'X-Radiko-AreaId': areaId,
  };
}

export function buildRadikoFfmpegHeaderString({ authToken, areaId }) {
  return [
    `User-Agent: ${APP_USER_AGENT}`,
    `X-Radiko-AuthToken: ${authToken}`,
    `X-Radiko-AreaId: ${areaId}`,
    '',
  ].join('\r\n');
}

export async function loadProgramMetadataBySlug(slug) {
  for (const candidate of PROGRAM_DIRS) {
    const metadataPath = path.join(candidate.dirPath, `${slug}.json`);
    if (!existsSync(metadataPath)) {
      continue;
    }
    const payload = JSON.parse(await readFile(metadataPath, 'utf8'));
    return {
      ...payload,
      source: payload.source || candidate.source,
      metadataPath,
      comparableTitle: extractComparableProgramTitle({ ...payload, source: candidate.source }),
      comparableKey: buildComparableProgramKey({ ...payload, source: candidate.source }),
    };
  }
  throw new Error(`슬러그 '${slug}'에 해당하는 프로그램 메타데이터를 찾지 못했습니다.`);
}

async function loadRadikoVariantsPayload() {
  try {
    return JSON.parse(await readFile(RADIKO_VARIANTS_PATH, 'utf8'));
  } catch {
    return { items: [] };
  }
}

export async function loadRadikoVariantForSlug(slug) {
  const program = await loadProgramMetadataBySlug(slug);
  const payload = await loadRadikoVariantsPayload();
  const comparableKeys = new Set([
    normalizeLookupKey(program.comparableKey || ''),
    normalizeLookupKey(program.comparableTitle || ''),
    normalizeLookupKey(program.title || ''),
  ]);

  const variantItem = (payload.items || []).find((item) => {
    const itemKeys = [
      normalizeLookupKey(item?.comparableKey || ''),
      normalizeLookupKey(item?.matchTitle || ''),
      ...((item?.aliases || []).map((alias) => normalizeLookupKey(alias))),
    ];
    return itemKeys.some((key) => comparableKeys.has(key));
  }) || null;

  return {
    program,
    variantItem,
  };
}

export function findRecentResultByContentKey(variantItem, contentKey) {
  const target = String(contentKey || '').trim();
  return (variantItem?.variants || [])
    .flatMap((variant) => variant?.recentResults || [])
    .find((recent) => buildRadikoContentKey(recent) === target) || null;
}

export async function loadRadikoArchiveIndex() {
  try {
    const payload = JSON.parse(await readFile(RADIKO_ARCHIVE_INDEX_PATH, 'utf8'));
    return Array.isArray(payload?.items) ? payload : { version: 1, updatedAt: null, items: [] };
  } catch {
    return { version: 1, updatedAt: null, items: [] };
  }
}

export async function saveRadikoArchiveIndex(items) {
  await writeJsonFileAtomic(
    RADIKO_ARCHIVE_INDEX_PATH,
    {
      version: 1,
      updatedAt: new Date().toISOString(),
      items,
    },
  );
}

