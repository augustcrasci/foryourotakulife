import {createHash} from 'node:crypto';
export const normalizePersonName = value => String(value || '').normalize('NFKC').replace(/[\s\u3000]+/g,'').toLocaleLowerCase();
const stable = value => createHash('sha256').update(value).digest('hex').slice(0,24);

// A namespace cannot contain two IDs in one person. Names alone never override IDs.
export function buildPeopleIndex(entries) {
  const nodes=new Map(),mentions=[];
  for(const entry of entries)for(const person of entry.people || []) {
    const name=String(person.name || '').trim();if(!name)continue;
    const id=person.id ? `${person.namespace}:${person.id}` : `name:${normalizePersonName(name)}`;
    if(!nodes.has(id))nodes.set(id,{id,parent:id,names:new Set(),ids:new Map(person.id?[[person.namespace,new Set([String(person.id)])]]:[])});
    const node=nodes.get(id);for(const alias of [name,...(person.aliases || [])])if(alias)node.names.add(alias);
    mentions.push({node:id,kind:entry.kind,item:entry.item,role:person.role || ''});
  }
  const root=id=>{let n=nodes.get(id);while(n.parent!==n.id)n=nodes.get(n.parent);return n;};
  const names=new Map();for(const node of nodes.values())for(const alias of node.names){const key=normalizePersonName(alias);if(!names.has(key))names.set(key,new Set());names.get(key).add(node.id);}
  const conflicts=new Set();
  for(const [name,candidates] of [...names].sort(([a],[b])=>a.localeCompare(b))) {
    const roots=[...new Map([...candidates].map(id=>[root(id).id,root(id)])).values()].sort((a,b)=>a.id.localeCompare(b.id));
    const ids=new Map();for(const n of roots)for(const[ns,set]of n.ids){if(!ids.has(ns))ids.set(ns,new Set());for(const id of set)ids.get(ns).add(id);}
    if([...ids.values()].some(set=>set.size>1)){conflicts.add(name);continue;}
    const target=roots[0];for(const n of roots.slice(1)){n.parent=target.id;for(const alias of n.names)target.names.add(alias);}target.ids=ids;
  }
  const people=new Map();
  for(const node of nodes.values()){
    const n=root(node.id);if(people.has(n.id))continue;
    const external=[...n.ids].flatMap(([namespace,set])=>[...set].map(id=>({namespace,id}))).sort((a,b)=>a.namespace.localeCompare(b.namespace)||a.id.localeCompare(b.id));
    const anchor=external.find(x=>x.namespace==='mal')||external.find(x=>x.namespace==='imasdb')||external[0];
    const aliases=[...n.names].sort(),name=aliases.find(x=>/[ぁ-んァ-ン一-龯]/.test(x)&&!/[\s\u3000]/.test(x))||aliases.find(x=>/[ぁ-んァ-ン一-龯]/.test(x))||aliases[0];
    people.set(n.id,{id:'person:'+stable(anchor?`${anchor.namespace}:${anchor.id}`:n.id),name,aliases,externalIds:external,nameOnly:!external.length,ambiguous:aliases.some(x=>conflicts.has(normalizePersonName(x))),radio:[],anime:[],programs:[],broadcasts:[],history:[]});
  }
  const seen=new Map();for(const m of mentions){const p=people.get(root(m.node).id),key=`${p.id}|${m.kind}|${m.item.id}`;if(seen.has(key)){const item=seen.get(key);if(m.role&&!item.roles.includes(m.role))item.roles.push(m.role);continue;}const item={...m.item,roles:m.role?[m.role]:[]};p[m.kind].push(item);seen.set(key,item);}
  return [...people.values()].map(p=>({...p,counts:Object.fromEntries(['radio','anime','programs','broadcasts','history'].map(k=>[k,p[k].length]))}));
}

export function createPeople(db,history) {
  let cached=null,stamp='';
  function all(){
    const next=JSON.stringify(db.prepare('PRAGMA data_version').get())+'|'+history.status().pages.map(x=>x.fetched_at).join('|');
    if(cached&&stamp===next)return cached;
    const entries=[];
    const plain=(value,namespace,role='')=>({id:value.id||value.sourceId||null,namespace,name:typeof value==='string'?value:value.name,aliases:value.aliases||[],role});
    for(const r of db.prepare('SELECT detail FROM programs').all()){const p=JSON.parse(r.detail);entries.push({kind:'radio',item:{id:p.id,title:p.title,source:p.source,days:p.days,url:p.url},people:(p.people?.length?p.people:p.performers).map(x=>plain(x,p.source,'진행'))});}
    for(const r of db.prepare('SELECT detail FROM works').all()){const w=JSON.parse(r.detail);entries.push({kind:'anime',item:{id:w.id,title:w.title,source:'anime',year:w.year,url:w.url},people:[...(w.people || []), ...(w.staff || [])].map(x=>String(x.id||'').startsWith('ani-person-')?plain({...x,id:String(x.id).slice('ani-person-'.length)},'anilist',x.character || x.role):plain(x,'mal',x.character || x.role))});}
    const profiles=new Map();for(const kind of ['programs','profile'])for(const p of history.list({kind,limit:10000}).items)profiles.set(p.titleId,{...(profiles.get(p.titleId)||{}),...p});
    for(const p of profiles.values())entries.push({kind:'programs',item:{id:'imasdb-title:'+p.titleId,titleId:p.titleId,title:p.title,url:p.officialUrl||p.sourceUrl},people:(p.personalities||[]).map(x=>plain(x,'imasdb','진행'))});
    for(const r of db.prepare("SELECT summary FROM events WHERE source='imasdb'").all()){
      const b=JSON.parse(r.summary),profile=profiles.get(b.titleId);
      entries.push({kind:'broadcasts',item:{id:b.id,titleId:b.titleId,title:b.programTitle||b.title,date:b.date,time:b.time,episodeTitle:b.episodeTitle,url:profile?.officialUrl||profile?.sourceUrl},people:[...(b.cast?.hosts?.length?b.cast.hosts:profile?.personalities||[]).map(x=>plain(x,'imasdb','진행')),...(b.cast?.episodePeople||[]).map(x=>plain(x,'imasdb','회차 표기'))]});
    }
    const historyEpisodes=history.allDetails?history.allDetails('episodes',10000):history.list({kind:'episodes',limit:10000}).items.map(row=>history.get(row.id)).filter(Boolean);
    for(const h of historyEpisodes){entries.push({kind:'history',item:{id:h.id,titleId:h.titleId,title:h.title,date:h.date,url:h.sourceUrl},people:(h.mentionedPeople||[]).map(x=>plain(x,'imasdb','본문 등장 · 출연/결석 여부는 원문 확인'))});}
    cached=buildPeopleIndex(entries);stamp=next;return cached;
  }
  const summary=p=>({id:p.id,name:p.name,aliases:p.aliases,counts:p.counts,ambiguous:p.ambiguous,nameOnly:p.nameOnly});
  return {list({q='',page=1,limit=50}={}){const key=normalizePersonName(q),items=all().filter(p=>!key||p.aliases.some(n=>normalizePersonName(n).includes(key))).sort((a,b)=>a.name.localeCompare(b.name,'ja'));return{items:items.slice((page-1)*limit,page*limit).map(summary),total:items.length,page,limit};},get:id=>{ const items=all(),direct=items.find(p=>p.id===id); if(direct)return direct; const matches=items.filter(p=>p.externalIds.some(x=>'person:'+stable(`${x.namespace}:${x.id}`)===id)||p.aliases.some(n=>'person:'+stable('name:'+normalizePersonName(n))===id)); return matches.length===1?matches[0]:null; }};
}
