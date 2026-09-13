import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

import { DAY_ORDER, sanitizeFilename } from './onsen-utils.mjs';
import { getAudeeProgramFolderName, parseAudeeDate } from './audee-utils.mjs';
import {
  DOWNLOAD_ROOT,
  readProgramArchiveSnapshot,
  sanitizeEpisodeBaseName,
} from './download-path-utils.mjs';

const rootDir = process.cwd();
const inputDir = path.join(rootDir, 'data', 'audee', 'programs');
const outputPath = path.join(rootDir, 'data', 'audee_schedule.json');
const downloadRoot = DOWNLOAD_ROOT;
const SORTED_DAY_ORDER = [...DAY_ORDER, 'UNKNOWN'];

function normalizeText(value) {
  return String(value || '').trim();
}

function buildEpisodeStem(program, content, mode = 'full') {
  const baseStem = sanitizeEpisodeBaseName(program, content, sanitizeFilename);
  return mode === 'free-part'
    ? sanitizeFilename(`${baseStem}_free-part`, 'episode')
    : baseStem;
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

function buildEpisodeFileName(stem, content) {
  const extension = Number(content.mediaType ?? 0) === 2 ? '.m4a' : '.mp4';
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

async function readDownloadedNames(program) {
  return readProgramArchiveSnapshot(getAudeeProgramFolderName(program), {
    outputRoot: downloadRoot,
  });
}

function decorateContents(program, downloadInfo) {
  return (program.contents || [])
    .map((content) => {
      const preferFreePartOnly = Boolean(
        !content.premium
        && (content.freePart || Number(content.freePartDurationSeconds || 0) > 0)
      );
      const stem = buildEpisodeStem(program, content, 'full');
      const freePartStem = buildEpisodeStem(program, content, 'free-part');
      const legacyStem = buildLegacyEpisodeStem(content);
      const staleFileName = preferFreePartOnly
        ? pickExistingName(
          downloadInfo.mediaNames,
          [
            buildEpisodeFileName(stem, content),
            buildEpisodeFileName(legacyStem, content),
          ],
        )
        : null;
      const fileName = pickExistingName(
        downloadInfo.mediaNames,
        preferFreePartOnly
          ? [buildEpisodeFileName(freePartStem, content)]
          : [
            buildEpisodeFileName(stem, content),
            buildEpisodeFileName(freePartStem, content),
            buildEpisodeFileName(legacyStem, content),
          ],
      );
      const downloaded = Boolean(fileName);
      const downloadedAsFreePart = Boolean(fileName && fileName.includes('free-part'));
      const metadataFileName = pickExistingName(
        downloadInfo.metadataNames,
        preferFreePartOnly
          ? [`${freePartStem}.json`]
          : [`${stem}.json`, `${freePartStem}.json`, `${legacyStem}.json`],
      );
      const noteFileName = pickExistingName(
        downloadInfo.metadataNames,
        preferFreePartOnly
          ? [`${freePartStem}.txt`]
          : [`${stem}.txt`, `${freePartStem}.txt`, `${legacyStem}.txt`],
      );

      return {
        id: content.contentCode || content.id,
        contentCode: content.contentCode || content.id,
        fanclubSiteId: content.fanclubSiteId || program.siteId || null,
        title: normalizeText(content.title || '제목 없음'),
        latest: false,
        premium: Boolean(content.premium),
        free: Boolean(content.free || downloadedAsFreePart),
        freePart: Boolean(content.freePart || Number(content.freePartDurationSeconds || 0) > 0 || downloadedAsFreePart),
        freePartDurationSeconds: Number(content.freePartDurationSeconds || 0) || null,
        deliveryDateText: normalizeText(content.deliveryDateText || content.displayDate || content.uploadDate || ''),
        displayDate: normalizeText(content.displayDate || content.deliveryDateText || content.uploadDate || ''),
        uploadDate: normalizeText(content.uploadDate || content.displayDate || content.deliveryDateText || ''),
        mediaType: Number(content.mediaType ?? 0),
        contentKind: normalizeText(content.contentKind || (Number(content.mediaType ?? 0) === 3 ? 'article' : 'media')),
        durationSeconds: Number(content.durationSeconds || 0) || null,
        downloadable: Boolean(content.downloadable ?? [1, 2].includes(Number(content.mediaType ?? 0))),
        downloaded,
        staleDownloaded: Boolean(staleFileName),
        staleFileName: staleFileName || null,
        fileName: downloaded ? fileName : null,
        relativePath: downloaded ? buildMediaRelativePath(downloadInfo, fileName) : null,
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
        isOmake: false,
        guests: Array.isArray(content.guests) ? content.guests : [],
        thumbnailUrl: normalizeText(content.thumbnailUrl || ''),
        detailUrl: normalizeText(content.detailUrl || program.officialUrl || ''),
        articleAuthorizationTypeId: content.articleAuthorizationTypeId ?? null,
        videoDeliveryTargetId: content.videoDeliveryTargetId ?? null,
        contentType: content.contentType ?? null,
      };
    })
    .sort((left, right) => parseLatestDeliverySortValue(right) - parseLatestDeliverySortValue(left));
}

function getDayOfWeek(value) {
  const date = parseAudeeDate(value);
  if (!date) {
    return 'UNKNOWN';
  }
  return ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][date.getDay()] || 'UNKNOWN';
}

function buildSchedule(program) {
  const dayOfWeek = getDayOfWeek(program.latestPublishedAt);
  return {
    raw: normalizeText(program.latestPublishedAt || '업데이트 요일 미정'),
    cadence: 'irregular',
    dayOfWeek,
    daysOfWeek: [dayOfWeek],
    label: dayOfWeek === 'UNKNOWN' ? '업데이트 요일 미정' : dayOfWeek,
  };
}

function parseLatestDeliverySortValue(content) {
  const date = parseAudeeDate(
    content?.displayDate
    || content?.deliveryDateText
    || content?.uploadDate,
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

async function readPrograms() {
  let fileNames = [];
  try {
    fileNames = (await readdir(inputDir)).filter((fileName) => fileName.endsWith('.json'));
  } catch {
    return [];
  }

  const programs = [];
  for (const fileName of fileNames) {
    try {
      const payload = JSON.parse(await readFile(path.join(inputDir, fileName), 'utf8'));
      if (payload && typeof payload === 'object') {
        programs.push(payload);
      }
    } catch {
      // ignore invalid payloads
    }
  }
  return programs;
}

async function buildEntry(program) {
  const downloadInfo = await readDownloadedNames(program);
  const contents = decorateContents(program, downloadInfo);
  const latestPlayableContent = contents.find((content) => content.contentKind !== 'article') || null;
  const latestContent = latestPlayableContent || contents[0] || null;
  const latestContentCode = latestContent?.contentCode || latestContent?.id || null;
  for (const content of contents) {
    content.latest = String(content.contentCode || content.id || '') === String(latestContentCode || '');
  }

  const playableContents = contents.filter((content) => content.contentKind !== 'article');
  const downloadableCount = playableContents.filter((content) => content.downloadable).length;
  const downloadedCount = playableContents.filter((content) => content.downloaded).length;
  const premiumLockedCount = playableContents.filter((content) => content.premium && !content.downloaded && !content.freePart).length;

  return {
    source: 'audee',
    id: program.slug,
    programId: program.slug,
    slug: program.slug,
    title: program.title,
    schedule: buildSchedule(program),
    currentEpisode: latestContent ? {
      title: latestContent.title,
      deliveryDate: latestContent.displayDate,
      comments: [],
      announcements: [],
      updateImageUrls: [],
    } : null,
    premiumEnabled: true,
    bonusEnabled: false,
    isFavorited: false,
    sponsorName: 'AuDee Membership',
    description: program.description || 'AuDee Membership에서 수집한 애니메이션·성우 계열 프로그램입니다.',
    imageUrl: program.imageUrl || program.iconUrl || null,
    officialUrl: program.officialUrl || program.portalUrl || 'https://audee-membership.jp/',
    twitterUrl: null,
    performers: Array.isArray(program.performers) ? program.performers : [],
    guests: [],
    latestContent,
    contents,
    stats: {
      contentCount: contents.length,
      totalContentCount: contents.length,
      downloadableCount,
      downloadedCount,
      missingDownloadCount: Math.max(downloadableCount - downloadedCount, 0),
      premiumLockedCount,
    },
    archive: {
      folderName: getAudeeProgramFolderName(program),
      availableRange: latestContent?.deliveryDateText || null,
      savedRange: null,
    },
    updatedAt: program.updatedAt || new Date().toISOString(),
    metadata: {
      siteId: program.siteId || null,
      hashtags: Array.isArray(program.hashtags) ? program.hashtags : [],
      portalUrl: program.portalUrl || null,
    },
  };
}

async function main() {
  await mkdir(path.dirname(outputPath), { recursive: true });
  const programs = await readPrograms();
  const entries = (await Promise.all(programs.map(buildEntry)))
    .filter((entry) => (entry.contents?.length || 0) > 0)
    .sort(compareEntriesByFreshness);

  const board = Object.fromEntries(SORTED_DAY_ORDER.map((day) => [day, []]));
  for (const entry of entries) {
    const day = entry.schedule?.dayOfWeek || 'UNKNOWN';
    board[day]?.push(entry);
  }

  const downloadableContentCount = entries.reduce((sum, entry) => sum + (entry.stats?.downloadableCount || 0), 0);
  const downloadedContentCount = entries.reduce((sum, entry) => sum + (entry.stats?.downloadedCount || 0), 0);
  const missingDownloadCount = entries.reduce((sum, entry) => sum + (entry.stats?.missingDownloadCount || 0), 0);
  const premiumLockedContentCount = entries.reduce((sum, entry) => sum + (entry.stats?.premiumLockedCount || 0), 0);

  const payload = {
    version: 1,
    dataset: {
      name: 'AuDee Membership 캘린더',
      primarySource: 'AuDee',
      timezone: 'Asia/Tokyo',
      generatedAt: new Date().toISOString(),
      programCount: entries.length,
      favoritedProgramCount: 0,
      downloadableContentCount,
      downloadedContentCount,
      mergedContentCount: 0,
      missingDownloadCount,
      premiumLockedContentCount,
    },
    dayOrder: SORTED_DAY_ORDER,
    entries,
    board,
  };

  await writeJsonFileAtomic(outputPath, payload);
  console.log(`AuDee programs: ${entries.length}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
