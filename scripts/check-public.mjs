import {gunzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {readFileSync,readdirSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {ROOT} from '../server/config.mjs';
const excluded=new Set(['.git','.venv','data','node_modules','__pycache__','logs']);
function walk(dir){return readdirSync(dir,{withFileTypes:true}).flatMap(e=>excluded.has(e.name)||e.name==='.env.local'?[]:e.isDirectory()?walk(path.join(dir,e.name)):[path.relative(ROOT,path.join(dir,e.name)).replaceAll('\\','/')]);}
let files;
try{const gitRoot=execFileSync('git',['rev-parse','--show-toplevel'],{cwd:ROOT,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();if(path.resolve(gitRoot)!==path.resolve(ROOT))throw Error('not this repository');files=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{cwd:ROOT,encoding:'utf8'}).split('\0').filter(Boolean);}catch{files=walk(ROOT);}
const failures=[];
for(const provider of ['onsen','qlover','audee','culuchera','youtube','radiko']){
  for(const action of ['archive','download']){
    const file='collectors/radio/scripts/'+action+'-'+provider+'-program.mjs';
    if(!files.includes(file))failures.push({file,reason:'desktop worker missing'});
  }
}
for(const file of ['server/radio-download-metadata.mjs','server/ytdlp-update.mjs']){
  if(files.includes(file))failures.push({file,reason:'personal downloader module'});
}
if(!readFileSync(path.join(ROOT,'web/desktop.html'),'utf8').includes('data-edition="desktop"'))failures.push({reason:'desktop UI flag missing'});
for(const file of files){
  if(/(^|\/)(data|private|downloads|backups|logs|\.venv|node_modules)(\/|$)|(^|\/)\.env(?:\.|$)|\.(sqlite(?:-wal|-shm)?|db|pem|key)$/i.test(file)&&file!=='.env.example')failures.push({file,reason:'private/runtime file'});
  if(/(?:^|\/)(?:config\/local|source-settings|radio-priorities|viewer_user_data|cookies)\.(?:txt|json)$/i.test(file))failures.push({file,reason:'local settings'});
  if(readFileSync(path.join(ROOT,file)).length>95*1024*1024)failures.push({file,reason:'oversized Git file'});
}
const manifest=JSON.parse(readFileSync(path.join(ROOT,'seed/manifest.json'),'utf8'));
for(const file of manifest.files){if(!files.includes('seed/'+file.name))failures.push({file:file.name,reason:'missing seed'});if(createHash('sha256').update(readFileSync(path.join(ROOT,'seed',file.name))).digest('hex')!==file.sha256)failures.push({file:file.name,reason:'checksum mismatch'});}
const seeds=['index.sqlite.gz','history.sqlite.gz','anime_schedule.json.gz'];
if(manifest.files.length!==seeds.length||seeds.some(name=>!manifest.files.some(f=>f.name===name)))failures.push({reason:'unexpected seed manifest'});
for(const file of files.filter(f=>f.startsWith('seed/')&&f!=='seed/manifest.json')){
  if(!seeds.includes(file.slice(5))){failures.push({file,reason:'unexpected seed file'});continue;}
  const raw=gunzipSync(readFileSync(path.join(ROOT,file))).toString('utf8');
  if(/CREATE TABLE (?:IF NOT EXISTS )?["\u0060\[]?(favorites|settings|reviews|records|user_data)\b/i.test(raw)||
    /"(?:favorite|downloaded|downloadable|downloadedAsFreePart)"\s*:\s*true|"downloadedCount"\s*:\s*[1-9]/i.test(raw)||
    /"(?:cookie|password|access_token|refresh_token|client_secret|mal_client_id|relativePath)"\s*:|_session_id=|[A-Z]:[\\\/]+Users[\\\/]+/i.test(raw))
    failures.push({file,reason:'private data inside seed'});
}
const pkg=JSON.parse(readFileSync(path.join(ROOT,'package.json'),'utf8'));
if(!pkg.scripts.start.includes('server/public-main.mjs')||existsSync(path.join(ROOT,'server/main.mjs')))failures.push({reason:'non-public entry point'});
if(/spawn|archive-program/.test(readFileSync(path.join(ROOT,'server/radio-bridge.mjs'),'utf8')))failures.push({reason:'downloader bridge implementation'});
if(!readFileSync(path.join(ROOT,'web/index.html'),'utf8').includes('data-edition="public"'))failures.push({reason:'public UI flag missing'});
console.log(JSON.stringify({files:files.length,seedFiles:manifest.files.length,failures},null,2));
if(failures.length)process.exitCode=1;
