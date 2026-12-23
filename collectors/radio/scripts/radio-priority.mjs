import {existsSync,readFileSync,mkdirSync,writeFileSync,renameSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';

export const names={onsen:'온센',qlover:'QloveR',culuchera:'Culuchera',audee:'AuDee',youtube:'YouTube',radiko:'라지코'};
export function matchKey(title){
  return String(title||'').normalize('NFKC').trim()
    .replace(/\s*\(?\d{4}年\d{1,2}月\d{1,2}日.*$/u,'')
    .replace(/\s*\(ゲスト[:：]?.*?\)\s*$/u,'')
    .replace(/\s+(?:#\d+|Level\s*\d+)\s*$/iu,'')
    .toLowerCase().replace(/[\s!?・~〜「」『』【】():'".,、。]/g,'');
}
export function priorityFile(root){return path.join(root,'data/private/radio-priorities.json');}
export function readPriorities(root){
  if(!root||!existsSync(priorityFile(root)))return [];
  const rules=JSON.parse(readFileSync(priorityFile(root),'utf8'));
  if(!Array.isArray(rules)||rules.some(r=>!r.key||!r.slug||!Object.hasOwn(names,r.source)||!Array.isArray(r.members)))throw Error('우선 방송처 설정을 읽을 수 없어요. 다운로드를 보류합니다.');
  return rules;
}
export const entryKey=p=>p.source+':'+p.slug;
export function ruleFor(rules,p){
  return rules.find(r=>r.members.includes(entryKey(p))||r.slug===p.slug||(r.source!==p.source&&r.key===matchKey(p.title)));
}
export function chosen(rule,p){return rule.source===p.source&&rule.slug===p.slug;}
export function setPriority(root,group,selected){
  if(!group.length||!matchKey(group[0].title)||group.some(p=>!p.slug||!Object.hasOwn(names,p.source)))throw Error('방송을 확인하세요.');
  const rules=readPriorities(root);
  const old=ruleFor(rules,group[0]);
  const next=rules.filter(r=>r!==old);
  if(selected){
    if(!group.some(p=>entryKey(p)===entryKey(selected)))throw Error('같은 방송의 방송처를 선택하세요.');
    const members=[...new Set([...group.map(entryKey),...(old?.members||[])])];
    next.push({key:matchKey(selected.title),title:selected.title,source:selected.source,slug:selected.slug,members});
  }
  const file=priorityFile(root),temp=file+'.'+randomUUID()+'.tmp';
  mkdirSync(path.dirname(file),{recursive:true});
  writeFileSync(temp,JSON.stringify(next,null,2),{mode:0o600});renameSync(temp,file);
  return next;
}
export function isPreview(ep){
  return !!(ep.downloadedAsFreePart||ep.source==='qlover'&&ep.freePart&&!ep.free||
    /前半のみ|お試し版|無料サンプル|試聴版|無料パート|無料部分のみ|冒頭のみ/u.test(ep.title||''));
}
