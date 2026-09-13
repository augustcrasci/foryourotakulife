import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

import { sanitizeFilename } from './onsen-utils.mjs';
import {
  CULUCHERA_ORIGIN,
  fetchCulucheraHtml,
  formatCulucheraDeliveryDateText,
  getCulucheraProgramMetadataPath,
  getCulucheraProgramSlug,
  inferCulucheraPerformers,
  parseCulucheraDate,
} from './culuchera-utils.mjs';

const outputDir = process.argv[2] || path.join(process.cwd(), 'data', 'culuchera', 'programs');
const indexPath = path.join(process.cwd(), 'data', 'culuchera_program_index.json');
const delayMs = Number(process.argv[3] || 180);
const AGGREGATE_PLAYLIST_TITLES = new Set(['最新コンテンツ']);

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeHtmlEntities(value) {
  return String(value || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number.parseInt(num, 10)));
}

function stripHtml(value) {
  return decodeHtmlEntities(String(value || ''))
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchHtml(url) {
  return fetchCulucheraHtml(url);
}

function extractPlaylistSummaries(html) {
  const playlistMap = new Map();
  const re = /<a[^>]+href="\/playlist\/([a-f0-9]+)"[^>]*>([\s\S]*?)<\/a>/gi;

  for (const match of html.matchAll(re)) {
    const playlistId = match[1];
    const title = stripHtml(match[2]);
    if (!playlistId || !title || title === 'すべてを見る' || title === 'Image: エクステンドオンデマンド カルチェラ') {
      continue;
    }

    const normalizedTitle = title.replace(/\s*\(\s*\d+\s*件\s*\)\s*$/u, '').trim();
    if (!normalizedTitle) {
      continue;
    }

    const countMatch = title.match(/\(\s*(\d+)\s*件\s*\)/u);
    playlistMap.set(playlistId, {
      playlistId,
      title: normalizedTitle,
      officialUrl: `${CULUCHERA_ORIGIN}/playlist/${playlistId}`,
      announcedCount: countMatch ? Number(countMatch[1]) : null,
    });
  }

  return [...playlistMap.values()];
}

function extractMetaContent(html, key) {
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${key}["'][^>]+content=["']([^"']+)["']`, 'i'),
    new RegExp(`<meta[^>]+name=["']${key}["'][^>]+content=["']([^"']+)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+property=["']${key}["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${key}["']`, 'i'),
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) {
      return decodeHtmlEntities(match[1]).trim();
    }
  }

  return null;
}

function extractHeadingAndDescription(html) {
  const headingMatch = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const title = stripHtml(headingMatch?.[1] || '');

  if (!title) {
    return { title: null, description: null };
  }

  const afterHeading = html.slice(headingMatch.index + headingMatch[0].length);
  const paragraphMatch = afterHeading.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
  const description = stripHtml(paragraphMatch?.[1] || '');
  return { title, description: description || null };
}

function parseMemberOnlyMarkers(description) {
  const markers = new Set();
  const text = String(description || '').normalize('NFKC');
  for (const match of text.matchAll(/会員限定コンテンツ[「『]([^」』]+)[」』]/gu)) {
    if (match[1]) {
      markers.add(match[1].trim());
    }
  }
  return markers;
}

function inferContentKind(title) {
  const text = String(title || '');
  if (/会員限定/.test(text)) {
    return 'member-only';
  }
  if (/こもればなし|しおんデマンド/.test(text)) {
    return 'bonus';
  }
  if (/ミニ番組/.test(text)) {
    return 'mini';
  }
  if (/アーカイブ/.test(text)) {
    return 'archive';
  }
  if (/特別動画|イベント/.test(text)) {
    return 'event';
  }
  return 'main';
}

function isPremiumContent(title, description, memberMarkers) {
  const normalizedTitle = String(title || '').normalize('NFKC');
  const normalizedDescription = String(description || '').normalize('NFKC');
  const hasFreeOverride = /無料|特別公開/.test(normalizedTitle) || /無料|特別公開/.test(normalizedDescription);

  if (/会員限定/.test(normalizedTitle)) {
    return true;
  }
  for (const marker of memberMarkers) {
    if (marker && normalizedTitle.includes(marker)) {
      return true;
    }
  }
  if (/こもればなし|しおんデマンド/.test(normalizedTitle)) {
    return !hasFreeOverride;
  }
  if (/アーカイブ/.test(normalizedTitle) && /会員の方はアーカイブ|会員.*アーカイブ/.test(normalizedDescription)) {
    return !hasFreeOverride;
  }
  return false;
}

function extractContentCards(html, description) {
  const memberMarkers = parseMemberOnlyMarkers(description);
  const contents = [];
  const seenKeys = new Set();
  const linkRe = /<a[^>]+href="\/(videos?|audios?)\/([^"?#/]+)"[^>]*>([\s\S]*?)<\/a>/gi;

  for (const match of html.matchAll(linkRe)) {
    const mediaType = match[1].startsWith('audio') ? 2 : 1;
    const contentCode = match[2];
    const title = stripHtml(match[3]);
    const key = `${match[1]}:${contentCode}`;
    if (!title || !contentCode || seenKeys.has(`video:${contentCode}`)) {
      continue;
    }
    seenKeys.add(`video:${contentCode}`);

    const displayDate = title.match(/\d{4}\u5e74\s*\d{1,2}\u6708\s*\d{1,2}\u65e5(?:\u914d\u4fe1|\u653e\u9001)?/u)?.[0] || null;
    const premium = isPremiumContent(title, description, memberMarkers);
    contents.push({
      id: contentCode,
      contentCode,
      title,
      displayDate,
      deliveryDateText: formatCulucheraDeliveryDateText(displayDate),
      releasedAt: parseCulucheraDate(displayDate)?.toISOString() || null,
      mediaType: 1,
      mediaLabel: 'VIDEO',
      thumbnailUrl,
      free: !premium,
      premium,
      freePart: false,
      downloadable: true,
      detailPath: `/videos/${contentCode}`,      contentKind: inferContentKind(title),
      guests: [],
    });
  }

  if (contents.length) {
    return contents;
  }

  const cardRe = /<div class="sliderRefocus lockup"[^>]+aria-label="([^"]+)"[^>]+id="title-card-[^"]*-([a-f0-9-]{36})"[\s\S]*?<div class="artwork"(?: style="background-image:url\(([^)]+)\)")?/gi;
  for (const match of html.matchAll(cardRe)) {
    const title = stripHtml(match[1]);
    const contentCode = match[2];
    const thumbnailUrl = decodeHtmlEntities(match[3] || '').trim() || null;
    if (!title || !contentCode || seenKeys.has(`video:${contentCode}`)) {
      continue;
    }
    seenKeys.add(`video:${contentCode}`);

    const displayDate = title.match(/\d{4}\u5e74\s*\d{1,2}\u6708\s*\d{1,2}\u65e5(?:\u914d\u4fe1|\u653e\u9001)?/u)?.[0] || null;
    const premium = isPremiumContent(title, description, memberMarkers);
    contents.push({
      id: contentCode,
      contentCode,
      title,
      displayDate,
      deliveryDateText: formatCulucheraDeliveryDateText(displayDate),
      releasedAt: parseCulucheraDate(displayDate)?.toISOString() || null,
      mediaType: 1,
      mediaLabel: 'VIDEO',
      thumbnailUrl,
      free: !premium,
      premium,
      freePart: false,
      downloadable: true,
      detailPath: `/videos/${contentCode}`,      contentKind: inferContentKind(title),
      guests: [],
    });
  }

  if (contents.length) {
    return contents;
  }

  const text = decodeHtmlEntities(html)
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '\n')
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '\n')
    .replace(/<[^>]+>/g, '\n');
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const candidates = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const nextLine = lines[index + 1] || '';
    if (line !== nextLine) {
      continue;
    }
    if (!/(#\d+|\d{4}\u5e74\d{1,2}\u6708\d{1,2}\u65e5|Level\s*\d+|\u4f1a\u54e1\u9650\u5b9a|\u30a2\u30fc\u30ab\u30a4\u30d6|\u30df\u30cb\u756a\u7d44|\u7279\u5225\u52d5\u753b)/u.test(line)) {
      continue;
    }
    candidates.push(line);
    index += 1;
  }

  return [...new Set(candidates)].map((title, index) => {
    const displayDate = title.match(/\d{4}\u5e74\s*\d{1,2}\u6708\s*\d{1,2}\u65e5(?:\u914d\u4fe1|\u653e\u9001)?/u)?.[0] || null;
    const premium = isPremiumContent(title, description, memberMarkers);
    return {
      id: `visible-${index + 1}`,
      contentCode: `visible-${index + 1}`,
      title,
      displayDate,
      deliveryDateText: formatCulucheraDeliveryDateText(displayDate),
      releasedAt: parseCulucheraDate(displayDate)?.toISOString() || null,
      mediaType: 1,
      mediaLabel: 'VIDEO',
      thumbnailUrl: null,
      free: !premium,
      premium,
      freePart: false,
      downloadable: false,
      detailPath: null,
      contentKind: inferContentKind(title),
      guests: [],
    };
  });
}

function inferCadence(contents) {
  const timestamps = contents
    .map((content) => parseCulucheraDate(content.displayDate || content.releasedAt)?.getTime() || 0)
    .filter(Boolean)
    .sort((left, right) => right - left);

  if (timestamps.length < 2) {
    return 'irregular';
  }

  const gaps = [];
  for (let index = 0; index < timestamps.length - 1 && gaps.length < 6; index += 1) {
    gaps.push(Math.round((timestamps[index] - timestamps[index + 1]) / (24 * 60 * 60 * 1000)));
  }

  const averageGap = gaps.reduce((total, value) => total + value, 0) / gaps.length;
  if (averageGap >= 5 && averageGap <= 9) {
    return 'weekly';
  }
  if (averageGap >= 12 && averageGap <= 17) {
    return 'biweekly';
  }
  if (averageGap >= 25 && averageGap <= 35) {
    return 'monthly';
  }
  return 'irregular';
}

function inferSeriesTitle(contentTitle, playlistTitle = '') {
  const normalizedTitle = String(contentTitle || '')
    .normalize('NFKC')
    .replace(/^\u3010[^\u3011]+\u3011\s*/u, '')
    .replace(/\s*[\uFF08(]\d{4}\u5E74\d{1,2}\u6708\d{1,2}\u65E5(?:[^\u0029\uFF09]*)[\u0029\uFF09]\s*$/u, '')
    .replace(/\s*\d{4}\u5E74\d{1,2}\u6708\d{1,2}\u65E5(?:[^ ]*)\s*$/u, '')
    .replace(/\s*[-\u30FC\uFF0D]\s*(?:[#\uFF03]\d+|Level\s*\d+).*$|(?:\s+|^)(?:[#\uFF03]\d+|Level\s*\d+).*$|[\uFF08(].*$/iu, '')
    .trim();

  const anchoredTokens = [
    '\u3057\u304A\u3093\u30C7\u30DE\u30F3\u30C9',
    '\u3053\u3082\u308C\u3070\u306A\u3057',
    'AVIOT\u30E9\u30B8\u30AA',
    'WORLD UBER EATS!',
    'HOOOOPE!\u5897\u520A\u53F7',
    'HOOOOPE!',
    '\u5F37\u304F\u306A\u308B\u30E9\u30B8\u30AA',
    '\u30E9\u30B8\u30AA',
  ];
  const boundaryPattern = /^(?:\s|[-\u30FC\uFF0D#\uFF03(\uFF08\u3010]|$)/u;
  for (const token of anchoredTokens) {
    const tokenIndex = normalizedTitle.indexOf(token);
    if (tokenIndex < 0) {
      continue;
    }
    const candidate = normalizedTitle.slice(0, tokenIndex + token.length).trim();
    const tail = normalizedTitle.slice(tokenIndex + token.length);
    if (!tail || boundaryPattern.test(tail)) {
      return candidate;
    }
  }

  const normalizedPlaylistTitle = String(playlistTitle || '').normalize('NFKC');
  if (normalizedPlaylistTitle.includes('HOOOOPE!')) {
    const hostSeries = [
      ['\u6751\u4E0A\u307E\u306A\u3064', '\u6751\u4E0A\u307E\u306A\u3064\u306EHOOOOPE!'],
      ['\u6C34\u91CE\u6714', '\u6C34\u91CE\u6714\u306EHOOOOPE!'],
      ['\u4F0A\u99D2\u3086\u308A\u3048', '\u4F0A\u99D2\u3086\u308A\u3048\u306EHOOOOPE!'],
      ['\u7F8A\u5BAE\u5983\u90A3', '\u7F8A\u5BAE\u5983\u90A3\u306EHOOOOPE!'],
      ['\u7F8A\u5BAE\u3055\u3093', '\u7F8A\u5BAE\u5983\u90A3\u306EHOOOOPE!'],
    ];
    for (const [needle, seriesTitle] of hostSeries) {
      if (normalizedTitle.includes(needle)) {
        return seriesTitle;
      }
    }
    if (normalizedTitle.includes('HOOOOPE!\u5897\u520A\u53F7')) {
      return 'HOOOOPE!\u5897\u520A\u53F7';
    }
    return 'HOOOOPE!';
  }

  if (normalizedPlaylistTitle.includes('\u3053\u3082\u308C\u3073\u3058\u304B\u3093') && normalizedTitle.includes('\u3053\u3082\u308C\u3073\u3058\u304B\u3093')) {
    return '\u7F8A\u5BAE\u5983\u90A3\u306E\u3053\u3082\u308C\u3073\u3058\u304B\u3093';
  }

  return normalizedTitle
    .replace(/\s+(?:\u30A2\u30D5\u30BF\u30FC\u30C8\u30FC\u30AF|\u53CD\u7701\u4F1A|\u4E00\u7B46\u5165\u9B42!+|\u65B0\u6625\u5897\u520A\u53F7\d*|\u30A4\u30D9\u30F3\u30C8VLOG.*|\u52D5\u7269\u58F0\u30DE\u30CD\u805E\u304D\u5206\u3051\u30C1\u30E3\u30EC\u30F3\u30B8)\s*$/iu, '')
    .trim();
}

function buildDerivedSlug(baseSlug, seriesTitle) {
  const token = sanitizeFilename(seriesTitle, 'series')
    .normalize('NFKC')
    .replace(/\s+/g, '-')
    .toLowerCase();
  return `${baseSlug}-${token}`.slice(0, 180);
}

function sortContentsByFreshness(contents) {
  return [...contents].sort((left, right) => {
    const leftTime = parseCulucheraDate(left.displayDate || left.releasedAt)?.getTime() || 0;
    const rightTime = parseCulucheraDate(right.displayDate || right.releasedAt)?.getTime() || 0;
    if (rightTime !== leftTime) {
      return rightTime - leftTime;
    }
    return String(right.contentCode).localeCompare(String(left.contentCode), 'ja');
  });
}

function buildProgramEntry(summary, pageHtml) {
  const metaTitle = extractMetaContent(pageHtml, 'og:title');
  const metaDescription = extractMetaContent(pageHtml, 'description');
  const metaImage = extractMetaContent(pageHtml, 'og:image');
  const { title: headingTitle, description: headingDescription } = extractHeadingAndDescription(pageHtml);
  const title = headingTitle || metaTitle?.replace(/\s*\|.*$/, '').trim() || summary.title;
  const descriptionCandidates = [headingDescription, metaDescription].filter(Boolean);
  const description = descriptionCandidates.sort((left, right) => String(right).length - String(left).length)[0] || title;
  const contents = sortContentsByFreshness(extractContentCards(pageHtml, description));
  const latestContent = contents[0] || null;
  const performers = inferCulucheraPerformers(title, description);

  return {
    source: 'culuchera',
    id: getCulucheraProgramSlug(summary.playlistId),
    slug: getCulucheraProgramSlug(summary.playlistId),
    playlistId: summary.playlistId,
    title,
    description,
    imageUrl: metaImage || null,
    officialUrl: summary.officialUrl,
    premiumEnabled: contents.some((content) => content.premium),
    bonusEnabled: contents.some((content) => content.contentKind !== 'main' && content.contentKind !== 'archive'),
    isFavorited: false,
    deliveryInterval: latestContent?.displayDate || '',
    deliveryDayOfWeek: [],
    sponsorName: 'カルチェラ',
    performers,
    guests: [],
    currentEpisode: latestContent ? {
      title: latestContent.title,
      deliveryDate: latestContent.displayDate,
      comments: [],
      announcements: [],
      updateImageUrls: [],
    } : null,
    cadence: inferCadence(contents),
    contents,
  };
}

function expandProgramsFromPlaylist(program) {
  if (AGGREGATE_PLAYLIST_TITLES.has(program.title)) {
    return [];
  }

  const seriesGroups = new Map();
  for (const content of program.contents || []) {
    const seriesTitle = inferSeriesTitle(content.title, program.title) || program.title;
    if (!seriesGroups.has(seriesTitle)) {
      seriesGroups.set(seriesTitle, []);
    }
    seriesGroups.get(seriesTitle).push(content);
  }

  if (seriesGroups.size <= 1) {
    return [program];
  }

  return [...seriesGroups.entries()].map(([seriesTitle, contents]) => {
    const sortedContents = sortContentsByFreshness(contents);
    const latestContent = sortedContents[0] || null;
    return {
      ...program,
      id: buildDerivedSlug(program.slug, seriesTitle),
      slug: buildDerivedSlug(program.slug, seriesTitle),
      title: seriesTitle,
      performers: inferCulucheraPerformers(seriesTitle, program.description),
      premiumEnabled: sortedContents.some((content) => content.premium),
      bonusEnabled: sortedContents.some((content) => content.contentKind !== 'main' && content.contentKind !== 'archive'),
      currentEpisode: latestContent ? {
        title: latestContent.title,
        deliveryDate: latestContent.displayDate,
        comments: [],
        announcements: [],
        updateImageUrls: [],
      } : null,
      cadence: inferCadence(sortedContents),
      contents: sortedContents,
    };
  });
}

async function main() {
  await mkdir(outputDir, { recursive: true });
  const existingFiles = await readdir(outputDir);
  for (const name of existingFiles) {
    if (name.toLowerCase().endsWith('.json')) {
      await unlink(path.join(outputDir, name));
    }
  }
  const homeHtml = await fetchHtml(CULUCHERA_ORIGIN);
  const playlists = extractPlaylistSummaries(homeHtml);
  const indexPayload = {
    source: 'culuchera',
    fetchedAt: new Date().toISOString(),
    playlistCount: playlists.length,
    playlists: [],
  };

  let savedProgramCount = 0;
  for (const [index, playlist] of playlists.entries()) {
    const pageHtml = await fetchHtml(playlist.officialUrl);
    const expandedPrograms = expandProgramsFromPlaylist(buildProgramEntry(playlist, pageHtml));

    for (const program of expandedPrograms) {
      const metadataPath = getCulucheraProgramMetadataPath(program.slug, outputDir);
      await writeJsonFileAtomic(metadataPath, program);
      indexPayload.playlists.push({
        slug: program.slug,
        playlistId: program.playlistId,
        title: program.title,
        contentCount: program.contents.length,
        latestDate: program.currentEpisode?.deliveryDate || null,
        premiumEnabled: program.premiumEnabled,
      });
      savedProgramCount += 1;
      console.log(`Saved ${program.slug}: ${program.contents.length} contents`);
    }

    if (delayMs > 0 && index < playlists.length - 1) {
      await delay(delayMs);
    }
  }

  await writeJsonFileAtomic(indexPath, indexPayload);
  console.log(`Saved: ${indexPath}`);
  console.log(`Culuchera playlists: ${playlists.length}`);
  console.log(`Culuchera programs: ${savedProgramCount}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});








