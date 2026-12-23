import {spawn} from 'node:child_process';
import path from 'node:path';
import {ROOT} from './config.mjs';
import {idFor} from './common.mjs';
import {sourceEnvironment} from './source-settings.mjs';
import {favoriteTransfer} from '../web/favorites-transfer.js';

const fail=message=>Object.assign(Error(message),{status:400});
export function matchServiceItems(source,ids,resolve){
  // The existing Onsen calendar uses directory_name, not its numeric API ID.
  const pattern=source==='onsen'?/^[a-zA-Z0-9_-]{1,150}$/:/^\d{1,12}$/;
  if(!['onsen','anime'].includes(source)||!Array.isArray(ids)||!ids.length||ids.length>10000||
     ids.some(id=>typeof id!=='string'||!pattern.test(id)))throw fail('가져올 항목의 번호와 개수를 확인하세요.');
  const unique=[...new Set(ids)];
  const items=unique.map(id=>resolve(source==='onsen'?idFor('onsen','program',id):idFor('anime','work','mal-anime-'+id))).filter(Boolean);
  if(!items.length)throw fail('현재 편성표에서 일치하는 항목을 찾지 못했습니다. 자료를 갱신한 뒤 다시 확인하세요.');
  if(items.length>2000)throw fail('관심은 최대 2,000개입니다. 가져올 목록의 범위를 줄여 주세요.');
  return {unmatched:unique.length-items.length,data:favoriteTransfer(items)};
}

export function createServiceImport(config,resolve){
  let session;
  function stop(){
    const active=session;
    if(!active)return;
    session=null;
    clearTimeout(active.timer);
    active.child.stdin.end();
    const kill=setTimeout(()=>{if(active.child.exitCode===null)active.child.kill();},3000);
    kill.unref();
    active.reject?.(fail('온센 연결을 종료했습니다. 다시 시작해 주세요.'));
  }
  function receive(active,ms){
    return new Promise((accept,reject)=>{
      active.reject=reject;
      active.accept=accept;
      clearTimeout(active.timer);
      active.timer=setTimeout(()=>{if(session===active)stop();},ms);
      active.timer.unref();
    });
  }
  async function open(){
    if(session)throw fail('이미 열려 있는 로그인 창이 있습니다. 기존 연결을 닫고 다시 시도하세요.');
    const sourceEnv=sourceEnvironment(config,'onsen');
    const python=config.pythonPath||sourceEnv.PYTHON_PATH||path.join(ROOT,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
    const env={...process.env,PLAYWRIGHT_BROWSERS_PATH:config.playwrightBrowsersPath||sourceEnv.PLAYWRIGHT_BROWSERS_PATH||process.env.PLAYWRIGHT_BROWSERS_PATH||path.join(ROOT,'data/python-browsers')};
    for(const key of Object.keys(env))if(/COOKIE|TOKEN|SECRET|PASSWORD|MAL_CLIENT|AUTH_JSON/i.test(key))delete env[key];
    const child=spawn(python,['-I',path.join(ROOT,'scripts/onsen-account.py')],{env,windowsHide:true,stdio:['pipe','pipe','ignore']});
    const active=session={child,buffer:''};
    function closed(){
      if(active!==session)return;
      session=null;clearTimeout(active.timer);
      active.reject?.(fail('온센 창을 열거나 읽지 못했습니다. 수집 환경과 Edge 또는 Chrome 설치를 확인하세요.'));
    }
    child.on('error',closed);child.on('close',closed);child.stdin.on('error',closed);
    child.stdout.setEncoding('utf8');
    child.stdout.on('data',chunk=>{
      if(active!==session)return;
      active.buffer+=chunk;
      if(active.buffer.length>340000){stop();return;}
      if(!active.buffer.includes('\n'))return;
      const line=active.buffer.trim();active.buffer='';
      clearTimeout(active.timer);active.accept?.(line);active.reject=null;active.accept=null;
    });
    if(await receive(active,48000)!=='ready'||session!==active){if(session===active)stop();throw fail('로그인 창을 열 수 없습니다.');}
    active.timer=setTimeout(()=>{if(session===active)stop();},300000);active.timer.unref();
    return {ready:true};
  }
  return {stop,async run(input){
    if(input.source==='anime')return matchServiceItems('anime',input.ids,resolve);
    if(input.source!=='onsen')throw fail('지원하지 않는 서비스입니다.');
    if(input.action==='open')return open();
    if(input.action==='close'){stop();return {closed:true};}
    if(input.action!=='read'||!session||session.accept)throw fail('온센 로그인 창을 다시 열어 주세요.');
    const active=session;
    try{
      const result=receive(active,35000);active.child.stdin.write('read\n');
      const ids=JSON.parse(await result);
      if(!ids?.length)throw fail('관심 방송을 찾지 못했습니다. 온센 로그인과 즐겨찾기 등록 여부를 확인하세요.');
      return matchServiceItems('onsen',ids,resolve);
    }finally{if(session===active)stop();}
  }};
}
