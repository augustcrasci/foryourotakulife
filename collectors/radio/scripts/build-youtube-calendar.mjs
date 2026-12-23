import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

import { sanitizeFilename } from './onsen-utils.mjs';
import {
  getYoutubeProgramFolderName,
  YOUTUBE_CHANNELS,
  parseYoutubeUploadDate,
} from './youtube-utils.mjs';
import {
  DOWNLOAD_ROOT,
  LEGACY_DOWNLOAD_ROOT,
  readProgramArchiveSnapshot,
  sanitizeEpisodeBaseName,
} from './download-path-utils.mjs';

const inputDir = process.argv[2] || path.join(process.cwd(), 'data', 'youtube', 'programs');
const outputPath = process.argv[3] || path.join(process.cwd(), 'data', 'youtube_schedule.json');
const downloadRoot = process.argv[4] || DOWNLOAD_ROOT;
const DAY_ORDER = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN', 'UNKNOWN'];
const MEDIA_EXTENSIONS = ['.mp4', '.mkv', '.webm', '.m4a'];

function buildLegacyEpisodeStem(content) {
  const datePrefix = String(content.uploadDate || content.displayDate || 'unknown-date')
    .replace(/[ T:]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return sanitizeFilename(`${datePrefix}_${content.contentCode || content.id || 'unknown'}_${content.title || 'untitled'}`);
}

function buildEpisodeStem(program, content) {
  return sanitizeEpisodeBaseName(program, content, sanitizeFilename);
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
async function readDownloadedNames(program) {
  return readProgramArchiveSnapshot(getYoutubeProgramFolderName(program), {
    outputRoot: downloadRoot,
    legacyRoots: [path.join(LEGACY_DOWNLOAD_ROOT, 'youtube')],
  });
}

function findMediaFileName(downloadInfo, stem) {
  for (const ext of MEDIA_EXTENSIONS) {
    const fileName = `${stem}${ext}`;
    if (downloadInfo.mediaNames.has(fileName)) {
      return fileName;
    }
  }
  return null;
}

function decorateContents(program, downloadInfo) {
  return (program.contents || [])
    .map((content) => {
      const stem = buildEpisodeStem(program, content);
      const legacyStem = buildLegacyEpisodeStem(content);
      const fileName = pickExistingName(
        downloadInfo.mediaNames,
        MEDIA_EXTENSIONS.flatMap((ext) => [`${stem}${ext}`, `${legacyStem}${ext}`]),
      );
      const metadataFileName = pickExistingName(
        downloadInfo.metadataNames,
        [`${stem}.json`, `${legacyStem}.json`],
      );
      const noteFileName = pickExistingName(
        downloadInfo.metadataNames,
        [`${stem}.txt`, `${legacyStem}.txt`],
      );

      return {
        id: content.contentCode || content.id,
        contentCode: content.contentCode || content.id,
        title: content.title || null,
        latest: false,
        premium: Boolean(content.premium),
        free: !content.premium,
        freePart: false,
        deliveryDateText: content.deliveryDateText || null,
        displayDate: content.displayDate || null,
        uploadDate: content.uploadDate || null,
        durationSeconds: content.durationSeconds ?? null,
        mediaType: 1,
        posterImageUrl: content.thumbnailUrl || null,
        streamingUrl: content.webpageUrl || content.detailPath || null,
        detailPath: content.detailPath || content.webpageUrl || null,
        downloadable: true,
        downloaded: Boolean(fileName),
        fileName,
        relativePath: buildMediaRelativePath(downloadInfo, fileName),
        metadataFileName,
        metadataRelativePath: buildMetadataRelativePath(downloadInfo, metadataFileName),
        noteFileName,
        noteRelativePath: buildMetadataRelativePath(downloadInfo, noteFileName),
        posterFileName: null,
        posterRelativePath: null,
        updateImageFileNames: [],
        updateImageRelativePaths: [],
        mergedFileName: null,
        mergedRelativePath: null,
        isOmake: /おまけ|after\s*talk|アフタートーク/i.test(content.title || ''),
        guests: content.guests || [],
      };
    })
    .sort((left, right) => parseSortValue(right) - parseSortValue(left));
}

function parseSortValue(content) {
  if (!content) {
    return 0;
  }
  const date = parseYoutubeUploadDate(content.uploadDate || '');
  return (date?.getTime() || 0) * 1000 + Number(String(content.id || '').replace(/\D/g, '').slice(-6) || 0);
}

function getDayOfWeekFromUploadDate(uploadDate) {
  const date = parseYoutubeUploadDate(uploadDate);
  if (!date) {
    return 'UNKNOWN';
  }
  return ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][date.getDay()] || 'UNKNOWN';
}

function buildSchedule(contents) {
  const latestContent = contents[0] || null;
  const dayOfWeek = latestContent ? getDayOfWeekFromUploadDate(latestContent.uploadDate) : 'UNKNOWN';
  return {
    raw: latestContent?.displayDate || '업로드 요일 미정',
    cadence: 'irregular',
    dayOfWeek,
    daysOfWeek: [dayOfWeek],
    label: dayOfWeek,
  };
}

function summarizeEpisodeRange(contents, predicate) {
  const titles = contents.filter(predicate).map((content) => content.title).filter(Boolean);
  if (!titles.length) {
    return null;
  }
  if (titles.length === 1) {
    return titles[0];
  }
  return `${titles[titles.length - 1]} ~ ${titles[0]}`;
}

function compareEntriesByFreshness(left, right) {
  const diff = parseSortValue(right.latestContent) - parseSortValue(left.latestContent);
  if (diff !== 0) {
    return diff;
  }
  return String(left.title || '').localeCompare(String(right.title || ''), 'ja');
}

function buildBoard(entries) {
  const board = Object.fromEntries(DAY_ORDER.map((day) => [day, []]));
  for (const entry of entries) {
    for (const day of entry.schedule?.daysOfWeek?.length ? entry.schedule.daysOfWeek : ['UNKNOWN']) {
      board[day].push(entry);
    }
  }
  for (const day of DAY_ORDER) {
    board[day].sort(compareEntriesByFreshness);
  }
  return board;
}

async function buildProgramEntry(program) {
  const downloadInfo = await readDownloadedNames(program);
  const contents = decorateContents(program, downloadInfo);
  const latestContent = contents[0] || null;
  const downloadableCount = contents.filter((content) => content.downloadable).length;
  const downloadedCount = contents.filter((content) => content.downloaded).length;
  const missingDownloadCount = contents.filter((content) => content.downloadable && !content.downloaded).length;

  return {
    source: 'youtube',
    id: program.slug,
    slug: program.slug,
    channelSlug: program.channelSlug,
    channelTitle: program.channelTitle,
    title: program.title || program.slug,
    schedule: buildSchedule(contents),
    currentEpisode: program.currentEpisode || null,
    premiumEnabled: contents.some((content) => content.premium),
    bonusEnabled: Boolean(program.bonusEnabled),
    isFavorited: Boolean(program.isFavorited),
    sponsorName: program.sponsorName || program.channelTitle || 'YouTube',
    description: program.description || null,
    imageUrl: program.imageUrl || null,
    officialUrl: program.officialUrl || program.channelUrl || 'https://www.youtube.com',
    twitterUrl: null,
    performers: program.performers || [],
    guests: program.guests || [],
    latestContent: latestContent ? {
      id: latestContent.contentCode || latestContent.id,
      contentCode: latestContent.contentCode || latestContent.id,
      title: latestContent.title || null,
      premium: Boolean(latestContent.premium),
      free: !latestContent.premium,
      deliveryDateText: latestContent.deliveryDateText || null,
      displayDate: latestContent.displayDate || null,
      streamingUrl: latestContent.streamingUrl || null,
      downloaded: Boolean(latestContent.downloaded),
    } : null,
    contents,
    archive: {
      folderName: downloadInfo.folderName,
      folderPath: downloadInfo.folderPath,
      savedRange: summarizeEpisodeRange(contents, (content) => content.downloaded),
      availableRange: summarizeEpisodeRange(contents, (content) => content.downloadable),
      missingTitles: contents.filter((content) => content.downloadable && !content.downloaded).map((content) => content.title || `#${content.id}`),
    },
    stats: {
      contentCount: contents.length,
      downloadableCount,
      downloadedCount,
      mergedCount: 0,
      missingDownloadCount,
      premiumLockedCount: contents.filter((content) => content.premium && !content.downloaded).length,
    },
  };
}

async function main() {
  const names = await readdir(inputDir);
  const files = names.filter((name) => name.toLowerCase().endsWith('.json')).sort();
  const entries = [];

  for (const file of files) {
    const program = JSON.parse(await readFile(path.join(inputDir, file), 'utf8'));
    // Keep cached files for archived episodes, but no longer list removed channels.
    if(process.env.OTAKU_CHANNEL_LIST && !YOUTUBE_CHANNELS.some(c=>c.slug===program.channelSlug))continue;
    entries.push(await buildProgramEntry(program));
  }

  entries.sort(compareEntriesByFreshness);

  const payload = {
    version: 1,
    dataset: {
      name: 'YouTube 라디오 캘린더',
      primarySource: 'YouTube',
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
    dayOrder: DAY_ORDER,
    entries,
    board: buildBoard(entries),
  };

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeJsonFileAtomic(outputPath, payload);

  console.log(`Saved: ${outputPath}`);
  console.log(`YouTube programs: ${payload.dataset.programCount}`);
  console.log(`Downloaded contents: ${payload.dataset.downloadedContentCount}`);
  console.log(`Missing contents: ${payload.dataset.missingDownloadCount}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});








