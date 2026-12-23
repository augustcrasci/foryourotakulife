import {prepareChannelList} from './radio-sources.mjs';
import path from 'node:path';
import {existsSync,mkdirSync,readFileSync,renameSync,writeFileSync,statSync} from 'node:fs';
import {access,mkdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {spawn} from 'node:child_process';
import {ROOT} from './config.mjs';
import {chosen,names,readPriorities,ruleFor} from './radio-priority.mjs';
import {downloadFailure} from './download-errors.mjs';

const fields={
  onsen:['ONSEN_COOKIE'],qlover:['QLOVER_COOKIE','QLOVER_AUTH_JSON'],
  culuchera:['CULUCHERA_COOKIE','CULUCHERA_TOKENKEY_JSON'],
  audee:['AUDEE_COOKIE','AUDEE_AUTH_JSON'],youtube:['YOUTUBE_COOKIES_FILE'],radiko:[]
};
const allowed=Object.values(fields).flat();
const bad=(message,status=400)=>{throw Object.assign(Error(message),{status});};
const privateFile=(c,name)=>path.join(c.dataDir,'private',name+'.json');
function read(c,name,fallback){
  try{return JSON.parse(readFileSync(privateFile(c,name),'utf8'));}
  catch(e){if(e.code==='ENOENT')return fallback;bad('다운로드 설정이나 기록 파일을 확인하세요.');}
}
function write(c,name,value){
  const file=privateFile(c,name);
  mkdirSync(path.dirname(file),{recursive:true});
  writeFileSync(file+'.tmp',JSON.stringify(value),{mode:0o600});
  renameSync(file+'.tmp',file);
}
function localPath(value){
  if(!path.isAbsolute(value)||value.length>1500||/^[\\/]{2}/.test(value)||/[\0\r\n]/.test(value))bad('이 PC의 전체 경로를 입력하세요.');
  return path.resolve(value);
}
function settings(config){
  return read(config,'download-settings',{});
}
export function desktopEnvironment(config,source){
  if(!config.desktopMode||!config.desktopDownloads||config.publicMode||!Object.hasOwn(fields,source))return {};
  const data=settings(config);
  return {OTAKU_DESKTOP_OUTPUT:data.folder||path.join(config.dataDir,'downloads'),
    ...Object.fromEntries(fields[source].filter(k=>data[k]).map(k=>[k,data[k]]))};
}
export function downloadConfig(config,input){
  if(!config.desktopMode||!config.desktopDownloads||config.publicMode)bad('PC 설치판 전용 기능입니다.',403);
  const data=settings(config);
  if(input!==undefined){
    if(!input||Array.isArray(input)||typeof input!=='object')bad('입력값을 확인하세요.');
    for(const [key,raw] of Object.entries(input)){
      if(!allowed.includes(key)&&key!=='folder')bad('지원하지 않는 설정입니다.');
      if(raw===null){delete data[key];continue;}
      if(typeof raw!=='string'||!raw.trim()||raw.length>16000||/[\0\r\n]/.test(raw))bad('값의 길이와 형식을 확인하세요.');
      let value=raw.trim();
      if(key==='folder'){
        value=localPath(value);
        if(existsSync(value)&&!statSync(value).isDirectory())bad('저장할 폴더를 지정하세요.');
        const relative=path.relative(ROOT,value);
        if(!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative)&&!relative.startsWith('data'+path.sep+'desktop'+path.sep+'downloads'+path.sep)&&relative!==path.join('data','desktop','downloads'))
          bad('앱 안에서는 기본 다운로드 폴더를 사용하세요. 다른 폴더는 앱 밖에 지정하세요.');
      }
      if(key==='YOUTUBE_COOKIES_FILE'){
        value=localPath(value);
        if(!/\.txt$/i.test(value)||!existsSync(value)||!statSync(value).isFile())bad('존재하는 YouTube 전용 쿠키 .txt 파일을 선택하세요.');
      }
      if(key.endsWith('_COOKIE')&&(!value.includes('=')||/^cookie:/i.test(value)))bad('쿠키는 이름=값 형식으로 입력하세요.');
      if(key.endsWith('_JSON')&&(key!=='CULUCHERA_TOKENKEY_JSON'||value.startsWith('{'))){
        try{const obj=JSON.parse(value);if(!obj||typeof obj!=='object'||Array.isArray(obj))throw Error();}
        catch{bad('로그인 정보의 JSON 형식을 확인하세요.');}
      }
      data[key]=value;
    }
    write(config,'download-settings',data);
  }
  return {folder:data.folder||path.join(config.dataDir,'downloads'),custom:!!data.folder,
    configured:Object.fromEntries(allowed.map(k=>[k,!!data[k]]))};
}

function run(config,job){
  const env={...process.env};
  for(const key of Object.keys(env))if(/^(OTAKU_|MAL_|ANILIST_|ONSEN_|AUDEE_|QLOVER_|CULUCHERA_|YOUTUBE_|RADIKO_|FANBOX_|RADIO_DOWNLOAD_)/i.test(key))delete env[key];
  Object.assign(env,desktopEnvironment(config,job.source));
  const list=prepareChannelList(config,job.source);
  if(list)env.OTAKU_CHANNEL_LIST=list;
  if(job.fullOnly)env.OTAKU_FULL_ONLY='1';
  const bin=path.join(ROOT,'.venv',process.platform==='win32'?'Scripts':'bin');
  const suffix=process.platform==='win32'?'.exe':'';
  for(const key of Object.keys(env))if(key.toLowerCase()==='path')delete env[key];
  env.PATH=bin+path.delimiter+(process.env.PATH||'');
  if(existsSync(path.join(bin,'ffmpeg'+suffix)))env.FFMPEG_PATH=path.join(bin,'ffmpeg'+suffix);
  if(existsSync(path.join(bin,'yt-dlp'+suffix)))env.YTDLP_PATH=path.join(bin,'yt-dlp'+suffix);
  return new Promise((resolve,reject)=>{
    const args=['./scripts/archive-'+job.source+'-program.mjs',job.slug];
    if(job.contentKey)args.push(job.contentKey);
    const child=spawn(process.execPath,args,{cwd:config.radioPath,env,windowsHide:true,stdio:['ignore','pipe','pipe']});
    let tail='',line='';
    const capture=chunk=>{tail=(tail+chunk).slice(-8000);};
    child.stderr.setEncoding('utf8').on('data',capture);
    child.stdout.setEncoding('utf8').on('data',chunk=>{
      capture(chunk);
      const lines=(line+chunk).split(/\r?\n/);
      line=lines.pop().slice(-2000);
      for(const text of lines){
        const progress=text.match(/\[(?:archive-progress\]\s*)?(\d+)\/(\d+)/);
        if(progress)job.progress={current:Number(progress[1]),total:Number(progress[2])};
        if(text.startsWith('[archive-result] '))try{
          const obj=JSON.parse(text.slice(17));
          job.result=Object.fromEntries(['saved','skipped','failed','freePart'].map(k=>[k,Number.isSafeInteger(obj[k])?obj[k]:0]));
        }catch{}
      }
    });
    child.once('error',reject);
    child.once('close',code=>code===0&&!job.result?.failed?resolve():reject(Error(tail||'download failed')));
  });
}

// Desktop runs only bundled workers on loopback. No download URL or command comes from the browser.
export function createDesktopDownloads(config,onCompleted,{execute=run,busy=()=>false,notice=()=>undefined}={}){
  if(!config.desktopDownloads||!config.desktopMode||config.publicMode)bad('PC 설치판 전용 기능입니다.',403);
  const queue=[],history=read(config,'download-history',[]);
  let current=null,closed=false;
  function check(job){
    const rule=ruleFor(readPriorities(config.radioPath),job);
    if((rule&&!chosen(rule,job))||(job.fullOnly&&!rule))bad('우선 방송처가 변경되어 저장을 보류했어요.',409);
    job.fullOnly=!!rule;
  }
  async function next(){
    if(current||closed||!queue.length)return;
    current=queue.shift();
    const job=current;
    job.status='running';job.startedAt=new Date().toISOString();
    let executed=false;
    try{
      check(job);
      const {folder}=downloadConfig(config);
      await mkdir(folder,{recursive:true});await access(folder,constants.W_OK);
      executed=true;
      await execute(config,job);
      job.status='done';
    }catch(e){
      job.status='failed';
      job.error=e.status?e.message:/EACCES|EPERM|ENOSPC/.test(e.message)?'저장 폴더 권한과 남은 공간을 확인하세요.':downloadFailure({message:e.message});
    }
    if(executed&&!closed){
      try{await onCompleted(job.source,job);}
      catch{if(job.status!=='failed'){job.status='failed';job.error='저장 결과를 확인할 수 없어요. 해당 방송처를 갱신하세요.';}}
    }
    job.finishedAt=new Date().toISOString();
    history.unshift(job);history.length=Math.min(50,history.length);
    try{write(config,'download-history',history);}catch{job.error='작업 내역을 저장할 수 없어요.';}
    current=null;
    void next();
  }
  async function enqueue(item,whole=false){
    if(closed)bad('실행기가 종료 중입니다.');
    if(!whole&&item.downloaded&&!(item.fullOnly&&item.downloadedAsFreePart))return {skipped:true,message:'이미 저장된 회차입니다.'};
    if(!whole&&!item.downloadable)bad('방송처의 자료와 회원 권한을 확인한 뒤 다시 갱신하세요.');
    const {source,slug}=item,contentKey=whole?null:item.contentKey;
    if(!Object.hasOwn(fields,source)||typeof slug!=='string'||!slug||slug.length>240||/[\\/:*?"<>|\0\r\n]/.test(slug)||/^\.+$/.test(slug)||
      (!whole&&(typeof contentKey!=='string'||!contentKey||contentKey.length>260||/[\\/\0\r\n]/.test(contentKey)||/\.json$/i.test(contentKey))))bad('먼저 방송처의 편성표를 갱신하세요.');
    if(busy(source))bad('이 방송처의 갱신을 마친 뒤 다시 시도하세요.',409);
    const active=[current,...queue].filter(Boolean);
    const existing=active.find(j=>j.source===source&&j.slug===slug&&(!j.contentKey||j.contentKey===contentKey));
    if(existing)return {id:existing.id,state:existing.status};
    if(active.length>=250)bad('대기열이 가득 찼어요.');
    const job={id:source+':'+slug+':'+(contentKey||'all'),source,slug,contentKey,
      title:item.programTitle||item.title,fullOnly:!!item.fullOnly,status:'queued',progress:{current:0,total:0}};
    check(job);queue.push(job);void next();
    return {id:job.id,state:job.status,queueLength:queue.length+Number(!!current)};
  }
  return {available:true,enqueue,enqueueProgram:item=>enqueue(item,true),
    busy:source=>[current,...queue].some(j=>j&&(!source||j.source===source)),
    close:()=>{closed=true;queue.length=0;},
    status:async()=>({connected:true,running:Number(!!current),queueLength:queue.length+Number(!!current),
      jobs:[current,...queue].filter(Boolean),history,notice:notice(history)})};
}


export function priorityNotice(jobs,now=Date.now()){
  const recent=jobs.filter(j=>j.fullOnly&&Date.parse(j.finishedAt)>now-86400000)
    .sort((a,b)=>Date.parse(b.finishedAt)-Date.parse(a.finishedAt));
  const seen=new Set();
  for(const j of recent){
    if(seen.has(j.id))continue;
    seen.add(j.id);
    if(j.status==='failed'||j.result?.failed)return {
      id:j.id+'@'+j.finishedAt,
      message:(names[j.source]||j.source)+' 저장 보류 · '+(j.error||'일부 회차를 받지 못했어요.')+' 다른 방송처로 대체하지 않았어요.'
    };
  }
}
