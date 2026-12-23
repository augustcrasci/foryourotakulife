import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createApp } from '../server/app.mjs';
import { publicMetadata } from '../server/public-data.mjs';
import { publicApi } from '../web/public-client.js';
import { readAllPages } from '../web/calendar-data.js';
import { castMatches } from '../web/pages/cast-radio.js';

test('배포 관리자 수집은 인증 후 실행하고 새 색인에도 다운로드 정보가 섞이지 않는다',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'otaku-admin-test-')),radio=path.join(dir,'radio'),token='test-admin-token-'.repeat(3);
 await mkdir(path.join(radio,'scripts'),{recursive:true});await mkdir(path.join(radio,'data'));
 const data={dataset:{generatedAt:'2026-09-12T00:00:00Z'},entries:[{id:'one',title:'Public show',performers:[],schedule:{cadence:'weekly',daysOfWeek:['SAT']},contents:[{id:'ep',displayDate:'2026-09-12',downloaded:true,downloadable:true}]}]};
 await writeFile(path.join(radio,'scripts/fetch-onsen-all-programs.mjs'),`import {writeFile} from 'node:fs/promises';await writeFile('data/radio_schedule.json',${JSON.stringify(JSON.stringify(data))});`);
 await writeFile(path.join(radio,'scripts/build-radio-calendar.mjs'),'// Fixture already built');
 const app=createApp({publicMode:true,adminToken:token,collectorRoot:dir,dataDir:path.join(dir,'store'),radioPath:radio,animePath:dir,imasPath:dir});
 await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port,headers={Authorization:'Bearer '+token,'Content-Type':'application/json'};
 try{
  assert.equal((await fetch(base+'/api/admin/refresh')).status,401);
  assert.equal((await fetch(base+'/api/admin/history')).status,401);
  assert.equal((await fetch(base+'/api/admin/refresh',{method:'POST',headers,body:JSON.stringify({source:'onsen'})})).status,202);
  const deadline=Date.now()+10000;let job;
  do{await new Promise(r=>setTimeout(r,50));const data=await(await fetch(base+'/api/admin/refresh',{headers})).json();job=data.jobs[0];assert.ok(Date.now()<deadline);}while(['running','queued'].includes(job.state));
  assert.equal(job.state,'done');const list=await(await fetch(base+'/api/radio')).json();assert.equal(list.total,1);assert.equal(list.items[0].downloadedCount,0);
  const detail=await(await fetch(base+'/api/program?id='+list.items[0].id)).json();assert.equal(detail.items[0].downloaded,false);assert.equal(detail.items[0].downloadable,false);
  assert.equal((await fetch(base+'/api/archive',{method:'POST',headers,body:'{}'})).status,403);
 }finally{await app.close();assert.ok(dir.startsWith(path.resolve(os.tmpdir())+path.sep));await rm(dir,{recursive:true,force:true});}
});

test('배포 서버는 다운로드·수집·개인 조회·모든 변경을 직접 요청해도 거부한다', async () => {
  const dir=await mkdtemp(path.join(os.tmpdir(),'otaku-public-test-'));
  const app=createApp({publicMode:true,dataDir:dir,radioPath:dir,animePath:dir,imasPath:dir});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+app.server.address().port;
  try {
    assert.equal(app.index(true),false);assert.equal(app.indexing.running,false);
    for(const method of ['GET','POST'])for(const endpoint of ['/api/radio/connect','/api/archive','/api/refresh','/api/history/collect','/api/reindex','/api/export','/api/records','/api/legacy-radio','/api/jobs','/api/import']) {
      const r=await fetch(base+endpoint,{method,headers:{Origin:base,'Content-Type':'application/json'},...(method==='POST'?{body:'{}'}:{})});assert.equal(r.status,403,method+' '+endpoint);
    }
    assert.equal((await fetch(base+'/api/favorites',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:'{}'})).status,403);
    const health=await(await fetch(base+'/api/health')).json();assert.equal(health.edition,'public');assert.equal(health.workspace,undefined);
    const status=await(await fetch(base+'/api/status')).json();assert.equal(status.downloads.connected,false);assert.equal(status.favoriteCount,0);
    assert.equal((await fetch(base+'/data/index.sqlite')).status,404);
  } finally {await app.close();assert.ok(dir.startsWith(path.resolve(os.tmpdir())+path.sep));await rm(dir,{recursive:true,force:true});}
});

test('공개 메타데이터는 인증·파일·다운로드 상태를 제거하고 캐스트와 공식 링크를 유지한다',()=>{
  const clean=publicMetadata({title:'Show',downloaded:true,downloadable:true,downloadedCount:9,favorite:true,token:'SECRET',relativePath:'downloads/file.mp3',fileName:'private.mp3',notes:'C:\\Users\\someone\\private',url:'https://example.com/file?token=SECRET',officialUrl:'https://example.com/program',cast:{hosts:[{id:'1',name:'Host'}]},image:'https://example.com/image?v=123'});
  assert.equal(clean.downloaded,false);assert.equal(clean.downloadable,false);assert.equal(clean.downloadedCount,0);assert.equal(clean.url,'');assert.equal(clean.notes,'');assert.equal(clean.officialUrl,'https://example.com/program');assert.equal(clean.cast.hosts[0].name,'Host');assert.doesNotMatch(JSON.stringify(clean),/SECRET|private|someone/);
});

test('배포 좋아요는 브라우저별로 저장하고 모든 API 페이지에서 필터링한다',async()=>{
  const previous=globalThis.localStorage, values=new Map();globalThis.localStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
  const items=Array.from({length:151},(_,i)=>({id:'anime:'+i,title:'Show '+i,source:'anime'}));let calls=0;
  const request=async(raw,options)=>{assert.notEqual(options?.method,'POST');calls++;const p=new URL(raw,'http://test').searchParams,limit=Number(p.get('limit')||50),page=Number(p.get('page')||1);return{items:items.slice((page-1)*limit,page*limit),total:items.length,limit,page};};
  try {
    await publicApi('/api/works?page=2&limit=100',{},request);
    await publicApi('/api/favorites',{method:'POST',body:JSON.stringify({id:'anime:150',favorite:true})},request);
    const result=await publicApi('/api/works?favorites=1',{},request);assert.equal(result.total,1);assert.equal(result.items[0].id,'anime:150');assert.equal(result.items[0].favorite,true);
    values.clear();assert.equal((await publicApi('/api/favorites',{},request)).total,0);assert.equal(calls,3);
  }finally{globalThis.localStorage=previous;}
});

test('캐스트 요일별 방송 검색은 진행자와 회차 인물을 함께 찾는다',()=>{
  const item={title:'Broadcast',programPersonalities:[{name:'Host'}],cast:{episodePeople:[{name:'Guest'}],notes:'absence'}};
  assert.ok(castMatches(item,' host '));assert.ok(castMatches(item,'GUEST'));assert.ok(castMatches(item,'absence'));assert.equal(castMatches(item,'missing'),false);
});

test('배포 내 관심은 50개를 넘어도 전부 읽으며 홈 애니 일정에서 바로 좋아요를 저장한다',async()=>{
 const previous=globalThis.localStorage,values=new Map();globalThis.localStorage={getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};
 const items=Array.from({length:151},(_,i)=>({id:'onsen:program:public-'+i,title:'Show '+i,source:'onsen'}));
 values.set('otaku-public-favorites-v1',JSON.stringify(Object.fromEntries(items.map(x=>[x.id,x]))));
 const request=async raw=>{if(raw.startsWith('/api/favorite-metadata?')){const ids=new Set(new URL(raw,'http://test').searchParams.get('ids').split(','));return {items:items.filter(x=>ids.has(x.id))};}assert.match(raw,/^\/api\/work\?id=anime/);return{id:'anime:work:from-home',source:'anime',title:'Home work'};};
 try{const all=await readAllPages('/api/favorites',new AbortController().signal,(p,o)=>publicApi(p,o,request));assert.equal(all.length,151);await publicApi('/api/favorites',{method:'POST',body:JSON.stringify({id:'anime:work:from-home',favorite:true})},request);assert.equal((await publicApi('/api/favorites',{},request)).total,152);}finally{globalThis.localStorage=previous;}
});
