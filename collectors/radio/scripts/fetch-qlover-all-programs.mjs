import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

import {
  fetchQloverJson,
  fetchQloverPortalSettings,
  formatQloverDeliveryDateText,
  getQloverProgramMetadataPath,
  getQloverProgramSlug,
  parseQloverDate,
} from './qlover-utils.mjs';

const outputDir = process.argv[2] || path.join(process.cwd(), 'data', 'qlover', 'programs');
const perPage = Number(process.argv[3] || 100);
const pageDelayMs = Number(process.argv[4] || 180);
const indexPath = path.join(process.cwd(), 'data', 'qlover_program_index.json');
const QLOVER_NAME_TOKEN_PATTERN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}A-Za-z0-9・･ー.\-]{2,30}$/u;
const QLOVER_NON_CAST_PATTERN = /(ラジオ|チャンネル|CHANNEL|公式|動画|アニメ|プロジェクト|ステーション|番組|TV|イベント|ニュース)$/i;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function inferQloverPerformers(siteName, siteId) {
  const title = String(siteName || '').normalize('NFKC').trim();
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
    id: `qlover-${siteId}-performer-${index + 1}`,
    name,
  }));
}

function normalizeContent(item) {
  const fanclubSite = item.fanclub_site || {};
  const siteId = fanclubSite.id;
  const displayDate = item.display_date || item.released_at || null;
  const mediaType = item.video_media_type?.id ?? null;
  const free = item.video_delivery_target?.id === 2;
  const freePart = Boolean(item.start_with_free_part_flg || item.video_free_periods?.length);
  const contentCode = item.content_code;

  return {
    id: contentCode,
    contentCode,
    title: item.title || contentCode,
    displayDate,
    deliveryDateText: formatQloverDeliveryDateText(displayDate),
    releasedAt: item.released_at || null,
    closedAt: item.closed_at || null,
    mediaType,
    mediaLabel: mediaType === 2 ? 'AUDIO' : 'VIDEO',
    thumbnailUrl: item.thumbnail_url || null,
    durationSeconds: item.active_video_filename?.length ?? null,
    activeVideoFilenameId: item.active_video_filename?.id ?? null,
    videoDeliveryTargetId: item.video_delivery_target?.id ?? null,
    free,
    premium: !free,
    freePart,
    downloadable: free || freePart,
    detailPath: `/${mediaType === 2 ? 'audio' : 'video'}/${contentCode}`,
    fanclubSiteId: siteId,
    fanclubSiteName: fanclubSite.fanclub_site_name || `QloveR ${siteId}`,
    fanclubSiteIconUrl: fanclubSite.current_fanclub_design?.app_icon_url || null,
    views: item.video_aggregate_info?.total_views ?? null,
    comments: item.video_aggregate_info?.number_of_comments ?? null,
    guests: [],
  };
}

function buildProgramEntry(siteId, contents) {
  const latestContent = [...contents].sort((left, right) => {
    const leftTime = parseQloverDate(left.displayDate)?.getTime() || 0;
    const rightTime = parseQloverDate(right.displayDate)?.getTime() || 0;
    if (rightTime !== leftTime) {
      return rightTime - leftTime;
    }
    return String(right.contentCode).localeCompare(String(left.contentCode), 'ja');
  })[0] || null;

  const siteName = latestContent?.fanclubSiteName || `QloveR ${siteId}`;

  return {
    source: 'qlover',
    id: getQloverProgramSlug(siteId),
    slug: getQloverProgramSlug(siteId),
    siteId: Number(siteId),
    title: siteName,
    description: siteName,
    imageUrl: latestContent?.fanclubSiteIconUrl || latestContent?.thumbnailUrl || null,
    officialUrl: `https://qlover.jp/portal/videos?keyword=${encodeURIComponent(siteName)}`,
    premiumEnabled: contents.some((content) => content.premium),
    bonusEnabled: false,
    isFavorited: false,
    deliveryInterval: latestContent?.displayDate || '',
    deliveryDayOfWeek: [],
    sponsorName: 'QloveR',
    performers: inferQloverPerformers(siteName, siteId),
    guests: [],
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

async function fetchAllContents() {
  const settings = await fetchQloverPortalSettings();
  const allContents = [];
  let page = 1;
  let total = null;

  while (true) {
    const searchParams = new URLSearchParams({
      content_type: '0',
      page: String(page),
      per_page: String(perPage),
    });
    const payload = await fetchQloverJson(
      `/fanclub_groups/${settings.fanclubGroupId}/all_contents?${searchParams.toString()}`,
      {
        siteId: settings.fanclubSiteId,
        refererPath: '/portal/videos',
        publicMetadata: true,
      },
    );
    const listData = payload?.data?.nfc_contents_list;
    const list = listData?.list || [];
    total = listData?.total ?? total;
    allContents.push(...list.map(normalizeContent));
    console.log(`Fetched QloveR page ${page}: ${list.length} items (total ${allContents.length}/${total ?? '?'})`);

    if (!list.length || (total !== null && allContents.length >= total)) {
      break;
    }

    page += 1;
    if (pageDelayMs > 0) {
      await delay(pageDelayMs);
    }
  }

  return allContents;
}

async function main() {
  await mkdir(outputDir, { recursive: true });

  const contents = await fetchAllContents();
  const grouped = new Map();

  for (const content of contents) {
    if (!content.fanclubSiteId) {
      continue;
    }
    const key = String(content.fanclubSiteId);
    if (!grouped.has(key)) {
      grouped.set(key, []);
    }
    grouped.get(key).push(content);
  }

  const indexPayload = {
    source: 'qlover',
    fetchedAt: new Date().toISOString(),
    siteCount: grouped.size,
    contentCount: contents.length,
    sites: [],
  };

  for (const [siteId, siteContents] of grouped.entries()) {
    const program = buildProgramEntry(siteId, siteContents);
    const metadataPath = getQloverProgramMetadataPath(program.slug, outputDir);
    await writeJsonFileAtomic(metadataPath, program);
    indexPayload.sites.push({
      slug: program.slug,
      siteId: program.siteId,
      title: program.title,
      contentCount: program.contents.length,
      latestDate: program.currentEpisode?.deliveryDate || null,
    });
    console.log(`Saved ${program.slug}: ${program.contents.length} contents`);
  }

  indexPayload.sites.sort((left, right) => String(left.slug).localeCompare(String(right.slug), 'ja'));
  await writeJsonFileAtomic(indexPath, indexPayload);

  console.log(`Saved: ${indexPath}`);
  console.log(`QloveR sites: ${indexPayload.siteCount}`);
  console.log(`QloveR contents: ${indexPayload.contentCount}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});


