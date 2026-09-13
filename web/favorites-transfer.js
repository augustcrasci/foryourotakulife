const sources = new Set(['onsen','qlover','culuchera','youtube','radiko','audee','anime','imas','imasdb','person','studio']);
export function favoriteSnapshot(item) {
  if (!item || typeof item !== 'object' || typeof item.id !== 'string' || item.id.length > 180 || !/^[a-z]+:[\w:.-]+$/.test(item.id)) throw Error('관심 항목의 ID 형식을 확인해 주세요.');
  const source = item.source || item.id.split(':')[0];
  if (!sources.has(source)) throw Error('지원하지 않는 관심 종류가 있습니다.');
  const result = { id:item.id, source, title:String(item.title || item.name || item.id).slice(0,500) };
  for (const key of ['kind','date','endDate','brand','year','quarter','mediaType','scheduleText','parentId','name']) if (['string','number'].includes(typeof item[key])) result[key]=String(item[key]).slice(0,500);
  for (const key of ['performers','aliases','days']) if (Array.isArray(item[key])) result[key]=item[key].filter(x=>typeof x==='string').slice(0,50).map(x=>x.slice(0,200));
  if (Array.isArray(item.externalIds)) result.externalIds=item.externalIds.slice(0,20).filter(x=>x && typeof x.namespace==='string' && typeof x.id==='string').map(x=>({namespace:x.namespace.slice(0,30),id:x.id.slice(0,100)}));
  if (Number.isInteger(item.episodeCount)) result.episodeCount=item.episodeCount;
  try { const u=new URL(item.url); if (['http:','https:'].includes(u.protocol) && !u.username && !u.password && ![...u.searchParams.keys()].some(k=>/token|secret|auth|cookie|signature/i.test(k))) result.url=u.href; } catch {}
  return result;
}
export function readFavoriteTransfer(data) {
  let items;
  if (data?.format==='otaku-favorites' && data.version===1 || data?.format==='otaku-public-favorites') items=data.items;
  else if (data?.format==='otaku-life-user' && [1,2].includes(data.version)) items=data.tables?.favorites?.map(x=>JSON.parse(x.snapshot));
  else throw Error('취미의 시간 관심 백업 파일을 선택해 주세요.');
  if (!Array.isArray(items) || items.length>2000) throw Error('관심 백업은 최대 2,000개입니다.');
  return [...new Map(items.map(x=>{const item=favoriteSnapshot(x);return[item.id,item];})).values()];
}
export function favoriteTransfer(items) { return {format:'otaku-favorites',version:1,exportedAt:new Date().toISOString(),items:items.map(favoriteSnapshot)}; }
export function mergeFavorites(current, incoming, conflict='keep') {
  if (!['keep','replace'].includes(conflict)) throw Error('중복 항목 처리 방법을 확인해 주세요.');
  const map=new Map(current.map(x=>[x.id,favoriteSnapshot(x)])); let added=0, duplicates=0;
  for(const x of incoming) {if(map.has(x.id))duplicates++;else added++;if(!map.has(x.id)||conflict==='replace')map.set(x.id,favoriteSnapshot(x));}
  if(map.size>2000)throw Error('합친 관심 항목은 최대 2,000개까지 저장할 수 있습니다.');
  return {items:[...map.values()],added,duplicates,total:map.size};
}
