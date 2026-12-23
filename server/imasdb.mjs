import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addDays, today, parseSourceDate, safeUrl, cleanText } from './common.mjs';

const BASE = 'https://bangumi.imas-db.jp';
const entities = value => String(value || '').replace(/&#(x[\da-f]+|\d+);/gi, (_, n) => { const c = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n); return c > 0 && c <= 0x10ffff ? String.fromCodePoint(c) : ''; }).replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
const text = value => cleanText(entities(String(value).replace(/<[^>]*>/g, ' ')), 2000);
const attr = (html, name) => entities(html.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'))?.[1] || '');
const castPeople = html => [...new Map([...html.matchAll(/<span\b([^>]*\bdata-person-id="\d+"[^>]*)>([\s\S]*?)<\/span>/g)].map(m => { const id = attr(m[1], 'data-person-id'); return [id, { id, name: text(m[2]), characterId: attr(m[1], 'data-character-id') || null, credit: attr(m[1], 'title') }]; })).values()];
export function parseTimetable(html, collectedAt = new Date().toISOString()) {
  const entries = [], headings = [...html.matchAll(/<h2\b[^>]*>\s*<a[^>]*href="([^"]*date=(\d{4}-\d{2}-\d{2})[^"]*)"[^>]*>.*?<\/h2>([\s\S]*?)(?=<h2\b|<footer|$)/g)];
  if (!headings.length) throw new Error('방송표 날짜 구조를 확인하지 못했습니다.');
  for (const heading of headings) {
    const broadcastDate = heading[2];
    for (const match of heading[3].matchAll(/<tr\b([^>]*\bdata-onAirKey="\d+"[^>]*)>([\s\S]*?)<\/tr>/g)) {
      const attributes = match[1], row = match[2], originalId = attr(attributes, 'data-onAirKey');
      const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)].map(x => x[1]);
      const titleMatch = row.match(/<a\b[^>]*href="(\/(?:bangumi\/)?title\/(\d+))"[^>]*class="title"[^>]*>([\s\S]*?)<\/a>/);
      if (cells.length !== 3 || !titleMatch) throw new Error('방송표 항목 형식이 변경되었습니다.');
      const rawTime = text(cells[0]), timeMatch = rawTime.match(/(\d{1,2}:\d{2})/), time = parseSourceDate(`${broadcastDate} ${timeMatch?.[1] || ''}`);
      if (!time) continue;
      const exact = !/ごろ|頃/.test(rawTime), endMatch = rawTime.match(/-(\d{1,2}:\d{2})/), end = exact && endMatch ? parseSourceDate(`${broadcastDate} ${endMatch[1]}`) : null;
      const tooltip = attr(attributes, 'title'), title = text(titleMatch[3]), suffix = text(cells[2].slice(cells[2].indexOf('</a>') + 4).replace(/<small\b[\s\S]*?<\/small>/g, ''));
      const links = [...cells[2].matchAll(/href="(https?:[^" ]+)"/g)].map(m => safeUrl(entities(m[1]))).filter(Boolean);
      const notesHtml = [...cells[2].matchAll(/<small\b[^>]*class="notes"[^>]*>([\s\S]*?)<\/small>/g)].map(x => x[1]).join('\n');
      const hostsHtml = [...cells[2].matchAll(/<small\b[^>]*class="additional"[^>]*>([\s\S]*?)<\/small>/g)].map(x => x[1]).join('\n');
      const performers = castPeople(row), cast = { hosts: castPeople(hostsHtml), episodePeople: castPeople(notesHtml), notes: text(notesHtml.replace(/<a\b[^>]*>[\s\S]*?<\/a>/g, '')) };
      const classification = tooltip.match(/【([^】]+)】/)?.[1] || '미분류';
      const episodeNumber = suffix.match(/^#(\d+(?:\.\d+)?)/)?.[1] || null;
      const bonus = /おまけ|アフター|after.?talk/i.test(suffix), rerun = /onAirFlag-repeat|再放送/.test(row), premium = /onAirFlag-pay|有料放送/.test(row);
      entries.push({ id: `imasdb:broadcast:${originalId}`, source: 'imasdb', sourceId: originalId, titleId: titleMatch[2], title, episodeTitle: suffix, episodeNumber, kind: bonus ? 'bonus' : rerun ? 'rerun' : 'scheduled', date: time.date, time: time.time, broadcastDate, precision: time.time ? exact ? 'exact' : 'approximate' : 'date', endAt: end?.time ? `${end.date}T${end.time}:00+09:00` : null, rawTime, platform: text(cells[1]), url: links[0] || `${BASE}/?date=${broadcastDate}#onAir-${originalId}`, sourceUrl: `${BASE}/?date=${broadcastDate}#onAir-${originalId}`, programUrl: `${BASE}/title/${titleMatch[2]}`, links, performers, cast, classification, official: /公式/.test(classification), premium, rerun, updatedAt: collectedAt, note: `imas-db 예정 · ${classification}` });
    }
  }
  const next = html.match(/<a[^>]*href="([^"]+)"[^>]*>次ページ<\/a>/)?.[1];
  return { entries, dates: headings.map(h => h[2]), next: next ? new URL(entities(next).replace(/^\/bangumi\//, '/'), BASE).href : null };
}
export async function collectImasDb(config, { clockDate = today(), onProgress = () => {}, checkCancelled = () => {} } = {}) {
  const root = path.join(config.dataDir, 'imasdb'), cache = path.join(root, 'pages'); await mkdir(cache, { recursive: true });
  const now = new Date().toISOString(), start = addDays(clockDate, -7), end = addDays(clockDate, 30);
  const getPage = async url => {
    const parsed = new URL(url); if (parsed.origin !== BASE || parsed.pathname !== '/') throw new Error('허용된 방송표 경로가 아닙니다.');
    const key = createHash('sha256').update(url).digest('hex'), file = path.join(cache, `${key}.json`);
    let saved; try { saved = JSON.parse(await readFile(file, 'utf8')); } catch {}
    if (saved && Date.now() - saved.savedAt < 3600_000) return parseTimetable(saved.html, now);
    const response = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': 'OtakuLifeDesk/0.1 (personal local calendar; hourly cache)', ...(saved?.etag ? { 'If-None-Match': saved.etag } : {}) } });
    if (response.status === 304 && saved) { await writeFile(file, JSON.stringify({ ...saved, savedAt: Date.now() })); return parseTimetable(saved.html, now); }
    if (!response.ok) throw new Error(`imas-db 응답 ${response.status}`);
    const html = await response.text(); if (html.length > 3_000_000) throw new Error('방송표 응답 크기를 초과했습니다.');
    const parsedPage = parseTimetable(html, now);
    await writeFile(file, JSON.stringify({ savedAt: Date.now(), etag: response.headers.get('etag'), html }));
    await new Promise(r => setTimeout(r, 700));
    return parsedPage;
  };
  const items = new Map(), seen = new Set(); let url = `${BASE}/?date=${start}`, complete = false;
  while (url && !seen.has(url) && seen.size < 24) {
    checkCancelled();
    const date = new URL(url).searchParams.get('date'); if (date && date > end) { complete = true; break; }
    seen.add(url); onProgress(`방송표 ${date || ''} 확인 중`);
    const parsed = await getPage(url);
    for (const item of parsed.entries) if (item.broadcastDate >= start && item.broadcastDate <= end) items.set(item.id, item);
    if (parsed.dates.some(d => d >= end)) { complete = true; break; }
    if (!parsed.next) throw new Error('다음 방송표 경로를 찾을 수 없습니다.');
    url = parsed.next;
  }
  if (!complete) throw new Error('방송표 조회 범위를 끝까지 확인하지 못했습니다. 마지막 정상 자료를 유지합니다.');
  const output = { version: 1, start, end, updatedAt: now, entries: [...items.values()] };
  const file = path.join(root, 'schedule.json'), tmp = `${file}.tmp`; await writeFile(tmp, JSON.stringify(output)); await rename(tmp, file);
  return { count: items.size, start, end, updatedAt: now };
}
