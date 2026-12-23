import {createDesktopDownloads,downloadConfig,priorityNotice} from './desktop-downloads.mjs';
import {refreshPlan,requiredTools} from './refresh-plan.mjs';
import {priorities,selectPriority} from './priority-plan.mjs';
import {radioSources,changeRadioSource} from './radio-sources.mjs';
import {createServiceImport} from './service-import.mjs';
import {checkMal} from './source-check.mjs';
import {archiveFavorites} from './radio-pending.mjs';
import { createPeople } from './people.mjs';
import { pastEvents } from './past-events.mjs';
import { adminAuthorized } from './admin-auth.mjs';
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { Worker } from 'node:worker_threads';
import { ROOT } from './config.mjs';
import { openIndex, openUser } from './database.mjs';
import { createQueries } from './queries.mjs';
import { createRecords } from './records.mjs';
import { createRadioBridge } from './radio-bridge.mjs';
import { createRefresh } from './refresh.mjs';
import { library } from './library.mjs';
import { createFavoriteTransfer } from './favorites-transfer.mjs';
import { createLibraryFiles } from './library-files.mjs';
import { checkSetup, createSetupInstaller } from './setup.mjs';
import {dataQuality} from './data-quality.mjs';
import {favoriteMetadata} from './favorite-metadata.mjs';
import { sourceSettingsStatus, saveSourceSettings } from './source-settings.mjs';
import { createLegacy, LEGACY_KEYS } from './legacy.mjs';
import { createProgramLinks } from './program-links.mjs';
import { createHistory } from './history.mjs';
import { addDays, DAY_KEYS, monday, SOURCES, today, validDate, idFor } from './common.mjs';

const routes = new Set(['/applications','/', '/today', '/radio', '/anime', '/imas', '/imas/past', '/imas/history', '/calendar', '/settings', '/records', '/library', '/interests', '/people']);
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
function integer(value, fallback, max) { if (value === null) return fallback; if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > max) throw fail(`조회 범위는 1~${max}까지 가능합니다.`); return Number(value); }
function dateParam(params, key, fallback) { const date = params.get(key) || fallback; if (!validDate(date)) throw fail('날짜 형식을 확인해 주세요.'); return date; }
async function body(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) throw fail('JSON 요청이 필요합니다.', 415);
  let text = '', bytes = 0;
  const chunks = [];
  for await (const chunk of req) { bytes += chunk.length; if (bytes > 25 * 1024 * 1024) throw fail('요청은 25MB까지 가능합니다.', 413); chunks.push(chunk); }
  text = Buffer.concat(chunks).toString('utf8');
  try { const value = JSON.parse(text); if (!value || Array.isArray(value) || typeof value !== 'object') throw 0; return value; } catch { throw fail('JSON 형식을 확인해 주세요.'); }
}
export function createApp(config, { autoIndex = true } = {}) {
  const publicMode = config.publicMode === true;
  const desktopDownloads=!publicMode&&config.desktopMode&&config.desktopDownloads;
  if (publicMode) autoIndex = false;
  const db = openIndex(config.dataDir), user = openUser(config.dataDir), history = createHistory(config);
  const people = createPeople(db, history);
  const query=createQueries(db,user,{programInfo:history.programInfo,personInfo:people.get,publicMode});
  const favoriteInfo=id=>favoriteMetadata(db,people,id);
  const records = createRecords(user, db, config);
  const account=publicMode?null:createServiceImport(config,favoriteInfo);
  const favoriteTransfer = createFavoriteTransfer(db,user,records,favoriteInfo);
  const libraryFiles = createLibraryFiles(config,db);
  const setupInstaller=createSetupInstaller(config);
  const programLinks = createProgramLinks(user, db, records);
  const legacy = createLegacy(user, db, config, records);
  const indexing = { running: false, source: null }, listeners = new Set();
  let worker, closed = false, pendingAll = false; const pendingSources = new Set();
  const index = (force = false, sources = null) => {
    if (closed || publicMode && !sources?.length) return false;
    if(!sources&&refresh.status().some(j=>['queued','running'].includes(j.state)))return false;
    if (indexing.running) { if (sources) sources.forEach(s => pendingSources.add(s)); else pendingAll = true; return false; }
    indexing.running = true;
    const blockedSources=sources?[]:refresh.status().filter(j=>['failed','cancelled','interrupted'].includes(j.state)).map(j=>j.source);
    worker = new Worker(new URL('./index-worker.mjs', import.meta.url), { workerData: { config, force, sources,blockedSources } });
    worker.on('message', m => { if (m.source) indexing.source = m.source; });
    worker.on('error', e => { console.error('색인 작업 실패:', e.message); });
    worker.on('exit', () => { indexing.running = false; indexing.source = null; if (pendingAll || pendingSources.size) { const next = pendingAll ? null : [...pendingSources]; pendingAll = false; pendingSources.clear(); index(true, next); } else { for (const fn of listeners) fn(); listeners.clear(); } });
    return true;
  };
  const radioBridge = desktopDownloads ? createDesktopDownloads(config,async (source,job)=>{
    index(true,[source]);
    if(indexing.running)await new Promise(resolve=>listeners.add(resolve));
    if(db.prepare('SELECT error FROM sources WHERE id=?').get(source)?.error)throw Error('index');
    if(job.status==='done'&&job.contentKey&&!db.prepare("SELECT 1 FROM episodes WHERE source=? AND json_extract(summary,'$.slug')=? AND json_extract(summary,'$.contentKey')=? AND json_extract(summary,'$.downloaded')=1").get(source,job.slug,job.contentKey))throw Error('unverified');
  },{busy:source=>refresh.status().some(job=>job.source===source&&['queued','running'].includes(job.state)),notice:priorityNotice})
    :createRadioBridge(config, () => index(true));
  function priority(){
    if(!radioBridge.available||publicMode)throw fail('개인 라디오 연결이 필요합니다.',403);
    return priorities(db,config);
  }
  const refresh = createRefresh(config, async source => { index(true, [source]); if (indexing.running) await new Promise(resolve => listeners.add(resolve)); const state = db.prepare('SELECT error FROM sources WHERE id=?').get(source); if (state?.error) throw new Error('색인 반영 실패'); });
  const server = http.createServer(async (req, res) => {
    const host = req.headers.host;
    const allowedHosts = [`127.0.0.1:${server.address()?.port}`, `localhost:${server.address()?.port}`];
    const send = (status, value) => { const data = JSON.stringify(value); res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(req.method === 'HEAD' ? undefined : data); };
    try {
      if (!publicMode && !allowedHosts.includes(host)) throw fail('허용되지 않은 호스트입니다.', 403);
      const url = new URL(req.url, `http://${host}`), p = url.searchParams;
      if(config.desktopMode&&!desktopDownloads && url.pathname==='/library'){res.writeHead(302,{Location:'/radio'});res.end();return;}
      if(config.desktopMode && (/^\/api\/(radio\/connect|legacy-radio)(\/|$)/.test(url.pathname)||!desktopDownloads&&/^\/api\/(archive|library)(\/|$)/.test(url.pathname))) throw fail('이 설치에서는 파일 다운로드를 제공하지 않습니다.',403);
      if (['/api/admin/refresh','/api/admin/history'].includes(url.pathname)) {
        if (publicMode && !adminAuthorized(req.headers.authorization, config.adminToken)) throw fail('관리자 인증이 필요합니다.', 401);
        if (!publicMode && req.method === 'POST' && req.headers.origin !== `http://${host}`) throw fail('같은 화면에서 요청해 주세요.', 403);
        if (url.pathname === '/api/admin/history') { if (req.method === 'GET') return send(200, history.status()); if (req.method === 'POST') { const input = await body(req); return send(200, await history.collect(input.kind, input.url)); } throw fail('지원하지 않는 요청입니다.', 405); }
        if (req.method === 'GET') return send(200, { jobs: refresh.status(), indexing: indexing.running, sources: query.status(indexing).sources });
        if (req.method === 'POST') {const input=await body(req);if(desktopDownloads&&input.action!=='cancel'&&radioBridge.busy())throw fail('라디오 다운로드가 끝난 뒤 갱신하세요.',409);return send(202,input.action==='cancel'?refresh.cancel(input.source):refresh.start(input.source));}
        throw fail('지원하지 않는 요청입니다.', 405);
      }
      if (publicMode) {
        if (!['GET', 'HEAD'].includes(req.method)) throw fail('배포용에서는 서버 변경·다운로드·수집을 지원하지 않습니다.', 403);
        const readPaths = new Set(['/api/applications','/api/health','/api/status','/api/favorite-metadata','/api/home','/api/events','/api/radio','/api/program','/api/works','/api/work','/api/history','/api/history/status','/api/history/programs','/api/history/item','/api/people','/api/past-events']);
        if (url.pathname.startsWith('/api/') && !readPaths.has(url.pathname)) throw fail('배포용에서 제공하지 않는 기능입니다.', 403);
        p.delete('favorites');p.delete('missing'); // Browser-owned favorites are applied in the public client.
      }
      if (req.method === 'POST') {
        if (req.headers.origin !== `http://${host}`) throw fail('같은 화면에서 요청해 주세요.', 403);
        if (url.pathname === '/api/radio/connect') { await body(req); if (!radioBridge.available) throw fail('이 설치에서는 개인 라디오 다운로더를 연결하지 않습니다.',403); await radioBridge.ensure(); return send(200,{url:radioBridge.base+'/web/index.html'}); }
        if(url.pathname==='/api/legacy-interest/remove') {const input=await body(req);if(!['anime_calendar_person_favorites','anime_calendar_studio_favorites','radio_calendar_performer_favorites_v1'].includes(input.key)||typeof input.value!=='string'||input.value.length>300)throw fail('기존 관심 항목을 확인해 주세요.');await records.backup();for(const row of user.prepare("SELECT key,value FROM settings WHERE key LIKE 'legacy:%'").all()){const data=JSON.parse(row.value);if(Array.isArray(data[input.key])){data[input.key]=data[input.key].filter(x=>String(x)!==input.value);user.prepare('UPDATE settings SET value=? WHERE key=?').run(JSON.stringify(data),row.key);}}return send(200,{saved:true});}
        if(url.pathname==='/api/setup/welcome'){
          await body(req);
          user.prepare("INSERT OR REPLACE INTO settings VALUES ('welcomeSeen','1')").run();
          return send(200,{saved:true});
        }
        if(url.pathname==='/api/setup/install'){await body(req);return send(202,setupInstaller.start());}
        if(url.pathname==='/api/favorites/restore')return send(200,await favoriteTransfer.restore(await body(req)));
        if(url.pathname==='/api/library/files')return send(200,await libraryFiles.update(await body(req)));
        if(url.pathname==='/api/library/listened') {const input=await body(req);if(typeof input.listened!=='boolean'||!db.prepare('SELECT id FROM episodes WHERE id=?').get(input.id))throw fail('회차와 감상 상태를 확인해 주세요.');await records.backup();user.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run('library:listened:'+input.id,JSON.stringify(input.listened));return send(200,{saved:true});}
        if (url.pathname === '/api/radio-sources')return send(200,changeRadioSource(config,await body(req)));
        if (url.pathname === '/api/service-import') return send(200,await account.run(await body(req)));
        if (url.pathname === '/api/source-settings/check') return send(200,await checkMal(config,await body(req)));
        if (url.pathname === '/api/source-settings') return send(200, saveSourceSettings(config, await body(req)));
        if(url.pathname==='/api/archive/settings'){
          if(!desktopDownloads)throw fail('PC 설치판 전용입니다.',403);
          if(radioBridge.busy())throw fail('다운로드가 끝나면 변경하세요.',409);
          return send(200,downloadConfig(config,await body(req)));
        }
        if(url.pathname==='/api/archive/priority'){
          priority();
          const input=await body(req);
          selectPriority(db,config,input);
          return send(200,{saved:true});
        }
        if(url.pathname==='/api/archive/favorites')return send(200,await archiveFavorites(db,user,radioBridge,await body(req),priority()));
        if (url.pathname === '/api/archive') {
          if(!radioBridge.available)throw fail('이 설치에서는 다운로드를 제공하지 않습니다.',403);
          const input = await body(req), row = db.prepare('SELECT summary FROM episodes WHERE id=?').get(input.id);
          if (!row) throw fail('다운로드할 회차를 찾을 수 없습니다.', 404);
          const episode=JSON.parse(row.summary);
          priority().checkEpisode(episode);
          try { return send(202, await radioBridge.enqueue(episode)); } catch (e) { throw fail(e.message, 502); }
        }
        if (url.pathname === '/api/refresh') {const input=await body(req);
          if(desktopDownloads&&input.action!=='cancel'&&radioBridge.busy())throw fail('라디오 다운로드가 끝난 뒤 갱신하세요.',409);
          return send(202,input.action==='cancel'?refresh.cancel(input.source):refresh.start(input.source,input.only));}
        if (url.pathname === '/api/history/collect') { const input = await body(req); return send(200, await history.collect(input.kind, input.url)); }
        if (url.pathname === '/api/legacy') return send(200, await legacy.importLegacy(await body(req)));
        if (url.pathname === '/api/legacy/preview') { const input = await body(req); return send(200, input.radio ? await legacy.radioPreview() : legacy.preview(input)); }
        if (url.pathname === '/api/legacy-radio') { await body(req); return send(200, await legacy.radio()); }
        if (url.pathname === '/api/records') return send(200, await records.save(await body(req)));
        if (url.pathname === '/api/targets') { await records.backup(); return send(201, records.createTarget(await body(req))); }
        if (url.pathname === '/api/drafts') return send(200, await records.draft(await body(req)));
        if (url.pathname === '/api/links') return send(200, await records.link(await body(req)));
        if (url.pathname === '/api/program-links') return send(200, await programLinks.save(await body(req)));
        if (url.pathname === '/api/import') return send(200, await records.importData(await body(req)));
        if (url.pathname === '/api/records/trash') {
          const input = await body(req); if (!records.get(input.id)) throw fail('기록을 찾을 수 없습니다.', 404);
          await records.backup(); user.prepare('UPDATE records SET deleted_at=? WHERE id=?').run(input.restore ? null : new Date().toISOString(), input.id);
          return send(200, { saved: true });
        }
        if (url.pathname === '/api/reindex') { await body(req); const started = index(true); return send(202, { started, message: started ? '저장 자료를 다시 읽고 있습니다.' : '이미 자료를 확인하고 있습니다.' }); }
        if (url.pathname === '/api/favorites') {
          const input = await body(req);
          if (typeof input.id !== 'string' || input.id.length > 180 || typeof input.favorite !== 'boolean') throw fail('관심 항목을 확인해 주세요.');
          await records.backup();
          if (input.favorite) {
            if (user.prepare('SELECT count(*) AS n FROM favorites').get().n >= 2000 && !user.prepare('SELECT 1 FROM favorites WHERE id=?').get(input.id)) throw fail('관심 항목은 최대 2,000개입니다.');
            const item=favoriteInfo(input.id),row=item?{summary:JSON.stringify(item)}:null;
            if (!row) throw fail('원본 항목을 찾을 수 없습니다.', 404);
            user.prepare('INSERT INTO favorites VALUES (?, ?, ?) ON CONFLICT(id) DO NOTHING').run(input.id, row.summary, new Date().toISOString());
          } else user.prepare('DELETE FROM favorites WHERE id=?').run(input.id);
          return send(200, { id: input.id, favorite: input.favorite });
        }
        if (url.pathname === '/api/settings') {
          const input = await body(req);
          if (config.desktopMode&&!desktopDownloads && input.startPage==='/library' || !routes.has(input.startPage) || input.startPage === '/') throw fail('시작 화면을 확인해 주세요.');
          await records.backup();
          user.prepare("INSERT INTO settings VALUES ('startPage', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(input.startPage);
          return send(200, { startPage: input.startPage });
        }
        throw fail('요청 경로를 찾을 수 없습니다.', 404);
      }
      if (!['GET', 'HEAD'].includes(req.method)) throw fail('지원하지 않는 요청입니다.', 405);
      if(url.pathname==='/api/favorite-metadata'){const ids=(p.get('ids')||'').split(',').filter(Boolean);if(ids.length>50||ids.some(id=>id.length>180))throw fail('관심 정보는 50개씩 확인해 주세요.');return send(200,{items:ids.map(favoriteInfo).filter(Boolean)});}
      if(url.pathname==='/api/setup/requirements'){
        const source=p.get('source')||'all';
        if(desktopDownloads&&['download','download-youtube'].includes(source)){
          const needed=new Set(source==='download'?['ffmpeg']:['ffmpeg','ytDlp']);
          const status=await checkSetup(config,needed);
          const missing=[...needed].filter(tool=>!status[tool]);
          const ids=[source==='download'?'radio':'youtube'];
          return send(200,{missing,ready:missing.length?[]:ids,blocked:missing.length?ids:[]});
        }
        const needs=requiredTools(source);
        const status=needs.size?await checkSetup(config,needs):{};
        return send(200,refreshPlan(source,status));
      }
      if(url.pathname==='/api/setup')return send(200,await checkSetup(config));
      if(url.pathname==='/api/data-quality')return send(200,dataQuality(db,today()));
      if(url.pathname==='/api/setup/install')return send(200,setupInstaller.status());
      if(url.pathname==='/api/favorites/transfer')return send(200,favoriteTransfer.export());
      if(url.pathname==='/api/library/files')return send(200,await libraryFiles.list(p.get('programId')));
      if(url.pathname==='/api/archive/settings')return send(200,downloadConfig(config));
      if(url.pathname==='/api/archive/priority')return send(200,{groups:priority().list()});
      if (url.pathname === '/api/radio-sources')return send(200,radioSources(config));
      if (url.pathname === '/api/source-settings') return send(200, sourceSettingsStatus(config));
      if (url.pathname === '/api/past-events') return send(200, pastEvents(db, history, { before: today(), year: /^\d{4}$/.test(p.get('year')) ? p.get('year') : '', q: (p.get('q') || '').slice(0, 200), page: integer(p.get('page'), 1, 10000), limit: integer(p.get('limit'), 50, 100) }));
      if (url.pathname === '/api/people') { if (p.get('id')) { const value = people.get(p.get('id')); if (!value) throw fail('인물을 찾을 수 없습니다.', 404); return send(200, query.mark([{...value,title:value.name,source:'person'}])[0]); } return send(200, people.list({ q: (p.get('q') || '').slice(0, 200), page: integer(p.get('page'), 1, 10000), limit: integer(p.get('limit'), 50, 100) })); }
      if (url.pathname === '/api/health') return send(200, { app: 'otaku-life-desk', version: '0.1.0', ...(publicMode ? { edition: 'public',instanceId:config.publicInstanceId } : config.desktopMode ? {edition:'desktop',instanceId:config.publicInstanceId} : { workspace: ROOT }) });
      if (url.pathname === '/api/status') { const download = publicMode ? { connected: false, queueLength: 0, running: 0 } : await radioBridge.status(); return send(200, { ...query.status(indexing), edition: publicMode ? 'public' : config.desktopMode ? 'desktop' : 'local', downloads: { connected: download.connected, queueLength: download.queueLength, running: download.running, notice: download.notice }, refreshJobs: publicMode ? [] : refresh.status() }); }
      if (url.pathname === '/api/jobs') return send(200, { downloads: { ...await radioBridge.status(), available: radioBridge.available }, refresh: refresh.status(), ...(radioBridge.ytDlpStatus ? { ytDlp: await radioBridge.ytDlpStatus() } : {}) });
      if (url.pathname === '/api/legacy') return send(200, { snapshots: legacy.snapshots(), keys: LEGACY_KEYS });
      if (url.pathname === '/api/history/status') return send(200, history.status());
      if (url.pathname === '/api/history/programs') {
        const recent = db.prepare("SELECT DISTINCT json_extract(summary,'$.titleId') AS titleId, json_extract(summary,'$.programTitle') AS title FROM events WHERE source='imasdb' AND json_extract(summary,'$.titleId') IS NOT NULL").all();
        const catalog = history.list({ kind: 'programs', limit: 10000 }).items.map(({ titleId, title, categoryId }) => ({ titleId, title, categoryId }));
        return send(200, { items: [...new Map([...recent, ...catalog].map(x => [x.titleId, x])).values()].sort((a, b) => a.title.localeCompare(b.title)) });
      }
      if (url.pathname === '/api/history/item') { const item = history.get(p.get('id')); if (!item) throw fail('보관된 과거 자료를 찾을 수 없습니다.', 404); return send(200, item); }
      if (url.pathname === '/api/settings') return send(200, { firstRun:!user.prepare("SELECT 1 FROM settings WHERE key='welcomeSeen'").get(),startPage: user.prepare("SELECT value FROM settings WHERE key='startPage'").get()?.value || '/today' });
      if (url.pathname === '/api/export') { res.setHeader('Content-Disposition', `attachment; filename="otaku-records-${today()}.json"`); return send(200, records.exportData()); }
      if (url.pathname === '/api/records') {
        if (p.get('id')) { const value = records.get(p.get('id')); if (!value) throw fail('기록을 찾을 수 없습니다.', 404); return send(200, value); }
        return send(200, records.list(Object.fromEntries(p)));
      }
      if (url.pathname === '/api/target') { const value = records.lookup(p.get('id')); if (!value) throw fail('회차·공연을 찾을 수 없습니다.', 404); return send(200, { target: value, records: records.list({ targetId: value.id, limit: 20 }) }); }
      if (url.pathname === '/api/drafts') return send(200, { draft: user.prepare('SELECT payload FROM drafts WHERE id=?').get(p.get('id'))?.payload || null });
      if (url.pathname === '/api/links') return send(200, { items: user.prepare('SELECT * FROM links ORDER BY created_at DESC LIMIT 100').all() });
      if (url.pathname === '/api/program-links') return send(200, { items: programLinks.list(p.get('titleId')) });
      if (url.pathname === '/api/targets') {
        const q = (p.get('q') || '').slice(0, 200), parent = p.get('parentId');
        const rows = parent ? user.prepare('SELECT * FROM targets WHERE parent_id=? ORDER BY event_date DESC LIMIT 100').all(parent) : user.prepare('SELECT * FROM targets WHERE title LIKE ? ORDER BY created_at DESC LIMIT 30').all(`%${q}%`);
        const items = rows.map(r => ({ ...JSON.parse(r.snapshot), id: r.id, eventDate: r.event_date, canonicalId: records.resolve(r.id) }));
        if (!parent && q.length >= 2) { const episodes = db.prepare('SELECT id FROM episodes WHERE title LIKE ? LIMIT 20').all(`%${q}%`); for (const ep of episodes) if (!items.some(x => x.id === ep.id)) items.push(records.lookup(ep.id)); }
        return send(200, { items });
      }
      if (url.pathname === '/api/record-parents') return send(200, { items: user.prepare("SELECT DISTINCT json_extract(snapshot,'$.parentId') AS id, COALESCE(json_extract(snapshot,'$.parentTitle'), json_extract(snapshot,'$.programTitle')) AS title FROM records WHERE deleted_at IS NULL AND json_extract(snapshot,'$.parentId') IS NOT NULL LIMIT 1000").all() });
      if (url.pathname === '/api/applications') return send(200, query.applications());
      if (url.pathname === '/api/home') return send(200, query.home(dateParam(p, 'date', today()), p.get('favorites') === '1'));
      const page = () => integer(p.get('page'), 1, 10000), limit = (n = 50) => integer(p.get('limit'), n, 100);
      if (url.pathname === '/api/history') return send(200, history.list({ kind: p.get('kind') || 'episodes', titleId: p.get('titleId') || '', categoryId: p.get('categoryId') || '', q: p.get('q') || '', page: page(), limit: limit() }));
      if (url.pathname === '/api/works') {
        const where = [], values = [], q = (p.get('q') || '').slice(0, 200);
        if (p.get('year')) { where.push('year=?'); values.push(integer(p.get('year'), 2026, 2200)); }
        if (p.get('quarter')) { where.push('quarter=?'); values.push(p.get('quarter')); }
        if (p.get('view') === 'movies') where.push("media_type='movie'");
        if (p.get('view') === 'finished') where.push("status='finished_airing'");
        if (q) { where.push("search LIKE ? ESCAPE '\\'"); values.push(`%${q.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`); }
        if (p.get('favorites') === '1') { const ids = [...query.favorites(p.get('favoriteType'))]; if (!ids.length) return send(200, { items: [], total: 0, page: page(), limit: limit() }); where.push(`id IN (${ids.map(() => '?').join(',')})`); values.push(...ids); }
        const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
        return send(200, { items: query.mark(db.prepare(`SELECT summary FROM works ${clause} ORDER BY title,id LIMIT ? OFFSET ?`).all(...values, limit(), (page() - 1) * limit()).map(r => JSON.parse(r.summary))), total: db.prepare(`SELECT count(*) AS n FROM works ${clause}`).get(...values).n, page: page(), limit: limit() });
      }
      if (url.pathname === '/api/work') { const row = db.prepare('SELECT detail FROM works WHERE id=?').get(p.get('id')); if (!row) throw fail('작품을 찾을 수 없습니다.', 404); const work=query.mark([JSON.parse(row.detail)])[0];work.studioFavorites=query.mark((work.studios||[]).map(name=>({id:idFor('studio','name',name),source:'studio',title:name})));return send(200, work); }
      if (url.pathname === '/api/library') {
        const result=library(db, { source: p.get('source') || '', q: (p.get('q') || '').slice(0, 200), page: page(), limit: limit(48),view:p.get('view'),programId:p.get('programId')||'' });
        const states=libraryFiles.states(),listened=new Set(user.prepare("SELECT key FROM settings WHERE key LIKE 'library:listened:%' AND value='true'").all().map(x=>x.key.slice('library:listened:'.length)));
        const ids=result.items.map(x=>x.id),reviewCounts=new Map(),listenedCounts=new Map();
        if(ids.length){
          const ph=ids.map(()=>'?').join(',');
          const rows=result.view==='programs'
            ?user.prepare(`SELECT COALESCE(json_extract(snapshot,'$.parentId'),target_id) AS k,count(*) AS n FROM records WHERE deleted_at IS NULL AND (target_id IN (${ph}) OR json_extract(snapshot,'$.parentId') IN (${ph})) GROUP BY k`).all(...ids,...ids)
            :user.prepare(`SELECT target_id AS k,count(*) AS n FROM records WHERE deleted_at IS NULL AND target_id IN (${ph}) GROUP BY target_id`).all(...ids);
          for(const r of rows)reviewCounts.set(r.k,r.n);
          if(result.view==='programs'&&listened.size){
            for(const e of db.prepare(`SELECT id,program_id FROM episodes WHERE program_id IN (${ph})`).all(...ids))if(listened.has(e.id))listenedCounts.set(e.program_id,(listenedCounts.get(e.program_id)||0)+1);
          }
        }
        for(const x of result.items) {x.reviewCount=reviewCounts.get(x.id)||0;if(result.view==='programs'){x.listenedCount=listenedCounts.get(x.id)||0;}else{x.listened=listened.has(x.id);x.fileState=states[x.id]||null;}}
        return send(200,result);
      }
      if (url.pathname === '/api/radio') {
        const source = p.get('source') || 'all', day = p.get('day') || 'all', q = p.get('q') || '';
        if (!['all', ...Object.keys(SOURCES).filter(x => !['anime', 'imas', 'onsen-tickets'].includes(x))].includes(source) || !['all', 'UNKNOWN', ...DAY_KEYS].includes(day) || q.length > 200) throw fail('필터를 확인해 주세요.');
        return send(200, query.radio({ week: monday(dateParam(p, 'week', today())), source, day, q, page: page(), limit: limit(), only: p.get('favorites') === '1', favoriteType:p.get('favoriteType'),missing:p.get('missing') }));
      }
      if (url.pathname === '/api/program') {
        const duration = p.has('minDuration') ? Number(p.get('minDuration')) : undefined;
        if (duration !== undefined && ![-1,0,900,1800].includes(duration)) throw fail('영상 길이 필터를 확인해 주세요.');
        const value = query.detail(p.get('id'), page(), limit(30), duration);
        if (!value) throw fail('프로그램을 찾을 수 없습니다.', 404);
        if (publicMode || !value.items.length) {
          for (const episode of value.items) episode.reviewCount = 0;
        } else if (!user.prepare('SELECT 1 FROM links WHERE undone_at IS NULL LIMIT 1').get()) {
          const epIds = value.items.map(e => e.id);
          const counts = new Map(user.prepare(`SELECT target_id, count(*) AS n FROM records WHERE deleted_at IS NULL AND target_id IN (${epIds.map(() => '?').join(',')}) GROUP BY target_id`).all(...epIds).map(r => [r.target_id, r.n]));
          for (const episode of value.items) episode.reviewCount = counts.get(episode.id) || 0;
        } else {
          for (const episode of value.items) episode.reviewCount = records.list({ targetId: episode.id, limit: 1 }).total;
        }
        if(!radioBridge.available)for(const episode of value.items)episode.downloadable=false;
        else if(desktopDownloads&&!value.program.slug)value.needsDownloadRefresh=true;
        else value.priority=priority().describe(value.program);
        return send(200, value);
      }
      if (url.pathname === '/api/events') {
        const start = dateParam(p, 'start', monday(today())), end = dateParam(p, 'end', addDays(start, 6)), domain = p.get('domain') || 'all';
        if (end < start || end > addDays(start, 41)) throw fail('일정은 한 번에 최대 42일을 조회할 수 있습니다.');
        if (!['all', 'radio', 'anime', 'imas', 'imasdb'].includes(domain)) throw fail('일정 종류를 확인해 주세요.');
        return send(200, query.timeline({ start, end, domain, page: page(), limit: limit(), only: p.get('favorites') === '1', kind: p.get('kind'), brand: p.get('brand'), titleId: p.get('titleId'), previews: p.get('previews') === '1' }));
      }
      if (url.pathname === '/api/favorites') {
        const rows = user.prepare('SELECT snapshot FROM favorites ORDER BY created_at DESC LIMIT ? OFFSET ?').all(limit(), (page() - 1) * limit());
        return send(200, { items: rows.map(x => {const old=JSON.parse(x.snapshot),latest=favoriteInfo(old.id);return {...(latest||old),unresolved:!latest,favorite:true,directFavorite:true};}), total: user.prepare('SELECT count(*) AS n FROM favorites').get().n });
      }
      if (url.pathname.startsWith('/api/')) throw fail('요청 경로를 찾을 수 없습니다.', 404);
      if (url.pathname === '/') { res.writeHead(302, { Location: user.prepare("SELECT value FROM settings WHERE key='startPage'").get()?.value || '/today' }); return res.end(); }
      let file = config.desktopMode ? 'desktop.html' : 'index.html';
      if (!routes.has(url.pathname)) {
        if (!/^\/assets\/[a-zA-Z0-9_/-]+\.(?:js|css|svg)$/.test(url.pathname)) throw fail('페이지를 찾을 수 없습니다.', 404);
        file = url.pathname.slice('/assets/'.length);
      }
      const data = await readFile(path.join(ROOT, 'web', file));
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
      res.writeHead(200, { 'Content-Type': `${types[path.extname(file)]}; charset=utf-8`, 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; img-src 'self' https: http: data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (e) { send(e.status || (e.code === 'ENOENT' ? 404 : 500), { error: e.status ? e.message : e.code === 'ENOENT' ? '페이지를 찾을 수 없습니다.' : '요청을 처리하지 못했습니다. 다시 시도해 주세요.' }); if (!e.status && e.code !== 'ENOENT') console.error(e); }
  });
  const timer = autoIndex ? setInterval(() => index(), 60_000) : null;
  timer?.unref();
  if (autoIndex) index();
  return { server, db, user, index, indexing, waitForIndex: () => !indexing.running ? Promise.resolve() : new Promise(resolve => listeners.add(resolve)), async close() { closed = true;radioBridge.close?.(); account?.stop(); if (timer) clearInterval(timer); if (worker && indexing.running) await worker.terminate(); await new Promise(resolve => server.close(resolve)); db.close(); user.close(); history.close(); } };
}
