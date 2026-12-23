import { readFileSync, existsSync, mkdirSync, writeFileSync, renameSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './config.mjs';

const fields = ['MAL_CLIENT_ID', 'ONSEN_COOKIE', 'QLOVER_COOKIE', 'AUDEE_COOKIE', 'YTDLP_PATH', 'PYTHON_PATH'];
const error = message => Object.assign(new Error(message), { status: 400 });
function envFile(file) {
  try { return Object.fromEntries(readFileSync(file, 'utf8').replace(/^\uFEFF/, '').split(/\r?\n/).flatMap(line => { const m = line.match(/^([A-Z][A-Z0-9_]+)=(.*)$/); return m && /^(MAL_|ANILIST_|ONSEN_|QLOVER_|AUDEE_|YOUTUBE_|RADIO_DOWNLOAD_)/.test(m[1]) ? [[m[1], m[2].trim().replace(/^['"]|['"]$/g, '')]] : []; })); } catch (e) { if (e.code !== 'ENOENT') throw error('기존 소스 설정 파일을 읽을 수 없습니다.'); return {}; }
}
export function sourceEnvironment(config, source) {
  const original = source === 'anime' ? config.animePath : source === 'imas' ? config.imasPath : config.radioPath;
  const cache = config.collectorRoot ? path.join(config.collectorRoot, ['anime', 'imas'].includes(source) ? source : 'radio') : original;
  const existing = config.publicMode || config.desktopMode ? {} : envFile(path.join(original, '.env'));
  return { ...existing, ...envFile(path.join(cache, '.env')), ...process.env, ...(config.publicMode ? {} : readSettings(config)) };
}
function readSettings(config) {
  try { const value = JSON.parse(readFileSync(path.join(config.dataDir, 'private/source-settings.json'), 'utf8')); return Object.fromEntries(fields.filter(k => typeof value[k] === 'string').map(k => [k, value[k]])); }
  catch (e) { if (e.code !== 'ENOENT') throw error('저장한 수집 설정을 읽을 수 없습니다. 설정 파일을 확인해 주세요.'); return {}; }
}
export function sourceSettingsStatus(config) {
  const local = readSettings(config), anime = sourceEnvironment(config, 'anime'), radio = sourceEnvironment(config, 'onsen');
  const python = config.pythonPath || anime.PYTHON_PATH || path.join(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  return { fields: Object.fromEntries(fields.filter(k=>!config.desktopMode||k==='MAL_CLIENT_ID').map(k => [k, { configured: !!(k === 'MAL_CLIENT_ID' ? anime[k] : radio[k]), savedHere: !!local[k] }])), pythonReady: existsSync(python), radioCache: config.collectorRoot ? 'collectors/radio/data' : '기존 라디오 data', privateStorage: config.desktopMode?'data/desktop/private/source-settings.json':'data/private/source-settings.json' };
}
export function saveSourceSettings(config, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !fields.includes(k))) throw error('지원하는 수집 설정만 저장할 수 있습니다.');
  if(config.desktopMode && Object.keys(input).some(k=>k!=='MAL_CLIENT_ID'))throw error('이 설치에서는 MyAnimeList Client ID만 설정할 수 있습니다.');
  const next = readSettings(config);
  for (const [key, raw] of Object.entries(input)) {
    if (raw === null) { delete next[key]; continue; }
    if (typeof raw !== 'string' || raw.length > 16000 || /[\r\n\0]/.test(raw)) throw error('수집 설정의 길이와 입력 형식을 확인해 주세요.');
    const value = raw.trim(); if (!value) continue;
    if (key === 'MAL_CLIENT_ID' && !/^[a-zA-Z0-9_-]{8,128}$/.test(value)) throw error('MAL Client ID 형식을 확인해 주세요.');
    if (['YTDLP_PATH','PYTHON_PATH'].includes(key) && !path.isAbsolute(value)) throw error('실행 파일의 절대 경로를 입력해 주세요.');
    next[key] = value;
  }
  const file = path.join(config.dataDir, 'private/source-settings.json'); mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file + '.tmp', JSON.stringify(next, null, 2), { mode: 0o600 }); renameSync(file + '.tmp', file);
  return sourceSettingsStatus(config);
}
