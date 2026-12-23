import { access, appendFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import os from 'node:os';

import { sanitizeFilename } from './onsen-utils.mjs';
import {
  AUDEE_ORIGIN,
  fetchAudeeAudienceToken,
  fetchAudeeContentAccess,
  fetchAudeeVideoPageDetail,
  getAudeeCookie,
  getAudeeProgramFolderName,
  getAudeeProgramMetadataPath,
} from './audee-utils.mjs';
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
const ffmpegCandidates = [
  process.env.FFMPEG_PATH,
  'ffmpeg',
  'C:\\ffmpeg\\bin\\ffmpeg.exe',
].filter(Boolean);

function normalizeText(value) {
  return String(value || '').normalize('NFKC').trim();
}

function looksLikeMetadataPath(value) {
  const text = String(value || '').trim();
  return Boolean(text) && (/\.json$/i.test(text) || /[\\/]/.test(text));
}

const targetContentCode = looksLikeMetadataPath(arg3) ? null : arg3;
const metadataPath = looksLikeMetadataPath(arg3)
  ? arg3
  : (arg4 || getAudeeProgramMetadataPath(slug));
const outputRoot = looksLikeMetadataPath(arg3)
  ? (arg4 || DOWNLOAD_ROOT)
  : (arg5 || DOWNLOAD_ROOT);

if (!slug) {
  console.error(
    'Usage: node .\\scripts\\download-audee-program.mjs <audee-slug> [content-code] [metadata-path] [output-root]',
  );
  process.exit(1);
}

function buildLegacyEpisodeStem(content) {
  const datePrefix = String(content.displayDate || content.releasedAt || content.uploadDate || 'unknown-date')
    .replace(/[ T:]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return sanitizeFilename(
    `${datePrefix || 'unknown-date'}_${content.contentCode || content.id || 'unknown'}_${content.title || 'untitled'}`,
  );
}

function buildEpisodeStem(program, content, mode = 'full') {
  const baseStem = sanitizeEpisodeBaseName(program, content, sanitizeFilename);
  return mode === 'free-part' ? sanitizeFilename(`${baseStem}_free-part`, 'episode') : baseStem;
}

function buildMediaPath(programOutputDir, program, content, mode = 'full') {
  const extension = Number(content.mediaType ?? 0) === 2 ? '.m4a' : '.mp4';
  return path.join(programOutputDir, `${buildEpisodeStem(program, content, mode)}${extension}`);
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

function runCurl(args, { capture = 'buffer' } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('curl.exe', args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const stdoutChunks = [];
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      if (capture === 'buffer') {
        stdoutChunks.push(Buffer.from(chunk));
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code !== 0) {
        reject(new Error(`curl exited with code ${code}${stderr ? ` ${stderr.trim()}` : ''}`));
        return;
      }
      if (capture === 'buffer') {
        resolve(Buffer.concat(stdoutChunks));
      } else {
        resolve(Buffer.alloc(0));
      }
    });
  });
}

function pickContents(program) {
  const downloadable = (program.contents || []).filter((content) => [1, 2].includes(Number(content.mediaType ?? 0)));
  if (!targetContentCode) {
    const selected = downloadable.filter(c => {
      if(c.absentFromCurrentListing || c.downloadable===false)return false;
      const member=c.videoDeliveryTargetId!=null ? Number(c.videoDeliveryTargetId)!==2 : c.premium;
      return process.env.OTAKU_FULL_ONLY==='1' || !member || c.freePart || Number(c.freePartDurationSeconds)>0;
    });
    if(selected.length<downloadable.length)console.log('회원 전용·목록에서 빠진 회차 '+(downloadable.length-selected.length)+'개 제외. 회원 본편은 개별 선택하세요.');
    return selected;
  }

  const selected = downloadable.find((content) => String(content.contentCode || content.id) === String(targetContentCode));
  if (!selected) {
    throw new Error(`Content ${targetContentCode} not found or not marked downloadable in ${metadataPath}.`);
  }

  return [selected];
}

function inferVideoFilenameType(item) {
  const raw = [
    item?.video_filename_type?.value,
    item?.video_filename_type?.key,
    item?.video_filename_type?.name,
    item?.video_filename_type?.label,
    item?.type,
  ].find(Boolean);
  const normalized = normalizeText(raw).toLowerCase();
  if (!normalized) {
    return '';
  }
  if (normalized.includes('free')) {
    return 'free';
  }
  if (normalized.includes('paid') || normalized.includes('member')) {
    return 'paid';
  }
  return normalized;
}

function classifyMediaCandidate(item, mediaType) {
  const url = normalizeText(item?.url || item?.src || '');
  if (!url) {
    return null;
  }

  const typeFromLabel = inferVideoFilenameType(item);
  const lowerUrl = url.toLowerCase();
  const mode = typeFromLabel === 'free' || lowerUrl.includes('/play.m3u8')
    ? 'free-part'
    : 'full';

  return {
    url,
    mediaType,
    mode,
    label: typeFromLabel || (mode === 'free-part' ? 'free' : 'paid'),
  };
}

function extractFreePartDurationSeconds(detail) {
  const periods = Array.isArray(detail?.video_free_periods) ? detail.video_free_periods : [];
  return periods.reduce((max, item) => Math.max(max, Number(item?.elapsed_ended_time || 0)), 0);
}

function resolveMediaCandidates(detail) {
  const audioCandidates = (Array.isArray(detail?.audio_filename_transcoded_list) ? detail.audio_filename_transcoded_list : [])
    .map((item) => classifyMediaCandidate(item, 2))
    .filter(Boolean);
  const videoCandidates = (Array.isArray(detail?.video_filename_transcoded_list) ? detail.video_filename_transcoded_list : [])
    .map((item) => classifyMediaCandidate(item, 1))
    .filter(Boolean);

  return [...audioCandidates, ...videoCandidates].sort((left, right) => {
    if (left.mode !== right.mode) {
      return left.mode === 'full' ? -1 : 1;
    }
    return left.mediaType - right.mediaType;
  });
}

function buildRequestHeaders({ audienceToken, refererUrl }) {
  const headers = [
    'User-Agent: Mozilla/5.0',
    `Referer: ${refererUrl}`,
    `Origin: ${AUDEE_ORIGIN}`,
  ];
  if (audienceToken) {
    headers.push(`Authorization: Bearer ${audienceToken}`);
  }
  headers.push('');
  return headers.join('\r\n');
}

function buildCookieHeader(extraCookies = []) {
  const baseCookie = getAudeeCookie();
  const tokens = [];
  if (baseCookie) {
    tokens.push(baseCookie);
  }
  for (const cookie of extraCookies) {
    const value = normalizeText(cookie);
    if (value) {
      tokens.push(value);
    }
  }
  return tokens.join('; ');
}

async function ffmpegDownload(
  streamingUrl,
  outputPath,
  { audienceToken, refererUrl, extraCookies = [], maxDurationSeconds = 0 },
) {
  const cookieHeader = buildCookieHeader(extraCookies);
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-headers',
    buildRequestHeaders({ audienceToken, refererUrl }) + (cookieHeader ? 'Cookie: ' + cookieHeader + '\r\n' : ''),
    '-i',
    streamingUrl,
    ...(maxDurationSeconds > 0 ? ['-t', String(maxDurationSeconds)] : []),
    '-c',
    'copy',
    '-y',
    outputPath,
  ];

  await runFfmpeg(args).catch((error) => {
    throw new Error(`${error.message} for ${streamingUrl}`);
  });
}

async function remuxLocalTs(tempTsPath, outputPath, { maxDurationSeconds = 0 } = {}) {
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    tempTsPath,
    ...(maxDurationSeconds > 0 ? ['-t', String(maxDurationSeconds)] : []),
    '-c',
    'copy',
    '-y',
    outputPath,
  ];
  await runFfmpeg(args).catch((error) => {
    throw new Error(`${error.message} for ${tempTsPath}`);
  });
}

async function downloadSignedHlsWithCurl(
  streamingUrl,
  outputPath,
  { refererUrl, extraCookies = [], maxDurationSeconds = 0 },
) {
  const cookieHeader = buildCookieHeader(extraCookies);
  const commonArgs = [
    '-sS',
    '--fail',
    '--max-time', '30',
    '-L',
    '-H',
    `User-Agent: Mozilla/5.0`,
    '-H',
    `Referer: ${refererUrl}`,
  ];
  if (cookieHeader) {
    commonArgs.push('-b', cookieHeader);
  }

  const playlistBuffer = await runCurl([...commonArgs, streamingUrl]);
  const playlistText = playlistBuffer.toString('utf8');
  if (!playlistText.trimStart().startsWith('#EXTM3U') || !playlistText.includes('#EXTINF')) {
    throw new Error('AuDee 재생목록이 올바른 미디어 HLS가 아닙니다.');
  }
  const segmentUrls = [];
  let elapsed = 0;
  let segmentDuration = 0;
  for (const rawLine of playlistText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.startsWith('#EXTINF:')) segmentDuration = Number.parseFloat(line.slice(8)) || 0;
    if (!line || line.startsWith('#')) continue;
    if (maxDurationSeconds > 0 && elapsed >= maxDurationSeconds) break;
    segmentUrls.push(new URL(line, streamingUrl).href);
    elapsed += segmentDuration;
  }

  if (!segmentUrls.length) {
    throw new Error(`No HLS segments found for ${streamingUrl}`);
  }

  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'audee-hls-'));
  const tempTsPath = path.join(tempDir, 'merged.ts');
  try {
    for (const segmentUrl of segmentUrls) {
      const segmentBuffer = await runCurl([...commonArgs, segmentUrl]);
      await appendFile(tempTsPath, segmentBuffer);
    }
    await remuxLocalTs(tempTsPath, outputPath, { maxDurationSeconds });
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

function buildEpisodeNote(program, content, detail, selectedResult) {
  const freePartSeconds = extractFreePartDurationSeconds(detail);
  return `${[
    `AuDee 프로그램: ${program.title || program.slug || '-'}`,
    `슬러그: ${program.slug || '-'}`,
    `사이트ID: ${program.siteId || content.fanclubSiteId || '-'}`,
    `콘텐츠코드: ${content.contentCode || content.id || '-'}`,
    `제목: ${content.title || '-'}`,
    `공개일: ${content.displayDate || content.deliveryDateText || content.uploadDate || '-'}`,
    `미디어: ${Number(content.mediaType ?? 0) === 2 ? 'AUDIO' : 'VIDEO'}`,
    `결과: ${selectedResult.mode === 'full' ? 'FULL' : 'FREE PART'}`,
    `무료파트 길이(초): ${freePartSeconds || '-'}`,
    `원본 URL: ${selectedResult.url}`,
    '',
    '[설명]',
    detail?.description || program.description || '-',
    '',
  ].join('\n')}\n`;
}

async function writeSidecars(programOutputDir, program, content, detail, selectedResult, outputPath) {
  const stem = buildEpisodeStem(program, content, selectedResult.mode);
  const metadataDir = getEpisodeMetadataDir(programOutputDir, stem);
  await mkdir(metadataDir, { recursive: true });

  const jsonPayload = {
    source: 'audee',
    programSlug: program.slug,
    programTitle: program.title,
    siteId: program.siteId || content.fanclubSiteId || null,
    content,
    detail,
    download: {
      mode: selectedResult.mode,
      mediaType: selectedResult.mediaType,
      url: selectedResult.url,
      outputPath,
      freePartDurationSeconds: extractFreePartDurationSeconds(detail),
    },
  };

  await writeJsonFileAtomic(path.join(metadataDir, `${stem}.json`), jsonPayload);
  await writeFileAtomic(path.join(metadataDir, `${stem}.txt`), buildEpisodeNote(program, content, detail, selectedResult), 'utf8');
}

async function downloadContent(program, programOutputDir, content) {
  // Already saved files must not depend on a fresh authentication request.
  for (const [existing, mode] of [
    [buildMediaPath(programOutputDir, program, content, 'full'), 'full'],
    [buildMediaPath(programOutputDir, program, content, 'free-part'), 'free-part'],
    [path.join(programOutputDir, buildLegacyEpisodeStem(content) + (Number(content.mediaType) === 2 ? '.m4a' : '.mp4')), 'full'],
  ]) {
    if(process.env.OTAKU_FULL_ONLY==='1'&&mode==='free-part')continue;
    if (await hasExistingFile(existing)) {
      console.log('Skip existing: ' + path.basename(existing));
      return { skipped: true, mode };
    }
  }
  const contentId = content.contentCode || content.id;
  const refererUrl = normalizeText(content.detailUrl || program.officialUrl || AUDEE_ORIGIN + '/portal/sites');
  const detail = await fetchAudeeVideoPageDetail(contentId, content.fanclubSiteId || program.siteId, refererUrl);
  if (!detail) throw new Error('AuDee detail payload not found for ' + contentId);
  const failures = [];
  const contentAccess = await fetchAudeeContentAccess(contentId, content.fanclubSiteId || program.siteId, refererUrl)
    .catch((error) => {
      failures.push('재생 권한 확인: ' + error.message);
      return { resource: '', signedCookies: [] };
    });
  const signedCookies = Array.isArray(contentAccess.signedCookies) ? contentAccess.signedCookies : [];
  const mediaCandidates = resolveMediaCandidates(detail);
  const directResourceUrl = normalizeText(contentAccess.resource);
  const matchedCandidate = mediaCandidates.find((candidate) => {
    try { return new URL(candidate.url).pathname === new URL(directResourceUrl).pathname; } catch { return false; }
  });
  const directCandidate = directResourceUrl ? {
    ...classifyMediaCandidate({ url: directResourceUrl }, Number(content.mediaType) || 2),
    ...(matchedCandidate ? { mode: matchedCandidate.mode } : {}),
    label: 'content_access',
  } : null;
  // content_access returns the resource allowed for this session, which may be a free preview.
  const candidates = [
    ...(directCandidate ? [directCandidate] : []),
    ...mediaCandidates.filter((candidate) => !directCandidate || directCandidate.mode !== 'free-part' || candidate.mode === 'free-part'),
  ].filter((candidate, index, list) => list.findIndex((other) => other.url === candidate.url && other.mode === candidate.mode) === index);
  const strict=process.env.OTAKU_FULL_ONLY==='1';
  if(strict&&directCandidate?.mode==='free-part')throw Error('회원 본편 권한을 확인하지 못해 무료 부분 저장을 보류합니다.');
  let audienceToken;
  for (const candidate of candidates) {
    if(strict&&(candidate.mode!=='full'||(content.premium&&candidate!==directCandidate)))continue;
    const outputPath = buildMediaPath(programOutputDir, program, content, candidate.mode);
    const extension = path.extname(outputPath);
    const temporaryPath = outputPath.slice(0, -extension.length) + '.' + process.pid + '.downloading' + extension;
    const maxDurationSeconds = candidate.mode === 'free-part' ? extractFreePartDurationSeconds(detail) : 0;
    try {
      if (candidate === directCandidate && signedCookies.length) {
        await downloadSignedHlsWithCurl(candidate.url, temporaryPath, { refererUrl, extraCookies: signedCookies, maxDurationSeconds });
      } else {
        audienceToken ??= await fetchAudeeAudienceToken(contentId, content.fanclubSiteId || program.siteId, refererUrl).catch(() => '');
        await ffmpegDownload(candidate.url, temporaryPath, { audienceToken, refererUrl, extraCookies: signedCookies, maxDurationSeconds });
      }
      if (!(await hasExistingFile(temporaryPath))) throw new Error('AuDee 출력 파일이 비어 있습니다.');
      await rename(temporaryPath, outputPath);
      await writeSidecars(programOutputDir, program, content, detail, candidate, outputPath);
      console.log('Saved: ' + outputPath);
      if (candidate.mode === 'free-part') console.log('무료 부분 저장 완료 (본편은 회원 로그인/해당 프로그램 이용 권한 필요)');
      return { skipped: false, mode: candidate.mode };
    } catch (error) {
      failures.push(candidate.mode + ': ' + error.message);
    } finally {
      await rm(temporaryPath, { force: true }).catch(() => {});
    }
  }
  throw new Error('AuDee 다운로드 실패: ' + contentId + '. 회원 본편은 로그인 및 이용 권한을 확인하세요. ' + failures.join(' | '));
}

async function main() {
  const program = JSON.parse(await readFile(metadataPath, 'utf8'));
  const contents = pickContents(program);
  const programOutputDir = getProgramDownloadDir(getAudeeProgramFolderName(program), outputRoot);
  await mkdir(programOutputDir, { recursive: true });

  console.log(`AuDee ${program.title || slug}: ${contents.length} content(s) selected`);
  console.log(`[archive-progress] 0/${contents.length} 시작`);

  const failures = [];
  const result = { saved: 0, freePart: 0, skipped: 0, failed: 0 };
  for (const [index, content] of contents.entries()) {
    try {
      const outcome = await downloadContent(program, programOutputDir, content);
      if (outcome.skipped) result.skipped++;
      else result.saved++;
      if (outcome.mode === 'free-part') result.freePart++;
      const contentLabel = buildEpisodeStem(program, content);
      console.log(`[archive-progress] ${index + 1}/${contents.length} ${contentLabel}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      failures.push(`${content.contentCode || content.id}: ${message}`);
      console.error(`Failed ${content.contentCode || content.id}: ${message}`);
      console.log(`[archive-progress] ${index + 1}/${contents.length} 실패`);
    }
  }

  result.failed = failures.length;
  console.log('[archive-result] ' + JSON.stringify(result));
  if (failures.length) {
    throw new Error('AuDee ' + contents.length + '개 중 ' + failures.length + '개 실패. ' + failures.at(-1));
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
