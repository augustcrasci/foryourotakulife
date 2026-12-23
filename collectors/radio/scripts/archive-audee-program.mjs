import path from 'node:path';
import { spawn } from 'node:child_process';

import { DOWNLOAD_ROOT } from './download-path-utils.mjs';

const slug = process.argv[2];
const contentCode = process.argv[3] || null;

if (!slug) {
  console.error('Usage: node .\\scripts\\archive-audee-program.mjs <audee-slug> [content-code]');
  process.exit(1);
}

function runNodeScript(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: process.cwd(),
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true,
    });

    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${args.join(' ')} exited with code ${code}`));
      }
    });
  });
}

async function main() {
  const metadataPath = path.join(process.cwd(), 'data', 'audee', 'programs', `${slug}.json`);
  const downloadRoot = DOWNLOAD_ROOT;

  let downloadError;
  try {
    await runNodeScript([
      './scripts/download-audee-program.mjs', slug,
      ...(contentCode ? [contentCode] : []), metadataPath, downloadRoot,
    ]);
  } catch (error) {
    downloadError = error;
  }
  await runNodeScript(['./scripts/build-audee-calendar.mjs']);
  if (downloadError) throw downloadError;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
