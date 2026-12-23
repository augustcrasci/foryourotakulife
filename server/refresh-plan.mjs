const radio=['onsen','qlover','culuchera','youtube','radiko','audee'];
export const refreshGroups={
  radio, applications:['onsen-tickets','imas'], 'imas-all':['imas','imasdb'],
  all:[...radio,'onsen-tickets','anime','imas','imasdb']
};
const tools={
  anime:['python','packages','mal'], youtube:['ytDlp'],
  imas:['python','packages','browser'], 'onsen-tickets':['python','packages','browser']
};

export function refreshTargets(source){
  if(Object.hasOwn(refreshGroups,source))return refreshGroups[source];
  if(refreshGroups.all.includes(source))return [source];
  throw Object.assign(Error('지원하지 않는 수집 소스입니다.'),{status:400});
}
export function requiredTools(source){
  return new Set(refreshTargets(source).flatMap(id=>tools[id]||[]));
}
export function refreshPlan(source,status){
  const missing=new Set(),ready=[],blocked=[];
  for(const id of refreshTargets(source)){
    const needs=(tools[id]||[]).filter(k=>k==='mal'?status.mal!=='configured':!status[k]);
    for(const k of needs)missing.add(k);
    (needs.length?blocked:ready).push(id);
  }
  return {ready,blocked,missing:[...missing]};
}

