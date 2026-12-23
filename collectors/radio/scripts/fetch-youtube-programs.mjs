import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { writeFileAtomic } from './safe-file-utils.mjs';
import { loadYoutubeDetailCache, fetchYoutubeDetailsCached } from './youtube-detail-cache.mjs';

import {
  YOUTUBE_CHANNELS,
  buildYoutubeProgramSlug,
  fetchYoutubeEntriesByUrls,
  fetchYoutubeVideoEntries,
  formatYoutubeDisplayDate,
  getYoutubeProgramMetadataPath,
  inferYoutubePerformers,
  normalizeYoutubeProgramTitle,
} from './youtube-utils.mjs';

const outputDir = process.argv[2] || path.join(process.cwd(), 'data', 'youtube', 'programs');
const playlistLimit = Number(process.argv[3] || process.env.YOUTUBE_PLAYLIST_LIMIT || 120);
const indexPath = path.join(process.cwd(), 'data', 'youtube_program_index.json');
const rawIndexPath = path.join(process.cwd(), 'data', 'youtube_raw_index.json');
const rulesPath = path.join(process.cwd(), 'config', 'youtube-series-rules.json');
const overridesPath = path.join(process.cwd(), 'data', 'private', 'youtube_manual_overrides.json');
const channelFilter = new Set(
  String(process.argv[4] || process.env.YOUTUBE_CHANNEL_FILTER || '')
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean),
);
const activeChannels = channelFilter.size
  ? YOUTUBE_CHANNELS.filter((channel) => channelFilter.has(channel.slug) || channelFilter.has(channel.id))
  : YOUTUBE_CHANNELS;
const allowStalePrune = !channelFilter.size && playlistLimit >= 50;

function pickImageUrl(item, fallbackUrl = null) {
  return item.thumbnail
    || item.thumbnails?.at(-1)?.url
    || item.thumbnails?.[0]?.url
    || fallbackUrl
    || null;
}
async function readJsonIfExists(filePath, fallbackValue) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    return fallbackValue;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function writeTextWithRetry(filePath, text, retries = 4) {
  let lastError = null;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      await writeFileAtomic(filePath, text, 'utf8');
      return;
    } catch (error) {
      lastError = error;
      if (attempt === retries) {
        break;
      }
      await sleep(250 * (attempt + 1));
    }
  }
  throw lastError;
}

function normalizeComparableText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function includesAll(text, tokens = []) {
  return tokens.every((token) => text.includes(normalizeComparableText(token)));
}

function includesAny(text, tokens = []) {
  return tokens.some((token) => text.includes(normalizeComparableText(token)));
}

function matchSeriesRule(rule, item) {
  const title = normalizeComparableText(item?.title);
  const description = normalizeComparableText(item?.description);
  const haystack = rule?.searchDescription ? `${title}\n${description}` : title;

  if (rule?.channelSlug && rule.channelSlug !== item?.channelSlug) {
    return false;
  }
  if (rule?.containsAll?.length && !includesAll(haystack, rule.containsAll)) {
    return false;
  }
  if (rule?.containsAny?.length && !includesAny(haystack, rule.containsAny)) {
    return false;
  }
  if (rule?.excludeAny?.length && includesAny(haystack, rule.excludeAny)) {
    return false;
  }
  return true;
}

function classifyYoutubeSeries(item, channel, rulesConfig, overridesConfig) {
  if (channel.slug === 'youtube-imas-official') return { programTitle: channel.title, contentKind: null };
  const byVideoId = overridesConfig?.byVideoId || {};
  const override = byVideoId[item.id] || null;
  if (override?.programTitle) {
    return {
      programTitle: override.programTitle,
      contentKind: override.contentKind || null,
    };
  }

  const channelRules = [
    ...(rulesConfig?.globalRules || []),
    ...((rulesConfig?.channels && rulesConfig.channels[channel.slug]?.rules) || []),
  ];

  const scopedItem = {
    ...item,
    channelSlug: channel.slug,
    channelTitle: channel.title,
  };
  const rule = channelRules.find((entry) => matchSeriesRule(entry, scopedItem));
  if (rule?.programTitle) {
    return {
      programTitle: rule.programTitle,
      contentKind: rule.contentKind || null,
    };
  }

  return {
    programTitle: normalizeYoutubeProgramTitle(item.title, channel.title, { channelSlug: channel.slug, description: item.description }),
    contentKind: null,
  };
}

function inferYoutubePremium(item) {
  const availability = String(item?.availability || '').toLowerCase();
  const badges = [
    ...(Array.isArray(item?.badges) ? item.badges : []),
    ...(Array.isArray(item?.owner_badges) ? item.owner_badges : []),
  ].map((badge) => JSON.stringify(badge).toLowerCase());
  const title = String(item?.title || '').toLowerCase();
  const description = String(item?.description || '').toLowerCase();
  const haystack = [availability, title, description, ...badges].join(' ');
  return /member|subscriber|premium|paid|exclusive|メンバー限定|会員限定/.test(haystack);
}

function shouldSkipYoutubeItem(channel, item) {
  if (channel?.slug === 'youtube-imas-official' && ['is_live','is_upcoming','post_live'].includes(item.live_status)) return true;
  if (channel?.slug !== 'youtube-agqr') {
    return false;
  }

  const title = String(item?.title || '');
  const hasJapanese = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー々]/u.test(title);
  const hasArabic = /\p{Script=Arabic}/u.test(title);
  const hasDevanagari = /\p{Script=Devanagari}/u.test(title);
  return !hasJapanese && (hasArabic || hasDevanagari);
}

function getChannelPlaylistLimit(channel) {
  if (channel?.slug === 'youtube-voice-lounge') {
    return Number(process.env.YOUTUBE_VOICE_LOUNGE_PLAYLIST_LIMIT || Math.max(playlistLimit, 1200));
  }
  return playlistLimit;
}

function getChannelDetailLimit(channel, channelLimit) {
  if (channel?.slug === 'youtube-voice-lounge') {
    return Number(process.env.YOUTUBE_VOICE_LOUNGE_DETAIL_LIMIT || Math.min(channelLimit, 400));
  }
  return channelLimit;
}

function getYoutubeChannelTabUrls(channel) {
  const normalizedUrl = String(channel?.url || '').replace(/\/(?:videos|streams|live)\/?$/u, '');
  return [
    `${normalizedUrl}/videos`,
    `${normalizedUrl}/streams`,
  ];
}

function mergeYoutubeEntry(baseItem, nextItem) {
  if (!baseItem) {
    return { ...nextItem };
  }
  if (!nextItem) {
    return { ...baseItem };
  }

  return {
    ...baseItem,
    ...nextItem,
    title: nextItem.title || baseItem.title,
    description: nextItem.description || baseItem.description,
    thumbnails: nextItem.thumbnails || baseItem.thumbnails,
    thumbnail: nextItem.thumbnail || baseItem.thumbnail,
    webpage_url: nextItem.webpage_url || baseItem.webpage_url,
    availability: nextItem.availability || baseItem.availability,
    release_date: nextItem.release_date || baseItem.release_date,
    upload_date: nextItem.upload_date || baseItem.upload_date,
    timestamp: nextItem.timestamp || baseItem.timestamp,
    release_timestamp: nextItem.release_timestamp || baseItem.release_timestamp,
    live_status: nextItem.live_status || baseItem.live_status,
    duration: nextItem.duration ?? baseItem.duration,
  };
}

function dedupeYoutubeEntries(entries) {
  const mergedById = new Map();
  for (const entry of entries || []) {
    if (!entry?.id) {
      continue;
    }
    mergedById.set(entry.id, mergeYoutubeEntry(mergedById.get(entry.id), entry));
  }
  return [...mergedById.values()];
}

function chunkArray(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function normalizeYoutubeDateToken(value) {
  const text = String(value || '').trim();
  if (/^\d{8}$/.test(text)) {
    return text;
  }
  const numeric = Number(value);
  if (Number.isFinite(numeric) && numeric > 0) {
    const date = new Date(numeric * 1000);
    if (!Number.isNaN(date.getTime())) {
      const year = date.getUTCFullYear();
      const month = String(date.getUTCMonth() + 1).padStart(2, '0');
      const day = String(date.getUTCDate()).padStart(2, '0');
      return `${year}${month}${day}`;
    }
  }
  return null;
}

function splitYoutubePeopleNames(value) {
  return String(value || '')
    .replace(/[【】\[\]()（）「」『』]/g, ' ')
    .split(/(?:\s*[、,，/／・･＆&＋+×]\s*|\s{2,})/u)
    .map((item) => item.trim())
    .filter(Boolean)
    .filter((item) => item.length <= 40)
    .filter((item) => !/^(MC|ゲスト|Guest|出演|Host)$/iu.test(item));
}

function buildYoutubePeople(names, prefix) {
  return [...new Set((names || []).filter(Boolean))].map((name, index) => ({
    id: `${prefix}-${name}-${index + 1}`,
    name,
  }));
}

function extractYoutubeLabeledPeople(text, labels) {
  const normalized = String(text || '').normalize('NFKC');
  const escapedLabels = labels.map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const pattern = new RegExp(`(?:${escapedLabels.join('|')})\\s*[:：]\\s*([^\\n\\r]+?)(?=(?:\\s*(?:MC|ゲスト|Guest|出演|Host)\\s*[:：])|[】\\]）)]|$)`, 'giu');
  const names = [];
  for (const match of normalized.matchAll(pattern)) {
    names.push(...splitYoutubePeopleNames(match[1] || ''));
  }
  return [...new Set(names)];
}

function inferYoutubeContentParticipants(item, programTitle) {
  const title = String(item?.title || '').normalize('NFKC');
  const description = String(item?.description || '').normalize('NFKC');
  const performers = [
    ...extractYoutubeLabeledPeople(title, ['MC', 'Host', '出演']),
    ...extractYoutubeLabeledPeople(description, ['MC', 'Host', '出演']),
  ];
  const guests = [
    ...extractYoutubeLabeledPeople(title, ['ゲスト', 'Guest']),
    ...extractYoutubeLabeledPeople(description, ['ゲスト', 'Guest']),
  ];
  const fallbackPerformers = performers.length ? performers : inferYoutubePerformers(programTitle).map((person) => person.name);
  return {
    performers: buildYoutubePeople(fallbackPerformers, 'youtube-performer'),
    guests: buildYoutubePeople(guests, 'youtube-guest'),
  };
}

function dedupeYoutubePeople(people) {
  const seen = new Set();
  const result = [];
  for (const person of people || []) {
    const name = String(person?.name || '').trim();
    if (!name) {
      continue;
    }
    const key = name.normalize('NFKC');
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push({
      id: person?.id || `person-${result.length + 1}`,
      name,
    });
  }
  return result;
}
function normalizeContent(item, channel, programTitle, contentKind = null) {
  const uploadDate = item.upload_date || item.release_date || normalizeYoutubeDateToken(item.release_timestamp) || normalizeYoutubeDateToken(item.timestamp) || null;
  const premium = inferYoutubePremium(item);
  let title = item.title || item.id;

  const bonusMatch = String(title).match(/^#(\d+)\s+Bonus:\s+/iu);
  if (bonusMatch) {
    title = `#${bonusMatch[1]} アフタートーク`;
  }

  const participants = inferYoutubeContentParticipants({ ...item, title }, programTitle);

  return {
    id: item.id,
    contentCode: item.id,
    title,
    displayDate: uploadDate
      ? `${uploadDate.slice(0, 4)}-${uploadDate.slice(4, 6)}-${uploadDate.slice(6, 8)} 00:00:00`
      : null,
    deliveryDateText: formatYoutubeDisplayDate(uploadDate),
    uploadDate,
    mediaType: 1,
    mediaLabel: 'VIDEO',
    thumbnailUrl: pickImageUrl(item),
    durationSeconds: item.duration ?? null,
    free: !premium,
    premium,
    freePart: false,
    downloadable: true,
    detailPath: `https://www.youtube.com/watch?v=${item.id}`,
    webpageUrl: item.webpage_url || `https://www.youtube.com/watch?v=${item.id}`,
    description: item.description || null,
    channelSlug: channel.slug,
    channelTitle: channel.title,
    programTitle,
    contentKind,
    performers: participants.performers,
    guests: participants.guests,
  };
}

function buildProgram(channel, title, contents) {
  const latestContent = contents[0] || null;
  const slug = buildYoutubeProgramSlug(channel.slug, title);

  return {
    source: 'youtube',
    id: slug,
    slug,
    channelSlug: channel.slug,
    channelTitle: channel.title,
    channelUrl: channel.url,
    title,
    description: channel.slug === 'youtube-imas-official' ? '아이마스 공식 채널 · 일반 영상과 지난 생방송을 모았습니다. 출연진은 영상마다 다릅니다.' : latestContent?.description || channel.title,
    imageUrl: latestContent?.thumbnailUrl || null,
    officialUrl: channel.url,
    premiumEnabled: contents.some((content) => content.premium),
    bonusEnabled: contents.some((content) => /(after\s*talk|おまけ|bonus)/iu.test(content.title || '')),
    isFavorited: false,
    deliveryInterval: latestContent?.displayDate || '',
    deliveryDayOfWeek: [],
    sponsorName: channel.title,
    performers: channel.slug === 'youtube-imas-official' ? [] : dedupeYoutubePeople([
      ...inferYoutubePerformers(title),
      ...contents.flatMap((content) => content.performers || []),
    ]),
    guests: channel.slug === 'youtube-imas-official' ? [] : dedupeYoutubePeople(contents.flatMap((content) => content.guests || [])),
    currentEpisode: latestContent ? {
      title: latestContent.title,
      deliveryDate: latestContent.displayDate,
      comments: [],
      announcements: [],
      updateImageUrls: [],
    } : null,
    contents,
  };
}

async function main() {
  await mkdir(outputDir, { recursive: true });

  const existingFiles = (await readdir(outputDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => entry.name);
  const writtenFiles = new Set();
  const detailCache = await loadYoutubeDetailCache({ outputDir, files: existingFiles });

  const rulesConfig = await readJsonIfExists(rulesPath, { version: 1, globalRules: [], channels: {} });
  const overridesConfig = await readJsonIfExists(overridesPath, { version: 1, byVideoId: {} });

  const indexPayload = {
    source: 'youtube',
    fetchedAt: new Date().toISOString(),
    channelCount: activeChannels.length,
    programCount: 0,
    contentCount: 0,
    channels: [],
    programs: [],
  };

  const rawIndexPayload = {
    source: 'youtube',
    fetchedAt: new Date().toISOString(),
    channelCount: activeChannels.length,
    channels: [],
  };
  const processedChannelSlugs = new Set(activeChannels.map((channel) => channel.slug));

  for (const channel of activeChannels) {
    const requestedBudget = Number(process.env.YOUTUBE_DETAIL_BUDGET || 60);
    const budget = { remaining: Number.isFinite(requestedBudget) ? Math.max(0, Math.floor(requestedBudget)) : 60 };
    const channelLimit = getChannelPlaylistLimit(channel);
    const detailLimit = getChannelDetailLimit(channel, channelLimit);
    const channelTabUrls = getYoutubeChannelTabUrls(channel);
    console.log(`Fetching YouTube channel: ${channel.title} (${channel.url}) [limit=${channelLimit}, detail=${detailLimit}, tabs=${channelTabUrls.length}]`);
    const flatItems = [];
    const detailCandidates = [];
    const recentIds = new Set();
    for (const tabUrl of channelTabUrls) {
      console.log('  -> tab ' + tabUrl);
      const tabItems = await fetchYoutubeVideoEntries(tabUrl, channelLimit);
      flatItems.push(...tabItems);
      detailCandidates.push(...tabItems.slice(0, detailLimit));
      for (const item of tabItems.slice(0, 8)) recentIds.add(item.id);
    }
    const items = dedupeYoutubeEntries(flatItems);
    if (!items.length) throw new Error('YouTube 채널 목록을 가져오지 못했습니다. 기존 자료를 유지합니다.');
    await fetchYoutubeDetailsCached(dedupeYoutubeEntries(detailCandidates), detailCache, {
      fetchDetails: fetchYoutubeEntriesByUrls, recentIds, budget, onProgress: console.log,
    });
    const detailMap = new Map(items
      .filter((item) => detailCache.entries[item.id]?.entry)
      .map((item) => [item.id, detailCache.entries[item.id].entry]));
    const grouped = new Map();
    const rawVideos = [];
    const mergedItems = items.map((item) => {
      const detail = detailMap.get(item.id) || {};
      return {
        ...item,
        ...detail,
        title: item.title || detail.title,
        thumbnails: detail.thumbnails || item.thumbnails,
        thumbnail: detail.thumbnail || item.thumbnail,
        webpage_url: detail.webpage_url || item.webpage_url,
        availability: detail.availability || item.availability,
        release_date: detail.release_date || item.release_date,
        upload_date: detail.upload_date || item.upload_date,
      };
    });

    const missingDateItems = mergedItems.filter((item) => !item.upload_date && !item.release_date && item.webpage_url);
    if (missingDateItems.length) {
      console.log(`Backfilling YouTube upload dates for ${missingDateItems.length} videos in ${channel.slug}...`);
      for (const itemChunk of chunkArray(missingDateItems, 25)) {
        const extraDetails = await fetchYoutubeDetailsCached(itemChunk, detailCache, {
          fetchDetails: fetchYoutubeEntriesByUrls, budget, onProgress: console.log,
        });
        for (const extraDetail of extraDetails) {
          const current = detailMap.get(extraDetail.id) || {};
          detailMap.set(extraDetail.id, {
            ...current,
            ...extraDetail,
            upload_date: extraDetail.upload_date || current.upload_date,
            release_date: extraDetail.release_date || current.release_date,
            timestamp: extraDetail.timestamp || current.timestamp,
            release_timestamp: extraDetail.release_timestamp || current.release_timestamp,
            webpage_url: extraDetail.webpage_url || current.webpage_url,
            thumbnail: extraDetail.thumbnail || current.thumbnail,
            thumbnails: extraDetail.thumbnails || current.thumbnails,
          });
        }
      }
    }

    for (const item of mergedItems) {
      const detail = detailMap.get(item.id) || {};
      const mergedItem = {
        ...item,
        ...detail,
        title: item.title || detail.title,
        thumbnails: detail.thumbnails || item.thumbnails,
        thumbnail: detail.thumbnail || item.thumbnail,
        webpage_url: detail.webpage_url || item.webpage_url,
        availability: detail.availability || item.availability,
        release_date: detail.release_date || item.release_date,
        upload_date: detail.upload_date || item.upload_date,
        timestamp: detail.timestamp || item.timestamp,
        release_timestamp: detail.release_timestamp || item.release_timestamp,
      };
      if (shouldSkipYoutubeItem(channel, mergedItem)) {
        continue;
      }
      const classification = classifyYoutubeSeries(mergedItem, channel, rulesConfig, overridesConfig);
      const programTitle = classification.programTitle;
      const programSlug = buildYoutubeProgramSlug(channel.slug, programTitle);
      rawVideos.push({
        id: mergedItem.id,
        title: mergedItem.title || mergedItem.id,
        uploadDate: mergedItem.upload_date || mergedItem.release_date || normalizeYoutubeDateToken(mergedItem.release_timestamp) || normalizeYoutubeDateToken(mergedItem.timestamp) || null,
        availability: mergedItem.availability || null,
        channelSlug: channel.slug,
        programTitle,
        contentKind: classification.contentKind || null,
        webpageUrl: mergedItem.webpage_url || null,
      });
      if (!grouped.has(programSlug)) {
        grouped.set(programSlug, {
          title: programTitle,
          contents: [],
        });
      }
      grouped.get(programSlug).contents.push(normalizeContent(mergedItem, channel, programTitle, classification.contentKind || null));
    }

    rawIndexPayload.channels.push({
      slug: channel.slug,
      title: channel.title,
      url: channel.url,
      playlistLimit: channelLimit,
      detailLimit,
      videoCount: rawVideos.length,
      videos: rawVideos,
    });

    const channelPrograms = [];
    for (const [programSlug, group] of grouped.entries()) {
      const metadataPath = getYoutubeProgramMetadataPath(programSlug, outputDir);
      const existingProgram = await readJsonIfExists(metadataPath, null);
      const preservedFanboxContents = (existingProgram?.contents || [])
        .filter((content) => content?.sourceOrigin === 'fanbox');
      const mergedContents = [
        ...group.contents,
        ...preservedFanboxContents,
      ];
      const contents = [...new Map(
        mergedContents.map((content) => [String(content.contentCode || content.id), content]),
      ).values()].sort((left, right) => String(right.uploadDate || '').localeCompare(String(left.uploadDate || ''), 'ja'));
      const program = buildProgram(channel, group.title, contents);
      if (existingProgram?.fanbox && preservedFanboxContents.length) {
        program.fanbox = {
          ...existingProgram.fanbox,
          contentCount: preservedFanboxContents.length,
        };
      }
      await writeTextWithRetry(metadataPath, `${JSON.stringify(program, null, 2)}\n`);
      writtenFiles.add(path.basename(metadataPath));
      channelPrograms.push({
        slug: program.slug,
        title: program.title,
        contentCount: program.contents.length,
        latestDate: program.currentEpisode?.deliveryDate || null,
      });
      indexPayload.programs.push({
        channelSlug: channel.slug,
        slug: program.slug,
        title: program.title,
        contentCount: program.contents.length,
        latestDate: program.currentEpisode?.deliveryDate || null,
      });
      indexPayload.programCount += 1;
      indexPayload.contentCount += program.contents.length;
      console.log(`Saved ${program.slug}: ${program.contents.length} videos`);
    }

    indexPayload.channels.push({
      slug: channel.slug,
      title: channel.title,
      url: channel.url,
      programCount: channelPrograms.length,
      contentCount: channelPrograms.reduce((total, program) => total + Number(program.contentCount || 0), 0),
      playlistLimit: channelLimit,
      detailLimit,
      tabUrls: channelTabUrls,
      programs: channelPrograms.sort((left, right) => String(left.title).localeCompare(String(right.title), 'ja')),
    });
  }

  indexPayload.programs.sort((left, right) => String(left.slug).localeCompare(String(right.slug), 'ja'));
  await writeTextWithRetry(indexPath, `${JSON.stringify(indexPayload, null, 2)}\n`);
  await writeTextWithRetry(rawIndexPath, `${JSON.stringify(rawIndexPayload, null, 2)}\n`);

  if (allowStalePrune && indexPayload.contentCount > 0) {
    for (const fileName of existingFiles) {
      const belongsToProcessedChannel = [...processedChannelSlugs].some((slug) => fileName.startsWith(`${slug}-`) || fileName === `${slug}.json`);
      if (!belongsToProcessedChannel || writtenFiles.has(fileName)) {
        continue;
      }
      await rm(path.join(outputDir, fileName), { force: true });
      console.log(`Removed stale YouTube metadata: ${fileName}`);
    }
  }

  console.log(`Saved: ${indexPath}`);
  console.log(`Saved: ${rawIndexPath}`);
  console.log(`YouTube channels: ${indexPayload.channelCount}`);
  console.log(`YouTube programs: ${indexPayload.programCount}`);
  console.log(`YouTube videos: ${indexPayload.contentCount}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});


























