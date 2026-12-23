import {isPreview} from './radio-priority.mjs';
import {
  access,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

import {
  getOnsenCookie,
  getProgramFolderName,
  getProgramMetadataPath,
  getProgramPrivateMetadataPath,
  sanitizeFilename,
} from './onsen-utils.mjs';
import {
  DOWNLOAD_ROOT,
  getEpisodeMetadataDir,
  getProgramDownloadDir,
  sanitizeEpisodeBaseName,
} from './download-path-utils.mjs';
import { writeFileAtomic, writeJsonFileAtomic } from './safe-file-utils.mjs';
import { getOnsenMediaPlan, mediaOutputOptions } from './onsen-media-analysis.mjs';

const slug = process.argv[2];
const targetContentId = process.argv[3] ? Number(process.argv[3]) : null;
const metadataPath = process.argv[4] || getProgramMetadataPath(slug);
const outputRoot = process.argv[5] || DOWNLOAD_ROOT;
const cookieHeader = getOnsenCookie();
const ffmpegCandidates = [
  process.env.FFMPEG_PATH,
  'ffmpeg',
  'C:\\ffmpeg\\bin\\ffmpeg.exe',
].filter(Boolean);
const omakeSuffixRe = /(?:[\s\u3000]*[\u304a\u30aa][\u307e\u30de][\u3051\u30b1])[\s\u3000]*$/u;
const imageExtensions = new Map([
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
]);

if (!slug) {
  console.error(
    'Usage: node .\\scripts\\download-onsen-program.mjs <program-slug> [content-id] [metadata-path] [output-root]',
  );
  process.exit(1);
}

const onsenFullEpisodeSuffixRe = /\s*全編\s*$/u;
const onsenPreviewEpisodeSuffixRe = /\s*前半のみ\s*$/u;

function buildOnsenEpisodeIdentityKey(content) {
  const title = String(content.title || '')
    .normalize('NFKC')
    .replace(onsenFullEpisodeSuffixRe, '')
    .replace(onsenPreviewEpisodeSuffixRe, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return `${content.deliveryDateText || ''}|${title}`;
}

function shouldSkipOnsenPreview(content, preferredFullKeys) {
  return Boolean(
    content.streamingUrl
    && onsenPreviewEpisodeSuffixRe.test(String(content.title || '').trim())
    && preferredFullKeys.has(buildOnsenEpisodeIdentityKey(content)),
  );
}

function pickContents(program) {
  const allContents = program.contents || [];
  const preferredFullKeys = new Set(
    allContents
      .filter((content) => content.streamingUrl && !onsenPreviewEpisodeSuffixRe.test(String(content.title || '').trim()))
      .map((content) => buildOnsenEpisodeIdentityKey(content)),
  );
  const withUrl = allContents.filter(
    (content) => content.streamingUrl && !(process.env.OTAKU_FULL_ONLY==='1'&&isPreview(content)) && !shouldSkipOnsenPreview(content, preferredFullKeys),
  );
  if (targetContentId === null) {
    return withUrl;
  }

  const selected = withUrl.find((content) => content.id === targetContentId);
  if (!selected) {
    throw new Error(
      `Content ${targetContentId} not found or streamingUrl is empty in ${metadataPath}.`,
    );
  }

  return [selected];
}

async function loadProgramMetadata() {
  const publicProgram = JSON.parse(await readFile(metadataPath, 'utf8'));
  let privateProgram = null;
  try {
    privateProgram = JSON.parse(await readFile(getProgramPrivateMetadataPath(slug), 'utf8'));
  } catch {
    privateProgram = null;
  }

  if (!privateProgram?.contents?.length) {
    return publicProgram;
  }

  const privateContentsById = new Map(
    (privateProgram.contents || []).map((content) => [Number(content.id), content]),
  );

  return {
    ...publicProgram,
    isFavorited: Boolean(privateProgram.isFavorited ?? publicProgram.isFavorited),
    contents: (publicProgram.contents || []).map((content) => ({
      ...content,
      streamingUrl: privateContentsById.get(Number(content.id))?.streamingUrl || content.streamingUrl,
    })),
  };
}

function makeLegacyEpisodeStem(content) {
  return sanitizeFilename(
    `${content.deliveryDateText || 'unknown-date'}_${content.id}_${content.title || 'untitled'}`,
  );
}

function makeEpisodeStem(program, content) {
  return sanitizeEpisodeBaseName(program, content, sanitizeFilename);
}

function buildMediaPath(programOutputDir, program, content, kind = 'audio') {
  return path.join(programOutputDir, `${makeEpisodeStem(program, content)}${mediaOutputOptions(kind).extension}`);
}

function buildLegacyMediaPaths(programOutputDir, program, content) {
  return [
    path.join(programOutputDir, `${makeEpisodeStem(program, content)}.mp4`),
    path.join(programOutputDir, `${makeLegacyEpisodeStem(content)}.mp4`),
  ];
}

async function resolveExistingMediaPath(programOutputDir, program, content) {
  const preferredPath = buildMediaPath(programOutputDir, program, content);
  if (await hasExistingFile(preferredPath)) {
    return preferredPath;
  }

  for (const legacyPath of buildLegacyMediaPaths(programOutputDir, program, content)) {
    if (await hasExistingFile(legacyPath)) {
      return legacyPath;
    }
  }

  return preferredPath;
}

function isOmakeContent(content) {
  return omakeSuffixRe.test(String(content.title || '').trim());
}

function buildMergeKey(content) {
  const baseTitle = String(content.title || '')
    .replace(omakeSuffixRe, '')
    .replace(/\s+/g, ' ')
    .trim() || `#${content.id}`;

  return `${content.deliveryDateText || 'unknown-date'}|${baseTitle}`;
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

function runFfmpeg(args, candidateIndex = 0) {
  const ffmpegCommand = ffmpegCandidates[candidateIndex] || 'ffmpeg';

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };

    const child = spawn(ffmpegCommand, args, {
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true,
    });

    child.on('error', (error) => {
      if (error.code === 'ENOENT' && candidateIndex + 1 < ffmpegCandidates.length) {
        settled = true;
        runFfmpeg(args, candidateIndex + 1).then(resolve, reject);
        return;
      }
      finish(error);
    });

    child.on('exit', (code) => {
      if (code === 0) {
        finish();
        return;
      }
      finish(new Error(`ffmpeg exited with code ${code}`));
    });
  });
}

function ffmpegDownload(streamingUrl, outputPath, kind) {
  const headerLines = [
    'Referer: https://www.onsen.ag/',
    'Origin: https://www.onsen.ag',
  ];

  if (cookieHeader) {
    headerLines.push(`Cookie: ${cookieHeader}`);
  }

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-user_agent',
    'Mozilla/5.0',
    '-headers',
    `${headerLines.join('\r\n')}\r\n`,
    '-i',
    streamingUrl,
    ...mediaOutputOptions(kind).args,
    '-movflags',
    '+faststart',
    '-y',
    outputPath,
  ];

  return runFfmpeg(args).catch((error) => {
    throw new Error(`${error.message} for ${streamingUrl}`);
  });
}

function buildEpisodeNote(program, content) {
  const lines = [
    `프로그램: ${program.title || program.slug || '-'}`,
    `슬러그: ${program.slug || '-'}`,
    `회차ID: ${content.id}`,
    `회차명: ${content.title || '-'}`,
    `배포일: ${content.deliveryDateText || '-'}`,
    `구분: ${content.premium ? 'PREMIUM' : 'FREE'}`,
    `미디어: ${content.mediaType || '-'}`,
    `스트림URL: ${content.streamingUrl || '-'}`,
    `포스터URL: ${content.posterImageUrl || '-'}`,
    `게스트: ${(content.guests || []).map((guest) => guest.name).filter(Boolean).join(', ') || '-'}`,
    '',
  ];

  if (program.currentEpisode?.title && program.currentEpisode.title === content.title) {
    lines.push('[사진/코멘트]');
    if (program.currentEpisode.twitter) {
      lines.push(`X: ${program.currentEpisode.twitter}`);
    }

    for (const [index, comment] of (program.currentEpisode.comments || []).entries()) {
      lines.push('');
      lines.push(`- 코멘트 ${index + 1}`);
      if (comment.caption) {
        lines.push(`  ${comment.caption}`);
      }
      if (comment.body) {
        lines.push(comment.body);
      }
    }

    for (const [index, announcement] of (program.currentEpisode.announcements || []).entries()) {
      lines.push('');
      lines.push(`- 공지 ${index + 1}`);
      if (announcement.caption) {
        lines.push(`  ${announcement.caption}`);
      }
      if (announcement.linkUrl) {
        lines.push(`  ${announcement.linkUrl}`);
      }
      if (announcement.imageUrl) {
        lines.push(`  ${announcement.imageUrl}`);
      }
    }

    if (program.currentEpisode.updateImageUrls?.length) {
      lines.push('');
      lines.push('[업데이트 이미지]');
      for (const imageUrl of program.currentEpisode.updateImageUrls) {
        lines.push(imageUrl);
      }
    }
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

function inferImageExtension(imageUrl, contentType) {
  const normalizedType = String(contentType || '').split(';')[0].trim().toLowerCase();
  if (imageExtensions.has(normalizedType)) {
    return imageExtensions.get(normalizedType);
  }

  const pathname = new URL(imageUrl).pathname.toLowerCase();
  const ext = path.extname(pathname);
  return ext || '.jpg';
}

async function findExistingAssetPath(pathStem) {
  for (const ext of imageExtensions.values()) {
    const outputPath = `${pathStem}${ext}`;
    if (await hasExistingFile(outputPath)) {
      return outputPath;
    }
  }
  return null;
}

async function downloadImageAsset(imageUrl, pathStem) {
  const existingPath = await findExistingAssetPath(pathStem);
  if (existingPath) {
    return existingPath;
  }

  const response = await fetch(imageUrl, {
    headers: {
      'user-agent': 'Mozilla/5.0',
      referer: 'https://www.onsen.ag/',
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
    },
  });

  if (!response.ok) {
    console.warn(`Skip image ${imageUrl}: ${response.status} ${response.statusText}`);
    return null;
  }

  const outputPath = `${pathStem}${inferImageExtension(imageUrl, response.headers.get('content-type'))}`;
  await writeFile(outputPath, Buffer.from(await response.arrayBuffer()));
  return outputPath;
}

async function saveEpisodeSidecar(program, content, outputPath, mediaAnalysis = null) {
  const stem = makeEpisodeStem(program, content);
  const metadataDir = getEpisodeMetadataDir(path.dirname(outputPath), stem);
  const metadataPath = path.join(metadataDir, `${stem}.json`);
  const notePath = path.join(metadataDir, `${stem}.txt`);

  await mkdir(metadataDir, { recursive: true });
  if (!mediaAnalysis) {
    try { mediaAnalysis = JSON.parse(await readFile(metadataPath, 'utf8')).mediaAnalysis || null; }
    catch { /* Older downloads do not have analysis metadata. */ }
  }

  await writeJsonFileAtomic(metadataPath, {
    programSlug: program.slug || null,
    programTitle: program.title || null,
    content,
    mediaAnalysis,
    currentEpisode: program.currentEpisode?.title === content.title
      ? program.currentEpisode
      : null,
  });

  await writeFileAtomic(notePath, buildEpisodeNote(program, content), 'utf8');

  const posterImageUrl = content.posterImageUrl || program.imageUrl;
  if (posterImageUrl) {
    await downloadImageAsset(posterImageUrl, path.join(metadataDir, `${stem}.poster`));
  }

  if (
    program.currentEpisode?.title
    && program.currentEpisode.title === content.title
    && program.currentEpisode.updateImageUrls?.length
  ) {
    for (const [index, imageUrl] of program.currentEpisode.updateImageUrls.entries()) {
      await downloadImageAsset(
        imageUrl,
        path.join(metadataDir, `${stem}.update-${String(index + 1).padStart(2, '0')}`),
      );
    }
  }
}

async function mergeMainAndOmake(programOutputDir, program, mainContent, omakeContent) {
  const mainPath = await resolveExistingMediaPath(programOutputDir, program, mainContent);
  const omakePath = await resolveExistingMediaPath(programOutputDir, program, omakeContent);
  if (!(await hasExistingFile(mainPath)) || !(await hasExistingFile(omakePath))) {
    return false;
  }

  const mergedStem = sanitizeFilename(`${makeEpisodeStem(program, mainContent)}_본편+오마케`);
  const mergedPath = path.join(programOutputDir, `${mergedStem}.m4a`);
  if (await hasExistingFile(mergedPath)) {
    return false;
  }

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    mainPath,
    '-i',
    omakePath,
    '-filter_complex',
    '[0:a:0][1:a:0]concat=n=2:v=0:a=1[outa]',
    '-map',
    '[outa]',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-movflags',
    '+faststart',
    '-y',
    mergedPath,
  ];

  console.log('Merging main + omake');
  console.log(`  main ${mainPath}`);
  console.log(`  omake ${omakePath}`);
  console.log(`  out  ${mergedPath}`);

  try {
    await runFfmpeg(args);
  } catch (error) {
    console.warn(`Skip merge ${path.basename(mergedPath)}: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }

  const mergedNote = [
    `프로그램: ${slug}`,
    `본편: ${path.basename(mainPath)}`,
    `오마케: ${path.basename(omakePath)}`,
    `출력: ${path.basename(mergedPath)}`,
    '',
  ].join('\n');
  const mergedMetadataDir = getEpisodeMetadataDir(programOutputDir, mergedStem);
  await mkdir(mergedMetadataDir, { recursive: true });
  await writeFileAtomic(path.join(mergedMetadataDir, `${mergedStem}.txt`), mergedNote, 'utf8');

  return true;
}

async function mergeBonusPairs(programOutputDir, program, contents) {
  const groups = new Map();
  for (const content of contents) {
    const key = buildMergeKey(content);
    if (!groups.has(key)) {
      groups.set(key, { main: null, omake: null });
    }

    const group = groups.get(key);
    if (isOmakeContent(content)) {
      group.omake ||= content;
    } else {
      group.main ||= content;
    }
  }

  let mergedCount = 0;
  for (const { main, omake } of groups.values()) {
    if (main && omake && await mergeMainAndOmake(programOutputDir, program, main, omake)) {
      mergedCount += 1;
    }
  }

  return mergedCount;
}

async function main() {
  const program = await loadProgramMetadata();
  const contents = pickContents(program);
  const programOutputDir = getProgramDownloadDir(getProgramFolderName(program), outputRoot);

  if (contents.length === 0) {
    console.log(`No downloadable contents in ${metadataPath}`);
    return;
  }

  await mkdir(programOutputDir, { recursive: true });

  let downloadedCount = 0;
  let skippedCount = 0;

  console.log(`[archive-progress] 0/${contents.length} 시작`);

  for (const [index, content] of contents.entries()) {
    let outputPath = buildMediaPath(programOutputDir, program, content);
    const existingPath = await resolveExistingMediaPath(programOutputDir, program, content);
    const progressLabel = path.basename(existingPath || outputPath);

    if (existingPath !== outputPath || await hasExistingFile(outputPath)) {
      skippedCount += 1;
      console.log(`Skip existing ${content.id} ${existingPath}`);
      await saveEpisodeSidecar(program, content, existingPath);
      console.log(`[archive-progress] ${index + 1}/${contents.length} ${progressLabel}`);
      continue;
    }

    console.log('[media-analysis] ' + content.id + ' 화면 분석 중');
    const mediaAnalysis = await getOnsenMediaPlan(program, content, { cookie: cookieHeader, ffmpegCandidates });
    const kind = mediaAnalysis.kind === 'audio' ? 'audio' : 'video';
    outputPath = buildMediaPath(programOutputDir, program, content, kind);
    const reasonLabel = {
      'source-audio': '원본 음성',
      'program-policy': '프로그램 저장 설정',
      'stationary-samples': '정지 화면 판정',
      'sustained-motion': '움직임 감지',
      'uncertain-motion': '판정 불확실',
      'analysis-incomplete': '분석을 완료하지 못함',
    }[mediaAnalysis.reason] || '영상 보존';
    console.log('[media-analysis] ' + content.id + ' ' + (kind === 'audio' ? '음성 저장' : '영상 보존')
      + ' (' + reasonLabel + (mediaAnalysis.cached ? ', 이전 판정 재사용' : '') + ')');
    console.log(`Downloading ${content.id} ${content.title || ''}`.trim());
    console.log(`  from ${content.streamingUrl}`);
    console.log(`  to   ${outputPath}`);

    const extension = path.extname(outputPath);
    const temporaryPath = outputPath.slice(0, -extension.length) + '.' + process.pid + '.downloading' + extension;
    try {
      await ffmpegDownload(content.streamingUrl, temporaryPath, kind);
      if (!(await hasExistingFile(temporaryPath))) throw new Error('Downloaded media is empty.');
      await rename(temporaryPath, outputPath);
    } finally {
      await rm(temporaryPath, { force: true }).catch(() => {});
    }
    await saveEpisodeSidecar(program, content, outputPath, { ...mediaAnalysis, savedAs: kind });
    downloadedCount += 1;
    console.log(`[archive-progress] ${index + 1}/${contents.length} ${path.basename(outputPath)}`);
  }

  console.log(`Archive done: downloaded=${downloadedCount} skipped=${skippedCount} merged=0 dir=${programOutputDir}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
