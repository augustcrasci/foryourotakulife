import { spawn } from 'node:child_process';
import { mkdir, open, access, writeFile, rename, readFile } from 'node:fs/promises';
import { writeSync } from 'node:fs';
import {existsSync,readFileSync,mkdirSync,writeFileSync,renameSync} from 'node:fs';
import {execFile} from 'node:child_process';
import path from 'node:path';
import { collectImasDb } from './imasdb.mjs';
import { ROOT } from './config.mjs';
import { sourceEnvironment } from './source-settings.mjs';

export function createRefresh(config, onChanged) {
  const jobs = new Map(); const waiting = []; const children=new Map(); let active = 0;
  const stateFile=path.join(config.dataDir,'refresh/jobs.json');
  try{for(const old of JSON.parse(readFileSync(stateFile,'utf8'))){if(!old||typeof old.source!=='string')continue;if(['queued','running'].includes(old.state)){old.state='interrupted';old.message='서버 종료로 중단됐습니다. 다시 갱신해 주세요.';}jobs.set(old.source,old);}}catch{}
  const persist=()=>{try{mkdirSync(path.dirname(stateFile),{recursive:true});writeFileSync(stateFile+'.tmp',JSON.stringify([...jobs.values()]));renameSync(stateFile+'.tmp',stateFile);}catch{}};
  const stopChild=id=>{const child=children.get(id);if(!child?.pid)return;if(process.platform==='win32')execFile('taskkill',['/PID',String(child.pid),'/T','/F'],{windowsHide:true,timeout:5000},error=>{if(error&&children.get(id)===child)child.kill('SIGTERM');});else child.kill('SIGTERM');};
  const checkCancelled=id=>{if(jobs.get(id)?.cancelRequested)throw Error('cancelled');};
  const pipelines = {
    onsen: ['fetch-onsen-all-programs.mjs', 'build-radio-calendar.mjs'],
    qlover: ['fetch-qlover-all-programs.mjs', 'build-qlover-calendar.mjs'],
    culuchera: ['fetch-culuchera-programs.mjs', 'build-culuchera-calendar.mjs'],
    youtube: ['fetch-youtube-programs.mjs', 'fetch-fanbox-programs.mjs', 'backfill-youtube-dates.mjs', 'build-youtube-calendar.mjs'],
    radiko: ['fetch-radiko-variants.mjs', 'build-radiko-calendar.mjs'],
    audee: ['fetch-audee-programs.mjs', 'build-audee-calendar.mjs']
  };
  async function runProcess(command, args, cwd, id, onStage = () => {}) {
    checkCancelled(id);
    await mkdir(path.join(cwd, 'data'), { recursive: true });
    const env = { ...sourceEnvironment(config, id), PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', PLAYWRIGHT_BROWSERS_PATH: config.playwrightBrowsersPath || process.env.PLAYWRIGHT_BROWSERS_PATH || path.join(ROOT, 'data/python-browsers') };
    delete env.OTAKU_ADMIN_TOKEN;
    const bundledYtDlp=path.join(ROOT,'.venv',process.platform==='win32'?'Scripts/yt-dlp.exe':'bin/yt-dlp');
    if(!env.YTDLP_PATH&&existsSync(bundledYtDlp))env.YTDLP_PATH=bundledYtDlp;
    if (config.publicMode) env.RADIO_DOWNLOAD_PARENT_DIR = path.join(config.dataDir, 'disabled-downloads');
    if (id === 'anime' && !env.MAL_CLIENT_ID) throw new Error('애니 갱신에는 서버 환경의 MAL_CLIENT_ID가 필요합니다.');
    await mkdir(path.join(config.dataDir, 'logs'), { recursive: true });
    const log = await open(path.join(config.dataDir, `logs/refresh-${id}.log`), 'a');
    try { await new Promise((resolve, reject) => {
      const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', log.fd], env });
      children.set(id,child);const timeout=setTimeout(()=>{const job=jobs.get(id);job.timedOut=true;stopChild(id);},30*60*1000);
      let buffer = '';
      child.stdout.on('data', chunk => { writeSync(log.fd, chunk); buffer = (buffer + chunk.toString('utf8')).slice(-8192); const lines = buffer.split('\n'); buffer = lines.pop(); for (const line of lines) {const progress=line.match(/\[(\d+)\/(\d+)\]/);if(progress){jobs.get(id).message=`프로그램 ${progress[1]} / ${progress[2]}개 확인 중`;persist();}const partial=line.match(/Done\. success=(\d+) fail=(\d+)/);if(partial&&Number(partial[2]))jobs.get(id).partialFailures=Number(partial[2]); try { onStage(JSON.parse(line).stage); } catch {} } });
      const cleanup=()=>{clearTimeout(timeout);children.delete(id);};child.on('error', e=>{cleanup();reject(e);}); child.on('close', code => {cleanup();code === 0 ? resolve() : reject(new Error(`수집기 종료 코드 ${code}`));});
    }); } finally { await log.close(); }
  }
  const group = id => ['qlover', 'audee'].includes(id) ? 'shared-auth' : id;
  async function processQueue() {
    while (active < 2) {
      const position = waiting.findIndex(id => ![...jobs.values()].some(j => j.state === 'running' && group(j.source) === group(id)));
      if (position < 0) break;
      const id = waiting.splice(position, 1)[0], job = jobs.get(id); active++; job.state = 'running'; job.message = '원본 자료 수집 중'; job.startedAt = new Date().toISOString();persist();
      void (async () => {
        try {
          if (id === 'imasdb') await collectImasDb(config, { onProgress: message => { job.message = message; } });
          else if (['anime', 'imas'].includes(id)) {
            const python = config.pythonPath || sourceEnvironment(config,id).PYTHON_PATH || path.join(ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python'); await access(python);
            const stages = { 'Syncing MAL seasons.': '분기별 작품 수집 중', 'Enriching missing credits.': '누락된 캐스트 확인 중', 'Loading source data.': '수집 자료 읽는 중', 'Building compiled data.': '화면용 자료 정리 중', 'Saving build artifacts.': '갱신 자료 저장 중', 'Update complete.': '화면에 반영 중' };
            await runProcess(python, id === 'anime' ? [path.join(ROOT, 'scripts/refresh-anime.py')] : [path.join(ROOT, 'scripts/refresh-imas.py')], config.collectorRoot ? path.join(config.collectorRoot, id) : id === 'anime' ? config.animePath : config.imasPath, id, stage => { if (stages[stage]) job.message = stages[stage]; });
          } else for (const script of pipelines[id]) { job.message = script.startsWith('build') ? '화면용 자료 정리 중' : '원본 자료 수집 중'; const radio = config.collectorRoot ? path.join(config.collectorRoot, 'radio') : config.radioPath; await runProcess(process.execPath, [path.join(radio, 'scripts', script)], radio, id); }
          checkCancelled(id);if(job.partialFailures)throw Error('partial');
          const directory = path.join(config.dataDir, 'refresh'); await mkdir(directory, { recursive: true });
          const file = path.join(directory, `${id}.json`); await writeFile(file + '.tmp', JSON.stringify({ completedAt: new Date().toISOString() })); await rename(file + '.tmp', file);
          job.message = '화면에 반영 중'; await onChanged(id); job.state = 'done'; job.message = '갱신 완료';
        } catch (error) { job.state = job.cancelRequested?'cancelled':'failed'; job.message = job.cancelRequested?'갱신을 취소했습니다. 마지막 정상 DB를 유지합니다.':job.partialFailures?`${job.partialFailures}개 프로그램 수집 실패로 반영을 보류했습니다. 다시 갱신해 주세요.`:job.timedOut?'30분 안에 완료되지 않아 중단했습니다. 다시 갱신해 주세요.':error.message.includes('MAL_CLIENT_ID')?'MAL Client ID가 없습니다. 소스 갱신 설정에서 입력해 주세요.':error.code==='ENOENT'?'수집 실행 파일이 없습니다. 수집 환경 확인과 설치를 실행해 주세요.':'갱신하지 못했습니다. 마지막 정상 DB를 유지합니다. 인증·환경을 확인하고 다시 갱신해 주세요.'; }
        finally { active--; job.finishedAt = new Date().toISOString();persist(); processQueue(); }
      })();
    }
  }
  function start(source) {
    const groups={all:[...Object.keys(pipelines),'anime','imas','imasdb'],radio:Object.keys(pipelines),'imas-all':['imas','imasdb']};
    if(Object.hasOwn(groups,source))return {jobs:groups[source].map(start),message:'갱신 대기열에 추가했습니다.'};
    if (![...Object.keys(pipelines), 'anime', 'imas', 'imasdb'].includes(source)) throw Object.assign(new Error('지원하지 않는 수집 소스입니다.'), { status: 400 });
    const existing = jobs.get(source); if (existing && ['queued', 'running'].includes(existing.state)) return existing;
    const job = { source, state: 'queued', message: '대기 중', createdAt: new Date().toISOString() }; jobs.set(source, job); waiting.push(source);persist(); processQueue(); return job;
  }
  return { start, status: () => [...jobs.values()],cancel(source){const job=jobs.get(source);if(!job||!['queued','running'].includes(job.state))return job||{state:'idle'};job.cancelRequested=true;job.message='갱신 취소 중';if(job.state==='queued'){waiting.splice(waiting.indexOf(source),1);job.state='cancelled';job.message='대기를 취소했습니다.';}else stopChild(source);persist();return job;}};
}
