import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { loadLocalEnv, sanitizeFilename } from './onsen-utils.mjs';
import { writeFileAtomic } from './safe-file-utils.mjs';

export const AUDEE_ORIGIN = 'https://audee-membership.jp';
export const AUDEE_SETTINGS_URL = `${AUDEE_ORIGIN}/site/portal/settings.json`;
const AUDEE_AUTH_TOKEN_URL = 'https://auth.audee-membership.jp/oauth/token';
const AUDEE_ENV_FILE = path.join(process.cwd(), '.env');
const AUDEE_TOKEN_REFRESH_MARGIN_MS = 60 * 1000;

let portalSettingsPromise = null;
let audeeAuthStateCache = null;

function normalizeText(value) {
  return String(value || '').normalize('NFKC').trim();
}

export function parseAudeeDate(value) {
  const text = normalizeText(value);
  if (!text) {
    return null;
  }
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) {
    return null;
  }
  return new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}+09:00`);
}

export function getAudeeCookie() {
  loadLocalEnv();
  return normalizeText(process.env.AUDEE_COOKIE || '');
}

export function getAudeeAuthJson() {
  loadLocalEnv();
  const raw = normalizeText(process.env.AUDEE_AUTH_JSON || '');
  if (!raw) {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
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

function normalizeAudeeAuthState(rawValue) {
  const text = normalizeText(rawValue);
  if (!text) {
    return null;
  }

  let payload = null;
  if (text.startsWith('{')) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  const body = payload?.body || payload || {};
  return {
    accessToken: normalizeText(
      process.env.AUDEE_ACCESS_TOKEN
      || body.access_token
      || body.accessToken,
    ),
    refreshToken: normalizeText(
      process.env.AUDEE_REFRESH_TOKEN
      || body.refresh_token
      || body.refreshToken,
    ),
    clientId: normalizeText(
      process.env.AUDEE_CLIENT_ID
      || body.client_id
      || body.clientId,
    ),
    expiresAtMs: parseExpiresAt(
      process.env.AUDEE_TOKEN_EXPIRES_AT
      || payload?.expiresAt
      || payload?.expires_at
      || body.expiresAt
      || body.expires_at,
      body.expires_in || body.expiresIn,
    ),
  };
}

function serializeAudeeAuthJson(authState) {
  return JSON.stringify({
    body: {
      access_token: authState.accessToken,
      refresh_token: authState.refreshToken,
      token_type: 'Bearer',
      client_id: authState.clientId,
      audience: 'api.audee-membership.jp',
    },
    expiresAt: Math.floor((authState.expiresAtMs || 0) / 1000),
  });
}

async function saveAudeeAuthStateToEnv(authState) {
  const authJson = serializeAudeeAuthJson(authState);
  process.env.AUDEE_AUTH_JSON = authJson;
  process.env.AUDEE_ACCESS_TOKEN = authState.accessToken;
  process.env.AUDEE_REFRESH_TOKEN = authState.refreshToken;
  process.env.AUDEE_CLIENT_ID = authState.clientId;
  process.env.AUDEE_TOKEN_EXPIRES_AT = String(Math.floor((authState.expiresAtMs || 0) / 1000));

  let existingLines = [];
  try {
    existingLines = (await readFile(AUDEE_ENV_FILE, 'utf-8')).split(/\r?\n/);
  } catch {
    existingLines = [];
  }

  const nextValues = {
    AUDEE_AUTH_JSON: authJson,
    AUDEE_ACCESS_TOKEN: authState.accessToken,
    AUDEE_REFRESH_TOKEN: authState.refreshToken,
    AUDEE_CLIENT_ID: authState.clientId,
    AUDEE_TOKEN_EXPIRES_AT: String(Math.floor((authState.expiresAtMs || 0) / 1000)),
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

  await writeFileAtomic(AUDEE_ENV_FILE, `${outputLines.join('\n').replace(/\n+$/, '')}\n`, 'utf-8');
}

function readAudeeAuthStateFromEnv() {
  loadLocalEnv();
  return normalizeAudeeAuthState(process.env.AUDEE_AUTH_JSON) || null;
}

async function refreshAudeeAccessToken(authState) {
  if (!authState?.refreshToken || !authState?.clientId) {
    return authState;
  }

  const response = await fetch(AUDEE_AUTH_TOKEN_URL, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'user-agent': 'Mozilla/5.0',
      origin: AUDEE_ORIGIN,
      referer: AUDEE_ORIGIN,
    },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      client_id: authState.clientId,
      refresh_token: authState.refreshToken,
    }),
  });

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = payload ? JSON.stringify(payload) : response.statusText;
    throw new Error(`Failed to refresh AuDee token: ${response.status} ${message}`);
  }

  const nextState = {
    accessToken: normalizeText(payload?.access_token),
    refreshToken: normalizeText(payload?.refresh_token || authState.refreshToken),
    clientId: normalizeText(authState.clientId),
    expiresAtMs: parseExpiresAt(payload?.expiresAt ?? payload?.expires_at, payload?.expires_in),
  };

  if (!nextState.accessToken) {
    throw new Error('AuDee access_token refresh response was empty.');
  }

  await saveAudeeAuthStateToEnv(nextState);
  audeeAuthStateCache = nextState;
  return nextState;
}

async function getAudeeAuthState() {
  if (!audeeAuthStateCache) {
    audeeAuthStateCache = readAudeeAuthStateFromEnv();
  }

  if (!audeeAuthStateCache?.accessToken) {
    return null;
  }

  if (
    audeeAuthStateCache.refreshToken
    && audeeAuthStateCache.expiresAtMs
    && audeeAuthStateCache.expiresAtMs - Date.now() <= AUDEE_TOKEN_REFRESH_MARGIN_MS
  ) {
    try {
      audeeAuthStateCache = await refreshAudeeAccessToken(audeeAuthStateCache);
    } catch (error) {
      console.warn(error instanceof Error ? error.message : String(error));
      audeeAuthStateCache = {
        ...audeeAuthStateCache,
        accessToken: '',
        refreshToken: '',
        expiresAtMs: 0,
      };
      try {
        await saveAudeeAuthStateToEnv(audeeAuthStateCache);
      } catch {
        // Keep the in-memory fallback even if .env persistence fails.
      }
    }
  }

  return audeeAuthStateCache;
}

export async function getAudeeAccessToken() {
  const state = await getAudeeAuthState();
  return normalizeText(state?.accessToken || '');
}

async function buildAudeeRequestHeaders({ headers = {} } = {}) {
  const cookieHeader = getAudeeCookie();
  const accessToken = await getAudeeAccessToken();
  return {
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0',
    ...(cookieHeader ? { Cookie: cookieHeader } : {}),
    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    ...headers,
  };
}

function runCurlJson(url, { method = 'GET', body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    buildAudeeRequestHeaders({ headers })
      .then((finalHeaders) => {
        const args = ['-s', '-L', '-X', method];
        for (const [key, value] of Object.entries(finalHeaders)) {
          if (value === undefined || value === null || value === '') {
            continue;
          }
          args.push('-H', `${key}: ${value}`);
        }
        if (body !== null) {
          args.push('--data-raw', JSON.stringify(body));
        }
        args.push(url);

        const child = spawn('curl.exe', args, {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });

        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => {
          stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
        });
        child.on('error', reject);
        child.on('exit', (code) => {
          if (code !== 0) {
            reject(new Error(`curl exited with code ${code}${stderr ? ` ${stderr.trim()}` : ''}`));
            return;
          }
          try {
            resolve(JSON.parse(stdout));
          } catch (error) {
            reject(new Error(`Failed to parse AuDee JSON via curl: ${error instanceof Error ? error.message : String(error)}`));
          }
        });
      })
      .catch(reject);
  });
}

function splitCurlHeadersAndBody(rawText) {
  const marker = '\r\n\r\n';
  const lastIndex = rawText.lastIndexOf(marker);
  if (lastIndex === -1) {
    return { headerText: '', bodyText: rawText };
  }
  return {
    headerText: rawText.slice(0, lastIndex),
    bodyText: rawText.slice(lastIndex + marker.length),
  };
}

function parseSetCookieFromHeaderText(headerText) {
  const matches = headerText.match(/^set-cookie:\s*(.+)$/gim);
  if (!matches) {
    return [];
  }
  return parseSetCookieHeader(matches.map((line) => line.replace(/^set-cookie:\s*/i, '')));
}

function runCurlJsonWithHeaders(url, { method = 'GET', body = null, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    buildAudeeRequestHeaders({ headers })
      .then((finalHeaders) => {
        const args = ['-s', '-L', '-D', '-', '-X', method];
        for (const [key, value] of Object.entries(finalHeaders)) {
          if (value === undefined || value === null || value === '') {
            continue;
          }
          args.push('-H', `${key}: ${value}`);
        }
        if (body !== null) {
          args.push('--data-raw', JSON.stringify(body));
        }
        args.push(url);

        const child = spawn('curl.exe', args, {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });

        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (chunk) => {
          stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk) => {
          stderr += chunk.toString();
        });
        child.on('error', reject);
        child.on('exit', (code) => {
          if (code !== 0) {
            reject(new Error(`curl exited with code ${code}${stderr ? ` ${stderr.trim()}` : ''}`));
            return;
          }
          const { headerText, bodyText } = splitCurlHeadersAndBody(stdout);
          try {
            resolve({
              payload: JSON.parse(bodyText),
              signedCookies: parseSetCookieFromHeaderText(headerText),
            });
          } catch (error) {
            reject(new Error(`Failed to parse AuDee JSON via curl: ${error instanceof Error ? error.message : String(error)}`));
          }
        });
      })
      .catch(reject);
  });
}

function parseSetCookieHeader(setCookieHeader) {
  const raw = Array.isArray(setCookieHeader)
    ? setCookieHeader.join('\n')
    : String(setCookieHeader || '');
  const matches = raw.match(/CloudFront-(?:Policy|Signature|Key-Pair-Id)=[^;\r\n,]+/g);
  return matches ? [...new Set(matches)] : [];
}

async function fetchAudeeJsonAbsoluteWithResponse(url, { method = 'GET', body = null, headers = {} } = {}) {
  let response;
  try {
    const requestHeaders = await buildAudeeRequestHeaders({ headers });
    response = await fetch(url, {
      method,
      headers: requestHeaders,
      ...(body !== null ? { body: JSON.stringify(body) } : {}),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      return runCurlJsonWithHeaders(url, { method, body, headers });
    }
    throw error;
  }

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    if (
      response.status === 408
      && /ログイン期限が切れました/.test(bodyText)
      && !headers['x-audee-refresh-retried']
    ) {
      await refreshAudeeAccessToken(await getAudeeAuthState());
      return fetchAudeeJsonAbsoluteWithResponse(url, {
        method,
        body,
        headers: {
          ...headers,
          'x-audee-refresh-retried': '1',
        },
      });
    }
    throw new Error(`AuDee request failed: ${response.status}${bodyText ? ` ${bodyText.slice(0, 220)}` : ''}`);
  }

  const payload = await response.json();
  const signedCookies = typeof response.headers.getSetCookie === 'function'
    ? parseSetCookieHeader(response.headers.getSetCookie())
    : parseSetCookieHeader(response.headers.get('set-cookie'));
  return { payload, signedCookies };
}

export async function fetchAudeeJsonAbsolute(url, { method = 'GET', body = null, headers = {} } = {}) {
  const { payload } = await fetchAudeeJsonAbsoluteWithResponse(url, { method, body, headers });
  return payload;
}

export async function fetchAudeePortalSettings() {
  if (!portalSettingsPromise) {
    portalSettingsPromise = fetchAudeePublicJson(AUDEE_SETTINGS_URL).then((payload) => ({
      platformId: normalizeText(payload?.platform_id),
      fanclubSiteId: normalizeText(payload?.fanclub_site_id),
      fanclubGroupId: normalizeText(payload?.fanclub_group_id),
      apiBaseUrl: normalizeText(payload?.api_base_url),
    }));
  }
  return portalSettingsPromise;
}

async function fetchAudeePublicJson(url, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(`AuDee public list HTTP ${response.status}`);
  return response.json();
}

export function buildAudeeApiHeaders(settings, siteId, refererUrl = `${AUDEE_ORIGIN}/portal/sites`) {
  return {
    Origin: AUDEE_ORIGIN,
    Referer: refererUrl,
    fc_use_device: 'null',
    fc_site_id: String(siteId || settings?.fanclubSiteId || '').trim(),
  };
}

export async function fetchAudeeJson(apiPath, { siteId, refererUrl, method = 'GET', body = null, headers = {} } = {}) {
  const settings = await fetchAudeePortalSettings();
  const apiBaseUrl = normalizeText(settings?.apiBaseUrl);
  if (!apiBaseUrl) {
    throw new Error('AuDee API base URL not found.');
  }

  return fetchAudeeJsonAbsolute(`${apiBaseUrl}${apiPath}`, {
    method,
    body,
    headers: {
      ...buildAudeeApiHeaders(settings, siteId, refererUrl),
      ...headers,
    },
  });
}

export async function fetchAudeeVideoPageDetail(contentCode, siteId, refererUrl) {
  const payload = await fetchAudeeJson(`/video_pages/${encodeURIComponent(contentCode)}`, {
    siteId,
    refererUrl,
  });
  return payload?.data?.video_page || payload?.data?.videoPage || null;
}

export async function fetchAudeeSiteVideoPages(siteId, { page = 1, perPage = 100, refererUrl } = {}) {
  // Public metadata uses the same v2 endpoint as the logged-out program page.
  // Do not attach expired playback credentials to this public listing.
  const settings = await fetchAudeePortalSettings();
  const payload = await fetchAudeePublicJson(`${settings.apiBaseUrl}/v2/fanclub_sites/${encodeURIComponent(siteId)}/video_pages?sort=-display_date&vod_type=0&per_page=${encodeURIComponent(perPage)}&page=${encodeURIComponent(page)}`, buildAudeeApiHeaders(settings, siteId, refererUrl));
  const container = payload?.data?.video_pages;
  if (!Array.isArray(container?.list) || !Number.isFinite(Number(container?.total))) throw new Error('AuDee public list schema changed');
  return {
    list: Array.isArray(container?.list) ? container.list : [],
    total: Number(container?.total || 0),
    currentPage: Number(container?.current_page || container?.currentPage || page),
    perPage: Number(container?.per_page || container?.perPage || perPage),
  };
}

export async function fetchAudeeAudienceToken(contentCode, siteId, refererUrl) {
  const payload = await fetchAudeeJson(`/video_pages/${encodeURIComponent(contentCode)}/audience_token`, {
    siteId,
    refererUrl,
  });
  return normalizeText(
    payload?.data?.audience?.access_token
    || payload?.data?.audience?.accessToken
    || payload?.data?.audience_token
    || payload?.data?.audienceToken
    || payload?.audience_token
    || '',
  );
}

export async function fetchAudeeContentAccess(contentCode, siteId, refererUrl) {
  const settings = await fetchAudeePortalSettings();
  const apiBaseUrl = normalizeText(settings?.apiBaseUrl);
  if (!apiBaseUrl) {
    throw new Error('AuDee API base URL not found.');
  }
  const { payload, signedCookies } = await fetchAudeeJsonAbsoluteWithResponse(
    `${apiBaseUrl}/video_pages/${encodeURIComponent(contentCode)}/content_access`,
    {
      headers: buildAudeeApiHeaders(settings, siteId, refererUrl),
    },
  );
  return {
    resource: normalizeText(payload?.data?.resource || payload?.resource || ''),
    signedCookies,
  };
}

export function getAudeeProgramFolderName(program) {
  const title = sanitizeFilename(program.title || program.slug || 'AuDee', 'AuDee');
  const slug = sanitizeFilename(program.slug || String(program.siteId || 'unknown'), 'unknown');
  return `${title} [${slug}]`;
}

export function getAudeeProgramMetadataPath(slug) {
  return path.join(process.cwd(), 'data', 'audee', 'programs', `${slug}.json`);
}
