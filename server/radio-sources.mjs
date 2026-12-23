import {readFileSync,writeFileSync,renameSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {DEFAULT_YOUTUBE_CHANNEL_SOURCES} from '../collectors/radio/scripts/youtube-defaults.mjs';
import {sourceEnvironment} from './source-settings.mjs';
import {ROOT} from './config.mjs';

function fail(message,status=400){throw Object.assign(Error(message),{status});}
const hash=text=>createHash('sha256').update(text).digest('hex').slice(0,16);
function read(file,fallback){
  try{return JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));}
  catch(e){if(e.code==='ENOENT')return fallback;fail('방송 등록 목록을 읽지 못했습니다. 파일 형식을 확인하세요.');}
}
function write(file,data){
  mkdirSync(path.dirname(file),{recursive:true});
  const temp=file+'.'+randomUUID()+'.tmp';
  writeFileSync(temp,JSON.stringify(data,null,2),{mode:0o600});
  renameSync(temp,file);
}
function text(value,max=150){
  if(value==null)return '';
  if(typeof value!=='string'||value.length>max||/[\x00-\x1f]/.test(value))fail('입력값의 형식과 길이를 확인하세요.');
  return value.trim();
}
function list(value){
  const parts=Array.isArray(value)?value:text(value,600).split(/[,、，]/);
  if(parts.length>40)fail('항목은 40개까지 입력할 수 있어요.');
  return [...new Set(parts.map(x=>text(typeof x==='object'?x?.name:x,100)).filter(Boolean))];
}
function url(value){
  let u;
  try{u=new URL(value);}catch{fail('올바른 웹 주소를 입력하세요.');}
  if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.port)fail('공개된 웹 주소만 입력하세요.');
  return u;
}
export function youtubeChannel(input){
  let value=text(input.url,512);
  const sep=value.indexOf('|');
  const title=text(input.title)||(sep>=0?text(value.slice(sep+1)):'');
  if(sep>=0)value=value.slice(0,sep).trim();
  if(/^(?:www\.|m\.)?youtube\.com\//i.test(value))value='https://'+value;
  if(/^https?:/i.test(value)){
    const u=url(value);
    if(!['www.youtube.com','m.youtube.com','youtube.com'].includes(u.hostname))fail('YouTube 채널 주소를 입력하세요.');
    try{value=decodeURIComponent(u.pathname).replace(/^\//,'').replace(/\/(?:videos|streams|live|featured|shorts|about|playlists)\/?$/i,'').replace(/\/$/,'');}
    catch{fail('채널 주소가 올바르지 않습니다.');}
  }else if(!value.startsWith('@'))value='@'+value;
  if(!/^(?:@[\p{L}\p{M}\p{N}_.·-]{1,100}|channel\/UC[\w-]{22}|(?:c|user)\/[\p{L}\p{M}\p{N}_.-]{1,100})$/u.test(value))fail('개별 영상 대신 @핸들 또는 YouTube 채널 주소를 입력하세요.');
  const u=new URL('https://www.youtube.com/'+value+'/videos');
  const slug='youtube-'+(value.startsWith('@')?u.pathname.split('/')[1].slice(1).toLowerCase().slice(0,180):u.pathname.slice(1).replaceAll('/','-').toLowerCase().slice(0,180));
  return {id:slug,slug,title:title||value.slice(value.startsWith('@')?1:value.indexOf('/')+1),url:u.href};
}
function radikoProgram(input,previous){
  const title=text(input.title).normalize('NFKC');
  if(!title||!comparison(title))fail('라지코 프로그램 제목을 입력하세요.');
  const query=text(input.query)||title;
  const preferredStationId=text(input.preferredStationId,32).toUpperCase();
  if(preferredStationId&&!/^[A-Z0-9_-]+$/.test(preferredStationId))fail('방송국 ID는 영문·숫자·하이픈·밑줄로 입력하세요.');
  const officialUrl=text(input.officialUrl,1000);
  const slug=previous||'radiko-'+hash(title);
  if(!/^radiko-[^\\/:*?"<>|\x00-\x1f]{1,170}$/.test(slug))fail('라지코 식별자가 올바르지 않습니다.');
  return {slug,title,query,preferredStationId,officialUrl:officialUrl?url(officialUrl).href:'',
    aliases:list(input.aliases),performers:list(input.performers),description:text(input.description,500)};
}
const comparison=title=>title.normalize('NFKC').toLowerCase().replace(/[\s!?・~〜「」『』【】():'".,、。]/g,'');
const identity=(source,item)=>source==='radiko'?comparison(item.title):item.url.includes('/channel/')?item.url:item.url.toLowerCase();
function initial(config,source){
  const entries=new Map();
  const own=!config.desktopMode&&!config.publicMode;
  if(source==='youtube'){
    for(const c of DEFAULT_YOUTUBE_CHANNEL_SOURCES)entries.set(c.slug,{...c,origin:'default'});
    const specs=sourceEnvironment(config,'youtube').YOUTUBE_CHANNEL_SOURCES||'';
    for(const spec of specs.split(/[,\r\n]+/).filter(Boolean)){
      let c;
      try{c=youtubeChannel({url:spec});}catch{continue;}
      if(![...entries.values()].some(row=>identity(source,row)===identity(source,c)))entries.set(c.slug,{...c,origin:'legacy'});
    }
  }else{
    const defaults=path.join(config.collectorRoot||path.join(ROOT,'collectors'),'radio');
    for(const folder of [defaults,...(own&&config.radioPath&&config.radioPath!==defaults?[config.radioPath]:[])]){
      const data=read(path.join(folder,'config/radiko-only-programs.json'),{items:[]});
      for(const raw of data.items){
        const item=radikoProgram(raw,raw.slug);
        const origin=folder===defaults?'default':'legacy';
        const existing=entries.get(item.slug);
        if(!existing||JSON.stringify({...item,origin:existing.origin})!==JSON.stringify(existing))entries.set(item.slug,{...item,origin});
      }
    }
  }
  return entries;
}
function state(config,source){
  if(!['youtube','radiko'].includes(source))fail('방송처를 확인하세요.');
  const file=path.join(config.dataDir,'private',source+'-subscriptions.json');
  const custom=read(file,{items:[],hidden:[]});
  const entries=initial(config,source);
  for(const key of custom.hidden)entries.delete(key);
  for(const row of custom.items)entries.set(row.slug,{...row,origin:'local'});
  const items=[...entries.values()];
  return {file,custom,view:{items,revision:hash(JSON.stringify(items)),changed:!!(custom.hidden.length||custom.items.length)}};
}
export function radioSources(config){
  return Object.fromEntries(['youtube','radiko'].map(id=>[id,state(config,id).view]));
}
export function changeRadioSource(config,input){
  const {source,action,revision,slug}=input||{};
  const {file,custom,view}=state(config,source);
  if(revision!==view.revision)fail('다른 화면에서 목록을 변경했어요. 다시 읽어 주세요.',409);
  const old=view.items.find(item=>item.slug===slug);
  if(action==='reset'){
    write(file,{items:[],hidden:[]});
    return radioSources(config);
  }
  if(!['add','edit','remove'].includes(action))fail('지원하지 않는 작업입니다.');
  if(action!=='add'&&(!old||source==='youtube'&&old.origin==='default'))fail('수정할 수 없는 항목입니다.');
  const item=action==='remove'?null:source==='youtube'?youtubeChannel(input.item||{}):radikoProgram(input.item||{},action==='edit'?slug:null);
  const rest=view.items.filter(x=>action==='add'||x.slug!==slug);
  if(item&&rest.some(x=>x.slug===item.slug||identity(source,x)===identity(source,item)))fail('이미 등록된 항목입니다.');
  if(!item&&!rest.length)fail('갱신할 방송을 하나 이상 남겨 주세요.');
  if(item&&rest.length>=150)fail('방송처별로 150개까지 등록할 수 있어요.');
  if(action!=='add'){
    custom.items=custom.items.filter(x=>x.slug!==slug);
    if(!custom.hidden.includes(slug))custom.hidden.push(slug);
  }
  if(item)custom.items.push(item);
  write(file,custom);
  return radioSources(config);
}

// Freeze the list once per job. Never write to the user's old launcher or bundled defaults.
export function prepareChannelList(config,source){
  if(!config.collectorRoot||config.publicMode||!['radiko','youtube'].includes(source))return;
  const {items}=state(config,source).view;
  const file=path.join(config.dataDir,'private',source+'-active.json');
  write(file,{items});
  return file;
}
