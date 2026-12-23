import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  extractFanboxYoutubeRecords,
  fetchFanboxCreatorPosts,
  getFanboxCookieConfig,
} from './fanbox-utils.mjs';
import {
  fetchYoutubeEntriesByUrls,
  formatYoutubeDisplayDate,
  getYoutubeProgramMetadataPath,
  inferYoutubePerformers,
} from './youtube-utils.mjs';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

const configPath = process.argv[2] || path.join(process.cwd(), 'config', 'fanbox-programs.json');
const outputDir = process.argv[3] || path.join(process.cwd(), 'data', 'youtube', 'programs');
const cachePath = process.argv[4] || path.join(process.cwd(), 'data', 'private', 'fanbox_post_cache.json');
const youtubeIndexPath = path.join(process.cwd(), 'data', 'youtube_program_index.json');

async function readJsonIfExists(filePath, fallbackValue) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    return fallbackValue;
  }
}

function parseEpisodeNumber(title) {
  const match = String(title || '').normalize('NFKC').match(/#\s*0*(\d+)/u);
  return match ? Number(match[1]) : null;
}

function normalizeDateParts(publishedDatetime) {
  const match = String(publishedDatetime || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2}))?/u);
  if (!match) {
    return {
      uploadDate: null,
      displayDate: null,
      deliveryDateText: null,
    };
  }
  const uploadDate = `${match[1]}${match[2]}${match[3]}`;
  return {
    uploadDate,
    displayDate: `${match[1]}-${match[2]}-${match[3]} ${match[4] || '00'}:${match[5] || '00'}:${match[6] || '00'}`,
    deliveryDateText: formatYoutubeDisplayDate(uploadDate),
  };
}

function pickImageUrl(item, fallbackUrl = null) {
  return item?.thumbnail
    || item?.thumbnails?.at(-1)?.url
    || item?.thumbnails?.[0]?.url
    || fallbackUrl
    || null;
}

function mergeRecords(cachedRecords, fetchedRecords) {
  const merged = new Map();
  for (const record of [...cachedRecords, ...fetchedRecords]) {
    const key = String(record?.videoId || record?.postId || '').trim();
    if (!key) {
      continue;
    }
    merged.set(key, {
      ...(merged.get(key) || {}),
      ...record,
    });
  }
  return [...merged.values()].sort((left, right) => (
    String(right.publishedDatetime || '').localeCompare(String(left.publishedDatetime || ''), 'ja')
  ));
}

function findMatchingMainContent(program, record) {
  const episodeNumber = parseEpisodeNumber(record.title);
  if (!episodeNumber) {
    return null;
  }
  return (program.contents || []).find((content) => (
    content?.sourceOrigin !== 'fanbox'
    && parseEpisodeNumber(content?.title) === episodeNumber
  )) || null;
}

function buildFanboxContent(program, creatorConfig, record, youtubeDetail) {
  const publishedDate = normalizeDateParts(record.publishedDatetime);
  const matchingMain = findMatchingMainContent(program, record);
  const uploadDate = matchingMain?.uploadDate || publishedDate.uploadDate;
  const displayDate = matchingMain?.displayDate || publishedDate.displayDate;

  return {
    id: record.videoId,
    contentCode: record.videoId,
    title: record.title,
    displayDate,
    deliveryDateText: matchingMain?.deliveryDateText || formatYoutubeDisplayDate(uploadDate),
    uploadDate,
    mediaType: 1,
    mediaLabel: 'VIDEO',
    thumbnailUrl: pickImageUrl(youtubeDetail, program.imageUrl),
    durationSeconds: youtubeDetail?.duration ?? null,
    free: false,
    premium: true,
    freePart: false,
    downloadable: true,
    detailPath: record.webpageUrl,
    webpageUrl: record.webpageUrl,
    description: youtubeDetail?.description || `pixivFANBOX限定: ${record.title}`,
    channelSlug: creatorConfig.channelSlug || program.channelSlug,
    channelTitle: creatorConfig.channelTitle || program.channelTitle,
    programTitle: creatorConfig.programTitle || program.title,
    contentKind: 'bonus',
    sourceOrigin: 'fanbox',
    fanboxCreatorId: creatorConfig.creatorId,
    fanboxPostId: record.postId,
    fanboxUrl: record.fanboxUrl,
    fanboxPublishedDatetime: record.publishedDatetime,
    feeRequired: record.feeRequired,
    performers: inferYoutubePerformers(creatorConfig.programTitle || program.title),
    guests: [],
  };
}

function compareContents(left, right) {
  const dateDiff = String(right?.uploadDate || '').localeCompare(String(left?.uploadDate || ''), 'ja');
  if (dateDiff !== 0) {
    return dateDiff;
  }
  const sourceDiff = Number(left?.sourceOrigin === 'fanbox') - Number(right?.sourceOrigin === 'fanbox');
  if (sourceDiff !== 0) {
    return sourceDiff;
  }
  return String(left?.title || '').localeCompare(String(right?.title || ''), 'ja');
}

async function mergeCreatorIntoProgram(creatorConfig, records) {
  const metadataPath = getYoutubeProgramMetadataPath(creatorConfig.targetSlug, outputDir);
  const program = await readJsonIfExists(metadataPath, null);
  if (!program) {
    throw new Error(`FANBOX 연결 대상 YouTube 프로그램을 찾지 못했습니다: ${creatorConfig.targetSlug}`);
  }

  const youtubeDetails = await fetchYoutubeEntriesByUrls(records.map((record) => record.webpageUrl));
  const detailMap = new Map(youtubeDetails.map((item) => [String(item.id), item]));
  const fanboxContents = records.map((record) => (
    buildFanboxContent(program, creatorConfig, record, detailMap.get(String(record.videoId)))
  ));
  const nonFanboxContents = (program.contents || []).filter((content) => content?.sourceOrigin !== 'fanbox');
  const dedupedFanboxContents = [...new Map(
    fanboxContents.map((content) => [String(content.contentCode || content.id), content]),
  ).values()];

  program.contents = [...nonFanboxContents, ...dedupedFanboxContents].sort(compareContents);
  program.premiumEnabled = program.contents.some((content) => content.premium);
  program.bonusEnabled = program.contents.some((content) => (
    content.contentKind === 'bonus' || /(?:アフタートーク|after\s*talk|おまけ|bonus)/iu.test(content.title || '')
  ));
  program.fanbox = {
    creatorId: creatorConfig.creatorId,
    creatorUrl: creatorConfig.creatorUrl || `https://${creatorConfig.creatorId}.fanbox.cc/`,
    contentCount: dedupedFanboxContents.length,
  };

  await mkdir(path.dirname(metadataPath), { recursive: true });
  await writeJsonFileAtomic(metadataPath, program);
  return program;
}

async function updateYoutubeIndex(programs) {
  const indexPayload = await readJsonIfExists(youtubeIndexPath, null);
  if (!indexPayload || !Array.isArray(indexPayload.programs)) {
    return;
  }

  const programMap = new Map(programs.map((program) => [program.slug, program]));
  for (const item of indexPayload.programs) {
    const program = programMap.get(item.slug);
    if (!program) {
      continue;
    }
    item.contentCount = program.contents?.length || 0;
    item.latestDate = program.currentEpisode?.deliveryDate || item.latestDate || null;
  }
  for (const channel of indexPayload.channels || []) {
    for (const item of channel.programs || []) {
      const program = programMap.get(item.slug);
      if (program) {
        item.contentCount = program.contents?.length || 0;
      }
    }
    if (Array.isArray(channel.programs)) {
      channel.contentCount = channel.programs.reduce((total, item) => total + Number(item.contentCount || 0), 0);
    }
  }
  indexPayload.contentCount = indexPayload.programs.reduce((total, item) => total + Number(item.contentCount || 0), 0);
  await writeJsonFileAtomic(youtubeIndexPath, indexPayload);
}

async function main() {
  const config = await readJsonIfExists(configPath, { version: 1, items: [] });
  const cache = await readJsonIfExists(cachePath, { version: 1, creators: {} });
  const cookieConfig = getFanboxCookieConfig();
  const updatedCreators = { ...(cache.creators || {}) };
  const mergedPrograms = [];
  let totalRecords = 0;

  for (const creatorConfig of config.items || []) {
    const creatorId = String(creatorConfig?.creatorId || '').trim();
    if (!creatorId || !creatorConfig?.targetSlug) {
      continue;
    }
    const cachedRecords = Array.isArray(updatedCreators[creatorId]?.posts)
      ? updatedCreators[creatorId].posts
      : [];
    let fetchedRecords = [];

    try {
      const posts = await fetchFanboxCreatorPosts(creatorId, {
        cookieHeader: cookieConfig.cookieHeader,
        titlePattern: creatorConfig.titlePattern || '',
        delayMs: Number(process.env.FANBOX_FETCH_DELAY_MS || 150),
      });
      fetchedRecords = posts.flatMap((post) => extractFanboxYoutubeRecords(post, creatorId));
      if (!fetchedRecords.length) {
        const authHint = cookieConfig.cookieHeader
          ? '저장된 쿠키로 제한 게시물 본문을 읽지 못했습니다.'
          : 'FANBOX_COOKIE 또는 FANBOX 쿠키가 들어 있는 cookies.txt가 필요합니다.';
        console.warn(`[warning] ${creatorId}: ${authHint} 기존 캐시를 유지합니다.`);
        console.log(JSON.stringify({ warning: 'fanbox-unavailable' }));
      }
    } catch (error) {
      console.warn(`[warning] ${creatorId}: ${error instanceof Error ? error.message : String(error)} 기존 캐시를 유지합니다.`);
      console.log(JSON.stringify({ warning: 'fanbox-unavailable' }));
    }

    const records = mergeRecords(cachedRecords, fetchedRecords);
    if (!records.length) {
      console.warn(`${creatorId}: 사용할 수 있는 FANBOX YouTube 링크가 없습니다. 이 연결만 건너뜁니다.`);
      console.log(JSON.stringify({ warning: 'fanbox-unavailable' }));
      continue;
    }
    if (fetchedRecords.length) {
      updatedCreators[creatorId] = {
        creatorId,
        fetchedAt: new Date().toISOString(),
        posts: records,
      };
    } else if (!updatedCreators[creatorId]) {
      updatedCreators[creatorId] = {
        creatorId,
        fetchedAt: null,
        posts: records,
      };
    }

    const program = await mergeCreatorIntoProgram(creatorConfig, records);
    mergedPrograms.push(program);
    totalRecords += records.length;
    console.log(`Merged FANBOX ${creatorId} -> ${program.slug}: ${records.length} videos`);
  }

  await mkdir(path.dirname(cachePath), { recursive: true });
  await writeJsonFileAtomic(cachePath, {
    version: 1,
    updatedAt: new Date().toISOString(),
    creators: updatedCreators,
  });
  await updateYoutubeIndex(mergedPrograms);

  console.log(`Saved: ${cachePath}`);
  console.log(`FANBOX programs: ${mergedPrograms.length}`);
  console.log(`FANBOX videos: ${totalRecords}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
