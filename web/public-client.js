export const isPublic = typeof document !== 'undefined' && document.documentElement?.dataset?.edition === 'public';
import { favoriteTransfer, readFavoriteTransfer, mergeFavorites, favoriteSnapshot } from './favorites-transfer.js';
const storageKey = 'otaku-public-favorites-v1', snapshots = new Map();
let relationCache = null;
function favorites() { try { const value = JSON.parse(localStorage.getItem(storageKey) || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; } catch { return {}; } }
async function resolveRelations(saved, options, request) {
  const keys = Object.keys(saved);
  const personIds = keys.filter(id => id.startsWith('person:')).sort();
  const studioIds = keys.filter(id => id.startsWith('studio:')).sort();
  const cacheKey = `${personIds.join(',')}|${studioIds.join(',')}`;
  if (relationCache && relationCache.key === cacheKey && Date.now() - relationCache.at < 60_000) {
    const groups = { direct: new Set(keys), person: new Set(relationCache.person), studio: new Set(relationCache.studio) };
    return { groups, related: new Set([...groups.direct, ...groups.person, ...groups.studio]) };
  }
  const person = new Set(), studio = new Set();
  await Promise.all(personIds.map(async id => {
    try {
      const p = await request('/api/people?id=' + encodeURIComponent(id), options);
      for (const x of [...(p.radio || []), ...(p.anime || []), ...(p.broadcasts || [])]) person.add(x.id);
    } catch (e) { if (e.name === 'AbortError') throw e; }
  }));
  for (let i = 0; i < studioIds.length; i += 50) {
    const meta = await request('/api/favorite-metadata?' + new URLSearchParams({ ids: studioIds.slice(i, i + 50).join(',') }), options);
    for (const x of meta.items || []) for (const relatedId of x.relatedIds || []) studio.add(relatedId);
  }
  relationCache = { key: cacheKey, at: Date.now(), person, studio };
  const groups = { direct: new Set(keys), person, studio };
  return { groups, related: new Set([...groups.direct, ...person, ...studio]) };
}
export async function publicApi(path, options, request) {
  const url = new URL(path, 'http://local'), p = url.searchParams, saved = favorites();
  if(url.pathname==='/api/favorites/transfer')return favoriteTransfer(Object.values(saved));
  if(url.pathname==='/api/favorites/restore') {
    const input=JSON.parse(options.body), result=mergeFavorites(Object.values(saved),readFavoriteTransfer(input.data),input.conflict);
    if(input.preview===false) {try {localStorage.setItem(storageKey+'-before-import',JSON.stringify(saved));localStorage.setItem(storageKey,JSON.stringify(Object.fromEntries(result.items.map(x=>[x.id,x]))));relationCache=null;}catch{throw Error('브라우저 저장 공간이 부족해 복원하지 못했습니다. 기존 관심은 유지됩니다.');}}
    return {...result,items:result.items.slice(0,30),saved:input.preview===false};
  }
  if (['/api/admin/refresh','/api/admin/history'].includes(url.pathname)) return request(path, options);
  if (url.pathname === '/api/favorites') {
    if (options.method === 'POST') {
      const { id, favorite } = JSON.parse(options.body);
      if (favorite) {
        let item = snapshots.get(id);
        if(!item&&id.startsWith('person:'))item={...await request('/api/people?id='+encodeURIComponent(id),{}),source:'person'};
        if (!item && id.includes(':program:')) item = (await request('/api/program?id=' + encodeURIComponent(id), {})).program;
        if (!item && id.startsWith('anime:work:')) item = await request('/api/work?id=' + encodeURIComponent(id), {});
        if (!item) throw Error('항목을 다시 연 뒤 관심을 등록해 주세요.');
        if (Object.keys(saved).length >= 2000 && !saved[id]) throw Error('관심은 최대 2,000개까지 저장할 수 있어요.');
        saved[id] = favoriteSnapshot(item);
      } else delete saved[id];
      try { localStorage.setItem(storageKey, JSON.stringify(saved)); relationCache = null; } catch { throw Error('브라우저 저장 공간을 확인해 주세요.'); }
      return { id, favorite };
    }
    const items = Object.values(saved).map(x => ({ ...x, favorite: true, directFavorite: true })), page = Number(p.get('page') || 1), limit = Math.min(100, Math.max(1, Number(p.get('limit') || 50)));
    const part=items.slice((page-1)*limit,page*limit),latest=new Map();for(let i=0;i<part.length;i+=50){const meta=await request('/api/favorite-metadata?'+new URLSearchParams({ids:part.slice(i,i+50).map(x=>x.id).join(',')}),options);for(const x of meta.items||[])latest.set(x.id,x);}
    return {items:part.map(x=>({...x,...latest.get(x.id),favorite:true,directFavorite:true,unresolved:!latest.has(x.id)})),total:items.length,page,limit};
  }
  if (url.pathname === '/api/targets') return { items: [] };
  if (url.pathname === '/api/legacy') return { snapshots: [] };
  if (options.method && !['GET','HEAD'].includes(options.method)) throw Error('이 기능은 개인용 앱에서 사용할 수 있어요.');
  if (['/api/status','/api/health','/api/favorite-metadata','/api/history/status','/api/history/programs','/api/history/item'].includes(url.pathname)) {
    const data = await request(path, options);
    if (url.pathname === '/api/status') data.favoriteCount = Object.keys(saved).length;
    return data;
  }
  const { groups, related } = await resolveRelations(saved, options, request);
  const only = p.get('favorites') === '1', page = Number(p.get('page') || 1), limit = Number(p.get('limit') || 50);
  const selected=Object.hasOwn(groups,p.get('favoriteType'))?groups[p.get('favoriteType')]:related;
  p.delete('favorites');p.delete('favoriteType');p.delete('missing');
  const filteredList = only && ['/api/events','/api/radio','/api/works'].includes(url.pathname);
  if (filteredList) { p.set('page','1'); p.set('limit','100'); }
  let data = await request(url.pathname + url.search, options);
  if (filteredList) {
    const all = [...data.items];
    for (let n = 2; n <= Math.ceil(data.total / 100); n++) { p.set('page',String(n)); const more = await request(url.pathname + url.search, options); if (more.total !== data.total) throw Error('자료가 갱신되었습니다. 다시 불러와 주세요.'); all.push(...more.items); }
    const items = all.filter(x => selected.has(x.id) || selected.has(x.parentId));
    const dayCounts = {}; for (const x of items) dayCounts[x.date] = (dayCounts[x.date] || 0) + 1;
    data = { ...data, items: items.slice((page - 1) * limit, page * limit), total: items.length, page, limit, dayCounts };
  }
  const mark = x => { if (x?.id) snapshots.set(x.id, x); return { ...x, favoriteTypes:Object.keys(groups).filter(type=>groups[type].has(x.id)||groups[type].has(x.parentId)), favorite: related.has(x.id)||related.has(x.parentId),relatedFavorite:!saved[x.id]&&!saved[x.parentId]&&(related.has(x.id)||related.has(x.parentId)), directFavorite: !!(saved[x.id] || saved[x.parentId]) }; };
  if (data.items) data.items = data.items.map(x => { const item = mark(x); if (!item.favorite && x.programIds?.some(id => related.has(id))) { item.favorite = true; item.relatedFavorite = true; } return item; });
  if (data.program) data.program = mark(data.program);
  if(data.studioFavorites)data.studioFavorites=data.studioFavorites.map(mark);
  if (data.id) data = mark(data);
  if (data.groups) { data.fallback = only && !Object.keys(saved).length; data.groups = data.groups.map(g => ({ ...g, items: g.items.map(mark) })); }
  if (url.pathname === '/api/status') data.favoriteCount = Object.keys(saved).length;
  return data;
}
