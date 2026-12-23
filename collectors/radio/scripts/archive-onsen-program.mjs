import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';

import {
  fetchOnsenProgramDetail,
  saveProgramMetadata,
} from './onsen-program-detail.mjs';
import { getProgramMetadataPath } from './onsen-utils.mjs';

const slug = process.argv[2];
const targetContentId = process.argv[3] ? Number(process.argv[3]) : null;

if (!slug) {
  console.error('Usage: node .\\scripts\\archive-onsen-program.mjs <program-slug> [content-id]');
  process.exit(1);
}

async function readExistingFavoriteFlag(metadataPath) {
  try {
    const program = JSON.parse(await readFile(metadataPath, 'utf8'));
    return Boolean(program.isFavorited);
  } catch {
    return false;
  }
}

function runNodeScript(scriptPath, args = []) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [scriptPath, ...args],
      {
        cwd: process.cwd(),
        stdio: ['ignore', 'inherit', 'inherit'],
        windowsHide: true,
      },
    );

    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
        return;
      }
      reject(new Error(`${scriptPath} exited with code ${code}`));
    });
  });
}

async function main() {
  const metadataPath = getProgramMetadataPath(slug);
  const isFavorited = await readExistingFavoriteFlag(metadataPath);

  console.log(`[archive] refresh metadata: ${slug}`);
  const program = await fetchOnsenProgramDetail(slug, undefined, { isFavorited });
  const outputPath = await saveProgramMetadata(program);

  console.log(`[archive] metadata saved: ${outputPath}`);
  console.log(`[archive] downloadable=${program.contents.filter((content) => content.streamingUrl).length}`);
  console.log(`[archive] premiumLocked=${program.contents.filter((content) => content.premium && !content.streamingUrl).length}`);
  console.log(targetContentId
    ? `[archive] download start: ${slug} #${targetContentId}`
    : `[archive] download start: ${slug}`);

  await runNodeScript(
    './scripts/download-onsen-program.mjs',
    targetContentId ? [slug, String(targetContentId)] : [slug],
  );

  console.log('[archive] rebuild calendar');
  await runNodeScript('./scripts/build-radio-calendar.mjs');

  console.log(targetContentId
    ? `[archive] done: ${slug} #${targetContentId}`
    : `[archive] done: ${slug}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
