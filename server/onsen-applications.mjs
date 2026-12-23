import path from 'node:path';
import { mkdir, readFile, readdir, writeFile, rename } from 'node:fs/promises';
import { fetchNuxtState } from '../collectors/radio/scripts/onsen-utils.mjs';
import { cleanText, safeUrl, idFor, parseSourceDate } from './common.mjs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { ROOT } from './config.mjs';
import { sourceEnvironment } from './source-settings.mjs';

// Only reception/sales lines are parsed: payment and viewing deadlines are different.
export function receptionPeriod(raw) {
  const text = String(raw || '').normalize('NFKC');
  const explicitYears = [...text.matchAll(/(20\d{2})[年/.-]/g)].map(m => Number(m[1]));
  const pattern = /(?:(20\d{2})[年/.-])?(\d{1,2})[月/.-](\d{1,2})日?(?:\s*\([^)]*\))?\s*(?:(\d{1,2})(?::(\d{2})|時(?:(\d{1,2})分)?))?/g;
  const parts = [...text.matchAll(pattern)];
  if (!parts.length || !explicitYears.length) return { startAt: null, deadlineAt: null, date: null, time: null };
  const parsed = parts.map((m, i) => {
    let year = m[1] ? Number(m[1]) : explicitYears[0];
    if (!m[1] && parts.length === 2) {
      const other = parts[1 - i];
      if (other[1]) year += i === 0 && +m[2] > +other[2] ? -1 : i === 1 && +m[2] < +other[2] ? 1 : 0;
    }
    return parseSourceDate(`${year}-${m[2]}-${m[3]}${m[4] ? ` ${m[4]}:${(m[5] || m[6] || '00').padStart(2, '0')}` : ''}`);
  });
  const isRange = /[~～〜]/.test(text);
  const relativeEnd = /開場|開演|各公演|各回/.test(text);
  const end = !relativeEnd && (parts.length === 2 || parts.length === 1 && /まで|締切|〆切/.test(text) && !isRange) ? parsed.at(-1) : null;
  const start = isRange ? parsed[0] : null;
  const stamp = value => value ? `${value.date}${value.time ? `T${value.time}:00+09:00` : ''}` : null;
  return { startAt: stamp(start), deadlineAt: stamp(end), date: end?.date || null, time: end?.time || null };
}

export function programApplications(program, fetchedAt) {
  const slug = program.directory_name, sourceUrl = `https://www.onsen.ag/program/${encodeURIComponent(slug)}#event`;
  const rows = [];
  for (const event of program.events || []) for (const way of event.event_participation_ways || []) {
    if (/^(チケット)?(販売)?価格$/.test(way.title || '')) continue;
    let phase = cleanText(way.title, 250), found = false;
    const lines = String(way.description || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    for (const line of lines) {
      if (/^[◆・]|PREMIUM.*抽選/.test(line) && !/\d{1,2}[月/]/.test(line)) phase = cleanText(line.replace(/^[◆・]\s*/, ''), 250);
      if (/入金|当選|結果確認|視聴|アーカイブ|配信期間/.test(line)) continue;
      if (!/受付期間|応募期間|申込期間|販売期間|購入期間|受付開始|締切|〆切/.test(line) && !/^\d{4}[年/]/.test(line.normalize('NFKC'))) continue;
      const period = receptionPeriod(line);
      rows.push(make(event, way, phase, line, period)); found = true;
    }
    if (!found && (safeUrl(way.link_url) || /抽選|先行|応募|発売|受付/.test(phase))) rows.push(make(event, way, phase, '', receptionPeriod('')));
  }
  function make(event, way, phase, rawPeriod, period) {
    return { id: idFor('onsen-tickets', 'deadline', `${event.id}|${phase}|${rawPeriod}`), source: 'onsen-tickets', kind: 'deadline', applicationType: 'ticket', title: cleanText(event.title, 500), phase, ...period, rawPeriod: cleanText(rawPeriod, 700), url: safeUrl(way.link_url) || sourceUrl, sourceUrl, holdingText: cleanText(event.holding_date_description, 600), performers: (program.performers || []).map(x => cleanText(x.name, 100)), programIds: [idFor('onsen', 'program', program.id)], programTitle: cleanText(program.program_info?.title, 300), updatedAt: fetchedAt, note: /PREMIUM/.test(phase) ? '온센 PREMIUM 조건 확인' : '' };
  }
  return rows;
}

export async function collectOnsenApplications(config, { onProgress = () => {}, checkCancelled = () => {} } = {}) {
  const fetchedAt = new Date().toISOString();
  const sourceEnv = sourceEnvironment(config, 'onsen');
  const python = config.pythonPath || sourceEnv.PYTHON_PATH || path.join(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PLAYWRIGHT_BROWSERS_PATH: config.playwrightBrowsersPath || sourceEnv.PLAYWRIGHT_BROWSERS_PATH || process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(ROOT, 'data/python-browsers') };
  for (const key of Object.keys(env)) if (/OTAKU_ADMIN_TOKEN|COOKIE|TOKEN|SECRET|PASSWORD|MAL_CLIENT|AUTH_JSON/i.test(key)) delete env[key];
  const { stdout } = await promisify(execFile)(python, [path.join(ROOT, 'scripts/collect-onsen-events.py')], { windowsHide: true, timeout: 90000, maxBuffer: 8 * 1024 * 1024, env });
  const data = JSON.parse(stdout);
  if (!Array.isArray(data.future_events) || !Array.isArray(data.current_events)) throw Error('온센 행사 목록 형식 변경');
  const articles = [...data.future_events, ...data.current_events, ...(data.top ? [data.top] : [])];
  const slugs = [...new Set(articles.map(x => x.directory_name).filter(x => /^[\w-]+$/.test(x || '')))];
  const entries = new Map();
  const add = row => { const old = entries.get(row.id); if (old) old.programIds = [...new Set([...old.programIds, ...row.programIds])]; else entries.set(row.id, row); };
  for (const [i, slug] of slugs.entries()) {
    checkCancelled(); onProgress(`온센 행사 ${i + 1}/${slugs.length} 확인 중`);
    const state = await fetchNuxtState(`https://www.onsen.ag/program/${slug}`, null);
    if (!state.program?.program || !Array.isArray(state.program.program.events)) throw Error('온센 프로그램 행사 형식 변경');
    for (const row of programApplications(state.program.program, fetchedAt)) add(row);
  }
  for (const article of articles.filter(x => !x.directory_name && safeUrl(x.link_url) && /(?:^|\.)onsen\.ag$/i.test(new URL(x.link_url).hostname))) add({ id: idFor('onsen-tickets', 'guide', article.id), source: 'onsen-tickets', kind: 'deadline', applicationType: 'info', title: cleanText(article.title, 500), phase: '행사·접수 안내', date: null, time: null, deadlineAt: null, startAt: null, url: safeUrl(article.link_url), sourceUrl: safeUrl(article.link_url), holdingText: cleanText(article.holding_date_description, 600), programIds: [], updatedAt: fetchedAt });
  // Retain explicit application links from existing public program caches, not user credentials.
  const folder = path.join(config.collectorRoot || config.radioPath, ...(config.collectorRoot ? ['radio'] : []), 'data/programs');
  let files = []; try { files = await readdir(folder); } catch {}
  for (const file of files.filter(x => x.endsWith('.json'))) {
    const program = JSON.parse(await readFile(path.join(folder, file), 'utf8'));
    for (const a of program.currentEpisode?.announcements || []) if (/応募|抽選|チケット/.test(a.caption || '') && safeUrl(a.linkUrl)) {
      if ([...entries.values()].some(x => x.url === safeUrl(a.linkUrl))) continue;
      add({ id: idFor('onsen-tickets', 'notice', a.linkUrl), source: 'onsen-tickets', kind: 'deadline', applicationType: /プレゼント|懸賞/.test(a.caption) ? 'giveaway' : 'info', title: cleanText(program.title, 500), phase: cleanText(a.caption, 250), date: null, time: null, startAt: null, deadlineAt: null, url: safeUrl(a.linkUrl), sourceUrl: `https://www.onsen.ag/program/${encodeURIComponent(program.slug)}`, programIds: [idFor('onsen', 'program', program.id)], updatedAt: program.fetchedAt || fetchedAt });
    }
  }
  checkCancelled();
  const out = path.join(config.dataDir, 'applications/onsen.json');
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out + '.tmp', JSON.stringify({ updatedAt: fetchedAt, entries: [...entries.values()] }));
  await rename(out + '.tmp', out);
  return { count: entries.size };
}
