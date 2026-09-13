import { readFileSync,existsSync } from 'node:fs';
import {createHash} from 'node:crypto';
import {bootstrap} from './bootstrap.mjs';
import path from 'node:path';
import { ROOT } from './config.mjs';
import { createApp } from './app.mjs';

if(existsSync(path.join(ROOT,'.env.local')))process.loadEnvFile(path.join(ROOT,'.env.local'));

// A release always starts in public mode; local configuration is never loaded.
const manifest = JSON.parse(readFileSync(path.join(ROOT, 'release-manifest.json'), 'utf8'));
if (manifest.edition !== 'public' || manifest.schema !== 1) throw Error('검증된 배포 패키지에서 실행해 주세요.');
const port = Number(process.env.PORT || 4320);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('PORT must be between 1024 and 65535');
const collectorRoot = path.join(ROOT, 'collectors');
const config = { publicMode: true, adminToken: process.env.OTAKU_ADMIN_TOKEN || '', collectorRoot, port, dataDir: path.join(ROOT, 'data'), radioPath: path.join(collectorRoot, 'radio'), animePath: path.join(collectorRoot, 'anime'), imasPath: path.join(collectorRoot, 'imas'),publicInstanceId:createHash('sha256').update(ROOT.replaceAll('\\','/').toLowerCase()).digest('hex') };
bootstrap(config);
const app=createApp(config,{autoIndex:false});
app.server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`Public edition ready on port ${port}; snapshot ${manifest.createdAt}`));
for (const signal of ['SIGINT','SIGTERM']) process.on(signal, async () => { await app.close(); process.exit(0); });
