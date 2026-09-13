import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

import { DAY_ORDER, sanitizeFilename } from './onsen-utils.mjs';
import {
  getQloverProgramFolderName,
  parseQloverDate,
} from './qlover-utils.mjs';
import {
  DOWNLOAD_ROOT,
  LEGACY_DOWNLOAD_ROOT,
  readProgramArchiveSnapshot,
  sanitizeEpisodeBaseName,
} from './download-path-utils.mjs';

const inputDir = process.argv[2] || path.join(process.cwd(), 'data', 'qlover', 'programs');
const outputPath = process.argv[3] || path.join(process.cwd(), 'data', 'qlover_schedule.json');
const downloadRoot = process.argv[4] || DOWNLOAD_ROOT;
const SORTED_DAY_ORDER = [...DAY_ORDER, 'UNKNOWN'];
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
const QLOVER_NAME_TOKEN_PATTERN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}A-Za-z0-9・･ー.\-]{2,30}$/u;
const QLOVER_NON_CAST_PATTERN = /(ラジオ|チャンネル|CHANNEL|公式|動画|アニメ|プロジェクト|ステーション|番組|TV|イベント|ニュース)$/i;

function buildLegacyEpisodeStem(content) {
  const datePrefix = String(content.displayDate || content.releasedAt || 'unknown-date')
    .replace(/[ T:]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return sanitizeFilename(
    `${datePrefix || 'unknown-date'}_${content.contentCode || content.id || 'unknown'}_${content.title || 'untitled'}`,
  );
}

function buildEpisodeStem(program, content) {
  return sanitizeEpisodeBaseName(program, content, sanitizeFilename);
}

function buildEpisodeFileName(stem, content) {
  const extension = content.mediaType === 2 ? '.m4a' : '.mp4';
  return `${stem}${extension}`;
}

function pickExistingName(nameSet, fileNames) {
  return fileNames.find((fileName) => nameSet.has(fileName)) || null;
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

function findAssetName(downloadInfo, stem, suffixes) {
  for (const suffix of suffixes) {
    const fileName = `${stem}${suffix}`;
    if (downloadInfo.metadataNames.has(fileName)) {
      return fileName;
    }
  }
  return null;
}

function buildMediaRelativePath(downloadInfo, fileName) {
  return fileName ? downloadInfo.mediaRelativePaths.get(fileName) || null : null;
}

function buildMetadataRelativePath(downloadInfo, fileName) {
  return fileName ? downloadInfo.metadataRelativePaths.get(fileName) || null : null;
}
function inferQloverPerformers(program) {
  const currentPerformers = (program.performers || [])
    .filter((person) => person?.name)
    .map((person) => ({
      id: person.id || person.name,
      name: person.name,
    }));
  if (currentPerformers.length) {
    return currentPerformers;
  }

  const title = String(program.title || '').normalize('NFKC').trim();
  const tokens = title.split(/[\s　]+/).filter(Boolean);
  if (tokens.length < 2) {
    return [];
  }

  const firstToken = tokens[0];
  if (QLOVER_NON_CAST_PATTERN.test(firstToken)) {
    return [];
  }

  const names = firstToken
    .split(/[、,／\/・･&＆×+＋]/)
    .map((name) => name.trim())
    .filter((name) => name
      && QLOVER_NAME_TOKEN_PATTERN.test(name)
      && !QLOVER_NON_CAST_PATTERN.test(name));

  return [...new Set(names)].map((name, index) => ({
    id: `${program.slug || program.id || 'qlover'}-performer-${index + 1}`,
    name,
  }));
}

async function readDownloadedNames(program) {
  return readProgramArchiveSnapshot(getQloverProgramFolderName(program), {
    outputRoot: downloadRoot,
    legacyRoots: [path.join(LEGACY_DOWNLOAD_ROOT, 'qlover')],
  });
}

function decorateContents(program, downloadInfo) {
  const sourceContents = program.contents || [];
  const preferredKeys = new Set(
    sourceContents
      .filter((content) => !content.freePart)
      .map((content) => buildEpisodeIdentityKey(content)),
  );

  return sourceContents
    .map((content) => {
      const stem = buildEpisodeStem(program, content);
      const legacyStem = buildLegacyEpisodeStem(content);
      const fileName = pickExistingName(
        downloadInfo.mediaNames,
        [buildEpisodeFileName(stem, content), buildEpisodeFileName(legacyStem, content)],
      ) || buildEpisodeFileName(stem, content);
      const downloaded = downloadInfo.mediaNames.has(fileName);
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
        downloadable: Boolean(content.downloadable) && !shouldSkipFreePreview(content, preferredKeys),
        downloaded,
        fileName: downloaded ? fileName : null,
        relativePath: downloaded ? buildMediaRelativePath(downloadInfo, fileName) : null,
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
        isOmake: false,
        guests: content.guests || [],
      };
    })
    .sort((left, right) => parseLatestDeliverySortValue(right) - parseLatestDeliverySortValue(left));
}

function getDayOfWeekFromDate(value) {
  const date = parseQloverDate(value);
  if (!date) {
    return 'UNKNOWN';
  }
  return ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][date.getDay()] || 'UNKNOWN';
}

function buildSchedule(contents) {
  const latestContent = contents[0] || null;
  const dayOfWeek = latestContent ? getDayOfWeekFromDate(latestContent.displayDate) : 'UNKNOWN';
  return {
    raw: latestContent?.displayDate || '업데이트 요일 미정',
    cadence: 'irregular',
    dayOfWeek,
    daysOfWeek: [dayOfWeek],
    label: dayOfWeek === 'UNKNOWN' ? '업데이트 요일 미정' : `${dayOfWeek}`,
  };
}

function summarizeEpisodeRange(contents, predicate) {
  const titles = contents
    .filter(predicate)
    .map((content) => content.title)
    .filter(Boolean);

  if (titles.length === 0) {
    return null;
  }
  if (titles.length === 1) {
    return titles[0];
  }
  return `${titles[titles.length - 1]} ~ ${titles[0]}`;
}

function parseLatestDeliverySortValue(content) {
  if (!content) {
    return 0;
  }

  const date = parseQloverDate(content.displayDate || content.releasedAt);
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

async function buildProgramEntry(program) {
  const downloadInfo = await readDownloadedNames(program);
  const contents = decorateContents(program, downloadInfo);
  const latestContent = contents[0] || null;
  const downloadableCount = contents.filter((content) => content.downloadable).length;
  const downloadedCount = contents.filter((content) => content.downloaded).length;
  const missingDownloadCount = contents.filter(
    (content) => content.downloadable && !content.downloaded,
  ).length;
  const premiumLockedCount = contents.filter(
    (content) => content.premium && !content.downloadable,
  ).length;

  return {
    source: 'qlover',
    id: program.slug,
    programId: program.siteId,
    slug: program.slug,
    siteId: program.siteId,
    title: program.title || program.slug,
    schedule: buildSchedule(contents),
    currentEpisode: program.currentEpisode || null,
    premiumEnabled: Boolean(program.premiumEnabled),
    bonusEnabled: false,
    isFavorited: Boolean(program.isFavorited),
    sponsorName: program.sponsorName || 'QloveR',
    description: program.description || null,
    imageUrl: program.imageUrl || null,
    officialUrl: program.officialUrl || 'https://qlover.jp/portal/videos',
    twitterUrl: null,
    performers: inferQloverPerformers(program),
    guests: program.guests || [],
    latestContent: latestContent ? {
      id: latestContent.contentCode || latestContent.id,
      contentCode: latestContent.contentCode || latestContent.id,
      title: latestContent.title || null,
      premium: Boolean(latestContent.premium),
      free: Boolean(latestContent.free),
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

async function main() {
  const names = await readdir(inputDir);
  const files = names.filter((name) => name.toLowerCase().endsWith('.json')).sort();

  const entries = [];
  for (const file of files) {
    const program = JSON.parse(await readFile(path.join(inputDir, file), 'utf8'));
    entries.push(await buildProgramEntry(program));
  }

  sortEntries(entries);

  const payload = {
    version: 1,
    dataset: {
      name: 'QloveR 비디오 캘린더',
      primarySource: 'QloveR',
      timezone: 'Asia/Tokyo',
      generatedAt: new Date().toISOString(),
      programCount: entries.length,
      favoritedProgramCount: entries.filter((entry) => entry.isFavorited).length,
      downloadableContentCount: entries.reduce(
        (total, entry) => total + entry.stats.downloadableCount,
        0,
      ),
      downloadedContentCount: entries.reduce(
        (total, entry) => total + entry.stats.downloadedCount,
        0,
      ),
      mergedContentCount: 0,
      missingDownloadCount: entries.reduce(
        (total, entry) => total + entry.stats.missingDownloadCount,
        0,
      ),
      premiumLockedContentCount: entries.reduce(
        (total, entry) => total + entry.stats.premiumLockedCount,
        0,
      ),
    },
    dayOrder: SORTED_DAY_ORDER,
    entries,
    board: buildBoard(entries),
  };

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeJsonFileAtomic(outputPath, payload);

  console.log(`Saved: ${outputPath}`);
  console.log(`QloveR programs: ${payload.dataset.programCount}`);
  console.log(`Downloaded contents: ${payload.dataset.downloadedContentCount}`);
  console.log(`Missing contents: ${payload.dataset.missingDownloadCount}`);
  for (const day of payload.dayOrder) {
    console.log(`${day}: ${payload.board[day].length}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});









