import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { ROOT } from './config.mjs';
import { sourceEnvironment } from './source-settings.mjs';

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
export function historyUrl(kind, url) {
  const patterns = { programs: /^https:\/\/imas-db\.jp\/bangumi\/title\/(?:category\/\d+)?$/, profile: /^https:\/\/imas-db\.jp\/bangumi\/title\/\d+$/, episodes: /^https:\/\/imas-db\.jp\/bangumi\/title\/\d+\/program$/, catalog: /^https:\/\/imas-db\.jp\/song\/event\/$/, setlist: /^https:\/\/imas-db\.jp\/song\/event\/[A-Za-z0-9_-]+\.html$/ };
  const legacy = typeof url === 'string' ? url.replace(/^https:\/\/bangumi\.imas-db\.jp\//, 'https://imas-db.jp/bangumi/') : url;
  if (typeof url !== 'string' || !patterns[kind]?.test(legacy)) throw fail('imas-db의 프로그램 회차 또는 공연 상세 주소를 확인해 주세요.');
  return url;
}
export function parseHistory(config, input) {
  return new Promise((resolve, reject) => {
    const python = config.pythonPath || sourceEnvironment(config, 'imasdb').PYTHON_PATH || path.join(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };
    for (const key of Object.keys(env)) if (/OTAKU_ADMIN_TOKEN|COOKIE|TOKEN|SECRET|PASSWORD|MAL_CLIENT|AUTH_JSON/i.test(key)) delete env[key];
    const child = spawn(python, [path.join(ROOT, 'scripts/parse-imasdb-history.py')], { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const chunks = [], errors = []; let bytes = 0;
    const timer = setTimeout(() => { child.kill(); reject(fail('과거 자료 해석 시간이 초과되었습니다.', 502)); }, 30000);
    child.on('error', error => { clearTimeout(timer); reject(fail(`과거 자료 해석기를 실행하지 못했습니다: ${error.message}`, 502)); });
    child.stdout.on('data', chunk => { bytes += chunk.length; if (bytes > 15 * 1024 * 1024) child.kill(); else chunks.push(chunk); });
    child.stderr.on('data', chunk => { if (errors.length < 20) errors.push(chunk); });
    child.stdin.on('error', () => {});
    child.on('close', code => { clearTimeout(timer); if (code !== 0) return reject(fail('자료 구조를 해석하지 못했습니다. 이전 자료를 유지합니다. ' + Buffer.concat(errors).toString('utf8').trim().split('\n').at(-1), 502)); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(fail('과거 자료 해석 결과가 올바르지 않습니다.', 502)); } });
    child.stdin.end(JSON.stringify(input));
  });
}
export function createHistory(config, { fetchImpl = fetch } = {}) {
  mkdirSync(config.dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(config.dataDir, 'history.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS pages(url TEXT PRIMARY KEY,kind TEXT,title TEXT,fetched_at TEXT,error TEXT);
    CREATE TABLE IF NOT EXISTS items(id TEXT PRIMARY KEY,kind TEXT,page_url TEXT,title_id TEXT,date TEXT,title TEXT,summary TEXT,detail TEXT);
    CREATE INDEX IF NOT EXISTS history_kind_date ON items(kind,date);
    CREATE INDEX IF NOT EXISTS history_title_id ON items(title_id);`);
  let pending = null;
  function save(parsed) {
    if (!Array.isArray(parsed.items) || (!parsed.items.length && parsed.kind !== 'programs')) throw fail('빈 결과로 기존 자료를 바꾸지 않습니다.');
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      const insert = db.prepare('INSERT INTO items VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET page_url=excluded.page_url,date=excluded.date,title=excluded.title,summary=excluded.summary,detail=excluded.detail');
      for (const item of parsed.items) {
        const detail = { ...item, fetchedAt: now }, { tracks, mentionedPeople, ...summary } = detail;
        insert.run(item.id, item.kind, parsed.url, item.titleId || null, item.date || null, item.title, JSON.stringify(summary), JSON.stringify(detail));
      }
      db.prepare('INSERT INTO pages VALUES(?,?,?,?,NULL) ON CONFLICT(url) DO UPDATE SET title=excluded.title,fetched_at=excluded.fetched_at,error=NULL').run(parsed.url, parsed.kind, parsed.title, now);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return { count: parsed.items.length, fetchedAt: now, cached: false };
  }
  async function ingest(kind, url, html) {
    historyUrl(kind, url);
    const catalog = db.prepare("SELECT detail FROM items WHERE kind='catalog' AND json_extract(detail,'$.sourceUrl')=?").get(url);
    const currentUrl = url.replace(/^https:\/\/imas-db\.jp\/bangumi\//, 'https://bangumi.imas-db.jp/');
    const parsed = await parseHistory(config, { kind, url: currentUrl, html, catalog: catalog ? JSON.parse(catalog.detail) : null });
    return save({ ...parsed, url });
  }
  async function collect(kind, url, { force = false } = {}) {
    historyUrl(kind, url);
    if (pending) throw fail('다른 과거 자료를 확인하고 있습니다. 완료 후 다시 눌러 주세요.', 409);
    const previous = db.prepare('SELECT * FROM pages WHERE url=?').get(url);
    if (!force && previous?.fetched_at && Date.now() - Date.parse(previous.fetched_at) < 24 * 3600000) return { cached: true, fetchedAt: previous.fetched_at, count: db.prepare('SELECT count(*) AS n FROM items WHERE page_url=?').get(url).n };
    pending = url;
    try {
      const currentUrl = url.replace(/^https:\/\/imas-db\.jp\/bangumi\//, 'https://bangumi.imas-db.jp/');
      const response = await fetchImpl(currentUrl, { signal: AbortSignal.timeout(20000), redirect: 'error', headers: { 'User-Agent': 'OtakuLifeDesk/0.1 (personal local calendar)' } });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const reader = response.body.getReader(), chunks = []; let bytes = 0;
      try { while (true) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; if (bytes > 3 * 1024 * 1024) { await reader.cancel(); throw new Error('페이지 크기 제한 3MB 초과'); } chunks.push(value); } } finally { reader.releaseLock(); }
      return await ingest(kind, url, Buffer.concat(chunks).toString('utf8'));
    } catch (error) {
      db.prepare('INSERT INTO pages VALUES(?,?,?,NULL,?) ON CONFLICT(url) DO UPDATE SET error=excluded.error').run(url, kind, '', error.message);
      throw fail(`과거 자료를 가져오지 못했습니다. 저장 자료는 유지됩니다. ${error.message}`, 502);
    } finally { pending = null; }
  }
  function list({ kind = 'episodes', titleId = '', categoryId = '', q = '', page = 1, limit = 50 } = {}) {
    if (!['episodes', 'catalog', 'setlist', 'programs', 'profile'].includes(kind)) throw fail('자료 종류를 확인해 주세요.');
    const filters = ['kind=?'], args = [kind];
    if (titleId) { filters.push('title_id=?'); args.push(titleId); }
    if (categoryId) { filters.push("json_extract(summary,'$.categoryId')=?"); args.push(categoryId); }
    if (q) { filters.push("(title LIKE ? ESCAPE '\\' OR json_extract(summary,'$.notes') LIKE ? ESCAPE '\\' OR json_extract(summary,'$.personalityText') LIKE ? ESCAPE '\\')"); const value = `%${String(q).slice(0, 200).replace(/[\\%_]/g, '\\$&')}%`; args.push(value, value, value); }
    const where = filters.join(' AND ');
    return { items: db.prepare(`SELECT summary FROM items WHERE ${where} ORDER BY COALESCE(date,json_extract(summary,'$.dateCandidates[0]')) DESC,title,id LIMIT ? OFFSET ?`).all(...args, limit, (page - 1) * limit).map(r => JSON.parse(r.summary)), total: db.prepare(`SELECT count(*) AS n FROM items WHERE ${where}`).get(...args).n, page, limit };
  }
  function programInfo(titleId) {
    const items = db.prepare("SELECT kind,summary FROM items WHERE title_id=? AND kind IN ('programs','profile')").all(String(titleId));
    const catalog = items.find(x => x.kind === 'programs'), profile = items.find(x => x.kind === 'profile');
    return items.length ? { ...(catalog ? JSON.parse(catalog.summary) : {}), ...(profile ? JSON.parse(profile.summary) : {}) } : null;
  }
  return { collect, ingest, list, allDetails: (kind, limit = 10000) => db.prepare('SELECT detail FROM items WHERE kind=? LIMIT ?').all(kind, limit).map(r => JSON.parse(r.detail)), programInfo, get: id => { const row = db.prepare('SELECT detail FROM items WHERE id=?').get(id); return row ? JSON.parse(row.detail) : null; }, status: () => ({ pending, pages: db.prepare('SELECT * FROM pages ORDER BY fetched_at DESC').all() }), close: () => db.close() };
}
