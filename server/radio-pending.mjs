import {today} from './common.mjs';
export function radioPending(db) {
  const rows=db.prepare(`SELECT e.program_id,
    sum(CASE WHEN json_extract(e.summary,'$.downloadable')=1 AND coalesce(json_extract(e.summary,'$.downloaded'),0)=0 THEN 1 ELSE 0 END) AS missingCount,
    max(CASE WHEN e.date<=? THEN e.date END) AS latestDate
    FROM episodes e GROUP BY e.program_id`).all(today());
  const latest=db.prepare(`SELECT count(*) AS n FROM episodes WHERE program_id=? AND date=? AND json_extract(summary,'$.downloadable')=1 AND coalesce(json_extract(summary,'$.downloaded'),0)=0`);
  return new Map(rows.map(r=>[r.program_id,{missingCount:r.missingCount,latestDate:r.latestDate,latestMissing:!!(r.latestDate&&latest.get(r.program_id,r.latestDate).n)}]));
}
export function favoriteDownloadPlan(db,user) {
  const stats=radioPending(db),direct=new Set(user.prepare('SELECT id FROM favorites').all().map(x=>x.id));
  return db.prepare('SELECT id,detail FROM programs ORDER BY title,id').all().filter(r=>direct.has(r.id)).map(r=>({...JSON.parse(r.detail),...stats.get(r.id)})).filter(p=>p.missingCount>0);
}
export async function archiveFavorites(db,user,bridge,input) {
  if(!bridge.available)throw Object.assign(Error('이 설치에서는 다운로드를 제공하지 않습니다.'),{status:403});
  const plan=favoriteDownloadPlan(db,user);
  if(input.preview!==false)return {items:plan.map(p=>({id:p.id,title:p.title,source:p.source,missingCount:p.missingCount})),total:plan.length,episodes:plan.reduce((n,p)=>n+p.missingCount,0)};
  if(!Array.isArray(input.programIds)||input.programIds.length>200||input.programIds.some(id=>typeof id!=='string'))throw Object.assign(Error('한 번에 프로그램 200개까지 선택해 주세요.'),{status:400});
  const ids=new Set(input.programIds),results=[];
  for(const p of plan.filter(p=>ids.has(p.id))){try{await bridge.enqueueProgram(p);results.push({id:p.id,title:p.title,queued:true});}catch{results.push({id:p.id,title:p.title,queued:false});}}
  return {results,queued:results.filter(r=>r.queued).length,failed:results.filter(r=>!r.queued).length};
}
