import { api, addDays } from './ui.js';

// A calendar must group the complete result, not just the first API page.
export async function readAllPages(path, signal, request = api) {
  const url = new URL(path, 'http://local');
  url.searchParams.set('limit', '100');
  const read = page => { const p = new URL(url); p.searchParams.set('page', page); return request(p.pathname + p.search, { signal }); };
  const first = await read(1), pages = Math.ceil(first.total / 100);
  if (!Number.isSafeInteger(first.total) || first.total < 0 || pages > 10000) throw new Error('자료 개수를 확인할 수 없습니다. 다시 불러와 주세요.');
  const chunks = [first.items];
  for (let page = 2; page <= pages; page += 4) {
    const batch = await Promise.all(Array.from({ length: Math.min(4, pages - page + 1) }, (_, i) => read(page + i)));
    if (batch.some(x => x.total !== first.total)) throw new Error('자료가 갱신되었습니다. 다시 불러와 주세요.');
    chunks.push(...batch.map(x => x.items));
  }
  const items = chunks.flat();
  if (items.length !== first.total) throw new Error('일부 자료를 불러오지 못했습니다. 다시 불러와 주세요.');
  return items;
}

export const ANIME_DAYS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
export function animeDay(work) { const day = String(work.scheduleText || '').split(/\s+/)[0]; return ANIME_DAYS.includes(day) ? day : 'UNKNOWN'; }
export function animeTime(work) { return String(work.scheduleText || '').match(/\d{2}:\d{2}/)?.[0] || '99:99'; }
export function animeMatches(work, { view = 'board', status = 'currently_airing', year = '', quarter = '', media = '', day = '', only = false }) {
  if (view === 'movies' ? work.mediaType !== 'movie' || work.status !== status : view === 'finished' ? work.status !== 'finished_airing' : work.mediaType === 'movie' || work.status !== status) return false;
  return (!year || String(work.year) === year) && (!quarter || work.quarter === quarter) && (!media || work.mediaType === media) && (!day || animeDay(work) === day) && (!only || work.favorite);
}
export const sunday = date => addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay());
export function calendarRange(anchor, view) {
  const first = anchor.slice(0, 7) + '-01', last = new Date(Date.UTC(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const start = view === 'week' ? sunday(anchor) : sunday(first), end = view === 'week' ? addDays(start, 6) : addDays(sunday(last), 6);
  return { first, last, start, end, previous: view === 'week' ? addDays(start, -7) : addDays(first, -1), next: view === 'week' ? addDays(start, 7) : addDays(last, 1) };
}
export function onCalendarDay(item, day) { return item.date <= day && (item.endDate || item.date) >= day; }
export function isLongSchedule(item) {
  return item.source === 'imas' && !!item.endDate && (Date.parse(item.endDate) - Date.parse(item.eventDate || item.date)) / 86400000 >= 6;
}
export function imasCategory(item) { return ({ birthday: 'birthday', deadline: 'ticket', scheduled: 'broadcast', broadcast: 'broadcast', event: 'live' })[item.kind] || 'goods'; }
export function imasBrand(item) {
  const raw = String(item.brand || '');
  if (/[,、]|합동|전체/.test(raw)) return 'multi';
  if (/765/.test(raw)) return 'as';
  if (/学園|학원/.test(raw)) return 'gk';
  if (/ミリオン|밀리언/.test(raw)) return 'ml';
  if (/シンデレラ|신데렐라/.test(raw)) return 'cg';
  if (/シャニ|샤이니/.test(raw)) return 'sc';
  if (/SideM/i.test(raw)) return 'sm';
  return 'other';
}
