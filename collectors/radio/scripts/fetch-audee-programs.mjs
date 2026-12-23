import path from 'node:path';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

import {
  AUDEE_ORIGIN,
  buildAudeeApiHeaders,
  fetchAudeePortalSettings,
  fetchAudeeSiteVideoPages,
} from './audee-utils.mjs';

const rootDir = process.cwd();
const dataDir = path.join(rootDir, 'data');
const audeeProgramDir = path.join(dataDir, 'audee', 'programs');
const audeeIndexPath = path.join(dataDir, 'audee_program_index.json');

const CHANNELS_PATH = '/content_providers/channels';
const ALL_SITES_PATH = '/fanclub_groups/:fanclub_group_id/all_fanclub_sites';
const TARGET_HASHTAG = 'アニメ・声優';
const SITE_SORT_TYPE = 2;
const SITE_PER_PAGE = 20;
const CONTENTS_PER_PAGE = 100;

function normalizeText(value) {
  return String(value || '').normalize('NFKC').trim();
}

function sanitizeSlug(value, fallback = 'audee-site') {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/[\s\u3000]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 180) || fallback;
}

function parseAudeeDate(value) {
  const text = normalizeText(value);
  if (!text) {
    return null;
  }

  const normalized = text
    .replace(/\//g, '-')
    .replace(/[年月]/g, '-')
    .replace(/日/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const match = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!match) {
    return null;
  }
  const [, year, month, day, hour = '00', minute = '00', second = '00'] = match;
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T${hour.padStart(2, '0')}:${minute}:${second}+09:00`;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function getAudeeDateText(item) {
  return normalizeText(
    item?.released_at
    || item?.publish_at
    || item?.display_date
    || item?.updated_at
    || '',
  );
}

function compareAudeeContents(left, right) {
  const rightTime = parseAudeeDate(right?.uploadDate)?.getTime() || 0;
  const leftTime = parseAudeeDate(left?.uploadDate)?.getTime() || 0;
  if (rightTime !== leftTime) {
    return rightTime - leftTime;
  }
  return String(right?.title || '').localeCompare(String(left?.title || ''), 'ja');
}

function dedupeAudeeContents(contents) {
  const index = new Map();
  for (const content of contents) {
    const contentCode = normalizeText(content?.contentCode || content?.id);
    if (!contentCode) {
      continue;
    }
    const existing = index.get(contentCode);
    if (!existing || compareAudeeContents(existing, content) > 0) {
      index.set(contentCode, content);
    }
  }
  return [...index.values()].sort(compareAudeeContents);
}

async function fetchJson(url, headers = {}) {
  const response = await fetch(url, {
    headers: {
      Accept: 'application/json, text/plain, */*',
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0',
      ...headers,
    },
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(`AuDee fetch failed: ${response.status}${bodyText ? ` ${bodyText.slice(0, 180)}` : ''}`);
  }

  return response.json();
}

async function fetchChannels(settings) {
  const payload = await fetchJson(
    `${settings.apiBaseUrl}${CHANNELS_PATH}`,
    buildAudeeApiHeaders(settings, settings.fanclubSiteId),
  );
  const channels = Array.isArray(payload?.data?.content_providers) ? payload.data.content_providers : [];
  const channelUrlBySiteId = new Map();
  for (const channel of channels) {
    const siteId = String(channel?.fanclub_site?.id || channel?.id || '').trim();
    const domain = normalizeText(channel?.domain);
    if (siteId && domain) {
      channelUrlBySiteId.set(siteId, domain);
    }
  }
  return channelUrlBySiteId;
}

async function fetchAllSites(settings) {
  const items = [];
  let page = 1;
  let total = null;

  while (true) {
    const url = new URL(
      `${settings.apiBaseUrl}${ALL_SITES_PATH.replace(':fanclub_group_id', settings.fanclubGroupId)}`,
    );
    url.searchParams.set('per_page', String(SITE_PER_PAGE));
    url.searchParams.set('page', String(page));
    url.searchParams.set('sort_type', String(SITE_SORT_TYPE));

    const payload = await fetchJson(
      url.toString(),
      buildAudeeApiHeaders(settings, settings.fanclubSiteId, `${AUDEE_ORIGIN}/portal/sites?page=${page}`),
    );

    const sitePayload = payload?.data?.nfc_fanclub_sites || {};
    const list = Array.isArray(sitePayload?.list) ? sitePayload.list : [];
    total = Number(sitePayload?.total || 0);
    items.push(...list);

    if (!list.length || items.length >= total) {
      break;
    }
    page += 1;
  }

  return items;
}

function hasTargetHashtag(site) {
  return (Array.isArray(site?.site_hashtags) ? site.site_hashtags : [])
    .some((tag) => normalizeText(tag?.hashtag_name) === TARGET_HASHTAG);
}

function buildAudeeContentPayload(item, siteId, detailUrl) {
  const contentCode = normalizeText(item?.content_code || item?.contentCode || '');
  const title = normalizeText(item?.title || '');
  const dateText = getAudeeDateText(item);
  const videoDeliveryTargetId = Number(item?.video_delivery_target?.id ?? item?.videoDeliveryTarget?.id ?? 0);
  const freePeriods = Array.isArray(item?.video_free_periods) ? item.video_free_periods : [];
  const freePartDurationSeconds = freePeriods.reduce(
    (max, period) => Math.max(max, Number(period?.elapsed_ended_time || 0)),
    0,
  );
  const mediaType = Number(item?.video_media_type?.id ?? item?.videoMediaType?.id ?? 2);
  const freeByTarget = videoDeliveryTargetId === 2;
  const freeByPeriod = freePartDurationSeconds > 0;
  const downloadable = [1, 2].includes(mediaType) && Boolean(item?.active_video_filename);

  return {
    id: contentCode,
    contentCode,
    fanclubSiteId: String(siteId || '').trim() || null,
    title,
    latest: false,
    premium: !freeByTarget,
    free: freeByTarget || freeByPeriod,
    freePart: freeByPeriod,
    freePartDurationSeconds: freePartDurationSeconds || null,
    deliveryDateText: dateText,
    displayDate: dateText,
    uploadDate: normalizeText(item?.released_at || item?.publish_at || ''),
    mediaType,
    contentKind: 'media',
    downloadable,
    downloaded: false,
    fileName: null,
    relativePath: null,
    metadataFileName: null,
    metadataRelativePath: null,
    noteFileName: null,
    noteRelativePath: null,
    posterFileName: null,
    posterRelativePath: null,
    updateImageFileNames: [],
    updateImageRelativePaths: [],
    mergedFileName: null,
    mergedRelativePath: null,
    isOmake: false,
    guests: [],
    thumbnailUrl: normalizeText(item?.thumbnail_url || ''),
    detailUrl,
    durationSeconds: Number(item?.active_video_filename?.length || 0) || null,
    contentType: null,
    articleAuthorizationTypeId: null,
    videoDeliveryTargetId: videoDeliveryTargetId || null,
  };
}

async function fetchAllMediaContentsBySite(site, channelUrlBySiteId) {
  const siteId = String(site?.id || '').trim();
  if (!siteId) {
    return [];
  }

  const refererUrl = channelUrlBySiteId.get(siteId) || `${AUDEE_ORIGIN}/portal/sites`;
  const bucket = [];
  const seenPageSignatures = new Set();
  let page = 1;

  while (true) {
    const payload = await fetchAudeeSiteVideoPages(siteId, {
      page,
      perPage: CONTENTS_PER_PAGE,
      refererUrl,
    });
    const list = Array.isArray(payload?.list) ? payload.list : [];
    if (!list.length) {
      break;
    }

     const pageSignature = list
      .map((item) => normalizeText(item?.content_code || item?.contentCode || ''))
      .filter(Boolean)
      .join('|');
    if (!pageSignature || seenPageSignatures.has(pageSignature)) {
      break;
    }
    seenPageSignatures.add(pageSignature);

    for (const item of list) {
      const contentCode = normalizeText(item?.content_code || '');
      if (!contentCode.startsWith('sm')) {
        continue;
      }
      bucket.push(buildAudeeContentPayload(item, siteId, refererUrl));
    }

    if (page * payload.perPage >= payload.total) break;
    page += 1;
  }

  return dedupeAudeeContents(bucket);
}

function buildProgramPayload(site, settings, channelUrlBySiteId, siteContents) {
  const siteId = String(site?.id || '').trim();
  const title = normalizeText(site?.fanclub_site_name || '');
  const slug = sanitizeSlug(`audee-${title}-${siteId}`, `audee-${siteId || 'site'}`);
  const hashtagNames = (Array.isArray(site?.site_hashtags) ? site.site_hashtags : [])
    .map((tag) => normalizeText(tag?.hashtag_name))
    .filter(Boolean);

  const contents = dedupeAudeeContents(Array.isArray(siteContents) ? siteContents : []);
  const latestContent = contents[0] || null;
  if (latestContent) {
    latestContent.latest = true;
  }

  return {
    source: 'audee',
    slug,
    siteId,
    title,
    description: normalizeText(site?.description || ''),
    imageUrl: normalizeText(site?.fanclub_design?.app_cover_image_url || site?.fanclub_design?.app_icon_url || ''),
    iconUrl: normalizeText(site?.fanclub_design?.app_icon_url || ''),
    officialUrl: channelUrlBySiteId.get(siteId) || 'https://audee-membership.jp/portal/sites',
    portalUrl: `https://audee-membership.jp/portal/sites?keyword=${encodeURIComponent(TARGET_HASHTAG)}`,
    hashtags: hashtagNames,
    platformId: settings.platformId,
    premiumEnabled: true,
    updatedAt: new Date().toISOString(),
    latestPublishedAt: latestContent?.uploadDate || latestContent?.displayDate || '',
    latestPublishedContentType: Number(latestContent?.mediaType ?? 0),
    contents,
    performers: [],
  };
}

async function clearStalePrograms(nextSlugs) {
  let fileNames = [];
  try {
    fileNames = (await readdir(audeeProgramDir)).filter((fileName) => fileName.endsWith('.json'));
  } catch {
    return;
  }

  await Promise.all(fileNames.map(async (fileName) => {
    const slug = fileName.replace(/\.json$/i, '');
    if (!nextSlugs.has(slug)) {
      await unlink(path.join(audeeProgramDir, fileName)).catch(() => {});
    }
  }));
}

async function main() {
  await mkdir(audeeProgramDir, { recursive: true });

  const settings = await fetchAudeePortalSettings();
  const channelUrlBySiteId = await fetchChannels(settings);
  const allSites = await fetchAllSites(settings);
  const filteredSites = allSites.filter(hasTargetHashtag);

  const programs = [];
  for (const site of filteredSites) {
    const contents = await fetchAllMediaContentsBySite(site, channelUrlBySiteId);
    programs.push(buildProgramPayload(site, settings, channelUrlBySiteId, contents));
  }

  const nextSlugs = new Set(programs.map((program) => program.slug));
  await clearStalePrograms(nextSlugs);

  await Promise.all(programs.map(async (program) => {
    const filePath = path.join(audeeProgramDir, `${program.slug}.json`);
    await writeJsonFileAtomic(filePath, program);
  }));

  const summary = {
    version: 4,
    updatedAt: new Date().toISOString(),
    source: 'audee',
    settings,
    criteria: {
      hashtag: TARGET_HASHTAG,
      sortType: SITE_SORT_TYPE,
      perPage: SITE_PER_PAGE,
      mediaOnly: true,
      siteVideoPages: true,
      contentsPerPage: CONTENTS_PER_PAGE,
    },
    stats: {
      scannedSiteCount: allSites.length,
      filteredSiteCount: programs.length,
      totalCollectedContents: programs.reduce(
        (sum, program) => sum + (Array.isArray(program.contents) ? program.contents.length : 0),
        0,
      ),
      sitesWithMedia: programs.filter((program) => (program.contents?.length || 0) > 0).length,
      sitesWithoutMedia: programs.filter((program) => (program.contents?.length || 0) === 0).length,
    },
    programs: programs.map((program) => ({
      slug: program.slug,
      siteId: program.siteId,
      title: program.title,
      officialUrl: program.officialUrl,
      latestPublishedAt: program.latestPublishedAt,
      contentCount: Array.isArray(program.contents) ? program.contents.length : 0,
      hashtags: program.hashtags,
    })),
  };

  await writeJsonFileAtomic(audeeIndexPath, summary);

  console.log(`AuDee scanned sites: ${allSites.length}`);
  console.log(`AuDee anime/voice sites: ${programs.length}`);
  console.log(`AuDee media contents: ${summary.stats.totalCollectedContents}`);
  console.log(`AuDee sites with media: ${summary.stats.sitesWithMedia}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
