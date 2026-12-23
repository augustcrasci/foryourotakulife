import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { validDate, today, cleanText } from './common.mjs';

const TABLES = ['favorites', 'settings', 'targets', 'records', 'drafts', 'links', 'program_links'];
const raise = message => { throw Object.assign(new Error(message), { status: 400 }); };
const like = value => `%${String(value).replace(/[\\%_]/g, '\\$&')}%`;
export function createRecords(user, index, config) {
  user.exec(`CREATE TABLE IF NOT EXISTS targets(id TEXT PRIMARY KEY, domain TEXT NOT NULL, parent_id TEXT, title TEXT NOT NULL, event_date TEXT, snapshot TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, target_id TEXT NOT NULL, body TEXT NOT NULL, consumed_on TEXT NOT NULL, tags TEXT NOT NULL, snapshot TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT);
    CREATE INDEX IF NOT EXISTS idx_records_consumed ON records(consumed_on DESC, id);
    CREATE INDEX IF NOT EXISTS idx_records_target ON records(target_id, consumed_on DESC);
    CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY, payload TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS links(id TEXT PRIMARY KEY, from_id TEXT NOT NULL, to_id TEXT NOT NULL, created_at TEXT NOT NULL, undone_at TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_links_active ON links(from_id) WHERE undone_at IS NULL;
    CREATE TABLE IF NOT EXISTS program_links(id TEXT PRIMARY KEY, title_id TEXT NOT NULL, program_id TEXT NOT NULL, created_at TEXT NOT NULL, undone_at TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_program_links_active ON program_links(title_id) WHERE undone_at IS NULL;`);
  let backupDay = null;
  const resolve = id => { const seen = new Set(); let result = id; while (!seen.has(result)) { seen.add(result); const link = user.prepare('SELECT to_id FROM links WHERE from_id=? AND undone_at IS NULL').get(result); if (!link) return result; result = link.to_id; } raise('순환 연결은 만들 수 없습니다.'); };
  const linkedIds = id => { const canonical = resolve(id); return user.prepare('WITH RECURSIVE family(id) AS (SELECT ? UNION SELECT l.from_id FROM links l JOIN family f ON l.to_id=f.id WHERE l.undone_at IS NULL) SELECT id FROM family').all(canonical).map(x => x.id); };
  function lookup(id) {
    const saved = user.prepare('SELECT * FROM targets WHERE id=?').get(id);
    if (saved) return { ...JSON.parse(saved.snapshot), id: saved.id, domain: saved.domain, eventDate: saved.event_date, parentId: saved.parent_id, title: saved.title, canonicalId: resolve(id) };
    const ep = index.prepare('SELECT summary FROM episodes WHERE id=?').get(id);
    if (ep) { const e = JSON.parse(ep.summary); return { ...e, domain: 'radio', parentTitle: e.programTitle, eventDate: e.date, recordType: 'radio_episode' }; }
    const event = index.prepare("SELECT summary,date FROM events WHERE id=? AND source='imas' AND kind='event' UNION ALL SELECT summary,date FROM past_events WHERE id=? LIMIT 1").get(id, id);
    if (event) { const e = JSON.parse(event.summary); return { ...e, domain: 'imas', parentTitle: e.title, eventDate: event.date, recordType: 'event' }; }
    return null;
  }
  function ensureTarget(input) {
    let target = lookup(input.id);
    if (!target) raise('기록을 연결할 회차·공연을 찾을 수 없습니다.');
    user.prepare('INSERT INTO targets VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING').run(target.id, target.domain, target.parentId || null, target.title, target.eventDate || null, JSON.stringify(target), new Date().toISOString());
    return target;
  }
  function createTarget(input) {
    if (!['anime', 'imas', 'radio'].includes(input.domain)) raise('기록 종류를 선택해 주세요.');
    if (typeof input.title !== 'string' || !input.title.trim() || input.title.length > 500) raise('회차 또는 공연 제목을 입력해 주세요.');
    if (input.eventDate && !validDate(input.eventDate)) raise('이벤트 날짜를 확인해 주세요.');
    if (input.time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time)) raise('공연 시간을 확인해 주세요.');
    const id = `manual:${randomUUID()}`, now = new Date().toISOString();
    const target = { id, domain: input.domain, parentId: cleanText(input.parentId, 180) || null, parentTitle: cleanText(input.parentTitle, 400), title: cleanText(input.title, 500), eventDate: input.eventDate || null, time: input.time || null, venue: cleanText(input.venue, 200), edition: cleanText(input.edition, 100), episode: cleanText(input.episode, 80), recordType: input.domain === 'anime' ? 'anime_episode' : input.domain === 'imas' ? 'performance' : 'radio_episode', manual: true };
    user.prepare('INSERT INTO targets VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, target.domain, target.parentId, target.title, target.eventDate, JSON.stringify(target), now);
    return target;
  }
  async function backup(force = false) {
    if (!force && backupDay === today()) return;
    const directory = path.join(config.dataDir, 'backups'); await mkdir(directory, { recursive: true });
    const file = path.join(directory, `user-${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}.json`);
    await writeFile(file, JSON.stringify(exportData()), { encoding: 'utf8', flag: 'wx' }); backupDay = today();
  }
  const exportData = () => ({ format: 'otaku-life-user', version: 2, exportedAt: new Date().toISOString(), tables: Object.fromEntries(TABLES.map(t => [t, user.prepare(`SELECT * FROM ${t}`).all()])) });
  async function save(input) {
    if (typeof input.body !== 'string' || !input.body.trim() || input.body.length > 100000) raise('본문은 1~100,000자로 입력해 주세요.');
    if (!validDate(input.consumedOn)) raise('감상일을 입력해 주세요.');
    if (!Array.isArray(input.tags) || input.tags.length > 20 || input.tags.some(t => typeof t !== 'string' || t.length > 60)) raise('태그는 60자 이내로 최대 20개까지 입력할 수 있습니다.');
    const existing = input.id ? user.prepare('SELECT * FROM records WHERE id=?').get(input.id) : null;
    if (input.id && !existing) raise('수정할 기록을 찾을 수 없습니다.');
    if (existing && existing.updated_at !== input.expectedUpdatedAt) throw Object.assign(new Error('다른 화면에서 수정된 기록입니다. 새로 불러온 뒤 수정해 주세요. 초안은 보존됩니다.'), { status: 409 });
    const target = ensureTarget({ id: existing?.target_id || input.targetId });
    await backup();
    // Recheck after asynchronous backup: another request may have saved meanwhile.
    if (existing && user.prepare('SELECT updated_at FROM records WHERE id=?').get(existing.id)?.updated_at !== input.expectedUpdatedAt) throw Object.assign(new Error('다른 화면에서 수정된 기록입니다. 초안을 보존했습니다. 다시 불러와 주세요.'), { status: 409 });
    const now = new Date(Math.max(Date.now(), existing ? Date.parse(existing.updated_at) + 1 : 0)).toISOString();
    const id = existing?.id || randomUUID();
    user.prepare('INSERT INTO records VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL) ON CONFLICT(id) DO UPDATE SET body=excluded.body, consumed_on=excluded.consumed_on, tags=excluded.tags, updated_at=excluded.updated_at').run(id, target.id, input.body.trim(), input.consumedOn, JSON.stringify([...new Set(input.tags.map(t => t.trim()).filter(Boolean))]), existing?.snapshot || JSON.stringify(target), existing?.created_at || now, now);
    if (typeof input.draftId === 'string') user.prepare('DELETE FROM drafts WHERE id=?').run(input.draftId);
    return get(id);
  }
  function get(id) {
    const row = user.prepare('SELECT * FROM records WHERE id=?').get(id); if (!row) return null;
    return { id: row.id, targetId: row.target_id, body: row.body, consumedOn: row.consumed_on, tags: JSON.parse(row.tags), snapshot: JSON.parse(row.snapshot), target: lookup(resolve(row.target_id)) || JSON.parse(row.snapshot), createdAt: row.created_at, updatedAt: row.updated_at, deletedAt: row.deleted_at, canonicalId: resolve(row.target_id) };
  }
  function list(input) {
    const basis = ['event', 'written'].includes(input.basis) ? input.basis : 'consumed';
    const dateSql = basis === 'event' ? "json_extract(r.snapshot, '$.eventDate')" : basis === 'written' ? "date(r.created_at, '+9 hours')" : 'r.consumed_on';
    const where = [input.trash ? 'r.deleted_at IS NOT NULL' : 'r.deleted_at IS NULL'], params = [];
    if (input.start) { if (!validDate(input.start)) raise('시작 날짜가 올바르지 않습니다.'); where.push(`${dateSql} >= ?`); params.push(input.start); }
    if (input.end) { if (!validDate(input.end)) raise('종료 날짜가 올바르지 않습니다.'); where.push(`${dateSql} <= ?`); params.push(input.end); }
    if (input.targetId) { const ids = linkedIds(input.targetId); if (!ids.length) ids.push(input.targetId); where.push(`r.target_id IN (${ids.map(() => '?').join(',')})`); params.push(...ids); }
    if (input.domain && input.domain !== 'all') { where.push("json_extract(r.snapshot,'$.domain')=?"); params.push(input.domain); }
    if (input.parentId) { where.push("json_extract(r.snapshot,'$.parentId')=?"); params.push(input.parentId); }
    if (input.q) { where.push("(r.body LIKE ? ESCAPE '\\' OR json_extract(r.snapshot,'$.title') LIKE ? ESCAPE '\\' OR json_extract(r.snapshot,'$.parentTitle') LIKE ? ESCAPE '\\')"); params.push(like(input.q), like(input.q), like(input.q)); }
    if (input.tag) { where.push('EXISTS(SELECT 1 FROM json_each(r.tags) WHERE value=?)'); params.push(input.tag); }
    const clause = where.join(' AND '), total = user.prepare(`SELECT count(*) AS n FROM records r WHERE ${clause}`).get(...params).n;
    const page = Math.max(1, Math.min(10000, Number(input.page) || 1)), limit = Math.max(1, Math.min(100, Number(input.limit) || 30));
    if (!Number.isInteger(page) || !Number.isInteger(limit) || (input.start && input.end && input.start > input.end)) raise('조회 기간·페이지를 확인해 주세요.');
    const rows = user.prepare(`SELECT r.id, r.target_id, substr(r.body,1,160) AS preview, r.consumed_on, r.tags, r.snapshot, r.created_at, r.updated_at, ${dateSql} AS group_date FROM records r WHERE ${clause} ORDER BY ${dateSql} DESC, r.id LIMIT ? OFFSET ?`).all(...params, limit, (page - 1) * limit);
    return { items: rows.map(r => ({ id: r.id, targetId: r.target_id, preview: r.preview, consumedOn: r.consumed_on, tags: JSON.parse(r.tags), snapshot: JSON.parse(r.snapshot), createdAt: r.created_at, updatedAt: r.updated_at, groupDate: r.group_date })), total, page, limit, basis };
  }
  async function draft(input) {
    if (typeof input.id !== 'string' || input.id.length > 220 || typeof input.body !== 'string' || input.body.length > 100000) raise('초안 형식을 확인해 주세요.');
    const payload = { body: input.body, consumedOn: input.consumedOn, tagsText: String(input.tagsText || '').slice(0, 1300) };
    user.prepare('INSERT INTO drafts VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload, updated_at=excluded.updated_at').run(input.id, JSON.stringify(payload), new Date().toISOString());
    return { saved: true };
  }
  async function link(input) {
    if (input.undoId) { await backup(true); user.prepare('UPDATE links SET undone_at=? WHERE id=?').run(new Date().toISOString(), input.undoId); return { undone: true }; }
    const from = ensureTarget({ id: input.fromId }), to = ensureTarget({ id: input.toId });
    if (resolve(to.id) === from.id || resolve(from.id) === resolve(to.id)) raise('이미 연결되었거나 순환하는 항목입니다.');
    if (from.domain !== to.domain) raise('같은 종류의 회차·공연끼리 연결해 주세요.');
    if (user.prepare('SELECT 1 FROM links WHERE from_id=? AND undone_at IS NULL').get(from.id)) raise('기존 연결을 먼저 되돌려 주세요.');
    await backup(true); const id = randomUUID(); user.prepare('INSERT INTO links VALUES (?, ?, ?, ?, NULL)').run(id, from.id, to.id, new Date().toISOString());
    return { id, fromId: from.id, toId: to.id };
  }
  async function importData(input) {
    let data = input.data;
    if (data?.format !== 'otaku-life-user' || ![1, 2].includes(data.version) || !data.tables || !['keep', 'replace'].includes(input.conflict)) raise('이 앱에서 내보낸 백업 파일과 충돌 처리 방식을 선택해 주세요.');
    if (data.version === 1) data = { ...data, tables: { ...data.tables, program_links: [] } };
    const columns = Object.fromEntries(TABLES.map(t => [t, user.prepare(`PRAGMA table_info(${t})`).all().map(c => c.name)]));
    for (const table of TABLES) {
      const rows = data.tables[table]; if (!Array.isArray(rows) || rows.length > 100000) raise('백업 데이터의 크기·형식을 확인해 주세요.');
      for (const row of rows) if (!row || Object.keys(row).some(k => !columns[table].includes(k)) || columns[table].some(k => !(k in row)) || Object.values(row).some(v => v !== null && typeof v !== 'string')) raise(`백업 ${table} 형식이 올바르지 않습니다.`);
    }
    const json = (value, validate) => { try { const parsed = JSON.parse(value); if (!validate(parsed)) throw 0; return parsed; } catch { raise('백업에 올바르지 않은 JSON 자료가 있습니다. 기존 데이터는 유지됩니다.'); } };
    const object = value => value && typeof value === 'object' && !Array.isArray(value);
    for (const r of data.tables.records) { if (!validDate(r.consumed_on) || typeof r.body !== 'string' || r.body.length > 100000) raise('기록 날짜·본문이 올바르지 않습니다.'); json(r.snapshot, object); json(r.tags, tags => Array.isArray(tags) && tags.length <= 20 && tags.every(t => typeof t === 'string' && t.length <= 60)); }
    for (const t of data.tables.targets) { if (!['radio', 'anime', 'imas'].includes(t.domain)) raise('기록 종류가 올바르지 않습니다.'); json(t.snapshot, object); }
    for (const f of data.tables.favorites) json(f.snapshot, object);
    for (const d of data.tables.drafts) json(d.payload, v => object(v) && typeof v.body === 'string' && v.body.length <= 100000);
    for (const s of data.tables.settings) if (s.key === 'startPage' && !['/applications', '/today', '/radio', '/anime', '/imas', '/imas/past', '/imas/history', '/calendar', '/records', '/library', '/interests', '/people', '/settings'].includes(s.value)) raise('시작 화면 설정이 올바르지 않습니다.');
    await backup(true); user.exec('BEGIN IMMEDIATE');
    try {
      for (const table of TABLES) { const cols = columns[table]; const statement = user.prepare(`INSERT OR ${input.conflict === 'keep' ? 'IGNORE' : 'REPLACE'} INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`); for (const row of data.tables[table]) statement.run(...cols.map(c => row[c])); }
      for (const row of user.prepare('SELECT id FROM targets').all()) resolve(row.id);
      for (const row of user.prepare('SELECT target_id FROM records').all()) if (!user.prepare('SELECT 1 FROM targets WHERE id=?').get(row.target_id)) raise('연결 대상이 없는 백업 기록입니다.');
      for (const row of user.prepare('SELECT from_id,to_id FROM links').all()) for (const id of [row.from_id, row.to_id]) if (!user.prepare('SELECT 1 FROM targets WHERE id=?').get(id)) raise('연결 대상이 없는 백업 대응표입니다.');
      user.exec('COMMIT');
    } catch (e) { user.exec('ROLLBACK'); throw e; }
    return { imported: true, count: data.tables.records.length };
  }
  return { lookup, ensureTarget, createTarget, save, get, list, draft, link, exportData, importData, backup, resolve, linkedIds };
}
