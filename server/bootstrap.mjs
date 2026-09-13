import { existsSync, readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { ROOT } from './config.mjs';

export function bootstrap(config, seedRoot = path.join(ROOT, 'seed')) {
  if (!existsSync(path.join(seedRoot, 'manifest.json'))) return [];
  const manifest = JSON.parse(readFileSync(path.join(seedRoot, 'manifest.json'), 'utf8'));
  if (manifest.schema !== 1) throw Error('기본 DB 버전을 확인해 주세요.');
  const targets = [['index.sqlite',path.join(config.dataDir,'index.sqlite')],['history.sqlite',path.join(config.dataDir,'history.sqlite')]];
  if (config.collectorRoot) targets.push(['anime_schedule.json',path.join(config.collectorRoot,'anime/data/anime_schedule.json')]);
  const restored = [];
  for (const [name, target] of targets) {
    if (existsSync(target)) continue; // Never overwrite a user's working databases.
    const entry = manifest.files.find(f=>f.name===name+'.gz');
    if (!entry) throw Error('기본 DB 구성 파일을 확인해 주세요.');
    const data = readFileSync(path.join(seedRoot, entry.name));
    if (createHash('sha256').update(data).digest('hex') !== entry.sha256) throw Error('기본 DB 파일이 손상되었습니다.');
    mkdirSync(path.dirname(target), {recursive:true});
    const temp = target + '.seed-' + process.pid + '.tmp';
    try { writeFileSync(temp,gunzipSync(data)); if (!existsSync(target)) { renameSync(temp,target); restored.push(name); } } finally { if (existsSync(temp)) unlinkSync(temp); }
  }
  return restored;
}
