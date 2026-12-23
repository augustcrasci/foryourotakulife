import { spawn } from 'node:child_process';

import { DOWNLOAD_ROOT } from './download-path-utils.mjs';

const slug = process.argv[2];
const contentKey = process.argv[3] || null;

if (!slug) {
  console.error('Usage: node .\\scripts\\archive-youtube-program.mjs <youtube-slug> [video-id]');
  process.exit(1);
}

function runNodeScript(scriptPath, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath, ...args], {
      cwd: process.cwd(),
      stdio: 'inherit',
      windowsHide: true,
    });

    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${scriptPath} failed with exit code ${code}`));
      }
    });
  });
}

async function main() {
  try {
    await runNodeScript('./scripts/download-youtube-program.mjs', contentKey ? [slug, contentKey] : [slug]);
  } finally {
    await runNodeScript('./scripts/build-youtube-calendar.mjs');
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
