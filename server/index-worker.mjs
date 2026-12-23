import { existsSync } from 'node:fs';
import { publicMetadata } from './public-data.mjs';
import { parentPort, workerData } from 'node:worker_threads';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { openIndex } from './database.mjs';
import { radioRows, animeRows, imasRows } from './adapters.mjs';
import { today } from './common.mjs';
import { retainRadioLibrary } from './radio-cache.mjs';
import {validateCollection} from './data-quality.mjs';

const config = { ...workerData.config };
for (const [key, folder, marker] of [['animePath','anime','anime_schedule.json'],['imasPath','imas','change_summary.json']]) if (config.collectorRoot && existsSync(path.join(config.collectorRoot,folder,'data',marker))) config[key] = path.join(config.collectorRoot,folder);
const db = openIndex(config.dataDir);
const definitions = Object.entries({ onsen: 'radio', qlover: 'qlover', culuchera: 'culuchera', youtube: 'youtube', radiko: 'radiko', audee: 'audee' }).map(([id, f]) => {
  const original = path.join(config.radioPath, `data/${f}_schedule.json`), bundled = config.collectorRoot && path.join(config.collectorRoot, 'radio', `data/${f}_schedule.json`);
  const file = bundled && existsSync(bundled) ? bundled : original;
  const extra = !(config.publicMode || config.desktopMode) && file !== original && existsSync(original) ? [original] : [];
  return { id, files: [file, ...extra], adapt: values => {
    const rows = radioRows(id, values[0]);
    rows.fetchedCount=rows.count;
    return (config.publicMode || config.desktopMode&&!config.desktopDownloads) ? rows : retainRadioLibrary(rows, db.prepare("SELECT * FROM episodes WHERE source=? AND json_extract(summary,'$.downloaded')=1").all(id), values[1] ? radioRows(id, values[1]).episodes : [], db.prepare('SELECT * FROM programs WHERE source=?').all(id));
  } };
});
const compiledAnime = [config.animePath, workerData.config.animePath].map(root => path.join(root, 'data/anime_schedule_compiled.json')).find(existsSync);
definitions.push({ id: 'anime', files: [path.join(config.animePath, 'data/anime_schedule.json'), ...(compiledAnime ? [compiledAnime] : [])], adapt: v => animeRows(v[0], v[1]) });
definitions.push({ id: 'imas', files: ['schedule_data', 'ticket_grouped_data', 'birthday_data', 'change_summary'].map(f => path.join(config.imasPath, `data/${f}.json`)), adapt: v => imasRows(...v) });
definitions.push({ id: 'imasdb', files: [path.join(config.dataDir, 'imasdb/schedule.json')], adapt: values => {
  const data = values[0]; if (!Array.isArray(data.entries)) throw new Error('imas-db 데이터 형식 오류');
  const normalize = value => { try { const u = new URL(value); u.hash = ''; u.pathname = u.pathname.replace(/\/$/, ''); return u.href; } catch { return ''; } };
  const map = new Map(); for (const r of db.prepare('SELECT id,summary FROM programs').all()) { const p = JSON.parse(r.summary); if (p.url) { const key = normalize(p.url); if (!map.has(key)) map.set(key, []); map.get(key).push(p.id); } }
  const events = data.entries.map(item => { const matches = [...new Set((item.links || []).flatMap(link => map.get(normalize(link)) || []))]; const parentId = matches.length === 1 ? matches[0] : null; return { id: item.id, source: 'imasdb', parentId, kind: item.kind, date: item.date, summary: { ...item, parentId, matchingCandidates: matches.length > 1 ? matches : [], programTitle: item.title, title: item.episodeTitle ? `${item.title} ${item.episodeTitle}` : item.title } }; });
  return { programs: [], episodes: [], events, updatedAt: data.updatedAt, count: events.length };
} });
definitions.push({ id: 'onsen-tickets', files: [path.join(config.dataDir, 'applications/onsen.json')], adapt: values => {
  const data = values[0];
  if (!Array.isArray(data.entries)) throw Error('온센 응모 데이터 형식 오류');
  return { programs: [], episodes: [], events: data.entries.map(item => ({ id: item.id, source: 'onsen-tickets', kind: 'deadline', date: item.date, summary: item })), updatedAt: data.updatedAt, count: data.entries.length };
} });
const programInsert = db.prepare('INSERT OR REPLACE INTO programs VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
const episodeInsert = db.prepare('INSERT OR REPLACE INTO episodes VALUES (?, ?, ?, ?, ?, ?)');
const eventInsert = db.prepare('INSERT OR REPLACE INTO events VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
const workInsert = db.prepare('INSERT OR REPLACE INTO works VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
const fingerprint = async files => JSON.stringify(await Promise.all(files.map(async f => { const s = await stat(f); return [s.size, s.mtimeMs]; })));

let programsChanged = false;
try {
  for (const def of definitions) {
    if(workerData.blockedSources?.includes(def.id))continue;
    if (workerData.sources && !workerData.sources.includes(def.id)) continue;
    parentPort.postMessage({ source: def.id });
    let transaction = false;
    try {
      const previous = db.prepare('SELECT fingerprint,count FROM sources WHERE id=?').get(def.id);
      if (!workerData.sources && previous?.fingerprint === 'public-snapshot') {
        const folder=['anime','imas'].includes(def.id)?def.id:'radio',original=workerData.config[folder+'Path'];
        const linked=config.collectorRoot && original && path.resolve(original)!==path.resolve(config.collectorRoot,folder);
        const collected=existsSync(path.join(config.dataDir,`refresh/${def.id}.json`));
        if(!def.files.every(existsSync)||!(linked||collected||workerData.force&&def.id!=='anime'))continue;
      }
      const rawStamp = await fingerprint(def.files), old = db.prepare('SELECT fingerprint FROM sources WHERE id=?').get(def.id);
      let collectedAt = null;
      try { const saved = JSON.parse(await readFile(path.join(config.dataDir, `refresh/${def.id}.json`), 'utf8')); if (Number.isFinite(Date.parse(saved.completedAt))) collectedAt = saved.completedAt; } catch {}
      const stamp = `${rawStamp}|${collectedAt || ''}${def.id === 'imas' ? '|application-fields-v1' : ''}`;
      if (!workerData.force && !(def.id === 'imasdb' && programsChanged) && old?.fingerprint === `v8:${stamp}`) { db.prepare('UPDATE sources SET error=NULL WHERE id=?').run(def.id); continue; }
      const values = [];
      for (const f of def.files) values.push(JSON.parse((await readFile(f, 'utf8')).replace(/^\uFEFF/, '')));
      if (def.id === 'imas' && values[3]?.errors?.length) throw new Error('일부 수집 단계가 실패했습니다.');
      const rows = def.adapt(values);
      if (def.id !== 'onsen-tickets') validateCollection(rows,previous?.count||0);
      if (config.publicMode || config.desktopMode&&(!config.desktopDownloads||!rows.programs.length)) for (const row of [...rows.programs, ...rows.episodes, ...rows.events, ...(rows.works || [])]) { row.summary = publicMetadata(row.summary); if (row.detail) row.detail = publicMetadata(row.detail); }
      if (await fingerprint(def.files) !== rawStamp) throw new Error('자료가 갱신 중입니다. 잠시 후 다시 확인합니다.');
      if (collectedAt) { rows.updatedAt = collectedAt; for (const row of [...rows.programs, ...rows.episodes, ...rows.events, ...(rows.works || [])]) { row.summary.updatedAt = collectedAt; if (row.detail) row.detail.updatedAt = collectedAt; } }
      db.exec('BEGIN IMMEDIATE'); transaction = true;
      if (def.id === 'imas') db.prepare("INSERT OR REPLACE INTO past_events SELECT id,date,end_date,summary FROM events WHERE source='imas' AND kind='event' AND recurrence IS NULL AND COALESCE(end_date,date) < ?").run(today());
      for (const table of ['programs', 'episodes', 'events', 'works']) db.prepare(`DELETE FROM ${table} WHERE source=?`).run(def.id);
      for (const p of rows.programs) programInsert.run(p.id, p.source, p.title, p.search, p.days, p.cadence, JSON.stringify(p.summary), JSON.stringify(p.detail));
      for (const e of rows.episodes) episodeInsert.run(e.id, e.source, e.programId, e.date, e.title, JSON.stringify(e.summary));
      for (const e of rows.events) eventInsert.run(e.id, e.source, e.parentId || null, e.kind, e.date || null, e.endDate || null, e.weekday || null, e.recurrence || null, e.startDate || null, e.endLimit || null, JSON.stringify(e.summary));
      for (const w of rows.works || []) workInsert.run(w.id, w.source, w.title, w.search, w.year, w.quarter, w.status, w.mediaType, JSON.stringify(w.summary), JSON.stringify(w.detail));
      db.prepare('INSERT OR REPLACE INTO sources VALUES (?, ?, ?, ?, ?, NULL)').run(def.id, `v8:${stamp}`, new Date().toISOString(), rows.updatedAt, rows.count);
      db.exec('COMMIT'); transaction = false;
      if (!['anime', 'imas', 'imasdb'].includes(def.id)) programsChanged = true;
    } catch (error) {
      if (transaction) db.exec('ROLLBACK');
      const message = error.message.startsWith('수집 ') ? error.message : error.code === 'ENOENT' ? '저장 파일을 찾을 수 없습니다. 연결 경로를 확인해 주세요.' : error instanceof SyntaxError ? '저장 파일을 읽는 중입니다. 마지막 정상 자료를 유지합니다.' : '자료를 읽지 못했습니다. 마지막 정상 자료를 유지합니다.';
      db.prepare('INSERT INTO sources(id, error) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET error=excluded.error').run(def.id, message);
      parentPort.postMessage({ warning: def.id, message });
    }
  }
  db.exec('PRAGMA optimize');
} finally { db.close(); }
