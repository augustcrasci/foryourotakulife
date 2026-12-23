import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { loadLocalEnv, sanitizeFilename } from './onsen-utils.mjs';
import { writeFileAtomic } from './safe-file-utils.mjs';

const QLOVER_DEFAULT_ORIGIN = 'https://qlover.jp';
const QLOVER_AUTH_TOKEN_URL = 'https://auth.qlover.jp/oauth/token';
const QLOVER_PORTAL_SETTINGS_URL = `${QLOVER_DEFAULT_ORIGIN}/site/portal/settings.json`;
const QLOVER_PORTAL_VIDEOS_REFERER = `${QLOVER_DEFAULT_ORIGIN}/portal/videos`;
const QLOVER_ENV_FILE = path.join(process.cwd(), '.env');
const QLOVER_TOKEN_REFRESH_MARGIN_MS = 60 * 1000;
const QLOVER_CLIENT_ID = process.env.QLOVER_CLIENT_ID || '';

let portalSettingsCache = null;
let authStateCache = null;

export function getQloverCookie() {
  loadLocalEnv();
  return String(process.env.QLOVER_COOKIE || '').trim() || null;
}

function parseExpiresAt(rawValue, fallbackExpiresIn = null) {
  if (rawValue !== undefined && rawValue !== null && String(rawValue).trim()) {
    const parsed = Number(rawValue);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed > 1000000000000 ? parsed : parsed * 1000;
    }
  }

  const expiresIn = Number(fallbackExpiresIn);
  if (Number.isFinite(expiresIn) && expiresIn > 0) {
    return Date.now() + expiresIn * 1000;
  }

  return 0;
}

function normalizeQloverAuthState(rawValue) {
  const text = String(rawValue || '').trim();
  if (!text) {
    return null;
  }

  if (!text.startsWith('{')) {
    return {
      accessToken: text,
      refreshToken: String(process.env.QLOVER_REFRESH_TOKEN || '').trim(),
      clientId: String(process.env.QLOVER_CLIENT_ID || '').trim() || QLOVER_CLIENT_ID,
      expiresAtMs: parseExpiresAt(
        process.env.QLOVER_TOKEN_EXPIRES_AT,
        process.env.QLOVER_TOKEN_EXPIRES_IN,
      ),
    };
  }

  let payload;
  try {
    payload = JSON.parse(text);
  } catch {
    return null;
  }

  const body = payload.body || payload;
  return {
    accessToken: String(body.access_token || body.accessToken || '').trim(),
    refreshToken: String(body.refresh_token || body.refreshToken || '').trim(),
    clientId: String(body.client_id || body.clientId || '').trim() || QLOVER_CLIENT_ID,
    expiresAtMs: parseExpiresAt(
      payload.expiresAt ?? payload.expires_at ?? body.expiresAt ?? body.expires_at,
      body.expires_in || body.expiresIn,
    ),
  };
}

function readQloverAuthStateFromEnv() {
  loadLocalEnv();
  return normalizeQloverAuthState(process.env.QLOVER_AUTH_JSON)
    || normalizeQloverAuthState(process.env.QLOVER_ACCESS_TOKEN)
    || null;
}

function serializeQloverAuthJson(authState) {
  return JSON.stringify({
    body: {
      access_token: authState.accessToken,
      refresh_token: authState.refreshToken,
      token_type: 'Bearer',
      client_id: authState.clientId || QLOVER_CLIENT_ID,
      audience: 'api.qlover.jp',
    },
    expiresAt: Math.floor((authState.expiresAtMs || 0) / 1000),
  });
}

async function saveQloverAuthStateToEnv(authState) {
  const authJson = serializeQloverAuthJson(authState);
  process.env.QLOVER_AUTH_JSON = authJson;
  process.env.QLOVER_ACCESS_TOKEN = authState.accessToken;
  process.env.QLOVER_REFRESH_TOKEN = authState.refreshToken;
  process.env.QLOVER_CLIENT_ID = authState.clientId || QLOVER_CLIENT_ID;
  process.env.QLOVER_TOKEN_EXPIRES_AT = String(Math.floor((authState.expiresAtMs || 0) / 1000));

  let existingLines = [];
  try {
    existingLines = (await readFile(QLOVER_ENV_FILE, 'utf-8')).split(/\r?\n/);
  } catch {
    existingLines = [];
  }

  const nextValues = {
    QLOVER_AUTH_JSON: authJson,
    QLOVER_ACCESS_TOKEN: authState.accessToken,
    QLOVER_REFRESH_TOKEN: authState.refreshToken,
    QLOVER_CLIENT_ID: authState.clientId || QLOVER_CLIENT_ID,
    QLOVER_TOKEN_EXPIRES_AT: String(Math.floor((authState.expiresAtMs || 0) / 1000)),
  };
  const updatedKeys = new Set();
  const outputLines = existingLines.map((rawLine) => {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) {
      return rawLine;
    }

    const [rawKey] = rawLine.split('=', 1);
    const key = rawKey.trim();
    if (!(key in nextValues)) {
      return rawLine;
    }

    updatedKeys.add(key);
    return `${key}='${String(nextValues[key]).replace(/'/g, "\\'")}'`;
  });

  for (const [key, value] of Object.entries(nextValues)) {
    if (!updatedKeys.has(key)) {
      outputLines.push(`${key}='${String(value).replace(/'/g, "\\'")}'`);
    }
  }

  await writeFileAtomic(QLOVER_ENV_FILE, `${outputLines.join('\n').replace(/\n+$/, '')}\n`, 'utf-8');
}

async function refreshQloverAccessToken(authState) {
  if (!authState?.refreshToken) {
    return authState;
  }

  const response = await fetch(QLOVER_AUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'Mozilla/5.0',
      origin: QLOVER_DEFAULT_ORIGIN,
      referer: QLOVER_DEFAULT_ORIGIN,
    },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      client_id: authState.clientId || QLOVER_CLIENT_ID,
      refresh_token: authState.refreshToken,
    }),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload ? JSON.stringify(payload) : response.statusText;
    const error = new Error(`Failed to refresh QloveR token: ${response.status} ${message}`);
    error.qloverStatus = response.status;
    error.qloverPayload = payload;
    throw error;
  }

  const nextState = {
    accessToken: String(payload?.access_token || '').trim(),
    refreshToken: String(payload?.refresh_token || authState.refreshToken || '').trim(),
    clientId: authState.clientId || QLOVER_CLIENT_ID,
    expiresAtMs: parseExpiresAt(payload?.expiresAt ?? payload?.expires_at, payload?.expires_in),
  };

  if (!nextState.accessToken) {
    throw new Error('QloveR access_token refresh response was empty.');
  }

  await saveQloverAuthStateToEnv(nextState);
  authStateCache = nextState;
  return nextState;
}

async function getQloverAuthState() {
  if (!authStateCache) {
    authStateCache = readQloverAuthStateFromEnv();
  }

  if (!authStateCache?.accessToken) {
    return null;
  }

  if (
    authStateCache.refreshToken
    && authStateCache.expiresAtMs
    && authStateCache.expiresAtMs - Date.now() <= QLOVER_TOKEN_REFRESH_MARGIN_MS
  ) {
    try {
      authStateCache = await refreshQloverAccessToken(authStateCache);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.warn(message);
      authStateCache = {
        ...authStateCache,
        refreshToken: '',
        expiresAtMs: 0,
      };
      try {
        await saveQloverAuthStateToEnv(authStateCache);
      } catch {
        // Keep the in-memory fallback even if .env persistence fails.
      }
    }
  }

  return authStateCache;
}

export async function fetchQloverPortalSettings() {
  if (portalSettingsCache) {
    return portalSettingsCache;
  }

  const response = await fetch(QLOVER_PORTAL_SETTINGS_URL, {
    signal: AbortSignal.timeout(20000),
    headers: {
      'user-agent': 'Mozilla/5.0',
      accept: 'application/json',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch QloveR settings: ${response.status} ${response.statusText}`);
  }

  const payload = await response.json();
  portalSettingsCache = {
    platformId: payload.platform_id,
    fanclubSiteId: String(payload.fanclub_site_id),
    fanclubGroupId: String(payload.fanclub_group_id),
    apiBaseUrl: String(payload.api_base_url || 'https://api.qlover.jp/fc').replace(/\/$/, ''),
  };

  return portalSettingsCache;
}

export function getQloverProgramSlug(siteId) {
  return `qlover-${siteId}`;
}

export function getQloverProgramFolderName(program) {
  const title = sanitizeFilename(program.title || program.slug || 'qlover-program', 'qlover-program');
  const slug = sanitizeFilename(program.slug || getQloverProgramSlug(program.siteId || 'unknown'), 'unknown');
  return `${title} [${slug}]`;
}

export function getQloverProgramMetadataPath(
  slug,
  baseDir = path.join(process.cwd(), 'data', 'qlover', 'programs'),
) {
  return path.join(baseDir, `${slug}.json`);
}

export function buildQloverContentPagePath(content) {
  const contentCode = typeof content === 'string' ? content : content?.contentCode;
  const mediaType = typeof content === 'string' ? null : content?.mediaType;
  const detailPath = mediaType === 2 ? 'audio' : 'video';
  return `/${detailPath}/${contentCode}`;
}

async function normalizeHeaders({ siteId, refererPath, publicMetadata = false } = {}, settings, hasBody = false) {
  const cookie = publicMetadata ? null : getQloverCookie();
  const authState = publicMetadata ? null : await getQloverAuthState();
  const referer = refererPath
    ? refererPath.startsWith('http')
      ? refererPath
      : `${QLOVER_DEFAULT_ORIGIN}${refererPath.startsWith('/') ? '' : '/'}${refererPath}`
    : QLOVER_PORTAL_VIDEOS_REFERER;

  return {
    'user-agent': 'Mozilla/5.0',
    accept: 'application/json',
    origin: QLOVER_DEFAULT_ORIGIN,
    referer,
    fc_use_device: 'null',
    fc_site_id: String(siteId || settings.fanclubSiteId),
    ...(hasBody ? { 'content-type': 'application/json' } : {}),
    ...(authState?.accessToken ? { authorization: `Bearer ${authState.accessToken}` } : {}),
    ...(cookie ? { cookie } : {}),
  };
}

function extractSetCookieHeader(response) {
  const cookies = response.headers.getSetCookie?.() || [];
  if (cookies.length) {
    return cookies.map((cookie) => cookie.split(';', 1)[0]).join('; ');
  }

  const rawValue = response.headers.get('set-cookie');
  if (!rawValue) {
    return null;
  }

  return rawValue
    .split(/,(?=[^;,]+=)/g)
    .map((cookie) => cookie.split(';', 1)[0].trim())
    .filter(Boolean)
    .join('; ') || null;
}

export async function fetchQloverApiResponse(apiPath, options = {}) {
  const settings = await fetchQloverPortalSettings();
  const requestUrl = apiPath.startsWith('http')
    ? apiPath
    : `${settings.apiBaseUrl}/${String(apiPath).replace(/^\/+/, '')}`;
  const method = options.method || 'GET';
  const body = options.body === undefined ? undefined : JSON.stringify(options.body);

  let lastStatus = 0;
  let lastStatusText = '';
  let lastPayload = null;

  for (let attempt = 1; attempt <= 3; attempt += 1) {
    let headers = await normalizeHeaders(options, settings, body !== undefined);
    let response = await fetch(requestUrl, {
      signal: AbortSignal.timeout(20000),
      method,
      headers,
      body,
    });

    let payload = await response.json().catch(() => null);
    if (!response.ok && headers.authorization && [401, 403].includes(response.status)) {
      const retryHeaders = { ...headers };
      delete retryHeaders.authorization;
      response = await fetch(requestUrl, {
        method,
        headers: retryHeaders,
        body,
      });
      payload = await response.json().catch(() => null);
      headers = retryHeaders;
    }

    if (response.ok && !payload?.error) {
      return {
        payload,
        setCookieHeader: extractSetCookieHeader(response),
      };
    }

    lastStatus = response.status;
    lastStatusText = response.statusText;
    lastPayload = payload;

    const retryable = [408, 429, 500, 502, 503, 504].includes(response.status);
    if (!retryable || attempt === 3) {
      break;
    }

    await new Promise((resolve) => setTimeout(resolve, 350 * attempt));
  }

  if (lastPayload?.error) {
    const rawMessage = JSON.stringify(lastPayload.error.message || lastPayload.error);
    if (rawMessage.includes('\u30ed\u30b0\u30a4\u30f3\u671f\u9650\u304c\u5207\u308c\u307e\u3057\u305f') || /login/i.test(rawMessage)) {
      throw new Error('QloveR 로그인 정보가 만료되었습니다. 런처의 QloveR Auth JSON을 새로 저장해 주세요.');
    }
    throw new Error(`QloveR API error at ${requestUrl}: ${rawMessage}`);
  }

  throw new Error('Failed to fetch QloveR API ' + requestUrl + ': ' + lastStatus + ' ' + lastStatusText);
}
export async function fetchQloverJson(apiPath, options = {}) {
  const { payload } = await fetchQloverApiResponse(apiPath, options);
  return payload;
}

export async function fetchQloverJsonWithCookies(apiPath, options = {}) {
  return fetchQloverApiResponse(apiPath, options);
}

export function parseQloverDate(value) {
  const text = String(value || '').trim();
  if (!text) {
    return null;
  }

  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!match) {
    const fallback = new Date(text);
    return Number.isNaN(fallback.getTime()) ? null : fallback;
  }

  const [, year, month, day, hour, minute, second] = match;
  return new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}+09:00`);
}

export function formatQloverDeliveryDateText(value) {
  const date = parseQloverDate(value);
  if (!date) {
    return value || null;
  }

  return `${date.getMonth() + 1}/${date.getDate()}`;
}

