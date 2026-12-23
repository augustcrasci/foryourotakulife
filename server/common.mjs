import { createHash } from 'node:crypto';

export const DAY_KEYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
export const SOURCES = { 'onsen-tickets': '온센 티켓·응모', onsen: '音泉', qlover: 'QloveR', culuchera: 'Culuchera', youtube: 'YouTube', radiko: 'Radiko', audee: 'AuDee', anime: '애니메이션', imas: '아이마스', imasdb: 'imas-db 방송표' };
export const idFor = (source, kind, key) => `${source}:${kind}:${createHash('sha256').update(String(key)).digest('hex').slice(0, 32)}`;
export const safeUrl = (value) => { try { const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : null; } catch { return null; } };
export const cleanText = (value, max = 1000) => String(value ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const names = (values) => Array.isArray(values) ? values.map(v => cleanText(typeof v === 'string' ? v : v.name, 100)).filter(Boolean).slice(0, 30) : [];
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
export function validDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !isNaN(d) && d.toISOString().slice(0, 10) === value;
}
export function addDays(date, count) { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + count); return d.toISOString().slice(0, 10); }
export function monday(date) { return addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7)); }
// A year is mandatory. Never infer an episode's year from a 9/7 display label.
export function parseSourceDate(raw) {
  if (!raw) return null;
  const value = String(raw).trim().replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
  const m = value.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})(?:日)?(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!m) return null;
  const broadcastDate = `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  if (!validDate(broadcastDate)) return null;
  if (m[4] === undefined) return { date: broadcastDate, broadcastDate, time: null, precision: 'date', raw: cleanText(value) };
  const hour = Number(m[4]), minute = Number(m[5]);
  if (hour > 28 || minute > 59 || Number(m[6] || 0) > 59) return { date: broadcastDate, broadcastDate, time: null, precision: 'unknown', raw: cleanText(value) };
  const hasZone = /(?:Z|[+-]\d{2}:?\d{2})$/.test(value);
  if (hasZone && hour < 24 && !isNaN(Date.parse(value))) {
    const local = new Date(Date.parse(value) + 9 * 3600_000).toISOString();
    return { date: local.slice(0, 10), broadcastDate, time: local.slice(11, 16), precision: 'exact', raw: cleanText(value) };
  }
  return { date: addDays(broadcastDate, Math.floor(hour / 24)), broadcastDate, time: `${String(hour % 24).padStart(2, '0')}:${m[5]}`, precision: 'exact', raw: cleanText(value) };
}
export const json = (value) => JSON.stringify(value);
export function brandMatches(raw, selected) {
  const aliases = { 'シンデレラ': '신데렐라 걸즈', 'シャニ': '샤이니 컬러즈', '学園': '학원마스', 'ミリオン': '밀리언 라이브', '765PRO': '765AS', 'その他': '기타', 'ゼノグラシア': '제노그라시아', '961プロ': '961프로', 'ヴイアラ': '브이아라' };
  const parts = String(raw || '').split(/[,、]/).map(x => x.trim()).filter(Boolean).map(x => aliases[x] || x);
  return selected === '합동/전체' ? parts.length > 1 : parts.includes(selected);
}
