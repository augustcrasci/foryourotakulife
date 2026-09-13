import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

import { DAY_ORDER, sanitizeFilename } from './onsen-utils.mjs';
import {
  getCulucheraCookie,
  getCulucheraProgramFolderName,
  getCulucheraTokenKey,
  parseCulucheraDate,
} from './culuchera-utils.mjs';
import {
  DOWNLOAD_ROOT,
  LEGACY_DOWNLOAD_ROOT,
  readProgramArchiveSnapshot,
  sanitizeEpisodeBaseName,
} from './download-path-utils.mjs';

const inputDir = path.join(process.cwd(), 'data', 'culuchera', 'programs');
const outputPath = path.join(process.cwd(), 'data', 'culuchera_schedule.json');
const downloadRoot = DOWNLOAD_ROOT;
const SORTED_DAY_ORDER = [...DAY_ORDER, 'UNKNOWN'];
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
const MEDIA_EXTENSIONS = ['.mp4', '.m4a', '.mkv', '.webm'];
const CULUCHERA_HAS_AUTH = Boolean(getCulucheraCookie() || getCulucheraTokenKey()?.token || getCulucheraTokenKey()?.raw);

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

function buildEpisodeStem(program, content) {
  const baseStem = sanitizeEpisodeBaseName(program, content, sanitizeFilename);
  const suffix = getCulucheraStemSuffix(content);
  return suffix ? sanitizeFilename(`${baseStem}_${suffix}`, 'episode') : baseStem;
}

function buildEpisodeFileName(stem, content) {
  const extension = content.mediaType === 2 ? '.m4a' : '.mp4';
  return `${stem}${extension}`;
}

function pickExistingName(nameSet, fileNames) {
  return fileNames.find((fileName) => nameSet.has(fileName)) || null;
}

function buildMediaRelativePath(downloadInfo, fileName) {
  return fileName ? downloadInfo.mediaRelativePaths.get(fileName) || null : null;
}

function buildMetadataRelativePath(downloadInfo, fileName) {
  return fileName ? downloadInfo.metadataRelativePaths.get(fileName) || null : null;
}

function findAssetName(downloadInfo, stem, suffixes) {
  for (const suffix of suffixes) {
    const fileName = `${stem}${suffix}`;
    if (downloadInfo.metadataNames.has(fileName)) {
      return fileName;
    }
  }
  return null;
}

async function readDownloadedNames(program) {
  return readProgramArchiveSnapshot(getCulucheraProgramFolderName(program), {
    outputRoot: downloadRoot,
    legacyRoots: [path.join(LEGACY_DOWNLOAD_ROOT, 'culuchera')],
  });
}

function parseLatestDeliverySortValue(content) {
  if (!content) {
    return 0;
  }
  const date = parseCulucheraDate(content.displayDate || content.releasedAt);
  return (date?.getTime() || 0) * 1000 + Number(String(content.id || content.contentCode || '').replace(/\D/g, '').slice(-6) || 0);
}

function compareEntriesByFreshness(left, right) {
  const latestCompare = parseLatestDeliverySortValue(right.latestContent)
    - parseLatestDeliverySortValue(left.latestContent);
  if (latestCompare !== 0) {
    return latestCompare;
  }
  if (left.isFavorited !== right.isFavorited) {
    return left.isFavorited ? -1 : 1;
  }
  return left.title.localeCompare(right.title, 'ja');
}

function summarizeEpisodeRange(contents, predicate) {
  const titles = contents
    .filter(predicate)
    .map((content) => content.title)
    .filter(Boolean);
  if (!titles.length) {
    return null;
  }
  if (titles.length === 1) {
    return titles[0];
  }
  return `${titles[titles.length - 1]} ~ ${titles[0]}`;
}

function getDayOfWeekFromDate(value) {
  const date = parseCulucheraDate(value);
  if (!date) {
    return 'UNKNOWN';
  }
  return ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][date.getDay()] || 'UNKNOWN';
}

function buildSchedule(program, contents) {
  const latestContent = contents[0] || null;
  const dayOfWeek = latestContent ? getDayOfWeekFromDate(latestContent.displayDate) : 'UNKNOWN';
  return {
    raw: latestContent?.displayDate || '업데이트 요일 미정',
    cadence: program.cadence || 'irregular',
    dayOfWeek,
    daysOfWeek: [dayOfWeek],
    label: dayOfWeek === 'UNKNOWN' ? '업데이트 요일 미정' : `${dayOfWeek}`,
  };
}

function decorateContents(program, downloadInfo) {
  return (program.contents || [])
    .map((content) => {
      const stem = buildEpisodeStem(program, content);
      const legacyStem = buildLegacyEpisodeStem(content);
      const fileName = pickExistingName(
        downloadInfo.mediaNames,
        [buildEpisodeFileName(stem, content), buildEpisodeFileName(legacyStem, content)],
      );
      const metadataFileName = pickExistingName(
        downloadInfo.metadataNames,
        [`${stem}.json`, `${legacyStem}.json`],
      );
      const noteFileName = pickExistingName(
        downloadInfo.metadataNames,
        [`${stem}.txt`, `${legacyStem}.txt`],
      );
      const posterFileName = findAssetName(downloadInfo, `${stem}.poster`, IMAGE_EXTENSIONS)
        || findAssetName(downloadInfo, `${legacyStem}.poster`, IMAGE_EXTENSIONS);

      return {
        id: content.contentCode || content.id,
        contentCode: content.contentCode || content.id,
        title: content.title || null,
        latest: false,
        premium: Boolean(content.premium),
        free: Boolean(content.free),
        freePart: Boolean(content.freePart),
        deliveryDateText: content.deliveryDateText || null,
        displayDate: content.displayDate || null,
        mediaType: content.mediaType ?? null,
        posterImageUrl: content.thumbnailUrl || null,
        streamingUrl: content.streamingUrl || null,
        detailPath: content.detailPath || null,
        downloadable: Boolean(content.detailPath && (!content.premium || CULUCHERA_HAS_AUTH)),
        downloaded: Boolean(fileName),
        fileName,
        relativePath: buildMediaRelativePath(downloadInfo, fileName),
        metadataFileName,
        metadataRelativePath: buildMetadataRelativePath(downloadInfo, metadataFileName),
        noteFileName,
        noteRelativePath: buildMetadataRelativePath(downloadInfo, noteFileName),
        posterFileName,
        posterRelativePath: buildMetadataRelativePath(downloadInfo, posterFileName),
        updateImageFileNames: [],
        updateImageRelativePaths: [],
        mergedFileName: null,
        mergedRelativePath: null,
        isOmake: content.contentKind === 'bonus',
        guests: content.guests || [],
        contentKind: content.contentKind || 'main',
      };
    })
    .sort((left, right) => parseLatestDeliverySortValue(right) - parseLatestDeliverySortValue(left));
}

async function buildProgramEntry(program) {
  const downloadInfo = await readDownloadedNames(program);
  const contents = decorateContents(program, downloadInfo);
  const latestContent = contents[0] || null;
  const downloadableCount = contents.filter((content) => content.downloadable).length;
  const downloadedCount = contents.filter((content) => content.downloaded).length;
  const missingDownloadCount = contents.filter((content) => content.downloadable && !content.downloaded).length;
  const premiumLockedCount = contents.filter((content) => content.premium && !content.downloadable).length;

  return {
    source: 'culuchera',
    id: program.slug,
    programId: program.playlistId,
    slug: program.slug,
    playlistId: program.playlistId,
    title: program.title || program.slug,
    schedule: buildSchedule(program, contents),
    currentEpisode: program.currentEpisode || null,
    premiumEnabled: Boolean(program.premiumEnabled),
    bonusEnabled: Boolean(program.bonusEnabled),
    isFavorited: Boolean(program.isFavorited),
    sponsorName: program.sponsorName || 'カルチェラ',
    description: program.description || null,
    imageUrl: program.imageUrl || null,
    officialUrl: program.officialUrl || null,
    twitterUrl: null,
    performers: program.performers || [],
    guests: program.guests || [],
    latestContent: latestContent ? {
      id: latestContent.contentCode || latestContent.id,
      contentCode: latestContent.contentCode || latestContent.id,
      title: latestContent.title || null,
      premium: Boolean(latestContent.premium),
      free: Boolean(latestContent.free),
      deliveryDateText: latestContent.deliveryDateText || null,
      displayDate: latestContent.displayDate || null,
      streamingUrl: latestContent.streamingUrl || latestContent.detailPath || null,
      downloaded: Boolean(latestContent.downloaded),
    } : null,
    contents,
    archive: {
      folderName: downloadInfo.folderName,
      folderPath: downloadInfo.folderPath,
      savedRange: summarizeEpisodeRange(contents, (content) => content.downloaded),
      availableRange: summarizeEpisodeRange(contents, (content) => content.downloadable),
      missingTitles: contents
        .filter((content) => content.downloadable && !content.downloaded)
        .map((content) => content.title || `#${content.id}`),
    },
    stats: {
      contentCount: contents.length,
      downloadableCount,
      downloadedCount,
      mergedCount: 0,
      missingDownloadCount,
      premiumLockedCount,
    },
  };
}

function sortEntries(entries) {
  return entries.sort((left, right) => {
    const dayCompare = SORTED_DAY_ORDER.indexOf(left.schedule.dayOfWeek)
      - SORTED_DAY_ORDER.indexOf(right.schedule.dayOfWeek);
    if (dayCompare !== 0) {
      return dayCompare;
    }
    return compareEntriesByFreshness(left, right);
  });
}

function buildBoard(entries) {
  const board = Object.fromEntries(SORTED_DAY_ORDER.map((day) => [day, []]));
  for (const entry of entries) {
    const days = entry.schedule.daysOfWeek?.length ? entry.schedule.daysOfWeek : ['UNKNOWN'];
    for (const day of days) {
      board[day] ||= [];
      board[day].push(entry);
    }
  }
  for (const day of SORTED_DAY_ORDER) {
    board[day].sort(compareEntriesByFreshness);
  }
  return board;
}

async function main() {
  let files = [];
  try {
    files = (await readdir(inputDir)).filter((name) => name.toLowerCase().endsWith('.json')).sort();
  } catch {
    files = [];
  }

  const entries = [];
  for (const file of files) {
    const program = JSON.parse(await readFile(path.join(inputDir, file), 'utf8'));
    entries.push(await buildProgramEntry(program));
  }

  sortEntries(entries);

  const payload = {
    version: 1,
    dataset: {
      name: 'Culuchera 주간 업데이트',
      primarySource: 'Culuchera',
      timezone: 'Asia/Tokyo',
      generatedAt: new Date().toISOString(),
      programCount: entries.length,
      favoritedProgramCount: entries.filter((entry) => entry.isFavorited).length,
      downloadableContentCount: entries.reduce((total, entry) => total + entry.stats.downloadableCount, 0),
      downloadedContentCount: entries.reduce((total, entry) => total + entry.stats.downloadedCount, 0),
      mergedContentCount: 0,
      missingDownloadCount: entries.reduce((total, entry) => total + entry.stats.missingDownloadCount, 0),
      premiumLockedContentCount: entries.reduce((total, entry) => total + entry.stats.premiumLockedCount, 0),
    },
    dayOrder: SORTED_DAY_ORDER,
    entries,
    board: buildBoard(entries),
  };

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeJsonFileAtomic(outputPath, payload);

  console.log(`Saved: ${outputPath}`);
  console.log(`Culuchera programs: ${payload.dataset.programCount}`);
  console.log(`Downloadable contents: ${payload.dataset.downloadableContentCount}`);
  console.log(`Premium-only contents: ${payload.dataset.premiumLockedContentCount}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});





