import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,cp,mkdir,writeFile,readFile,readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createServer} from 'node:http';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {setTimeout as delay} from 'node:timers/promises';
import {ROOT} from '../server/config.mjs';
import {createApp} from '../server/app.mjs';
import {downloadConfig,desktopEnvironment,createDesktopDownloads} from '../server/desktop-downloads.mjs';
import {setPriority} from '../server/radio-priority.mjs';

async function fixture(t){
  const dir=await mkdtemp(path.join(os.tmpdir(),'radio-local-'));
  const cleanup=[];
  t.after(async()=>{
    for(const close of cleanup.reverse())await close();
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  });
  const collectorRoot=path.join(dir,'collectors');
  return {cleanup,desktopMode:true,desktopDownloads:true,dataDir:path.join(dir,'desktop'),collectorRoot,
    radioPath:path.join(collectorRoot,'radio'),animePath:dir,imasPath:dir};
}
test('PC 다운로드 설정은 해당 방송처에만 전달하고 웹 모드와 상태 응답에는 노출하지 않는다',async t=>{
  const c=await fixture(t);
  const secret='test_session=unit-example';
  const result=downloadConfig(c,{ONSEN_COOKIE:secret,folder:path.join(c.imasPath,'audio')});
  assert.equal(result.configured.ONSEN_COOKIE,true);
  assert.ok(!JSON.stringify(result).includes(secret));
  assert.equal(desktopEnvironment(c,'onsen').ONSEN_COOKIE,secret);
  assert.equal(desktopEnvironment(c,'youtube').ONSEN_COOKIE,undefined);
  assert.equal(desktopEnvironment({...c,publicMode:true},'onsen').ONSEN_COOKIE,undefined);
  assert.throws(()=>downloadConfig({...c,publicMode:true}),/PC/);
  assert.throws(()=>downloadConfig(c,{folder:'../go'}));
  assert.throws(()=>downloadConfig(c,{FFMPEG_PATH:'other'}));
  assert.throws(()=>downloadConfig(c,{QLOVER_COOKIE:'Cookie: foo=s'}));
  assert.equal(downloadConfig(c,{ONSEN_COOKIE:null}).configured.ONSEN_COOKIE,false);
});
test('대기열은 중복과 우선순위 변경을 확인하며 실패한 원본 로그를 노출하지 않는다',async t=>{
  const c=await fixture(t),started=[];
  let release;
  const hold=new Promise(resolve=>release=resolve);
  const q=createDesktopDownloads(c,async()=>{},{execute:async(c,j)=>{started.push(j.slug);await hold;throw Error('login private-value');}});
  const item={title:'One',source:'onsen',slug:'one',contentKey:'43',downloadable:true};
  await q.enqueue(item);await q.enqueue(item);
  await assert.rejects(q.enqueue({...item,slug:'../bad'}));
  const alt={...item,title:'Two',slug:'two'},main={...alt,slug:'two-main',source:'culuchera'};
  await q.enqueue(alt);
  assert.equal((await q.status()).queueLength,2);
  setPriority(c.radioPath,[alt,main],main);
  release();
  for(let i=0;i<100&&q.busy();i++)await delay(30);
  assert.deepEqual(started,['one']);
  const state=await q.status();
  assert.equal(state.history.length,2);
  assert.equal(state.history[0].status,'failed');
  assert.ok(!JSON.stringify(state).includes('private-value'));
});
test('로컬 합성 미디어 한 회차를 실제 yt-dlp 작업으로 저장하고 보관함에 반영한다',{skip:!process.env.OTAKU_TEST_MEDIA,timeout:60000},async t=>{
  const c=await fixture(t),dir=c.radioPath,exec=promisify(execFile);
  await cp(path.join(ROOT,'collectors/radio/scripts'),path.join(dir,'scripts'),{recursive:true});
  const programs=path.join(dir,'data/youtube/programs');
  await mkdir(programs,{recursive:true});
  const media=path.join(dir,'tone.m4a');
  await exec('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=frequency=440:duration=1','-c:a','aac',media],{windowsHide:true});
  const bytes=await readFile(media);
  const http=createServer((req,res)=>{res.setHeader('Content-Type','audio/mp4');res.setHeader('Content-Length',bytes.length);res.end(bytes);});
  await new Promise(r=>http.listen(0,'127.0.0.1',r));
  c.cleanup.push(()=>http.close());
  const slug='youtube-fixture',contentCode='fixture1234';
  const program={slug,source:'youtube',title:'Fixture',channelSlug:'youtube-agqr',channelTitle:'Test',contents:[
    {contentCode,title:'Tone',downloadable:true,webpageUrl:'http://127.0.0.1:'+http.address().port+'/tone.m4a',durationSeconds:1,uploadDate:'20261101'}
  ]};
  await writeFile(path.join(programs,slug+'.json'),JSON.stringify(program));
  await exec(process.execPath,['scripts/build-youtube-calendar.mjs'],{cwd:dir,windowsHide:true});
  const {cleanup,...config}=c;
  const app=createApp(config,{autoIndex:false});
  cleanup.push(()=>app.close());
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  const base='http://127.0.0.1:'+app.server.address().port;
  const post=(route,data)=>fetch(base+route,{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify(data)});
  const output=path.join(c.imasPath,'My radio');
  assert.equal((await post('/api/archive/settings',{folder:output})).status,200);
  app.index(true,['youtube']);await app.waitForIndex();
  const ep=JSON.parse(app.db.prepare('SELECT summary FROM episodes').get().summary);
  assert.ok(ep.downloadable);
  assert.equal((await post('/api/archive',{id:ep.id})).status,202);
  let status;
  do{await delay(200);status=(await (await fetch(base+'/api/jobs')).json()).downloads;}while(status.queueLength);
  assert.equal(status.history[0].status,'done',JSON.stringify(status.history));
  assert.equal(status.history[0].result.saved,1);
  const file=(await readdir(output,{recursive:true})).find(p=>p.endsWith('.m4a'));
  assert.ok(file);
  assert.deepEqual(await readFile(path.join(output,file)),bytes);
  assert.equal((await (await fetch(base+'/api/library')).json()).total,1);
  assert.ok((await (await post('/api/archive',{id:ep.id})).json()).skipped);
});

