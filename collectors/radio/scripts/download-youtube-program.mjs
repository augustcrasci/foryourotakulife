import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { sanitizeFilename } from './onsen-utils.mjs';
import {
  downloadYoutubeVideo,
  getYoutubeProgramFolderName,
  getYoutubeProgramMetadataPath,
} from './youtube-utils.mjs';

import {
  DOWNLOAD_ROOT,
  getEpisodeMetadataDir,
  getProgramDownloadDir,
  sanitizeEpisodeBaseName,
} from './download-path-utils.mjs';
import { writeFileAtomic, writeJsonFileAtomic } from './safe-file-utils.mjs';

const slug = process.argv[2];
const targetContentCode = process.argv[3] || null;
const metadataPath = process.argv[4] || getYoutubeProgramMetadataPath(slug);
const outputRoot = process.argv[5] || DOWNLOAD_ROOT;
const MEDIA_EXTENSIONS = ['.mp4', '.mkv', '.webm', '.m4a'];

if (!slug) {
  console.error('Usage: node .\\scripts\\download-youtube-program.mjs <youtube-slug> [video-id] [metadata-path] [output-root]');
  process.exit(1);
}

function makeLegacyEpisodeStem(content) {
  const datePrefix = String(content.uploadDate || content.displayDate || 'unknown-date')
    .replace(/[ T:]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return sanitizeFilename(`${datePrefix}_${content.contentCode || content.id || 'unknown'}_${content.title || 'untitled'}`);
}

function makeEpisodeStem(program, content) {
  return sanitizeEpisodeBaseName(program, content, sanitizeFilename);
}

function pickContents(program) {
  const downloadable = (program.contents || []).filter((content) => content.downloadable);
  if (!targetContentCode) {
    return program.channelSlug === 'youtube-imas-official' ? downloadable.filter(content => Number(content.durationSeconds) >= 900) : downloadable;
  }

  const selected = downloadable.find((content) => content.contentCode === targetContentCode || content.id === targetContentCode);
  if (!selected) {
    throw new Error(`Content ${targetContentCode} not found in ${metadataPath}.`);
  }
  return [selected];
}

async function hasExistingFile(outputPath) {
  try {
    await access(outputPath);
    const info = await stat(outputPath);
    return info.size > 0;
  } catch {
    return false;
  }
}

async function findExistingMedia(programOutputDir, stem) {
  for (const ext of MEDIA_EXTENSIONS) {
    const filePath = path.join(programOutputDir, `${stem}${ext}`);
    if (await hasExistingFile(filePath)) {
      return filePath;
    }
  }
  return null;
}

function buildEpisodeNote(program, content) {
  return `${[
    `YouTube 채널: ${program.channelTitle || program.sponsorName || '-'}`,
    `프로그램: ${program.title || program.slug || '-'}`,
    `슬러그: ${program.slug || '-'}`,
    `비디오ID: ${content.contentCode || content.id}`,
    `제목: ${content.title || '-'}`,
    `업로드일: ${content.displayDate || content.uploadDate || '-'}`,
    `길이(초): ${content.durationSeconds ?? '-'}`,
    `URL: ${content.webpageUrl || content.detailPath || '-'}`,
    '',
    '[설명]',
    content.description || '-',
    '',
  ].join('\n')}\n`;
}

async function writeSidecars(programOutputDir, stem, program, content, outputPath) {
  const metadataDir = getEpisodeMetadataDir(programOutputDir, stem);
  await mkdir(metadataDir, { recursive: true });

  await writeJsonFileAtomic(path.join(metadataDir, `${stem}.json`), { program, content, outputPath });
  await writeFileAtomic(path.join(metadataDir, `${stem}.txt`), buildEpisodeNote(program, content), 'utf8');
}

async function main() {
  const program = JSON.parse(await readFile(metadataPath, 'utf8'));
  const contents = pickContents(program);
  const programOutputDir = getProgramDownloadDir(getYoutubeProgramFolderName(program), outputRoot);
  await mkdir(programOutputDir, { recursive: true });

  console.log(`[archive-progress] 0/${contents.length} 시작`);

  const result={saved:0,skipped:0,failed:0};
  let lastError;
  for (const [index, content] of contents.entries()) {
    try {
    const stem = makeEpisodeStem(program, content);
    const existingPath = await findExistingMedia(programOutputDir, stem);
    if (existingPath) {
      result.skipped++;
      console.log(`Skip existing: ${existingPath}`);
      await writeSidecars(programOutputDir, stem, program, content, existingPath);
      console.log(`[archive-progress] ${index + 1}/${contents.length} ${path.basename(existingPath)}`);
      continue;
    }

    const outputTemplate = path.join(programOutputDir, `${stem}.%(ext)s`);
    await downloadYoutubeVideo(content.webpageUrl || content.detailPath, outputTemplate);

    const outputPath = await findExistingMedia(programOutputDir, stem);

    if (!outputPath) {
      throw new Error(`Downloaded file not found for ${content.contentCode || content.id}`);
    }

    await writeSidecars(programOutputDir, stem, program, content, outputPath);
    result.saved++;
    console.log(`Saved: ${outputPath}`);
    console.log(`[archive-progress] ${index + 1}/${contents.length} ${path.basename(outputPath)}`);
    } catch(error) {
      result.failed++;
      lastError=error;
      console.error('Failed '+(content.contentCode||content.id)+': '+error.message);
      console.log('[archive-progress] '+(index+1)+'/'+contents.length+' 실패');
    }
  }
  console.log('[archive-result] '+JSON.stringify(result));
  if(lastError)throw lastError;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
