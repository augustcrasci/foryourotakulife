import { buildPeopleIndex } from './people.mjs';
import {idFor} from './common.mjs';

export function animePerson(value) {
  const raw = String(value ?? '').trim();
  return raw.startsWith('ani-person-') ? { namespace: 'anilist', id: raw.slice(11) } : { namespace: 'mal', id: raw.replace(/^mal-person-/, '') };
}

export function createFavoriteRelations(db, user) {
  let stamp = '', people = [], works = [];
  function refresh() {
    const next = JSON.stringify(db.prepare('PRAGMA data_version').get()) + JSON.stringify(db.prepare('SELECT total_changes() AS n').get());
    if (stamp === next) return;
    works = db.prepare('SELECT detail FROM works').all().map(r => JSON.parse(r.detail));
    people = buildPeopleIndex(works.map(w => ({ kind: 'anime', item: { id: w.id, title: w.title }, people: [...(w.people || []), ...(w.staff || [])].map(p => ({ ...p, ...animePerson(p.id), role: p.character || p.role })) })));
    stamp = next;
  }
  function person(raw) {
    refresh(); const key = animePerson(raw);
    return people.find(p => p.externalIds.some(x => x.namespace === key.namespace && x.id === key.id)) || null;
  }
  function categories(direct) {
    refresh(); const cast = new Set(), studio = new Set();
    for(const w of works)if((w.studios||[]).some(name=>direct.has(idFor('studio','name',name))))studio.add(w.id);
    for (const row of user.prepare("SELECT value FROM settings WHERE key LIKE 'legacy:%'").all()) {
      const saved = JSON.parse(row.value);
      for (const id of saved.anime_calendar_person_favorites || []) for (const w of person(id)?.anime || []) cast.add(w.id);
      const studios = new Set(saved.anime_calendar_studio_favorites || []);
      if (studios.size) for (const w of works) if ((w.studios || []).some(x => studios.has(x))) studio.add(w.id);
      const radioPeople = new Set((saved.radio_calendar_performer_favorites_v1 || []).map(String));
      if (radioPeople.size) for (const row of db.prepare('SELECT id,detail FROM programs').all()) if ((JSON.parse(row.detail).people || []).some(p => radioPeople.has(String(p.id)))) cast.add(row.id);
    }
    return { direct, person: cast, studio };
  }
  const expanded = direct => new Set(Object.values(categories(direct)).flatMap(ids=>[...ids]));
  return { person, categories, expanded, studio: name => { refresh(); return works.filter(w => (w.studios || []).includes(name)); } };
}
