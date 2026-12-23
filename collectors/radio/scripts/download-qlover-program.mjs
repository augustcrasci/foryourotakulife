import {isPreview} from './radio-priority.mjs';
import {
  access,
  mkdir, rename, rm,
  readFile,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { sanitizeFilename } from './onsen-utils.mjs';
import {
  buildQloverContentPagePath,
  fetchQloverJson,
  fetchQloverJsonWithCookies,
  getQloverCookie,
  getQloverProgramFolderName,
  getQloverProgramMetadataPath,
} from './qlover-utils.mjs';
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
  : (arg4 || getQloverProgramMetadataPath(slug));
const outputRoot = looksLikeMetadataPath(arg3)
  ? (arg4 || DOWNLOAD_ROOT)
  : (arg5 || DOWNLOAD_ROOT);
const cookieHeader = getQloverCookie();
const ffmpegCandidates = [
  process.env.FFMPEG_PATH,
  'ffmpeg',
  'C:\\ffmpeg\\bin\\ffmpeg.exe',
].filter(Boolean);
const imageExtensions = new Map([
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
]);

if (!slug) {
  console.error(
    'Usage: node .\\scripts\\download-qlover-program.mjs <qlover-slug> [content-code] [metadata-path] [output-root]',
  );
  process.exit(1);
}

function pickContents(program) {
  const allContents=(program.contents||[]).filter(c=>!(process.env.OTAKU_FULL_ONLY==='1'&&isPreview({...c,source:'qlover'})));
  const preferredKeys = new Set(
    allContents
      .filter((content) => !content.freePart)
      .map((content) => buildEpisodeIdentityKey(content)),
  );
  const downloadable = allContents.filter(
    (content) => content.downloadable && !shouldSkipFreePreview(content, preferredKeys),
  );
  if (!targetContentCode) {
    return downloadable.filter(c => !c.absentFromCurrentListing);
  }

  const selected = allContents.filter(c=>c.downloadable).find((content) => content.contentCode === targetContentCode);
  if (!selected) {
    throw new Error(
      `Content ${targetContentCode} not found or not marked downloadable in ${metadataPath}.`,
    );
  }

  return [selected];
}

function buildEpisodeIdentityKey(content) {
  const title = String(content.title || '')
    .normalize('NFKC')
    .replace(/\s+/g, '')
    .trim()
    .toLowerCase();
  const dateKey = String(content.displayDate || content.releasedAt || '')
    .split('T')[0]
    .trim();
  const mediaType = content.mediaType ?? '';
  return `${dateKey}|${title}|${mediaType}`;
}

function shouldSkipFreePreview(content, preferredKeys) {
  return Boolean(
    content.freePart
    && !content.free
    && preferredKeys.has(buildEpisodeIdentityKey(content)),
  );
}

function makeLegacyEpisodeStem(content) {
  const datePrefix = String(content.displayDate || content.releasedAt || 'unknown-date')
    .replace(/[ T:]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return sanitizeFilename(
    `${datePrefix || 'unknown-date'}_${content.contentCode || content.id || 'unknown'}_${content.title || 'untitled'}`,
  );
}

function makeEpisodeStem(program, content) {
  return sanitizeEpisodeBaseName(program, content, sanitizeFilename);
}

function buildMediaPath(programOutputDir, program, content) {
  const extension = content.mediaType === 2 ? '.m4a' : '.mp4';
  return path.join(programOutputDir, `${makeEpisodeStem(program, content)}${extension}`);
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

function buildCookieHeader(extraCookieHeader = null) {
  return [cookieHeader, extraCookieHeader].filter(Boolean).join('; ') || null;
}

function ffmpegDownload(streamingUrl, refererPath, outputPath, extraCookieHeader = null) {
  const requestCookie = buildCookieHeader(extraCookieHeader);
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-user_agent',
    'Mozilla/5.0',
    '-seekable',
    '0',
  ];

  if (requestCookie) {
    args.push('-headers', `Cookie: ${requestCookie}\r\n`);
  }

  args.push(
    '-i',
    streamingUrl,
    '-c',
    'copy',
    '-y',
    outputPath,
  );

  return runFfmpeg(args).catch((error) => {
    throw new Error(`${error.message} for ${streamingUrl}`);
  });
}

async function fetchVideoPageDetail(content) {
  const refererPath = content.detailPath || buildQloverContentPagePath(content);
  const payload = await fetchQloverJson(`/video_pages/${content.contentCode}`, {
    siteId: content.fanclubSiteId,
    refererPath,
  });

  return payload.data?.video_page || payload.data?.videoPage || null;
}

async function resolveAudioStream(content) {
  const refererPath = content.detailPath || buildQloverContentPagePath(content);
  const { payload, setCookieHeader } = await fetchQloverJsonWithCookies(
    `/video_pages/${content.contentCode}/content_access`,
    {
      siteId: content.fanclubSiteId,
      refererPath,
    },
  );
  const streamingUrl = payload?.data?.resource;
  if (!streamingUrl) {
    throw new Error(`QloveR audio resource URL not found for ${content.contentCode}`);
  }
  return {
    streamingUrl,
    extraCookieHeader: setCookieHeader,
  };
}

async function resolveVariantPlaylistUrl(streamingUrl, refererPath) {
  try {
    const response = await fetch(streamingUrl, {
      headers: {
        'user-agent': 'Mozilla/5.0',
        origin: 'https://qlover.jp',
        referer: `https://qlover.jp${refererPath}`,
        ...(cookieHeader ? { cookie: cookieHeader } : {}),
      },
    });
    if (!response.ok) {
      return streamingUrl;
    }

    const playlistText = await response.text();
    const variants = [];
    const lines = playlistText.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index].trim();
      if (!line.startsWith('#EXT-X-STREAM-INF')) {
        continue;
      }

      const bandwidth = Number(line.match(/BANDWIDTH=(\d+)/)?.[1] || 0);
      const variantUrl = String(lines[index + 1] || '').trim();
      if (variantUrl && !variantUrl.startsWith('#')) {
        variants.push({ bandwidth, variantUrl });
      }
    }

    return variants.sort((left, right) => right.bandwidth - left.bandwidth)[0]?.variantUrl
      || streamingUrl;
  } catch {
    return streamingUrl;
  }
}

async function resolveVideoStream(content, videoPage) {
  const templateUrl = videoPage.video_stream?.authenticated_url;
  if (!templateUrl) {
    throw new Error(`QloveR video stream template not found for ${content.contentCode}`);
  }

  const refererPath = content.detailPath || buildQloverContentPagePath(content);
  const payload = await fetchQloverJson(`/video_pages/${content.contentCode}/session_ids`, {
    method: 'POST',
    body: {},
    siteId: content.fanclubSiteId,
    refererPath,
  });
  const sessionId = payload?.data?.session_id || payload?.data?.sessionId;
  if (!sessionId) {
    throw new Error(`QloveR session_id not found for ${content.contentCode}`);
  }

  return {
    streamingUrl: await resolveVariantPlaylistUrl(
      templateUrl.replace('{session_id}', encodeURIComponent(sessionId)),
      refererPath,
    ),
    extraCookieHeader: null,
  };
}

async function resolveStream(content, videoPage) {
  if (content.mediaType === 2) {
    return resolveAudioStream(content, videoPage);
  }
  return resolveVideoStream(content, videoPage);
}

function buildEpisodeNote(program, content, videoPage, streamingUrl) {
  return `${[
    `QloveR 채널: ${program.title || program.slug || '-'}`,
    `슬러그: ${program.slug || '-'}`,
    `사이트ID: ${program.siteId || content.fanclubSiteId || '-'}`,
    `콘텐츠코드: ${content.contentCode}`,
    `제목: ${content.title || '-'}`,
    `공개일: ${content.displayDate || content.releasedAt || '-'}`,
    `구분: ${content.free ? 'FREE' : content.freePart ? 'FREE PART' : 'MEMBER'}`,
    `미디어: ${content.mediaType === 2 ? 'AUDIO' : 'VIDEO'}`,
    `길이(초): ${content.durationSeconds ?? '-'}`,
    `스트림URL: ${streamingUrl || '-'}`,
    `상세페이지: https://qlover.jp${content.detailPath || buildQloverContentPagePath(content)}`,
    '',
    '[설명]',
    videoPage?.description || '-',
    '',
  ].join('\n')}\n`;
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

async function downloadImageAsset(imageUrl, pathStem, refererPath) {
  const existingPath = await findExistingAssetPath(pathStem);
  if (existingPath) {
    return existingPath;
  }

  const response = await fetch(imageUrl, {
    headers: {
      'user-agent': 'Mozilla/5.0',
      origin: 'https://qlover.jp',
      referer: `https://qlover.jp${refererPath}`,
      ...(cookieHeader ? { cookie: cookieHeader } : {}),
    },
  });

  if (!response.ok) {
    console.warn(`Skip image ${imageUrl}: ${response.status} ${response.statusText}`);
    return null;
  }

  const contentType = response.headers.get('content-type');
  const ext = inferImageExtension(imageUrl, contentType);
  const outputPath = `${pathStem}${ext}`;
  const buffer = Buffer.from(await response.arrayBuffer());
  await writeFile(outputPath, buffer);
  return outputPath;
}

async function saveSidecars(program, content, videoPage, streamingUrl, programOutputDir) {
  const stem = makeEpisodeStem(program, content);
  const metadataDir = getEpisodeMetadataDir(programOutputDir, stem);
  const jsonPath = path.join(metadataDir, `${stem}.json`);
  const notePath = path.join(metadataDir, `${stem}.txt`);

  await mkdir(metadataDir, { recursive: true });

  await writeJsonFileAtomic(
    jsonPath,
    {
      source: 'qlover',
      programSlug: program.slug,
      programTitle: program.title,
      content: {
        ...content,
        streamingUrl,
      },
      videoPage,
    },
  );
  await writeFileAtomic(notePath, buildEpisodeNote(program, content, videoPage, streamingUrl), 'utf8');

  const posterUrl = videoPage?.thumbnail_url || content.thumbnailUrl;
  if (posterUrl) {
    await downloadImageAsset(
      posterUrl,
      path.join(metadataDir, `${stem}.poster`),
      content.detailPath || buildQloverContentPagePath(content),
    );
  }
}

async function main() {
  const program = JSON.parse(await readFile(metadataPath, 'utf8'));
  const programOutputDir = getProgramDownloadDir(getQloverProgramFolderName(program), outputRoot);
  await mkdir(programOutputDir, { recursive: true });

  const contents = pickContents(program);
  console.log(`QloveR ${program.title || slug}: ${contents.length} content(s) selected`);
  console.log(`[archive-progress] 0/${contents.length} 시작`);

  const failures = [];
  let skipped=0,saved=0;
  for (const [index, content] of contents.entries()) {
    try {
      const outputPath = buildMediaPath(programOutputDir, program, content);
      const progressLabel = path.basename(outputPath);
      const refererPath = content.detailPath || buildQloverContentPagePath(content);

      if (await hasExistingFile(outputPath)) {
        skipped++;
        console.log(`Skip existing: ${path.basename(outputPath)}`);
        console.log(`[archive-progress] ${index + 1}/${contents.length} ${progressLabel}`);
        continue;
      }

      console.log(`Fetch detail: ${content.contentCode} ${content.title || ''}`.trim());
      const videoPage = await fetchVideoPageDetail(content);
      if (!videoPage) {
        throw new Error(`QloveR detail payload is empty for ${content.contentCode}`);
      }

      const { streamingUrl, extraCookieHeader } = await resolveStream(content, videoPage);
      console.log(`Download: ${path.basename(outputPath)}`);
      const ext=path.extname(outputPath);
      const partial=outputPath.slice(0,-ext.length)+'.'+process.pid+'.downloading'+ext;
      try {
        await ffmpegDownload(streamingUrl, refererPath, partial, extraCookieHeader);
        if(!await hasExistingFile(partial))throw Error('QloveR 출력 파일이 비어 있습니다.');
        await rename(partial,outputPath);
      } finally { await rm(partial,{force:true}).catch(()=>{}); }
      saved++;
      await saveSidecars(program, content, videoPage, streamingUrl, programOutputDir);
      console.log(`[archive-progress] ${index + 1}/${contents.length} ${progressLabel}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const label = `${content.contentCode || content.id || 'unknown'} ${content.title || ''}`.trim();
      failures.push({
        contentCode: content.contentCode || content.id || null,
        title: content.title || null,
        message,
      });
      console.error(`Failed ${label}: ${message}`);
      console.log(`[archive-progress] ${index + 1}/${contents.length} 실패`);
    }
  }

  console.log('[archive-result] '+JSON.stringify({saved,skipped,failed:failures.length}));
  if (failures.length) {
    const lastFailure = failures.at(-1);
    const summary = `QloveR failed contents: ${failures.length}/${contents.length}. Last error: ${lastFailure?.message || 'unknown error'}`;
    if (failures.length === contents.length) {
      throw new Error(summary);
    }
    throw new Error(`QloveR partial failures: ${summary}`);
  }

  console.log(`Saved to ${programOutputDir}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
