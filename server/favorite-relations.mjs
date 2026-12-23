import { buildPeopleIndex } from './people.mjs';
import {idFor} from './common.mjs';

export function animePerson(value) {
  const raw = String(value ?? '').trim();
  return raw.startsWith('ani-person-') ? { namespace: 'anilist', id: raw.slice(11) } : { namespace: 'mal', id: raw.replace(/^mal-person-/, '') };
}

export function createFavoriteRelations(db, user) {
  let stamp = '', people = [], works = [], studioById = new Map(), studioByName = new Map();
  function refresh() {
    const next = JSON.stringify(db.prepare('PRAGMA data_version').get()) + JSON.stringify(db.prepare('SELECT total_changes() AS n').get());
    if (stamp === next) return;
    works = db.prepare('SELECT detail FROM works').all().map(r => JSON.parse(r.detail));
    studioById = new Map();
    studioByName = new Map();
    for (const w of works) for (const name of w.studios || []) {
      const sid = idFor('studio', 'name', name);
      if (!studioById.has(sid)) studioById.set(sid, []);
      studioById.get(sid).push(w.id);
      if (!studioByName.has(name)) studioByName.set(name, []);
      studioByName.get(name).push(w);
    }
    people = buildPeopleIndex(works.map(w => ({ kind: 'anime', item: { id: w.id, title: w.title }, people: [...(w.people || []), ...(w.staff || [])].map(p => ({ ...p, ...animePerson(p.id), role: p.character || p.role })) })));
    stamp = next;
  }
  function person(raw) {
    refresh(); const key = animePerson(raw);
    return people.find(p => p.externalIds.some(x => x.namespace === key.namespace && x.id === key.id)) || null;
  }
  function categories(direct) {
    const legacyRows = user.prepare("SELECT value FROM settings WHERE key LIKE 'legacy:%'").all();
    const studioIds = [...direct].filter(id => id.startsWith('studio:'));
    if (!studioIds.length && !legacyRows.length) return { direct, person: new Set(), studio: new Set() };
    refresh(); const cast = new Set(), studio = new Set();
    for (const sid of studioIds) for (const workId of studioById.get(sid) || []) studio.add(workId);
    for (const row of legacyRows) {
      const saved = JSON.parse(row.value);
      for (const id of saved.anime_calendar_person_favorites || []) for (const w of person(id)?.anime || []) cast.add(w.id);
      for (const name of new Set(saved.anime_calendar_studio_favorites || [])) for (const w of studioByName.get(name) || []) studio.add(w.id);
      const radioPeople = new Set((saved.radio_calendar_performer_favorites_v1 || []).map(String));
      if (radioPeople.size) for (const row of db.prepare('SELECT id,detail FROM programs').all()) if ((JSON.parse(row.detail).people || []).some(p => radioPeople.has(String(p.id)))) cast.add(row.id);
    }
    return { direct, person: cast, studio };
  }
  const expanded = direct => new Set(Object.values(categories(direct)).flatMap(ids=>[...ids]));
  return { person, categories, expanded, studio: name => { refresh(); return studioByName.get(name) || []; } };
}
