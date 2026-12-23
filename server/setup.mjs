import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {existsSync} from 'node:fs';
import {mkdir,open} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import path from 'node:path';
import {ROOT} from './config.mjs';
import {sourceEnvironment} from './source-settings.mjs';
const run=promisify(execFile);
export function createSetupInstaller(config) {
  let job={state:'idle',message:'설치 전'};
  return {status:()=>job,start(){if(['queued','running'].includes(job.state))return job;if(process.platform!=='win32')throw Object.assign(Error('이 환경은 README의 Python 설치 명령을 사용해 주세요.'),{status:400});
    job={state:'queued',message:'수집 환경 설치 준비',startedAt:new Date().toISOString()};
    void(async()=>{let log;const logHint=config.desktopMode?'data/desktop/logs/setup.log':'data/logs/setup.log';try{await mkdir(path.join(config.dataDir,'logs'),{recursive:true});log=await open(path.join(config.dataDir,'logs/setup.log'),'a');job.state='running';job.message='Python 패키지와 수집 브라우저 설치 중';const env={...process.env};delete env.OTAKU_ADMIN_TOKEN;const python=config.pythonPath||sourceEnvironment(config,'anime').PYTHON_PATH;const args=['-NoProfile','-ExecutionPolicy','Bypass','-File',path.join(ROOT,'setup-refresh.ps1'),...(python?['-PythonPath',python]:[])];await new Promise((resolve,reject)=>{const child=spawn('powershell.exe',args,{cwd:ROOT,env,windowsHide:true,stdio:['ignore',log.fd,log.fd]});child.once('error',reject);child.once('close',code=>code===0?resolve():reject(Error('install')));});job.state='done';job.message='수집 환경 설치 완료. 환경 확인을 눌러 주세요.';}catch{job.state='failed';job.message=`설치하지 못했습니다. Python 설치 여부와 ${logHint}를 확인해 주세요.`;}finally{await log?.close();job.finishedAt=new Date().toISOString();}})();return job;
  }};
}
export async function checkSetup(config,needs=new Set(['python','browser','ytDlp'])) {
  const env=sourceEnvironment(config,'anime'),python=config.pythonPath||env.PYTHON_PATH||path.join(ROOT,'.venv',process.platform==='win32'?'Scripts/python.exe':'bin/python');
  const result={node:process.versions.node,standalone:!!config.collectorRoot,python:false,packages:false,browser:false,ytDlp:false,mal:env.MAL_CLIENT_ID?'configured':'missing',downloads:!config.publicMode&&(!!config.desktopDownloads||existsSync(path.join(config.radioPath,'scripts/serve-radio-calendar.mjs')))};
  const childEnv={...env,PLAYWRIGHT_BROWSERS_PATH:config.playwrightBrowsersPath||env.PLAYWRIGHT_BROWSERS_PATH||path.join(ROOT,'data/python-browsers')};delete childEnv.OTAKU_ADMIN_TOKEN;
  if(needs.has('python'))try{const {stdout}=await run(python,['-c',"import importlib.util,json; mods=['requests','bs4','holidays','dateutil','playwright']; print(json.dumps({'packages':all(importlib.util.find_spec(m) is not None for m in mods)}))"],{env:childEnv,windowsHide:true,timeout:12000,maxBuffer:16384});result.python=true;result.packages=JSON.parse(stdout.trim()).packages;}catch{}
  if(result.packages&&needs.has('browser'))try{await run(python,['-c',"from playwright.sync_api import sync_playwright\nwith sync_playwright() as p:\n b=p.chromium.launch(headless=True);b.close()"],{env:childEnv,windowsHide:true,timeout:15000,maxBuffer:16384});result.browser=true;}catch{}
  if(needs.has('ffmpeg')){
    result.ffmpeg=false;
    for(const file of [path.join(ROOT,'.venv',process.platform==='win32'?'Scripts/ffmpeg.exe':'bin/ffmpeg'),'ffmpeg']){
      try{await run(file,['-version'],{windowsHide:true,timeout:5000,maxBuffer:65536});result.ffmpeg=true;break;}catch{}
    }
  }
  const candidates=[env.YTDLP_PATH,path.join(ROOT,'.venv',process.platform==='win32'?'Scripts/yt-dlp.exe':'bin/yt-dlp'),'yt-dlp'];
  if(needs.has('ytDlp'))for(const candidate of candidates.filter(Boolean))try{await run(candidate,['--version'],{env:childEnv,windowsHide:true,timeout:5000,maxBuffer:16384});result.ytDlp=true;break;}catch{}
  return result;
}
