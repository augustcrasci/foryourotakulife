import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {bootstrap} from '../server/bootstrap.mjs';
import {createApp} from '../server/app.mjs';
import {ROOT} from '../server/config.mjs';

test('clean install restores public seed and blocks personal APIs even for the administrator',async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'otaku-public-seed-'));
  const config={dataDir:path.join(dir,'data'),collectorRoot:path.join(dir,'collectors'),radioPath:dir,animePath:dir,imasPath:dir,publicMode:true,adminToken:'fixture-admin-'.repeat(4)};
  let app;
  try{
    assert.equal(bootstrap(config,path.join(ROOT,'seed')).length,3);assert.deepEqual(bootstrap(config,path.join(ROOT,'seed')),[]);
    app=createApp(config,{autoIndex:false});await new Promise(r=>app.server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+app.server.address().port;
    for(const endpoint of ['/api/radio','/api/works','/api/people']){const response=await fetch(base+endpoint);assert.equal(response.status,200);assert.ok((await response.json()).total>0);}
    for(const endpoint of ['/api/radio-sources','/api/service-import','/api/archive','/api/archive/settings','/api/archive/priority','/api/archive/favorites','/api/library','/api/favorites/restore','/api/source-settings','/api/setup/install'])for(const method of ['GET','POST'])assert.equal((await fetch(base+endpoint,{method,headers:{Origin:base,Authorization:'Bearer '+config.adminToken,'Content-Type':'application/json'},...(method==='POST'?{body:'{}'}:{})})).status,403);
    assert.equal((await fetch(base+'/api/admin/refresh',{headers:{Authorization:'Bearer '+config.adminToken}})).status,200);
    assert.equal((await fetch(base+'/api/admin/refresh')).status,401);
  }finally{await app?.close();assert.ok(path.resolve(dir).startsWith(path.resolve(os.tmpdir())+path.sep));await rm(dir,{recursive:true,force:true});}
});
