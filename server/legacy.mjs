import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { idFor } from './common.mjs';
import { createFavoriteRelations } from './favorite-relations.mjs';
export const LEGACY_KEYS = ['radio_calendar_program_favorites_v1', 'radio_calendar_performer_favorites_v1', 'radio_calendar_manual_performers_v1', 'radio_calendar_hidden_performers_v1', 'radio_calendar_view_state_v1', 'anime_calendar_favorites', 'anime_calendar_person_favorites', 'anime_calendar_studio_favorites', 'anime_calendar_ui_state', 'anime_calendar_view', 'anime_calendar_theme', 'anime_calendar_lang', 'imas_favorites', 'imas_memo', 'imas_ui_state', 'imas_theme', 'imas_lang', 'imas_favorites_type_filter', 'imas_favorites_view'];
const groups = { radio_calendar_program_favorites_v1: '라디오 프로그램', radio_calendar_performer_favorites_v1: '라디오 인물', anime_calendar_favorites: '애니 작품', anime_calendar_person_favorites: '애니 인물', anime_calendar_studio_favorites: '애니 제작사', imas_favorites: '아이마스 일정' };
const list = value => Array.isArray(value) ? [...new Set(value.filter(x => typeof x === 'string'))] : [];
const fail = message => Object.assign(new Error(message), { status: 400 });
export function createLegacy(user, index, config, records) {
  const relations = createFavoriteRelations(index, user);
  function decode(snapshot) {
    if (!snapshot || snapshot.format !== 'otaku-legacy' || !snapshot.values || Array.isArray(snapshot.values) || typeof snapshot.values !== 'object' || !/^https?:\/\/(?:localhost|127\.0\.0\.1):\d+$/.test(snapshot.origin || '')) throw fail('기존 화면에서 내보낸 파일을 선택해 주세요.');
    const values = {};
    for (const [key, value] of Object.entries(snapshot.values)) if (LEGACY_KEYS.includes(key)) { try { values[key] = typeof value === 'string' ? JSON.parse(value) : value; } catch { values[key] = value; } }
    const personKey = 'anime_calendar_person_favorites';
    if (Array.isArray(values[personKey])) values[personKey] = values[personKey].map(x => typeof x === 'number' && Number.isSafeInteger(x) && x > 0 ? String(x) : x);
    for (const key of Object.keys(groups)) if (values[key] !== undefined && (!Array.isArray(values[key]) || values[key].some(x => typeof x !== 'string') || values[key].length > 10000)) throw fail('관심 설정은 문자열 목록이어야 하며 종류별 10,000개까지 가져올 수 있습니다.');
    return values;
  }
  function report(values) {
    const programs = index.prepare('SELECT id,source,detail FROM programs').all().map(r => ({ ...r, data: JSON.parse(r.detail) }));
    const events = index.prepare("SELECT id,date,end_date,summary FROM events WHERE source='imas'").all().map(r => ({ ...r, data: JSON.parse(r.summary) }));
    const items = [];
    for (const [key, group] of Object.entries(groups)) for (const originalKey of list(values[key])) {
      let matches = [], label = originalKey;
      const reference = /performer_favorites|person_favorites|studio_favorites/.test(key);
      if (key === 'radio_calendar_program_favorites_v1') matches = programs.filter(r => originalKey === `${r.source}:${r.data.slug}` || originalKey === r.data.slug).map(r => ({ id: r.id, title: r.data.title }));
      if (key === 'anime_calendar_favorites') { const row = index.prepare('SELECT id,title FROM works WHERE id=?').get(idFor('anime', 'work', originalKey)); if (row) matches = [row]; }
      if (key === 'imas_favorites') {
        const [type, title, start, end, ...link] = originalKey.split('|'); label = title || originalKey;
        matches = events.filter(r => {
          const e = r.data;
          if (type === 'birthday') return e.kind === 'birthday' && title === `생일 ${e.title.replace(/ 생일$/, '')}` && start?.slice(5) === r.date && end === start && link.join('|') === '';
          return e.kind !== 'birthday' && title === e.title && start === r.date && (!r.end_date || end === r.end_date) && link.join('|') === (e.url || '');
        }).map(r => ({ id: r.id, title: r.data.title }));
      }
      const match = matches.length === 1 ? matches[0] : null;
      if (key === 'anime_calendar_person_favorites') {
        const person = relations.person(originalKey);
        if (person) { items.push({ key, group, originalKey, label: person.name, id: null, personId: person.id, state: 'reference', reason: `캐스트·스태프 관련 작품 ${person.anime.length}개에 관심 필터 연결` }); continue; }
      }
      if (key === 'anime_calendar_studio_favorites') {
        const works = relations.studio(originalKey);
        if (works.length) { items.push({ key, group, originalKey, label: originalKey, id: null, state: 'reference', reason: `제작사 관련 작품 ${works.length}개에 관심 필터 연결` }); continue; }
      }
      if (key === 'radio_calendar_performer_favorites_v1') {
        const related = programs.filter(r => (r.data.people || []).some(p => String(p.id) === originalKey));
        const labels = [...new Set(related.flatMap(r => r.data.people.filter(p => String(p.id) === originalKey).map(p => p.name)))];
        if (labels.length === 1) { items.push({ key, group, originalKey, label: labels[0], id: null, state: 'reference', reason: `진행 라디오 ${related.length}개에 관심 필터 연결` }); continue; }
      }
      items.push({ key, group, originalKey, label: match?.title || label, id: match?.id || null, state: match ? 'linked' : reference ? 'reference' : 'unmatched', reason: match ? '통합 항목에 연결' : reference ? '원본 관심 보관 · 공통 인물/제작사 연결 대기' : matches.length > 1 ? '같은 조건의 후보가 여러 개' : '현재 자료에 대응 항목 없음' });
    }
    const ids = new Set(items.filter(x => x.id).map(x => x.id));
    return { items, linked: ids.size, newCount: [...ids].filter(id => !user.prepare('SELECT 1 FROM favorites WHERE id=?').get(id)).length, unmatched: items.filter(x => x.state === 'unmatched').length, referenceCount: items.filter(x => x.state === 'reference').length, memoCount: Object.keys(values.imas_memo || {}).length, preservedKeys: Object.keys(values).length };
  }
  function mergedValues(input) {
    const values = decode(input.data), saved = user.prepare('SELECT value FROM settings WHERE key=?').get(`legacy:${input.data.origin}`), existing = saved ? JSON.parse(saved.value) : {};
    const merged = { ...existing, ...values };
    if (input.conflict !== 'replace') for (const [key, old] of Object.entries(existing)) {
      if (groups[key] && Array.isArray(old)) merged[key] = [...new Set([...list(old), ...list(values[key])])];
      else if (old && typeof old === 'object' && !Array.isArray(old) && values[key] && typeof values[key] === 'object' && !Array.isArray(values[key])) merged[key] = { ...values[key], ...old };
      else merged[key] = old;
    }
    return merged;
  }
  const preview = input => ({ origin: input.data?.origin, ...report(mergedValues(input)) });
  async function importLegacy(input) {
    mergedValues(input); await records.backup(true);
    // Re-read after the asynchronous backup so concurrent imports are merged.
    const merged = mergedValues(input), result = report(merged);
    let imported = 0;
    user.exec('BEGIN IMMEDIATE');
    try {
      user.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(`legacy:${input.data.origin}`, JSON.stringify(merged));
      for (const id of new Set(result.items.filter(x => x.id).map(x => x.id))) {
        const row = index.prepare('SELECT summary FROM programs WHERE id=? UNION ALL SELECT summary FROM works WHERE id=? UNION ALL SELECT summary FROM events WHERE id=? LIMIT 1').get(id, id, id);
        if (row) imported += Number(user.prepare('INSERT OR IGNORE INTO favorites VALUES (?, ?, ?)').run(id, row.summary, new Date().toISOString()).changes);
      }
      user.exec('COMMIT');
    } catch (error) { user.exec('ROLLBACK'); throw error; }
    return { ...result, imported };
  }
  async function radioInput() {
    let data; try { data = JSON.parse(await readFile(path.join(config.radioPath, 'data/private/viewer_user_data.json'), 'utf8')); } catch { throw Object.assign(new Error('라디오 서버에 저장된 사용자 설정을 찾지 못했습니다. 기존 Chrome에서 내보내 주세요.'), { status: 404 }); }
    return { data: { format: 'otaku-legacy', origin: `http://127.0.0.1:${config.radioPort || 4173}`, values: { radio_calendar_program_favorites_v1: data.programFavorites || [], radio_calendar_performer_favorites_v1: data.performerFavorites || [], radio_calendar_manual_performers_v1: data.manualPerformers || {}, radio_calendar_hidden_performers_v1: data.hiddenPerformers || {} } } };
  }
  const snapshots = () => user.prepare("SELECT key,value FROM settings WHERE key LIKE 'legacy:%'").all().map(r => { const values = JSON.parse(r.value); return { origin: r.key.slice(7), values, report: report(values) }; });
  return { importLegacy, preview, radio: async () => importLegacy(await radioInput()), radioPreview: async () => preview(await radioInput()), snapshots };
}
