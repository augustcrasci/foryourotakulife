import {isPreview} from './radio-priority.mjs';
import { access, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { sanitizeFilename } from './onsen-utils.mjs';
import {
  CULUCHERA_ORIGIN,
  extractCulucheraManifestUrl,
  extractCulucheraPlaybackContext,
  fetchCulucheraHtml,
  getCulucheraCookie,
  getCulucheraProgramFolderName,
  getCulucheraProgramMetadataPath,
  getCulucheraTokenKey,
} from './culuchera-utils.mjs';
import {
  DOWNLOAD_ROOT,
  getEpisodeMetadataDir,
  getProgramDownloadDir,
  sanitizeEpisodeBaseName,
} from './download-path-utils.mjs';
import { writeFileAtomic, writeJsonFileAtomic } from './safe-file-utils.mjs';

const slug = process.argv[2];
const arg3 = process.argv[3] || null;
const arg4 = process.argv[4] || null;
const arg5 = process.argv[5] || null;

function looksLikeMetadataPath(value) {
  const text = String(value || '').trim();
  return Boolean(text) && (/\.json$/i.test(text) || /[\\/]/.test(text));
}

const targetContentCode = looksLikeMetadataPath(arg3) ? null : arg3;
const metadataPath = looksLikeMetadataPath(arg3)
  ? arg3
  : (arg4 || getCulucheraProgramMetadataPath(slug));
const outputRoot = looksLikeMetadataPath(arg3)
  ? (arg4 || DOWNLOAD_ROOT)
  : (arg5 || DOWNLOAD_ROOT);
const cookieHeader = getCulucheraCookie();
const tokenKey = getCulucheraTokenKey();
const ffmpegCandidates = [
  process.env.FFMPEG_PATH,
  'ffmpeg',
  'C:\\ffmpeg\\bin\\ffmpeg.exe',
].filter(Boolean);
const MEDIA_EXTENSIONS = ['.mp4', '.m4a', '.mkv', '.webm'];
const CULUCHERA_HAS_AUTH = Boolean(cookieHeader || tokenKey?.token || tokenKey?.raw);

if (!slug) {
  console.error('Usage: node .\\scripts\\download-culuchera-program.mjs <culuchera-slug> [content-code] [metadata-path] [output-root]');
  process.exit(1);
}

function buildLegacyEpisodeStem(content) {
  const datePrefix = String(content.displayDate || content.releasedAt || 'unknown-date')
    .replace(/[ T:]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return sanitizeFilename(
    `${datePrefix || 'unknown-date'}_${content.contentCode || content.id || 'unknown'}_${content.title || 'untitled'}`,
  );
}

function getCulucheraStemSuffix(content) {
  const title = String(content?.title || '').normalize('NFKC');
  if (content?.contentKind === 'bonus') {
    if (title.includes('こもればなし')) {
      return 'こもればなし';
    }
    if (title.includes('しおんデマンド')) {
      return 'しおんデマンド';
    }
    return 'bonus';
  }
  if (content?.contentKind === 'mini') {
    return 'mini';
  }
  if (content?.contentKind === 'event') {
    return 'event';
  }
  if (content?.contentKind === 'member-only') {
    return 'member';
  }
  return null;
}

function makeEpisodeStem(program, content) {
  const baseStem = sanitizeEpisodeBaseName(program, content, sanitizeFilename);
  const suffix = getCulucheraStemSuffix(content);
  return suffix ? sanitizeFilename(`${baseStem}_${suffix}`, 'episode') : baseStem;
}

function buildMediaPath(programOutputDir, program, content) {
  const extension = content.mediaType === 2 ? '.m4a' : '.mp4';
  return path.join(programOutputDir, `${makeEpisodeStem(program, content)}${extension}`);
}

function pickContents(program) {
  const downloadable = (program.contents || []).filter((content) => content.detailPath && !(process.env.OTAKU_FULL_ONLY==='1'&&isPreview(content)) && (!content.premium || CULUCHERA_HAS_AUTH));
  if (!targetContentCode) {
    return downloadable.filter(c => !c.absentFromCurrentListing);
  }

  const selected = downloadable.find((content) => content.contentCode === targetContentCode || content.id === targetContentCode);
  if (!selected) {
    throw new Error(`Content ${targetContentCode} not found or not marked downloadable in ${metadataPath}.`);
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

function buildCookieHeader() {
  return cookieHeader || null;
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

async function fetchDetailPageHtml(content) {
  const detailPath = content.detailPath || null;
  if (!detailPath) {
    throw new Error(`Culuchera detailPath not found for ${content.contentCode}`);
  }

  return fetchCulucheraHtml(`${CULUCHERA_ORIGIN}${detailPath}`, cookieHeader);
}

async function requestPlaybackPayload(content, detailPath, body) {
  const requestCookie = buildCookieHeader();
  const response = await fetch(`${CULUCHERA_ORIGIN}/api/streaks/playback/fetch`, {
    method: 'POST',
    headers: {
      'user-agent': 'Mozilla/5.0',
      accept: 'application/json, text/plain, */*',
      'content-type': 'application/json',
      'x-requested-with': 'XMLHttpRequest',
      origin: CULUCHERA_ORIGIN,
      referer: `${CULUCHERA_ORIGIN}${detailPath}`,
      ...(requestCookie ? { cookie: requestCookie } : {}),
    },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    const error = new Error(`Culuchera playback fetch failed for ${content.contentCode}: ${response.status} ${response.statusText}`);
    error.statusCode = response.status;
    throw error;
  }

  return response.json();
}

async function fetchPlaybackPayload(content, detailPath, playbackContext) {
  const fullBody = {
    refId: playbackContext.refId,
    ...(playbackContext.contentId ? { contentId: playbackContext.contentId } : {}),
  };

  try {
    return await requestPlaybackPayload(content, detailPath, fullBody);
  } catch (error) {
    if (playbackContext.contentId && error?.statusCode === 404) {
      return requestPlaybackPayload(content, detailPath, { refId: playbackContext.refId });
    }
    throw error;
  }
}

function getSourceResolutionScore(source) {
  const match = String(source?.resolution || '').match(/(\d+)x(\d+)/);
  if (!match) {
    return 0;
  }
  return Number(match[1]) * Number(match[2]);
}

function pickBestPlaybackSource(playbackPayload) {
  const sources = Array.isArray(playbackPayload?.sources) ? playbackPayload.sources : [];
  if (!sources.length) {
    return null;
  }

  return [...sources]
    .filter((source) => source?.src)
    .sort((left, right) => {
      const resolutionDelta = getSourceResolutionScore(right) - getSourceResolutionScore(left);
      if (resolutionDelta !== 0) {
        return resolutionDelta;
      }

      const leftHls = /mpegurl/i.test(String(left?.type || '')) ? 1 : 0;
      const rightHls = /mpegurl/i.test(String(right?.type || '')) ? 1 : 0;
      return rightHls - leftHls;
    })[0] || null;
}

async function resolveManifestUrl(content) {
  const detailHtml = await fetchDetailPageHtml(content);
  const directManifestUrl = extractCulucheraManifestUrl(detailHtml);
  if (directManifestUrl) {
    return {
      manifestUrl: directManifestUrl,
      playbackPayload: null,
    };
  }

  const playbackContext = extractCulucheraPlaybackContext(detailHtml, content.contentCode || content.id || null);
  if (!playbackContext?.refId) {
    throw new Error(`Culuchera playback context not found for ${content.contentCode}.`);
  }

  const playbackPayload = await fetchPlaybackPayload(content, content.detailPath, playbackContext);
  const bestSource = pickBestPlaybackSource(playbackPayload);
  if (!bestSource?.src) {
    throw new Error(`Culuchera playback source not found for ${content.contentCode}.`);
  }

  return {
    manifestUrl: String(bestSource.src),
    playbackPayload,
  };
}

async function ffmpegDownload(streamingUrl, detailPath, outputPath) {
  const requestCookie = buildCookieHeader();
  const headers = [
    'User-Agent: Mozilla/5.0',
    `Referer: ${CULUCHERA_ORIGIN}${detailPath}`,
    'Origin: https://culuchera.stores.play.jp',
  ];
  if (requestCookie) {
    headers.push(`Cookie: ${requestCookie}`);
  }

  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-headers',
    `${headers.join('\r\n')}\r\n`,
    '-i',
    streamingUrl,
    '-c',
    'copy',
    '-y',
    outputPath,
  ];

  await runFfmpeg(args).catch((error) => {
    throw new Error(`${error.message} for ${streamingUrl}`);
  });
}

function buildEpisodeNote(program, content, manifestUrl, outputPath) {
  return `${[
    `Culuchera 프로그램: ${program.title || program.slug || '-'}`,
    `슬러그: ${program.slug || '-'}`,
    `콘텐츠코드: ${content.contentCode || content.id || '-'}`,
    `제목: ${content.title || '-'}`,
    `공개일: ${content.displayDate || content.releasedAt || '-'}`,
    `구분: ${content.premium ? 'MEMBER' : 'FREE'}`,
    `미디어: ${content.mediaType === 2 ? 'AUDIO' : 'VIDEO'}`,
    `상세페이지: ${content.detailPath ? `${CULUCHERA_ORIGIN}${content.detailPath}` : '-'}`,
    `Manifest: ${manifestUrl || '-'}`,
    `TokenKey: ${tokenKey?.token ? 'present' : 'missing'}`,
    `저장파일: ${outputPath || '-'}`,
    '',
    '[설명]',
    program.description || '-',
    '',
  ].join('\n')}\n`;
}

async function writeSidecars(programOutputDir, stem, program, content, outputPath, manifestUrl, playbackPayload = null) {
  const metadataDir = getEpisodeMetadataDir(programOutputDir, stem);
  await mkdir(metadataDir, { recursive: true });

  await writeJsonFileAtomic(
    path.join(metadataDir, `${stem}.json`),
    { program, content, outputPath, manifestUrl, playbackPayload },
  );
  await writeFileAtomic(
    path.join(metadataDir, `${stem}.txt`),
    buildEpisodeNote(program, content, manifestUrl, outputPath),
    'utf8',
  );
}

async function main() {
  const program = JSON.parse(await readFile(metadataPath, 'utf8'));
  const contents = pickContents(program);
  const programOutputDir = getProgramDownloadDir(getCulucheraProgramFolderName(program), outputRoot);
  await mkdir(programOutputDir, { recursive: true });

  console.log(`[archive-progress] 0/${contents.length} 시작`);

  const failures = [];
  let saved=0,skipped=0;
  if(process.env.OTAKU_FULL_ONLY==='1'&&!targetContentCode&&!CULUCHERA_HAS_AUTH&&program.contents.some(c=>c.premium&&!c.absentFromCurrentListing)){
    throw Error('Culuchera 회원 로그인 정보가 없습니다. 다른 버전으로 대체하지 않고 보류합니다.');
  }
  for (const [index, content] of contents.entries()) {
    try {
      const stem = makeEpisodeStem(program, content);
      const legacyStem = buildLegacyEpisodeStem(content);
      const existingPath = await findExistingMedia(programOutputDir, stem) || await findExistingMedia(programOutputDir, legacyStem);
      if (existingPath) {
        skipped++;
        console.log(`Skip existing: ${existingPath}`);
        await writeSidecars(programOutputDir, stem, program, content, existingPath, null, null);
        console.log(`[archive-progress] ${index + 1}/${contents.length} ${path.basename(existingPath)}`);
        continue;
      }

      const outputPath = buildMediaPath(programOutputDir, program, content);
      const { manifestUrl, playbackPayload } = await resolveManifestUrl(content);
      await ffmpegDownload(manifestUrl, content.detailPath, outputPath);
      await writeSidecars(programOutputDir, stem, program, content, outputPath, manifestUrl, playbackPayload);

      saved++;
      console.log(`Saved: ${outputPath}`);
      console.log(`[archive-progress] ${index + 1}/${contents.length} ${path.basename(outputPath)}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push({
        contentCode: content.contentCode || content.id,
        title: content.title || null,
        message,
      });
      console.error(`Failed ${content.contentCode || content.id}: ${message}`);
      console.log(`[archive-progress] ${index + 1}/${contents.length} 실패`);
    }
  }

  console.log('[archive-result] '+JSON.stringify({saved,skipped,failed:failures.length}));
  if (failures.length) {
    if(process.env.OTAKU_FULL_ONLY==='1')throw Error('Culuchera 회원 권한 또는 재생 정보 확인 필요 · '+failures.length+'개 보류');
    console.log(`Culuchera partial failures: ${failures.length}/${contents.length}`);
    if (failures.length === contents.length) {
      throw new Error(`All ${contents.length} Culuchera contents failed. Last error: ${failures.at(-1)?.message || 'unknown error'}`);
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
