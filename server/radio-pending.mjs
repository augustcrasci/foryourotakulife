import {isPreview,names} from './radio-priority.mjs';
import {today} from './common.mjs';
export function radioPending(db) {
  const eligible=`NOT (json_extract(summary,'$.source')='audee' AND coalesce(json_extract(summary,'$.premium'),0)=1 AND coalesce(json_extract(summary,'$.freePart'),0)=0)`;
  const rows=db.prepare(`SELECT e.program_id,
    sum(CASE WHEN json_extract(e.summary,'$.downloadable')=1 AND coalesce(json_extract(e.summary,'$.downloaded'),0)=0 THEN 1 ELSE 0 END) AS missingCount,
    max(CASE WHEN e.date<=? THEN e.date END) AS latestDate,
    max(CASE WHEN e.date<=? AND json_extract(e.summary,'$.downloadable')=1 AND coalesce(json_extract(e.summary,'$.downloaded'),0)=0 THEN e.date END) AS latestMissingDate
    FROM episodes e WHERE ${eligible} AND (e.program_id NOT IN (SELECT id FROM programs WHERE json_extract(detail,'$.channelSlug')='youtube-imas-official') OR json_extract(e.summary,'$.durationSeconds')>=900) GROUP BY e.program_id`).all(today(),today());
  return new Map(rows.map(r=>[r.program_id,{missingCount:r.missingCount,latestDate:r.latestDate,latestMissing:!!(r.latestDate&&r.latestMissingDate===r.latestDate)}]));
}
export function favoriteDownloadPlan(db,user,priority,notices=[]) {
  const stats=radioPending(db),direct=new Set(user.prepare('SELECT id FROM favorites').all().map(x=>x.id));
  const rows=db.prepare('SELECT id,detail FROM programs ORDER BY title,id').all();
  const byId=new Map(rows.map(r=>[r.id,JSON.parse(r.detail)]));
  const seen=new Set(),plan=[];
  for(const id of direct){
    const p=byId.get(id);
    if(!p)continue;
    const rule=priority?.find(p);
    if(!rule){
      const pending=stats.get(id);
      if(pending?.missingCount>0)plan.push({...p,...pending});
      continue;
    }
    if(seen.has(rule.key))continue;
    seen.add(rule.key);
    const info=priority.describe(p),target=byId.get(info.preferredId);
    const label=names[rule.source];
    for(const reason of info.notices)notices.push(p.title+' · '+reason);
    if(!target)continue;
    const missing=db.prepare('SELECT summary FROM episodes WHERE program_id=?').all(target.id).map(e=>JSON.parse(e.summary))
      .filter(e=>e.downloadable&&(!e.downloaded||e.downloadedAsFreePart)&&(e.source==='audee'||!isPreview(e))&&
        (target.channelSlug!=='youtube-imas-official'||e.durationSeconds>=900));
    if(missing.length)plan.push({...target,fullOnly:true,missingCount:missing.length});
    else if(!info.notices.some(n=>n.includes('보류')))notices.push(p.title+' · '+label+'에 새로 받을 회차가 없어요. 다른 방송처로 대체하지 않습니다.');
  }
  return plan;
}
export async function archiveFavorites(db,user,bridge,input,priority) {
  if(!bridge.available)throw Object.assign(Error('이 설치에서는 다운로드를 제공하지 않습니다.'),{status:403});
  const notices=[],plan=favoriteDownloadPlan(db,user,priority,notices);
  if(input.preview!==false)return {notices,items:plan.map(p=>({fullOnly:!!p.fullOnly,id:p.id,title:p.title,source:p.source,missingCount:p.missingCount})),total:plan.length,episodes:plan.reduce((n,p)=>n+p.missingCount,0)};
  if(!Array.isArray(input.programIds)||input.programIds.length>200||input.programIds.some(id=>typeof id!=='string'))throw Object.assign(Error('한 번에 프로그램 200개까지 선택해 주세요.'),{status:400});
  const ids=new Set(input.programIds),results=[];
  for(const p of plan.filter(p=>ids.has(p.id))){try{await bridge.enqueueProgram(p);results.push({id:p.id,title:p.title,queued:true});}catch{results.push({id:p.id,title:p.title,queued:false});}}
  return {notices,results,queued:results.filter(r=>r.queued).length,failed:results.filter(r=>!r.queued).length};
}
