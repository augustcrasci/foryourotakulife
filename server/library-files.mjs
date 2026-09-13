import {readFileSync,writeFileSync,mkdirSync,renameSync} from 'node:fs';
import {realpath,stat,readdir} from 'node:fs/promises';
import path from 'node:path';
const media=/\.(?:mp3|m4a|mp4|mkv|webm|wav|flac|ogg|aac)$/i;
const fail=message=>Object.assign(new Error(message),{status:400});
export function createLibraryFiles(config,db) {
  const file=path.join(config.dataDir,'private/library-files.json');
  const read=()=>{try{return JSON.parse(readFileSync(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw fail('보관 폴더 설정을 읽지 못했습니다.');return {roots:{},links:{}};}};
  const save=data=>{mkdirSync(path.dirname(file),{recursive:true});writeFileSync(file+'.tmp',JSON.stringify(data),{mode:0o600});renameSync(file+'.tmp',file);};
  const program=id=>{if(!db.prepare('SELECT id FROM programs WHERE id=?').get(id))throw fail('프로그램을 찾을 수 없습니다.');};
  async function target(root,relative) {if(typeof relative!=='string'||path.isAbsolute(relative)||!media.test(relative))throw fail('목록의 미디어 파일을 선택해 주세요.');const resolved=await realpath(path.resolve(root,relative));const base=await realpath(root),rel=path.relative(base,resolved);if(rel==='..'||rel.startsWith('..'+path.sep)||path.isAbsolute(rel)||!(await stat(resolved)).isFile())throw fail('선택한 프로그램 폴더 안의 파일만 연결할 수 있습니다.');return resolved;}
  async function list(programId) {
    program(programId);const data=read(),root=data.roots[programId],files=[];let truncated=false,available=true;
    if(root) {let visited=0;const walk=async(dir,depth)=>{for(const e of await readdir(dir,{withFileTypes:true})){if(++visited>20000||files.length>=2000){truncated=true;return;}if(e.isSymbolicLink())continue;const p=path.join(dir,e.name);if(e.isDirectory()&&depth<6)await walk(p,depth+1);else if(e.isFile()&&media.test(e.name))files.push(path.relative(root,p));}};try{await walk(root,0);}catch{available=false;}}
    return {root:root||'',available,files,truncated,links:Object.fromEntries(Object.entries(data.links).filter(([,v])=>v.programId===programId))};
  }
  async function update(input) {
    program(input.programId);const data=read();
    if(input.root!==undefined){if(typeof input.root!=='string'||!path.isAbsolute(input.root)||input.root.length>2000)throw fail('프로그램 보관 폴더의 절대 경로를 입력해 주세요.');let root;try{root=await realpath(input.root);if(!(await stat(root)).isDirectory()||root===path.parse(root).root)throw 0;}catch{throw fail('접근할 수 있는 프로그램 폴더를 선택해 주세요.');}data.roots[input.programId]=root;}
    if(input.episodeId){const ep=db.prepare('SELECT program_id FROM episodes WHERE id=?').get(input.episodeId);if(ep?.program_id!==input.programId)throw fail('프로그램의 회차를 선택해 주세요.');if(input.relative===null)delete data.links[input.episodeId];else {try{await target(data.roots[input.programId],input.relative);}catch{throw fail('보관 폴더 안의 실제 미디어 파일을 선택해 주세요.');}data.links[input.episodeId]={programId:input.programId,relative:input.relative,checkedAt:new Date().toISOString(),state:'present'};}}
    // Explicit verification also detects deleted files and moved folders.
    for(const link of Object.values(data.links).filter(x=>x.programId===input.programId)){try{await target(data.roots[input.programId],link.relative);link.state='present';}catch{link.state='missing';}link.checkedAt=new Date().toISOString();}
    save(data);return list(input.programId);
  }
  let tail=Promise.resolve();
  return {list,update:input=>{const result=tail.then(()=>update(input));tail=result.catch(()=>{});return result;},states:()=>read().links};
}
