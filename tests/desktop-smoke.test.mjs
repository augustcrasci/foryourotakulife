import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {bootstrap} from '../server/bootstrap.mjs';
import {createApp} from '../server/app.mjs';
import {matchServiceItems} from '../server/service-import.mjs';
import {checkMal} from '../server/source-check.mjs';

test('desktop without enabled download workers keeps settings offline and rejects remote writes and file operations',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'otaku-desktop-'));
  const config={desktopMode:true,publicMode:false,dataDir:path.join(dir,'desktop'),collectorRoot:path.join(dir,'collectors'),radioPath:dir,animePath:dir,imasPath:dir};
  let app;
  async function open(){
    app=createApp(config,{autoIndex:false});
    await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
    return 'http://127.0.0.1:'+app.server.address().port;
  }
  try{
    assert.equal(bootstrap(config).length,3);
    let base=await open();
    const post=(route,data,origin=base)=>fetch(base+route,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data)});
    assert.match(await (await fetch(base+'/settings')).text(),/data-edition="desktop"/);
    assert.equal((await (await fetch(base+'/api/health')).json()).edition,'desktop');
    assert.ok((await (await fetch(base+'/api/works')).json()).total>0);
    for(const route of ['/api/archive','/api/archive/favorites','/api/radio/connect','/api/library','/api/library/files','/api/legacy-radio']){
      assert.equal((await post(route,{})).status,403);
    }
    assert.equal((await post('/api/settings',{startPage:'/radio'},'https://example.org')).status,403);
    assert.equal((await post('/api/settings',{startPage:'/radio'})).status,200);
    for(const key of ['PYTHON_PATH','YTDLP_PATH','AUDEE_COOKIE'])assert.equal((await post('/api/source-settings',{[key]:'unsafe'})).status,400);
    const onsen=app.db.prepare("SELECT summary FROM programs WHERE source='onsen' AND json_extract(summary,'$.platformUrl') LIKE 'https://www.onsen.ag/program/%' LIMIT 1").get();
    const program=JSON.parse(onsen.summary);
    const slug=new URL(program.platformUrl).pathname.split('/').pop();
    assert.equal(matchServiceItems('onsen',[slug],id=>id===program.id?program:null).data.items[0].id,program.id);
    const channels=await (await fetch(base+'/api/radio-sources')).json();
    const change={source:'youtube',action:'add',revision:channels.youtube.revision,item:{url:'@test-channel'}};
    assert.equal((await post('/api/radio-sources',change,'https://example.org')).status,403);
    assert.equal((await post('/api/radio-sources',change)).status,200);
    const bad=await post('/api/service-import',{source:'anime',ids:['bad']});
    assert.equal(bad.status,400);
    assert.equal((await post('/api/service-import',{source:'onsen',action:'read'})).status,400);
    const id='test-id-123456789';
    const saved=await post('/api/source-settings',{MAL_CLIENT_ID:id});
    assert.equal(saved.status,200);assert.ok(!(await saved.text()).includes(id));
    await app.close();app=null;
    assert.deepEqual(bootstrap(config),[]);
    base=await open();
    assert.ok((await (await fetch(base+'/api/radio-sources')).json()).youtube.items.some(c=>c.slug==='youtube-test-channel'));
    assert.equal((await fetch(base+'/',{redirect:'manual'})).headers.get('location'),'/radio');
    assert.equal((await (await fetch(base+'/api/source-settings')).json()).fields.MAL_CLIENT_ID.savedHere,true);
    let actual;
    const valid=await checkMal(config,{},async (url,opts)=>{actual={url,opts};return Response.json({id:1});});
    assert.ok(valid.ok);assert.equal(new URL(actual.url).hostname,'api.myanimelist.net');
    assert.equal(actual.opts.headers['X-MAL-CLIENT-ID'],id);
    for(const status of [401,403,429,500]){
      const result=await checkMal(config,{},async()=>new Response(id,{status}));
      assert.ok(!result.ok&&!JSON.stringify(result).includes(id));
    }
    assert.equal((await (await post('/api/source-settings',{MAL_CLIENT_ID:null})).json()).fields.MAL_CLIENT_ID.savedHere,false);
  } finally {await app?.close();await rm(dir,{recursive:true,force:true});}
});
