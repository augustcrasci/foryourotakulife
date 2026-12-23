import { randomBytes } from 'node:crypto';
import { access, appendFile, mkdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';

import { sanitizeFilename, getProgramFolderName } from './onsen-utils.mjs';
import { getQloverProgramFolderName } from './qlover-utils.mjs';
import { getCulucheraProgramFolderName } from './culuchera-utils.mjs';
import { getYoutubeProgramFolderName } from './youtube-utils.mjs';
import {
  buildMediaRelativePath,
  DOWNLOAD_ROOT,
  getEpisodeMetadataDir,
  getProgramDownloadDir,
} from './download-path-utils.mjs';
import {
  buildComparableProgramKey,
  buildRadikoContentKey,
  buildRadikoRequestHeaders,
  findRecentResultByContentKey,
  findWorkingRadikoPlaylistUrl,
  loadRadikoArchiveIndex,
  loadRadikoVariantForSlug,
  resolveRadikoTimefreeManifestUrls,
  saveRadikoArchiveIndex,
} from './radiko-utils.mjs';
import { writeFileAtomic, writeJsonFileAtomic } from './safe-file-utils.mjs';

const slug = process.argv[2];
const contentKey = process.argv[3];
const outputRoot = process.argv[4] || DOWNLOAD_ROOT;
const MEDIA_EXTENSIONS = ['.m4a', '.aac', '.mp4', '.mkv'];
const ffmpegCandidates = [
  process.env.FFMPEG_PATH,
  'ffmpeg',
  'C:\\ffmpeg\\bin\\ffmpeg.exe',
].filter(Boolean);
const SEEK_SECONDS = 300;
const SEGMENT_CONCURRENCY = 6;
const APP_USER_AGENT = 'Mozilla/5.0';
const BASIC_TIMEFREE_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;

if (!slug || !contentKey) {
  console.error('Usage: node .\\scripts\\download-radiko-program.mjs <slug> <station_start_end> [output-root]');
  process.exit(1);
}

function randomHex(length) {
  return randomBytes(Math.ceil(length / 2)).toString('hex').slice(0, length);
}

function toCompactDateTime(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) {
    return '';
  }
  return `${match[1]}${match[2]}${match[3]}${match[4]}${match[5]}${match[6]}`;
}

function compactToDate(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!match) {
    throw new Error(`Invalid Radiko datetime: ${value}`);
  }
  return new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}+09:00`);
}

function seekDate(date, seconds) {
  return new Date(date.getTime() + seconds * 1000);
}

function dateToCompact(date) {
  const jst = new Date(date.getTime() + 9 * 3600_000);
  return [
    jst.getUTCFullYear(),
    String(jst.getUTCMonth() + 1).padStart(2, '0'),
    String(jst.getUTCDate()).padStart(2, '0'),
    String(jst.getUTCHours()).padStart(2, '0'),
    String(jst.getUTCMinutes()).padStart(2, '0'),
    String(jst.getUTCSeconds()).padStart(2, '0'),
  ].join('');
}

function assertRadikoArchiveAllowed(startAt) {
  const startDate = compactToDate(startAt);
  const ageMs = Date.now() - startDate.getTime();
  if (ageMs > BASIC_TIMEFREE_LIMIT_MS && process.env.RADIKO_ALLOW_EXPIRED_ARCHIVE !== '1') {
    throw new Error('Radiko 기본 TimeFree 기간(7일)이 지난 방송입니다. 유료/특수 아카이브가 열리는 경우에는 RADIKO_ALLOW_EXPIRED_ARCHIVE=1로 수동 시도하세요.');
  }
  return startDate;
}

function getProgramFolderNameBySource(program) {
  switch (program?.source) {
    case 'qlover':
      return getQloverProgramFolderName(program);
    case 'culuchera':
      return getCulucheraProgramFolderName(program);
    case 'youtube':
      return getYoutubeProgramFolderName(program);
    case 'radiko':
      return getProgramFolderName(program);
    case 'onsen':
    default:
      return getProgramFolderName(program);
  }
}

function extractEpisodeSequenceLabel(value) {
  const normalized = String(value || '').normalize('NFKC').trim();
  const match = normalized.match(/((?:第\s*\d+\s*回)|(?:[#＃]\s*\d+)|(?:(?:ep\.?|episode)\s*\d+))/iu);
  return match?.[1]?.replace(/\s+/g, '') || '';
}

function buildRecentDateKey(recent) {
  const dateText = String(recent?.date || '').trim();
  const dateMatch = dateText.match(/(\d{4})[-/.년]\s*(\d{1,2})[-/.월]\s*(\d{1,2})/u);
  if (dateMatch) {
    return `${dateMatch[1]}-${String(dateMatch[2]).padStart(2, '0')}-${String(dateMatch[3]).padStart(2, '0')}`;
  }
  const compact = toCompactDateTime(recent?.startTime || recent?.endTime || '');
  return compact ? `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}` : '';
}

function buildContentDateKey(content) {
  const rawValue = String(
    content?.displayDate
      || content?.deliveryDateText
      || content?.updatedAt
      || content?.releasedAt
      || content?.uploadDate
      || '',
  ).trim();
  const compact = toCompactDateTime(rawValue);
  if (compact) {
    return `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}`;
  }
  const yearMatch = rawValue.match(/(\d{4})[-/.년]\s*(\d{1,2})[-/.월]\s*(\d{1,2})/u);
  if (yearMatch) {
    return `${yearMatch[1]}-${String(yearMatch[2]).padStart(2, '0')}-${String(yearMatch[3]).padStart(2, '0')}`;
  }
  return '';
}

function findCanonicalEpisodeLabel(program, recent) {
  const recentDateKey = buildRecentDateKey(recent);
  if (!recentDateKey) {
    return '';
  }
  for (const content of program?.contents || []) {
    if (buildContentDateKey(content) !== recentDateKey) {
      continue;
    }
    const label = extractEpisodeSequenceLabel(content.title || '');
    if (label) {
      return label;
    }
  }
  return '';
}

function extractEpisodeLabelFromRadikoTitle(title, recent) {
  const directLabel = extractEpisodeSequenceLabel(title);
  if (directLabel) {
    return directLabel;
  }
  return String(recent?.date || recent?.startTime || 'radiko')
    .replace(/[^\d.:-]/g, '')
    .replace(/:+/g, '-');
}

function buildEpisodeStem(program, recent) {
  const programTitle = sanitizeFilename(program?.title || program?.slug || 'radiko-program', 'radiko-program');
  const canonicalLabel = findCanonicalEpisodeLabel(program, recent);
  const fallbackLabel = extractEpisodeLabelFromRadikoTitle(recent?.title, recent);
  const label = sanitizeFilename(canonicalLabel || fallbackLabel, 'episode');
  return sanitizeFilename(`${programTitle}_${label}`, 'episode');
}

async function hasExistingFile(filePath) {
  try {
    await access(filePath);
    const info = await stat(filePath);
    return info.size > 0;
  } catch {
    return false;
  }
}

async function findExistingMedia(programOutputDir, stem) {
  for (const extension of MEDIA_EXTENSIONS) {
    const filePath = path.join(programOutputDir, `${stem}${extension}`);
    if (await hasExistingFile(filePath)) {
      return filePath;
    }
  }
  return null;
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

function buildEpisodeNote(program, recent, manifestUrl, outputPath) {
  return `${[
    '소스: Radiko',
    `프로그램: ${program.title || program.slug || '-'}`,
    `슬러그: ${program.slug || slug}`,
    `원본 제목: ${recent.title || '-'}`,
    `방송일: ${recent.date || '-'}`,
    `방송국: ${recent.stationName || recent.stationId || '-'}`,
    `시작: ${recent.startTime || '-'}`,
    `종료: ${recent.endTime || '-'}`,
    `TimeFree: ${recent.timefreeUrl || '-'}`,
    `Manifest: ${manifestUrl || '-'}`,
    `저장 파일: ${outputPath || '-'}`,
    '',
  ].join('\n')}\n`;
}

async function writeSidecars(programOutputDir, stem, program, recent, manifestUrl, outputPath) {
  const metadataDir = getEpisodeMetadataDir(programOutputDir, stem);
  await mkdir(metadataDir, { recursive: true });
  const payload = {
    source: 'radiko',
    program: {
      title: program.title,
      slug: program.slug,
      source: program.source,
      comparableKey: buildComparableProgramKey(program),
    },
    broadcast: recent,
    manifestUrl,
    outputPath,
  };
  await writeJsonFileAtomic(path.join(metadataDir, `${stem}.json`), payload);
  await writeFileAtomic(path.join(metadataDir, `${stem}.txt`), buildEpisodeNote(program, recent, manifestUrl, outputPath), 'utf8');
}

async function updateRadikoArchiveIndex(program, recent, outputPath, stem) {
  const archiveIndex = await loadRadikoArchiveIndex();
  const folderName = path.basename(path.dirname(outputPath));
  const nextItem = {
    key: `${slug}:${buildRadikoContentKey(recent)}`,
    slug,
    sourceSlug: slug,
    sourceLabel: 'Radiko',
    stationId: recent.stationId || '',
    stationName: recent.stationName || '',
    startTime: recent.startTime || '',
    endTime: recent.endTime || '',
    date: recent.date || '',
    dateKey: buildRecentDateKey(recent).replace(/-/g, '') || toCompactDateTime(recent.startTime).slice(0, 8),
    title: recent.title || '',
    programTitle: program.title || '',
    comparableKey: buildComparableProgramKey(program),
    mediaRelativePath: buildMediaRelativePath(folderName, path.basename(outputPath)),
    outputPath,
    metadataStem: stem,
    savedAt: new Date().toISOString(),
  };

  const items = [
    nextItem,
    ...(archiveIndex.items || []).filter((item) => item.key !== nextItem.key),
  ].slice(0, 300);
  await saveRadikoArchiveIndex(items);
}

async function fetchText(url, headers = {}) {
  const response = await fetch(url, { headers });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Fetch failed ${response.status}: ${url}`);
  }
  return text;
}

function parsePlaylistEntries(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'));
}

function absolutizePlaylistEntry(entry, baseUrl) {
  try {
    return new URL(entry, baseUrl).toString();
  } catch {
    return entry;
  }
}

function parsePackedAac(buffer) {
  if (buffer.byteLength < 10) {
    return { offset: 0 };
  }
  const view = new DataView(buffer);
  if (view.getUint8(0) !== 73 || view.getUint8(1) !== 68 || view.getUint8(2) !== 51) {
    return { offset: 0 };
  }
  const size = (
    ((view.getUint8(6) & 0x7f) << 21)
    | ((view.getUint8(7) & 0x7f) << 14)
    | ((view.getUint8(8) & 0x7f) << 7)
    | (view.getUint8(9) & 0x7f)
  );
  return { offset: 10 + size };
}

async function runWorker(items, worker, limit = SEGMENT_CONCURRENCY) {
  const results = new Array(items.length);
  let cursor = 0;

  async function pump() {
    while (cursor < items.length) {
      const current = cursor++;
      results[current] = await worker(items[current], current);
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => pump());
  await Promise.all(workers);
  return results;
}

async function fetchSegmentBuffer(url, index, headers) {
  const response = await fetch(url, {
    headers,
  });
  if (!response.ok) {
    throw new Error(`Segment fetch failed (${response.status}) at #${index + 1}`);
  }
  const arrayBuffer = await response.arrayBuffer();
  const { offset } = parsePackedAac(arrayBuffer);
  return Buffer.from(arrayBuffer.slice(offset));
}

async function downloadRadikoAac({ stationId, startAt, endAt, outputAacPath }) {
  const startDate = assertRadikoArchiveAllowed(startAt);
  const endDate = compactToDate(endAt);
  const resolved = await resolveRadikoTimefreeManifestUrls({ stationId, startAt, endAt });
  const { authToken, areaId } = resolved;
  const requestHeaders = buildRadikoRequestHeaders({ authToken, areaId });
  const workingPlaylistUrl = await findWorkingRadikoPlaylistUrl(resolved.playlistUrls, requestHeaders);
  if (!workingPlaylistUrl) {
    throw new Error('Radiko TimeFree 재생 URL을 찾지 못했습니다. 기본 타임프리 기간이 지났거나, TimeFree30/프리미엄이 필요한 방송일 수 있습니다.');
  }

  const playlistCreateUrl = new URL(workingPlaylistUrl);
  const totalSeconds = Math.max(1, Math.ceil((endDate - startDate) / 1000));

  await mkdir(path.dirname(outputAacPath), { recursive: true });
  await writeFile(outputAacPath, Buffer.alloc(0));

  let seekDateValue = new Date(startDate.getTime());
  while (seekDateValue < endDate) {
    const seekValue = dateToCompact(seekDateValue);
    const chunkEndDate = new Date(Math.min(seekDate(seekDateValue, SEEK_SECONDS).getTime(), endDate.getTime()));
    const chunkEndValue = dateToCompact(chunkEndDate);
    playlistCreateUrl.searchParams.set('lsid', randomHex(32));
    playlistCreateUrl.searchParams.set('start_at', seekValue);
    playlistCreateUrl.searchParams.set('ft', seekValue);
    playlistCreateUrl.searchParams.set('end_at', chunkEndValue);
    playlistCreateUrl.searchParams.set('to', chunkEndValue);
    playlistCreateUrl.searchParams.set('seek', seekValue);
    playlistCreateUrl.searchParams.set('l', String(Math.max(1, Math.ceil((chunkEndDate - seekDateValue) / 1000))));

    const playlistText = await fetchText(playlistCreateUrl.toString(), requestHeaders);
    if (playlistText.trim() === 'expired') {
      throw new Error('Radiko 인증 세션이 만료되었습니다.');
    }

    const playlistEntries = parsePlaylistEntries(playlistText)
      .map((entry) => absolutizePlaylistEntry(entry, playlistCreateUrl.toString()));

    let segmentUrls = [];
    if (/#EXTINF/i.test(playlistText)) {
      segmentUrls = playlistEntries;
    } else {
      const detailLink = playlistEntries[0];
      if (!detailLink) {
        throw new Error(`Radiko chunklist를 찾지 못했습니다: ${seekValue}`);
      }

      const detailPlaylistText = await fetchText(detailLink, requestHeaders);
      segmentUrls = parsePlaylistEntries(detailPlaylistText)
        .map((entry) => absolutizePlaylistEntry(entry, detailLink));
    }

    if (!segmentUrls.length) {
      throw new Error(`Radiko AAC 세그먼트를 찾지 못했습니다: ${seekValue}`);
    }

    const segmentBuffers = await runWorker(
      segmentUrls,
      (segmentUrl, index) => fetchSegmentBuffer(segmentUrl, index, requestHeaders),
      SEGMENT_CONCURRENCY,
    );
    for (const segmentBuffer of segmentBuffers) {
      await appendFile(outputAacPath, segmentBuffer);
    }

    const elapsedSeconds = Math.min(
      Math.ceil((chunkEndDate - startDate) / 1000),
      totalSeconds,
    );
    console.log(`[archive-progress] ${elapsedSeconds}/${totalSeconds} Radiko 세그먼트 수집 중`);
    seekDateValue = chunkEndDate;
  }
}

async function remuxAacToM4a(inputAacPath, outputM4aPath) {
  await runFfmpeg([
    '-y',
    '-i', inputAacPath,
    '-c', 'copy',
    outputM4aPath,
  ]);
}

async function safeUnlink(filePath) {
  try {
    await unlink(filePath);
  } catch {
    // ignore
  }
}

async function main() {
  const { program, variantItem } = await loadRadikoVariantForSlug(slug);
  if (!variantItem) {
    throw new Error(`Radiko 매칭 정보를 찾지 못했습니다: ${slug}`);
  }

  const recent = findRecentResultByContentKey(variantItem, contentKey);
  if (!recent) {
    throw new Error(`Radiko 방송 정보를 찾지 못했습니다: ${contentKey}`);
  }

  const programOutputDir = getProgramDownloadDir(getProgramFolderNameBySource(program), outputRoot);
  await mkdir(programOutputDir, { recursive: true });

  const stem = buildEpisodeStem(program, recent);
  const existingPath = await findExistingMedia(programOutputDir, stem);
  if (existingPath) {
    console.log(`Skip existing: ${existingPath}`);
    await writeSidecars(programOutputDir, stem, program, recent, recent.timefreeUrl || '', existingPath);
    await updateRadikoArchiveIndex(program, recent, existingPath, stem);
    console.log(`[archive-progress] 1/1 ${path.basename(existingPath)}`);
    return;
  }

  const parsedKey = contentKey.match(/^([A-Z0-9-]+)_(\d{14})_(\d{14})$/i);
  if (!parsedKey) {
    throw new Error(`잘못된 Radiko contentKey입니다: ${contentKey}`);
  }
  const [, stationId, startAt, endAt] = parsedKey;
  assertRadikoArchiveAllowed(startAt);

  const tempAacPath = path.join(programOutputDir, `${stem}.downloading.aac`);
  const finalAacPath = path.join(programOutputDir, `${stem}.aac`);
  const finalM4aPath = path.join(programOutputDir, `${stem}.m4a`);

  await safeUnlink(tempAacPath);
  await safeUnlink(finalAacPath);
  await safeUnlink(finalM4aPath);

  console.log('[archive-progress] 0/1 Radiko 세그먼트 다운로드 시작');
  await downloadRadikoAac({
    stationId,
    startAt,
    endAt,
    outputAacPath: tempAacPath,
  });

  let finalPath = finalAacPath;
  await rename(tempAacPath, finalAacPath);
  try {
    await remuxAacToM4a(finalAacPath, finalM4aPath);
    finalPath = finalM4aPath;
    await safeUnlink(finalAacPath);
  } catch {
    finalPath = finalAacPath;
  }

  await writeSidecars(programOutputDir, stem, program, recent, recent.timefreeUrl || '', finalPath);
  await updateRadikoArchiveIndex(program, recent, finalPath, stem);
  console.log(`Saved: ${finalPath}`);
  console.log(`[archive-progress] 1/1 ${path.basename(finalPath)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
