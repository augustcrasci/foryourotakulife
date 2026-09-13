import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';
import { mapLimit } from './async-utils.mjs';

import {
  DAY_ORDER,
  getProgramFolderName,
  getProgramPrivateMetadataPath,
  parseDeliveryInterval,
  sanitizeFilename,
} from './onsen-utils.mjs';
import {
  DOWNLOAD_ROOT,
  LEGACY_DOWNLOAD_ROOT,
  readProgramArchiveSnapshot,
  sanitizeEpisodeBaseName,
} from './download-path-utils.mjs';

const inputDir = process.argv[2] || path.join(process.cwd(), 'data', 'programs');
const outputPath = process.argv[3] || path.join(process.cwd(), 'data', 'radio_schedule.json');
const downloadRoot = process.argv[4] || DOWNLOAD_ROOT;
const SORTED_DAY_ORDER = [...DAY_ORDER, 'UNKNOWN'];
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
const OMAKE_SUFFIX_RE = /(?:[\s\u3000]*[\u304a\u30aa][\u307e\u30de][\u3051\u30b1])[\s\u3000]*$/u;
const ONSEN_FULL_EPISODE_SUFFIX_RE = /\s*\u5168\u7de8\s*$/u;
const ONSEN_PREVIEW_EPISODE_SUFFIX_RE = /\s*\u524d\u534a\u306e\u307f\s*$/u;

async function readDownloadedNames(program) {
  return readProgramArchiveSnapshot(getProgramFolderName(program), {
    outputRoot: downloadRoot,
    legacyRoots: [LEGACY_DOWNLOAD_ROOT],
  });
}

function buildLegacyEpisodeStem(content) {
  return sanitizeFilename(
    `${content.deliveryDateText || 'unknown-date'}_${content.id}_${content.title || 'untitled'}`,
  );
}

function buildEpisodeStem(program, content) {
  return sanitizeEpisodeBaseName(program, content, sanitizeFilename);
}

function pickExistingName(nameSet, fileNames) {
  return fileNames.find((fileName) => nameSet.has(fileName)) || null;
}

function isOmakeContent(content) {
  return OMAKE_SUFFIX_RE.test(String(content.title || '').trim());
}

function buildMergeKey(content) {
  const baseTitle = String(content.title || '')
    .replace(OMAKE_SUFFIX_RE, '')
    .replace(/\s+/g, ' ')
    .trim() || `#${content.id}`;

  return `${content.deliveryDateText || 'unknown-date'}|${baseTitle}`;
}

function buildMergedFileName(mainContent, omakeContent) {
  return `${sanitizeFilename(
    `${mainContent.deliveryDateText || 'unknown-date'}_${mainContent.id}+${omakeContent.id}_${mainContent.title || 'episode'}_본편+오마케`,
  )}.m4a`;
}

function buildBonusGroups(contents) {
  const groups = new Map();
  for (const content of contents || []) {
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
  return groups;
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

function findUpdateImageNames(downloadInfo, stem) {
  const prefix = `${stem}.update-`;
  return [...downloadInfo.metadataNames]
    .filter((name) => name.startsWith(prefix))
    .sort();
}

function buildMediaRelativePath(downloadInfo, fileName) {
  return fileName ? downloadInfo.mediaRelativePaths.get(fileName) || null : null;
}

function buildMetadataRelativePath(downloadInfo, fileName) {
  return fileName ? downloadInfo.metadataRelativePaths.get(fileName) || null : null;
}

function buildOnsenEpisodeIdentityKey(content) {
  const title = String(content.title || '')
    .normalize('NFKC')
    .replace(ONSEN_FULL_EPISODE_SUFFIX_RE, '')
    .replace(ONSEN_PREVIEW_EPISODE_SUFFIX_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return `${content.deliveryDateText || ''}|${title}`;
}

function shouldSkipOnsenPreview(content, preferredFullKeys) {
  return Boolean(
    content.streamingUrl
    && ONSEN_PREVIEW_EPISODE_SUFFIX_RE.test(String(content.title || '').trim())
    && preferredFullKeys.has(buildOnsenEpisodeIdentityKey(content)),
  );
}

function decorateContents(program, downloadInfo) {
  const sourceContents = program.contents || [];
  const preferredFullKeys = new Set(
    sourceContents
      .filter((content) => content.streamingUrl && !ONSEN_PREVIEW_EPISODE_SUFFIX_RE.test(String(content.title || '').trim()))
      .map((content) => buildOnsenEpisodeIdentityKey(content)),
  );

  return sourceContents.map((content) => {
    const stem = buildEpisodeStem(program, content);
    const legacyStem = buildLegacyEpisodeStem(content);
    const fileName = pickExistingName(
      downloadInfo.mediaNames,
      [`${stem}.m4a`, `${stem}.mp4`, `${legacyStem}.mp4`],
    ) || `${stem}.m4a`;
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
    const updateImageFileNames = findUpdateImageNames(downloadInfo, stem).length
      ? findUpdateImageNames(downloadInfo, stem)
      : findUpdateImageNames(downloadInfo, legacyStem);


    return {
      id: content.id,
      title: content.title || null,
      latest: Boolean(content.latest),
      premium: Boolean(content.premium),
      free: Boolean(content.free),
      deliveryDateText: content.deliveryDateText || null,
      mediaType: content.mediaType ?? null,
      posterImageUrl: content.posterImageUrl || null,
      streamingUrl: content.streamingUrl || null,
      downloadable: Boolean(content.streamingUrl) && !shouldSkipOnsenPreview(content, preferredFullKeys),
      downloaded,
      fileName: downloaded ? fileName : null,
      relativePath: downloaded ? buildMediaRelativePath(downloadInfo, fileName) : null,
      metadataFileName,
      metadataRelativePath: buildMetadataRelativePath(downloadInfo, metadataFileName),
      noteFileName,
      noteRelativePath: buildMetadataRelativePath(downloadInfo, noteFileName),
      posterFileName,
      posterRelativePath: buildMetadataRelativePath(downloadInfo, posterFileName),
      updateImageFileNames,
      updateImageRelativePaths: updateImageFileNames
        .map((name) => buildMetadataRelativePath(downloadInfo, name))
        .filter(Boolean),
      mergedFileName: null,
      mergedRelativePath: null,
      isOmake: isOmakeContent(content),
      guests: content.guests || [],
    };
  });
}

function pickLatestContent(program, contents) {
  if (!Array.isArray(contents) || contents.length === 0) {
    return null;
  }

  const currentTitle = program.currentEpisode?.title;
  if (currentTitle) {
    const matched = contents.find((content) => content.title === currentTitle);
    if (matched) {
      return matched;
    }
  }

  return contents.find((content) => content.latest)
    || contents.find((content) => content.streamingUrl)
    || contents[0];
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

async function readPrivateProgramOverlay(slug) {
  try {
    return JSON.parse(await readFile(getProgramPrivateMetadataPath(slug), 'utf8'));
  } catch {
    return null;
  }
}

function mergeProgramPrivateOverlay(program, privateOverlay) {
  if (!privateOverlay) {
    return {
      ...program,
      isFavorited: false,
    };
  }

  const premiumUrls = new Map(
    (privateOverlay.contents || [])
      .filter((content) => content?.id && content?.streamingUrl)
      .map((content) => [String(content.id), content.streamingUrl]),
  );

  return {
    ...program,
    isFavorited: Boolean(privateOverlay.isFavorited),
    contents: (program.contents || []).map((content) => ({
      ...content,
      streamingUrl: content.streamingUrl || premiumUrls.get(String(content.id)) || null,
    })),
  };
}
async function buildProgramEntry(program) {
  const schedule = parseDeliveryInterval(program.deliveryInterval, program.deliveryDayOfWeek);
  const downloadInfo = await readDownloadedNames(program);
  const contents = decorateContents(program, downloadInfo);
  const latestContent = pickLatestContent(program, contents);
  const downloadableCount = contents.filter((content) => content.downloadable).length;
  const downloadedCount = contents.filter((content) => content.downloaded).length;
  const mergedCount = 0;
  const missingDownloadCount = contents.filter(
    (content) => content.downloadable && !content.downloaded,
  ).length;
  const premiumLockedCount = contents.filter(
    (content) => content.premium && !content.streamingUrl,
  ).length;

  return {
    id: program.slug || String(program.id),
    programId: program.id,
    slug: program.slug,
    title: program.title || program.slug || String(program.id),
    schedule,
    currentEpisode: program.currentEpisode || null,
    premiumEnabled: Boolean(program.premiumEnabled),
    bonusEnabled: Boolean(program.bonusEnabled),
    isFavorited: Boolean(program.isFavorited),
    sponsorName: program.sponsorName || null,
    description: program.description || null,
    imageUrl: program.imageUrl || null,
    officialUrl: program.officialUrl || null,
    twitterUrl: program.twitterUrl || null,
    performers: program.performers || [],
    guests: program.guests || [],
    latestContent: latestContent ? {
      id: latestContent.id,
      title: latestContent.title || null,
      premium: Boolean(latestContent.premium),
      free: Boolean(latestContent.free),
      deliveryDateText: latestContent.deliveryDateText || null,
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
      mergedCount,
      missingDownloadCount,
      premiumLockedCount,
    },
  };
}

function parseLatestDeliverySortValue(content) {
  if (!content) {
    return 0;
  }

  const deliveryText = String(content.deliveryDateText || '').trim();
  const urlYearMonth = String(content.streamingUrl || '').match(/\/(\d{4})(\d{2})\//);

  let year = urlYearMonth ? Number(urlYearMonth[1]) : null;
  let month = urlYearMonth ? Number(urlYearMonth[2]) : null;
  let day = null;

  let match = deliveryText.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (match) {
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
  } else {
    match = deliveryText.match(/(\d{1,2})\s*\/\s*(\d{1,2})/);
    if (match) {
      month = Number(match[1]);
      day = Number(match[2]);
    }
  }

  if (!month || !day) {
    return Number(content.id || 0);
  }

  if (!year) {
    const now = new Date();
    year = now.getFullYear();
    const currentMonth = now.getMonth() + 1;
    const currentDay = now.getDate();
    if (month > currentMonth || (month === currentMonth && day > currentDay + 1)) {
      year -= 1;
    }
  }

  return (year * 10000 + month * 100 + day) * 100000 + Number(content.id || 0);
}

function getLatestSortValue(entry) {
  return parseLatestDeliverySortValue(entry.latestContent);
}

function compareEntriesByFreshness(left, right) {
  const latestCompare = getLatestSortValue(right) - getLatestSortValue(left);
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

async function main() {
  const names = await readdir(inputDir);
  const files = names.filter((name) => name.toLowerCase().endsWith('.json')).sort();

  const entries = await mapLimit(files, 8, async (file) => {
    const publicProgram = JSON.parse(await readFile(path.join(inputDir, file), 'utf8'));
    const privateOverlay = await readPrivateProgramOverlay(publicProgram.slug || path.basename(file, '.json'));
    const program = mergeProgramPrivateOverlay(publicProgram, privateOverlay);
    return buildProgramEntry(program);
  });

  sortEntries(entries);

  const payload = {
    version: 1,
    dataset: {
      name: '라디오 캘린더',
      primarySource: 'Onsen',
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
      mergedContentCount: entries.reduce(
        (total, entry) => total + entry.stats.mergedCount,
        0,
      ),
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
  console.log(`Programs: ${payload.dataset.programCount}`);
  console.log(`Favorited: ${payload.dataset.favoritedProgramCount}`);
  console.log(`Downloaded episodes: ${payload.dataset.downloadedContentCount}`);
  console.log(`Merged episodes: ${payload.dataset.mergedContentCount}`);
  console.log(`Missing episodes: ${payload.dataset.missingDownloadCount}`);
  for (const day of payload.dayOrder) {
    console.log(`${day}: ${payload.board[day].length}`);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

















