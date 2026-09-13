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
for(const file of files){
  if(/(^|\/)(data|private|downloads|backups|logs|\.venv|node_modules)(\/|$)|(^|\/)\.env(?:\.|$)|\.(sqlite(?:-wal|-shm)?|db|pem|key)$/i.test(file)&&file!=='.env.example')failures.push({file,reason:'private/runtime file'});
  if(readFileSync(path.join(ROOT,file)).length>95*1024*1024)failures.push({file,reason:'oversized Git file'});
}
const manifest=JSON.parse(readFileSync(path.join(ROOT,'seed/manifest.json'),'utf8'));
for(const file of manifest.files){if(!files.includes('seed/'+file.name))failures.push({file:file.name,reason:'missing seed'});if(createHash('sha256').update(readFileSync(path.join(ROOT,'seed',file.name))).digest('hex')!==file.sha256)failures.push({file:file.name,reason:'checksum mismatch'});}
const pkg=JSON.parse(readFileSync(path.join(ROOT,'package.json'),'utf8'));
if(!pkg.scripts.start.includes('server/public-main.mjs')||existsSync(path.join(ROOT,'server/main.mjs')))failures.push({reason:'non-public entry point'});
if(/spawn|archive-program/.test(readFileSync(path.join(ROOT,'server/radio-bridge.mjs'),'utf8')))failures.push({reason:'downloader bridge implementation'});
if(!readFileSync(path.join(ROOT,'web/index.html'),'utf8').includes('data-edition="public"'))failures.push({reason:'public UI flag missing'});
console.log(JSON.stringify({files:files.length,seedFiles:manifest.files.length,failures},null,2));
if(failures.length)process.exitCode=1;
