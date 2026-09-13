import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from './safe-file-utils.mjs';

import { DAY_ORDER, getProgramFolderName } from './onsen-utils.mjs';
import { DOWNLOAD_ROOT } from './download-path-utils.mjs';
import { buildRadikoContentKey, loadRadikoArchiveIndex } from './radiko-utils.mjs';

const inputDir = path.join(process.cwd(), 'data', 'radiko', 'programs');
const outputPath = path.join(process.cwd(), 'data', 'radiko_schedule.json');
const SORTED_DAY_ORDER = [...DAY_ORDER, 'UNKNOWN'];

function parseRadikoDate(value) {
  const text = String(value || '').trim();
  let match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) {
    match = text.match(/^(\d{4})[.\/-](\d{1,2})[.\/-](\d{1,2})$/);
    if (!match) {
      return null;
    }
    return new Date(`${match[1]}-${String(match[2]).padStart(2, '0')}-${String(match[3]).padStart(2, '0')}T00:00:00+09:00`);
  }
  return new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}+09:00`);
}

function parseLatestDeliverySortValue(content) {
  const date = parseRadikoDate(
    content?.displayDate
    || content?.startTime
    || content?.uploadDate
    || content?.deliveryDateText,
  );
  return date?.getTime() || 0;
}

function compareEntriesByFreshness(left, right) {
  const latestCompare = parseLatestDeliverySortValue(right.latestContent)
    - parseLatestDeliverySortValue(left.latestContent);
  if (latestCompare !== 0) {
    return latestCompare;
  }
  return String(left.title || '').localeCompare(String(right.title || ''), 'ja');
}

function getDayOfWeekFromDate(value) {
  const date = parseRadikoDate(value);
  if (!date) {
    return 'UNKNOWN';
  }
  return ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][date.getDay()] || 'UNKNOWN';
}

function buildSchedule(contents) {
  const latestContent = contents[0] || null;
  const dayOfWeek = latestContent ? getDayOfWeekFromDate(latestContent.displayDate || latestContent.startTime) : 'UNKNOWN';
  return {
    raw: latestContent?.displayDate || latestContent?.deliveryDateText || '업데이트 요일 미정',
    cadence: 'irregular',
    dayOfWeek,
    daysOfWeek: [dayOfWeek],
    label: dayOfWeek === 'UNKNOWN' ? '업데이트 요일 미정' : `${dayOfWeek}`,
  };
}

function summarizeEpisodeRange(contents, predicate) {
  const labels = contents
    .filter(predicate)
    .map((content) => content.deliveryDateText || content.title)
    .filter(Boolean);
  if (!labels.length) {
    return null;
  }
  if (labels.length === 1) {
    return labels[0];
  }
  return `${labels[labels.length - 1]} ~ ${labels[0]}`;
}

async function pathExists(filePath) {
  if (!filePath) {
    return false;
  }
  try {
    const info = await stat(filePath);
    return info.isFile();
  } catch {
    return false;
  }
}

async function buildArchiveIndexMap() {
  const payload = await loadRadikoArchiveIndex();
  const map = new Map();
  for (const item of payload.items || []) {
    const outputPathValue = String(item?.outputPath || '').trim();
    const relativePath = String(item?.mediaRelativePath || '').trim();
    const resolvedPath = outputPathValue
      || (relativePath.startsWith('downloads/')
        ? path.join(DOWNLOAD_ROOT, ...relativePath.replace(/^downloads\//, '').split('/'))
        : '');
    if (!(await pathExists(resolvedPath))) {
      continue;
    }
    map.set(`${item.slug}:${item.key.split(':').slice(-1)[0]}`, item);
  }
  return map;
}

function buildMetadataRelativePath(folderName, metadataStem, extension) {
  if (!folderName || !metadataStem) {
    return null;
  }
  return `downloads/${folderName}/metadata/${metadataStem}/${metadataStem}.${extension}`;
}

function classifyRadikoAvailability(content) {
  const startDate = parseRadikoDate(content?.startTime || content?.displayDate || content?.uploadDate);
  if (!startDate) {
    return {
      premium: Boolean(content?.premium),
      free: content?.free !== false,
      downloadable: Boolean(content?.downloadable ?? content?.timefreeUrl ?? content?.startTime),
      archiveRestricted: Boolean(content?.archiveRestricted),
      availabilityLabel: String(content?.availabilityLabel || 'free'),
    };
  }

  const ageMs = Date.now() - startDate.getTime();
  const withinBasicTimefree = ageMs <= 7 * 24 * 60 * 60 * 1000;
  if (withinBasicTimefree) {
    return {
      premium: false,
      free: true,
      downloadable: Boolean(content?.timefreeUrl || content?.startTime),
      archiveRestricted: false,
      availabilityLabel: 'free',
    };
  }

  return {
    premium: true,
    free: false,
    downloadable: false,
    archiveRestricted: true,
    availabilityLabel: 'archive-restricted',
  };
}

function normalizeContent(content, archiveMap, folderName, slug) {
  const contentKey = buildRadikoContentKey({
    stationId: content.stationId,
    startTime: content.startTime || content.displayDate,
    endTime: content.endTime,
  }) || String(content.contentCode || content.id || '').trim();
  const archiveItem = archiveMap.get(`${slug}:${contentKey}`) || null;
  const downloaded = Boolean(archiveItem);
  const fileName = archiveItem?.outputPath
    ? path.basename(archiveItem.outputPath)
    : archiveItem?.mediaRelativePath
      ? path.basename(archiveItem.mediaRelativePath)
      : null;
  const metadataStem = archiveItem?.metadataStem || null;
  const availability = classifyRadikoAvailability(content);

  return {
    id: contentKey,
    contentCode: contentKey,
    title: content.title || null,
    latest: false,
    premium: availability.premium,
    free: availability.free,
    freePart: false,
    deliveryDateText: content.deliveryDateText || content.date || null,
    displayDate: content.displayDate || content.startTime || null,
    uploadDate: content.uploadDate || content.startTime || null,
    startTime: content.startTime || null,
    endTime: content.endTime || null,
    stationId: content.stationId || null,
    stationName: content.stationName || null,
    timefreeUrl: content.timefreeUrl || null,
    mediaType: 2,
    streamingUrl: content.timefreeUrl || null,
    downloadable: availability.downloadable,
    archiveRestricted: availability.archiveRestricted,
    availabilityLabel: availability.availabilityLabel,
    downloaded,
    fileName: downloaded ? fileName : null,
    relativePath: downloaded ? archiveItem.mediaRelativePath || null : null,
    metadataFileName: metadataStem ? `${metadataStem}.json` : null,
    metadataRelativePath: metadataStem ? buildMetadataRelativePath(folderName, metadataStem, 'json') : null,
    noteFileName: metadataStem ? `${metadataStem}.txt` : null,
    noteRelativePath: metadataStem ? buildMetadataRelativePath(folderName, metadataStem, 'txt') : null,
    posterFileName: null,
    posterRelativePath: null,
    updateImageFileNames: [],
    updateImageRelativePaths: [],
    mergedFileName: null,
    mergedRelativePath: null,
    isOmake: false,
    guests: [],
  };
}

async function buildProgramEntry(program, archiveMap) {
  const folderName = getProgramFolderName(program);
  const contents = (program.contents || [])
    .map((content) => normalizeContent(content, archiveMap, folderName, program.slug))
    .sort((left, right) => parseLatestDeliverySortValue(right) - parseLatestDeliverySortValue(left));

  const latestContent = contents[0] || null;
  const downloadableCount = contents.filter((content) => content.downloadable).length;
  const downloadedCount = contents.filter((content) => content.downloaded).length;
  const missingDownloadCount = contents.filter((content) => content.downloadable && !content.downloaded).length;

  return {
    source: 'radiko',
    id: program.slug,
    programId: program.slug,
    slug: program.slug,
    title: program.title,
    schedule: buildSchedule(contents),
    currentEpisode: latestContent ? {
      title: latestContent.title,
      deliveryDate: latestContent.displayDate,
      comments: [],
      announcements: [],
      updateImageUrls: [],
    } : null,
    premiumEnabled: false,
    bonusEnabled: false,
    isFavorited: false,
    sponsorName: latestContent?.stationName || 'Radiko',
    description: program.description || 'Radiko 전용으로 수동 등록한 라디오입니다.',
    imageUrl: program.imageUrl || null,
    officialUrl: program.officialUrl || latestContent?.timefreeUrl || 'https://radiko.jp/',
    twitterUrl: null,
    performers: program.performers || [],
    guests: [],
    latestContent,
    contents,
    stats: {
      contentCount: contents.length,
      totalContentCount: contents.length,
      downloadableCount,
      downloadedCount,
      missingDownloadCount,
      premiumLockedCount: 0,
    },
    archive: {
      availableRange: summarizeEpisodeRange(contents, () => true),
      savedRange: summarizeEpisodeRange(contents, (content) => content.downloaded),
    },
    updatedAt: program.updatedAt || new Date().toISOString(),
  };
}

async function readProgramPayloads() {
  let fileNames = [];
  try {
    fileNames = (await readdir(inputDir)).filter((fileName) => fileName.endsWith('.json'));
  } catch {
    return [];
  }

  const entries = [];
  for (const fileName of fileNames) {
    try {
      const payload = JSON.parse(await readFile(path.join(inputDir, fileName), 'utf8'));
      if (payload && typeof payload === 'object' && payload.slug && payload.title) {
        entries.push(payload);
      }
    } catch {
      // ignore invalid payload
    }
  }
  return entries;
}

async function main() {
  const archiveMap = await buildArchiveIndexMap();
  const programs = await readProgramPayloads();
  const entries = (await Promise.all(programs.map((program) => buildProgramEntry(program, archiveMap))))
    .sort(compareEntriesByFreshness);

  const board = Object.fromEntries(SORTED_DAY_ORDER.map((day) => [day, []]));
  for (const entry of entries) {
    const day = entry.schedule?.dayOfWeek || 'UNKNOWN';
    board[day]?.push(entry);
  }

  const downloadableContentCount = entries.reduce((sum, entry) => sum + (entry.stats?.downloadableCount || 0), 0);
  const downloadedContentCount = entries.reduce((sum, entry) => sum + (entry.stats?.downloadedCount || 0), 0);
  const missingDownloadCount = entries.reduce((sum, entry) => sum + (entry.stats?.missingDownloadCount || 0), 0);

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFileAtomic(
    outputPath,
    `${JSON.stringify({
      version: 1,
      dataset: {
        name: 'Radiko 보조 캘린더',
        primarySource: 'Radiko',
        timezone: 'Asia/Tokyo',
        generatedAt: new Date().toISOString(),
        programCount: entries.length,
        favoritedProgramCount: 0,
        downloadableContentCount,
        downloadedContentCount,
        mergedContentCount: 0,
        missingDownloadCount,
        premiumLockedContentCount: 0,
      },
      dayOrder: SORTED_DAY_ORDER,
      entries,
      board,
    }, null, 2)}\n`,
    'utf8',
  );

  console.log(`Radiko-only programs: ${entries.length}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
