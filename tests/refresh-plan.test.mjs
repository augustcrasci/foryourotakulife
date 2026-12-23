import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createApp} from '../server/app.mjs';
import {refreshPlan,requiredTools} from '../server/refresh-plan.mjs';

test('공개 방송에는 계정이 필요 없고 선택한 갱신에 필요한 도구만 검사한다',()=>{
  assert.deepEqual([...requiredTools('radiko')],[]);
  assert.deepEqual([...requiredTools('youtube')],['ytDlp']);
  assert.deepEqual(refreshPlan('anime',{python:true,packages:true,mal:'missing'}).missing,['mal']);
  assert.deepEqual(refreshPlan('imas-all',{python:true,packages:true}).ready,['imasdb']);
  assert.deepEqual(refreshPlan('all',{python:true,packages:true,browser:true,ytDlp:true,mal:'missing'}).blocked,['anime']);
  assert.deepEqual(refreshPlan('all',{}).ready,['onsen','qlover','culuchera','radiko','audee','imasdb']);
  assert.throws(()=>refreshPlan('invalid',{}),/지원하지/);
});
test('첫 실행 상태는 설치별로 저장되고 웹 방문자에게 로컬 설정 API를 제공하지 않는다',async()=>{
  const dir=await mkdtemp(path.join(tmpdir(),'otaku-setup-'));
  try{
    for(const [mode,first] of [['desktop',true],['desktop',false],['hosted',null]]){
      const app=createApp({desktopMode:mode==='desktop',publicMode:mode==='hosted',dataDir:dir,radioPath:dir,animePath:dir,imasPath:dir},{autoIndex:false});
      try{
        await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
        const url='http://127.0.0.1:'+app.server.address().port;
        const post=(route,body={})=>fetch(url+route,{method:'POST',headers:{Origin:url,'Content-Type':'application/json'},body:JSON.stringify(body)});
        const plan=await fetch(url+'/api/setup/requirements?source=onsen');
        if(first===null){
          assert.equal(plan.status,403);
          assert.equal((await post('/api/setup/welcome')).status,403);
          continue;
        }
        assert.deepEqual((await plan.json()).missing,[]);
        assert.equal((await (await fetch(url+'/api/settings')).json()).firstRun,first);
        assert.equal((await post('/api/setup/welcome')).status,200);
        assert.equal((await post('/api/refresh',{source:'radio',only:['anime']})).status,400);
        assert.equal((await post('/api/refresh',{source:'all',only:[]})).status,400);
      }finally{await app.close();}
    }
  }finally{await rm(dir,{recursive:true,force:true});}
});
