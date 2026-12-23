import path from 'node:path';
import {ROOT} from '../server/config.mjs';
import {bootstrap} from '../server/bootstrap.mjs';
const restored=bootstrap({dataDir:path.join(ROOT,'data',process.argv.includes('--desktop')?'desktop':''),collectorRoot:path.join(ROOT,'collectors')});
console.log(`Baseline ready (${restored.length} restored files).`);
