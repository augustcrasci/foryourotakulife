import {idFor} from './common.mjs';
export function favoriteMetadata(db,people,id) {
  if(id.startsWith('studio:')){const names=db.prepare("SELECT DISTINCT value AS name FROM works,json_each(works.detail,'$.studios')").all();const name=names.find(x=>idFor('studio','name',x.name)===id)?.name;if(!name)return null;return {id,source:'studio',title:name,relatedIds:db.prepare("SELECT works.id FROM works,json_each(works.detail,'$.studios') WHERE value=?").all(name).map(x=>x.id)};}
  if(id.startsWith('person:')){const p=people.get(id);return p?{id:p.id,source:'person',title:p.name,name:p.name,aliases:p.aliases,externalIds:p.externalIds}:null;}
  const row=db.prepare('SELECT summary FROM programs WHERE id=? UNION ALL SELECT summary FROM works WHERE id=? UNION ALL SELECT summary FROM events WHERE id=? UNION ALL SELECT summary FROM past_events WHERE id=? LIMIT 1').get(id,id,id,id);
  return row?JSON.parse(row.summary):null;
}
