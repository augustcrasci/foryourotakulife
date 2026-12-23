import {chosen,matchKey,names,readPriorities,ruleFor,setPriority,isPreview} from './radio-priority.mjs';
import {existsSync,readFileSync} from 'node:fs';
import path from 'node:path';
const fail=(message,status=409)=>{throw Object.assign(Error(message),{status});};
const number=ep=>Number(String(ep.title||'').normalize('NFKC').match(/(?:#|第)\s*(\d{1,5})(?:回|\b)/u)?.[1]||0);
function latest(items){
  return {date:items.reduce((d,e)=>e.date>d?e.date:d,''),num:items.reduce((n,e)=>Math.max(n,number(e)),0)};
}
export function selectPriority(db,config,input){
  const all=programs(db),base=all.find(p=>p.id===input.id);
  if(!base)fail('프로그램을 찾을 수 없어요.',404);
  const group=all.filter(p=>matchKey(p.title)===matchKey(base.title));
  const selected=group.find(p=>p.id===input.preferredId);
  if(input.preferredId!==null&&!selected)fail('이 프로그램에 연결된 방송처를 선택하세요.',400);
  setPriority(config.radioPath,group,selected);
}
function programs(db){
  return db.prepare('SELECT id,title,source,json_extract(detail,\'$.slug\') AS slug FROM programs WHERE json_extract(detail,\'$.slug\') IS NOT NULL ORDER BY title,source').all();
}
export function priorities(db,config){
  const rules=readPriorities(config.radioPath),all=programs(db);
  const map=new Map();
  for(const p of all){
    const key=matchKey(p.title);
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(p);
  }
  const find=p=>ruleFor(rules,p);
  const episodes=db.prepare('SELECT summary FROM episodes WHERE program_id=?');
  const getEpisodes=p=>episodes.all(p.id).map(e=>JSON.parse(e.summary));
  function describe(p){
    const rule=find(p),group=map.get(matchKey(p.title))||[];
    const target=rule&&group.find(row=>chosen(rule,row));
    const info={id:p.id,options:group.map(({id,source,title})=>({id,source,title})),source:rule?.source,preferredId:target?.id,blocked:!!rule&&!chosen(rule,p),notices:[]};
    if(!rule)return info;
    const label=names[rule.source];
    if(!target){
      info.notices.push(label+'에 이 방송이 없어 보류했어요. 다른 방송처로 대체하지 않습니다.');
      return info;
    }
    const items=getEpisodes(target);
    const available=items.filter(e=>!isPreview(e)||e.source==='audee');
    const locked=available.filter(e=>!e.downloaded&&e.premium&&!e.downloadable);
    const previews=items.filter(e=>isPreview(e)&&e.source!=='audee'&&!e.downloaded);
    const full=latest(available);
    const others=latest(group.filter(row=>row.id!==target.id).flatMap(getEpisodes));
    if(!available.length||((others.num&&full.num)?others.num>full.num:others.date>full.date)){
      info.notices.push(label+'의 최신 회차를 확인할 수 없어 대체 저장을 보류했어요.');
    }
    if(locked.length)info.notices.push(label+' 회원 회차 '+locked.length+'개 보류 · 로그인과 이용 권한을 확인하세요.');
    if(previews.length)info.notices.push('미리듣기 '+previews.length+'개는 자동 저장에서 제외합니다.');
    if(rule.source==='culuchera'){
      const paid=new Set(items.filter(e=>e.premium).map(number).filter(Boolean));
      const publicNumbers=new Set(items.filter(e=>!e.premium).map(number).filter(Boolean));
      if([...paid].filter(n=>publicNumbers.has(n)).length>=3){
        const unknown=available.filter(e=>!e.downloaded&&e.downloadable&&!number(e)&&!e.date);
        if(unknown.length)info.notices.push('회차 번호와 날짜가 없는 자료 '+unknown.length+'개가 있어요. 최신 회차인지 확인할 수 없습니다.');
        const missing=[...publicNumbers].filter(n=>n>Math.max(...paid));
        if(missing.length)info.notices.push('회원 코너가 확인되지 않은 최신 회차 '+missing.length+'개 · 다른 방송처로 대체하지 않습니다.');
      }
    }
    return info;
  }
  function checkEpisode(ep){
    const p=all.find(p=>p.id===ep.parentId);
    if(!p)return;
    const rule=find(p);
    if(!rule)return;
    if(!chosen(rule,p))fail(names[rule.source]+'만 받도록 설정되어 있어요. 다른 방송처의 회차는 보류했습니다.');
    if(isPreview(ep)&&ep.source!=='audee')fail('미리듣기는 저장하지 않습니다. 우선 방송처의 본편을 확인하세요.');
    ep.fullOnly=true;
  }
  function list(){
    const extra=new Set();
    const file=path.join(config.radioPath,'data/radiko_variants.json');
    try{if(existsSync(file))for(const r of JSON.parse(readFileSync(file,'utf8')).items||[])if(!r.radikoOnly)extra.add(matchKey(r.matchTitle));}catch{}
    return [...map.entries()].filter(([key,group])=>key&&(group.length>1||find(group[0])||extra.has(key))).map(([key,group])=>({
      ...describe(group[0]),title:group[0].title,radiko:extra.has(key)&&!group.some(p=>p.source==='radiko')
    })).sort((a,b)=>Number(!!b.source)-Number(!!a.source));
  }
  return {describe,checkEpisode,list,find,all,rules};
}
