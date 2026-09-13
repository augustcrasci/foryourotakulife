import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

export const DAY_ORDER = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];

export const DAY_LABELS = {
  MON: '월',
  TUE: '화',
  WED: '수',
  THU: '목',
  FRI: '금',
  SAT: '토',
  SUN: '일',
  UNKNOWN: '미정',
};

const JP_DAY_MAP = new Map([
  ['月', 'MON'],
  ['火', 'TUE'],
  ['水', 'WED'],
  ['木', 'THU'],
  ['金', 'FRI'],
  ['土', 'SAT'],
  ['日', 'SUN'],
]);

const DAY_NUMBER_MAP = new Map([
  [1, 'MON'],
  [2, 'TUE'],
  [3, 'WED'],
  [4, 'THU'],
  [5, 'FRI'],
  [6, 'SAT'],
  [7, 'SUN'],
]);

let envLoaded = false;

function stripWrappingQuotes(rawValue) {
  let value = String(rawValue || '').trim();
  let previous = null;
  while (value !== previous) {
    previous = value;
    value = value.replace(/^(['"])([\s\S]*)\1$/u, '$2').trim();
  }
  return value;
}

export function loadLocalEnv(envPath = path.join(process.cwd(), '.env')) {
  if (envLoaded) {
    return;
  }
  envLoaded = true;

  let text = '';
  try {
    text = readFileSync(envPath, 'utf8');
  } catch {
    return;
  }

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) {
      continue;
    }

    const splitAt = line.indexOf('=');
    const key = line.slice(0, splitAt).trim().replace(/^\uFEFF/u, '');
    const value = stripWrappingQuotes(line.slice(splitAt + 1));
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

function normalizeOnsenCookieValue(rawValue) {
  const value = stripWrappingQuotes(rawValue);
  if (!value) {
    return null;
  }
  if (value.includes('=')) {
    return value;
  }
  if (/^[0-9a-f]{32}$/i.test(value)) {
    return `_session_id=${value}`;
  }
  return value;
}

export function getOnsenCookie() {
  loadLocalEnv();
  return normalizeOnsenCookieValue(process.env.ONSEN_COOKIE);
}
export function sanitizeFilename(value, fallback = 'untitled') {
  return String(value || '')
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180) || fallback;
}

export function getProgramFolderName(program) {
  const title = sanitizeFilename(program.title || program.slug || 'program', 'program');
  const slug = sanitizeFilename(program.slug || String(program.id || 'unknown'), 'unknown');
  return `${title} [${slug}]`;
}

export function getProgramMetadataPath(slug, baseDir = path.join(process.cwd(), 'data', 'programs')) {
  return path.join(baseDir, `${slug}.json`);
}

export function getProgramPrivateMetadataPath(
  slug,
  baseDir = path.join(process.cwd(), 'data', 'private', 'programs'),
) {
  return path.join(baseDir, `${slug}.json`);
}

export async function fetchHtml(url, cookieHeader = getOnsenCookie()) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    let retryDelay = 1000 * 2 ** attempt;
    try {
      const response = await fetch(url, {
        headers: {
          'user-agent': 'Mozilla/5.0',
          ...(cookieHeader ? { cookie: cookieHeader } : {}),
        },
        signal: AbortSignal.timeout(20000),
      });
      if (response.ok) return await response.text();
      await response.body?.cancel().catch(() => {});
      const error = new Error('Failed to fetch ' + url + ': ' + response.status + ' ' + response.statusText);
      const retryAfter = response.headers.get('retry-after');
      if (retryAfter) {
        const seconds = Number(retryAfter);
        const requestedDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
        if (Number.isFinite(requestedDelay)) retryDelay = Math.max(retryDelay, requestedDelay);
      }
      error.retryable = [429, 502, 503, 504].includes(response.status) && retryDelay <= 60000;
      throw error;
    } catch (error) {
      const retryable = error.retryable ?? ['TypeError', 'TimeoutError', 'AbortError'].includes(error.name);
      if (!retryable || attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelay));
    }
  }
}

export function extractNuxtState(html) {
  const match = html.match(/<script>window\.__NUXT__=(.*?);<\/script>/s);
  if (!match) {
    throw new Error('window.__NUXT__ script not found in HTML.');
  }

  const sandbox = { window: {} };
  vm.runInNewContext(`window.__NUXT__=${match[1]};`, sandbox, { timeout: 5000 });
  const state = sandbox.window.__NUXT__?.state;
  if (!state) {
    throw new Error('window.__NUXT__.state not found.');
  }

  return state;
}

export async function fetchNuxtState(url, cookieHeader = getOnsenCookie()) {
  return extractNuxtState(await fetchHtml(url, cookieHeader));
}

export function parseDeliveryInterval(deliveryInterval, deliveryDayOfWeek = []) {
  const raw = String(deliveryInterval || '').trim();
  const textDays = [...raw.matchAll(/([月火水木金土日])曜日?/g)]
    .map((match) => JP_DAY_MAP.get(match[1]))
    .filter(Boolean);
  const numericDays = (Array.isArray(deliveryDayOfWeek) ? deliveryDayOfWeek : [])
    .map((value) => DAY_NUMBER_MAP.get(Number(value)))
    .filter(Boolean);

  const daysOfWeek = [...new Set([...textDays, ...numericDays])];
  const dayOfWeek = daysOfWeek[0] || 'UNKNOWN';

  let cadence = 'unknown';
  if (!raw) {
    cadence = 'unknown';
  } else if (raw.includes('不定期')) {
    cadence = 'irregular';
  } else if (raw.includes('隔週')) {
    cadence = 'biweekly';
  } else if (raw.includes('毎週')) {
    cadence = 'weekly';
  } else if (raw.includes('月1') || raw.includes('月１') || raw.includes('月一')) {
    cadence = 'monthly';
  }

  return {
    raw,
    cadence,
    dayOfWeek,
    daysOfWeek: daysOfWeek.length ? daysOfWeek : ['UNKNOWN'],
    label: dayOfWeek === 'UNKNOWN' ? raw || '配信日未定' : daysOfWeek.map((day) => `${DAY_LABELS[day]}요일`).join(', '),
  };
}


