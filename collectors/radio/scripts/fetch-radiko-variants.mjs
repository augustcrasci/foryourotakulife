import path from 'node:path';
import { mkdir, readFile, readdir, unlink } from 'node:fs/promises';

import { writeJsonFileAtomic } from './safe-file-utils.mjs';

const rootDir = path.resolve(import.meta.dirname, '..');
const sourceMapPath = path.join(rootDir, 'config', 'radiko-source-map.json');
const radikoOnlyConfigPath = process.env.OTAKU_CHANNEL_LIST || path.join(rootDir, 'config', 'radiko-only-programs.json');
const variantsOutputPath = path.join(rootDir, 'data', 'radiko_variants.json');
const matchIndexOutputPath = path.join(rootDir, 'data', 'radiko_match_index.json');
const radikoProgramDirPath = path.join(rootDir, 'data', 'radiko', 'programs');
const SEARCH_API_DOMAIN = 'https://api.annex-cf.radiko.jp';
const PROGRAM_DIRS = [
  { source: 'onsen', dirPath: path.join(rootDir, 'data', 'programs') },
  { source: 'qlover', dirPath: path.join(rootDir, 'data', 'qlover', 'programs') },
  { source: 'culuchera', dirPath: path.join(rootDir, 'data', 'culuchera', 'programs') },
  { source: 'youtube', dirPath: path.join(rootDir, 'data', 'youtube', 'programs') },
  { source: 'audee', dirPath: path.join(rootDir, 'data', 'audee', 'programs') },
];

function normalizeText(value) {
  return String(value || '').normalize('NFKC').trim();
}

function normalizeLookupKey(value) {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(/[!\uFF01?\uFF1F\u30FB~\u301C\uFF5E\u300C\u300D\u300E\u300F\u3010\u3011()\uFF08\uFF09:\uFF1A'".,\u3001\u3002]/g, '')
    .trim();
}

function sanitizeSlug(value, fallback = 'radiko-program') {
  return normalizeText(value)
    .toLowerCase()
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/[\s\u3000]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 180) || fallback;
}

function normalizePeople(items) {
  return (Array.isArray(items) ? items : [])
    .map((item, index) => {
      const name = typeof item === 'string'
        ? normalizeText(item)
        : normalizeText(item?.name || '');
      if (!name) {
        return null;
      }
      const id = typeof item === 'string'
        ? `radiko-person-${index + 1}`
        : normalizeText(item?.id || `${name}-${index + 1}`);
      return { id, name };
    })
    .filter(Boolean);
}

function extractComparableProgramTitle(entry) {
  const source = entry?.source || 'onsen';
  let title = normalizeText(entry?.title || '');
  if (!title) {
    return '';
  }

  if (source === 'youtube') {
    title = title
      .replace(/\s*[\uFF08(]\d{4}\u5E74\d{1,2}\u6708\d{1,2}\u65E5.*?[\u0029\uFF09]\s*$/u, '')
      .replace(/\s+\d{4}\u5E74\d{1,2}\u6708\d{1,2}\u65E5.*$/u, '')
      .trim();
  }

  return title
    .replace(/\s*[\uFF08(]\u30B2\u30B9\u30C8[:\uFF1A]?.*?[\u0029\uFF09]\s*$/u, '')
    .replace(/\s+(?:[#\uFF03]\d+|Level\s*\d+).*$/iu, '')
    .trim();
}

function formatYmdCompact(value) {
  const text = String(value || '').trim();
  if (!text) {
    return '';
  }
  if (/^\d{8}$/.test(text)) {
    return `${text.slice(0, 4)}.${Number(text.slice(4, 6))}.${Number(text.slice(6, 8))}`;
  }
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${Number(match[1])}.${Number(match[2])}.${Number(match[3])}`;
  }
  return text;
}

function toRadikoTimestamp(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2}):(\d{2})$/);
  if (!match) {
    return '';
  }
  return `${match[1]}${match[2]}${match[3]}${match[4]}${match[5]}${match[6]}`;
}

function buildRadikoTimefreeUrl(result) {
  const stationId = String(result?.station_id || '').trim();
  const startTime = toRadikoTimestamp(result?.start_time || '');
  if (!stationId || !startTime) {
    return '';
  }
  return `https://radiko.jp/#!/ts/${encodeURIComponent(stationId)}/${startTime}`;
}

function buildSearchUrl(query, config) {
  const url = new URL('/v1/programs/legacy/perl/program/search', SEARCH_API_DOMAIN);
  url.searchParams.set('key', query);
  url.searchParams.set('filter', 'past');
  url.searchParams.set('start_day', config.startDay);
  url.searchParams.set('end_day', '');
  url.searchParams.set('area_id', config.areaId);
  url.searchParams.set('region_id', config.regionId);
  url.searchParams.set('cur_area_id', config.areaId);
  url.searchParams.set('uid', `radio-calendar-${Date.now()}`);
  url.searchParams.set('row_limit', String(config.rowLimit));
  url.searchParams.set('app_id', 'pc');
  url.searchParams.set('action_id', '0');
  return url;
}

async function fetchSearchResults(query, config) {
  const url = buildSearchUrl(query, config);
  const response = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0',
      Accept: 'application/json, text/plain, */*',
    },
  });
  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(`Radiko search failed: ${response.status}${bodyText ? ` ${bodyText.slice(0, 160)}` : ''}`);
  }
  return response.json();
}

async function readJsonIfExists(filePath) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function loadRadikoOnlyItems(rawConfig) {
  return (Array.isArray(rawConfig?.items) ? rawConfig.items : [])
    .map((item, index) => {
      const title = normalizeText(item?.title || item?.matchTitle || '');
      if (!title) {
        return null;
      }

      return {
        slug: sanitizeSlug(
          normalizeText(item?.slug || '') || `radiko-${title}`,
          `radiko-program-${index + 1}`,
        ),
        matchTitle: title,
        aliases: (Array.isArray(item?.aliases) ? item.aliases : [])
          .map((alias) => normalizeText(alias))
          .filter(Boolean),
        query: normalizeText(item?.query || title),
        description: normalizeText(item?.description || 'Radiko 전용으로 수동 등록한 라디오입니다.'),
        officialUrl: normalizeText(item?.officialUrl || item?.programUrl || ''),
        imageUrl: normalizeText(item?.imageUrl || ''),
        performers: normalizePeople(item?.performers),
        preferredStationId: normalizeText(item?.preferredStationId || '').toUpperCase(),
      };
    })
    .filter(Boolean);
}

async function loadProgramEntries() {
  const entries = [];
  for (const { source, dirPath } of PROGRAM_DIRS) {
    let fileNames = [];
    try {
      fileNames = (await readdir(dirPath)).filter((fileName) => fileName.endsWith('.json'));
    } catch {
      continue;
    }

    for (const fileName of fileNames) {
      const payload = await readJsonIfExists(path.join(dirPath, fileName));
      if (!payload || typeof payload !== 'object') {
        continue;
      }
      entries.push({
        ...payload,
        source,
      });
    }
  }
  return entries;
}

function createConfigFromSourceMap(rawConfig) {
  const defaults = rawConfig?.defaults || {};
  const startDayOffset = Number(defaults.startDayOffset || 30);
  const startDay = new Date(Date.now() - (startDayOffset * 24 * 60 * 60 * 1000))
    .toISOString()
    .slice(0, 10);
  return {
    defaults: {
      areaId: String(defaults.areaId || 'JP13'),
      regionId: String(defaults.regionId || 'all'),
      rowLimit: Number(defaults.rowLimit || 8),
      startDay,
    },
    items: rawConfig?.items || [],
  };
}

function collectDatasetPrograms(entries, sourceMapItems, radikoOnlyItems) {
  const manualByKey = new Map();
  for (const item of sourceMapItems) {
    const key = normalizeLookupKey(item.matchTitle || '');
    if (key) {
      manualByKey.set(key, item);
    }
  }

  const programMap = new Map();
  for (const entry of entries) {
    const comparableTitle = extractComparableProgramTitle(entry);
    const comparableKey = normalizeLookupKey(comparableTitle);
    if (!comparableKey) {
      continue;
    }
    if (!programMap.has(comparableKey)) {
      const manual = manualByKey.get(comparableKey) || null;
      programMap.set(comparableKey, {
        matchTitle: manual?.matchTitle || comparableTitle || normalizeText(entry.title),
        aliases: new Set(),
        sources: new Set(),
        query: manual?.query || comparableTitle || normalizeText(entry.title),
        programUrl: manual?.programUrl || '',
        areaId: manual?.areaId || '',
        regionId: manual?.regionId || '',
        rowLimit: manual?.rowLimit || '',
        startDay: manual?.startDay || '',
      });
    }
    const bucket = programMap.get(comparableKey);
    bucket.aliases.add(normalizeText(entry.title));
    bucket.aliases.add(comparableTitle);
    bucket.sources.add(entry.source || 'onsen');
  }

  for (const item of sourceMapItems) {
    const key = normalizeLookupKey(item.matchTitle || '');
    if (!key) {
      continue;
    }
    if (!programMap.has(key)) {
      programMap.set(key, {
        matchTitle: item.matchTitle,
        aliases: new Set(item.aliases || []),
        sources: new Set(),
        query: item.query || item.matchTitle,
        programUrl: item.programUrl || '',
        areaId: item.areaId || '',
        regionId: item.regionId || '',
        rowLimit: item.rowLimit || '',
        startDay: item.startDay || '',
      });
    }
  }

  for (const item of radikoOnlyItems) {
    const key = normalizeLookupKey(item.matchTitle || '');
    if (!key) {
      continue;
    }

    if (!programMap.has(key)) {
      programMap.set(key, {
        matchTitle: item.matchTitle,
        aliases: new Set(item.aliases || []),
        sources: new Set(['radiko']),
        query: item.query || item.matchTitle,
        programUrl: item.officialUrl || '',
        areaId: '',
        regionId: '',
        rowLimit: '',
        startDay: '',
        radikoOnly: true,
        slug: item.slug,
        description: item.description,
        imageUrl: item.imageUrl,
        officialUrl: item.officialUrl,
        performers: item.performers || [],
        preferredStationId: item.preferredStationId || '',
      });
      continue;
    }

    const bucket = programMap.get(key);
    bucket.aliases = new Set([...(bucket.aliases || []), ...(item.aliases || [])]);
    bucket.query = bucket.query || item.query || item.matchTitle;
    bucket.programUrl = bucket.programUrl || item.officialUrl || '';
    bucket.radikoOnly = bucket.sources.size === 0;
    bucket.slug = bucket.slug || item.slug;
    bucket.description = bucket.description || item.description;
    bucket.imageUrl = bucket.imageUrl || item.imageUrl;
    bucket.officialUrl = bucket.officialUrl || item.officialUrl;
    bucket.performers = bucket.performers?.length ? bucket.performers : (item.performers || []);
    bucket.preferredStationId = bucket.preferredStationId || item.preferredStationId || '';
    bucket.sources.add('radiko');
  }

  return [...programMap.entries()].map(([comparableKey, bucket]) => ({
    comparableKey,
    matchTitle: bucket.matchTitle,
    aliases: [...bucket.aliases].filter(Boolean),
    sources: [...bucket.sources].filter(Boolean),
    query: bucket.query,
    programUrl: bucket.programUrl,
    areaId: bucket.areaId,
    regionId: bucket.regionId,
    rowLimit: bucket.rowLimit,
    startDay: bucket.startDay,
    radikoOnly: Boolean(bucket.radikoOnly),
    slug: bucket.slug || sanitizeSlug(`radiko-${bucket.matchTitle}`),
    description: bucket.description || '',
    imageUrl: bucket.imageUrl || '',
    officialUrl: bucket.officialUrl || bucket.programUrl || '',
    performers: bucket.performers || [],
    preferredStationId: bucket.preferredStationId || '',
  }));
}

function computeMatchConfidence(program, results) {
  const normalizedTarget = normalizeLookupKey(program.matchTitle);
  for (const result of results) {
    if (program.programUrl && result.program_url === program.programUrl) {
      return 'high';
    }
    if (normalizeLookupKey(result.title) === normalizedTarget) {
      return 'high';
    }
  }
  for (const result of results) {
    if (normalizeLookupKey(result.title).includes(normalizedTarget) || normalizedTarget.includes(normalizeLookupKey(result.title))) {
      return 'medium';
    }
  }
  return results.length ? 'low' : 'none';
}

function sanitizeSearchQuery(value) {
  return normalizeText(value)
    .replace(/\s+/g, ' ')
    .replace(/[「」『』【】<>]/g, ' ')
    .trim()
    .slice(0, 120);
}

function createRecentResultSummary(result) {
  return {
    title: normalizeText(result?.title || ''),
    performer: normalizeText(result?.performer || ''),
    stationId: String(result?.station_id || '').trim(),
    stationName: String(result?.station_name || result?.station_id || '').trim(),
    date: formatYmdCompact(result?.program_date || ''),
    startTime: String(result?.start_time || '').trim(),
    endTime: String(result?.end_time || '').trim(),
    timefreeUrl: buildRadikoTimefreeUrl(result),
    programUrl: String(result?.program_url || '').trim(),
  };
}

function applyPreferredStation(program, results) {
  const preferredStationId = normalizeText(program?.preferredStationId || '').toUpperCase();
  if (!preferredStationId) {
    return results;
  }
  const filtered = results.filter((result) => String(result?.station_id || '').trim().toUpperCase() === preferredStationId);
  return filtered.length ? filtered : results;
}

function createVariantRecord(program, results, meta, config) {
  const preferredResults = applyPreferredStation(program, results);
  const recentResults = preferredResults.slice(0, 5).map(createRecentResultSummary);
  const latest = recentResults[0] || null;
  const noteParts = [];
  if (latest) {
    noteParts.push(`최근 방송 ${latest.date || '-'}`);
    noteParts.push(`방송국 ${latest.stationId || '-'}`);
  }
  noteParts.push(`검색 ${meta?.result_count || results.length || 0}건`);

  return {
    matchTitle: program.matchTitle,
    comparableKey: program.comparableKey,
    aliases: program.aliases,
    sources: program.sources,
    slug: program.slug || '',
    radikoOnly: Boolean(program.radikoOnly),
    description: program.description || '',
    officialUrl: program.officialUrl || program.programUrl || latest?.programUrl || '',
    imageUrl: program.imageUrl || '',
    performers: program.performers || [],
    preferredStationId: program.preferredStationId || '',
    variants: [
      {
        source: 'radiko',
        sourceLabel: 'Radiko',
        title: program.matchTitle,
        url: latest?.timefreeUrl || buildSearchUrl(program.query, config).toString(),
        note: noteParts.join(' · '),
        recentResults,
      },
    ],
  };
}

function buildRadikoContentKeyFromRecent(recentResult) {
  const stationId = String(recentResult?.stationId || '').trim();
  const startAt = String(recentResult?.startTime || '').replace(/[^\d]/g, '').slice(0, 14);
  const endAt = String(recentResult?.endTime || '').replace(/[^\d]/g, '').slice(0, 14);
  if (!stationId || !startAt || !endAt) {
    return '';
  }
  return `${stationId}_${startAt}_${endAt}`;
}

function parseRadikoDate(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/);
  if (!match) {
    return null;
  }
  return new Date(`${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}+09:00`);
}

function classifyRadikoAvailability(recentResult) {
  const startDate = parseRadikoDate(recentResult?.startTime);
  if (!startDate) {
    return {
      premium: false,
      free: true,
      downloadable: Boolean(recentResult?.timefreeUrl),
      archiveRestricted: false,
      availabilityLabel: 'free',
    };
  }

  const ageMs = Date.now() - startDate.getTime();
  const withinBasicTimefree = ageMs <= 7 * 24 * 60 * 60 * 1000;
  if (withinBasicTimefree) {
    return {
      premium: false,
      free: true,
      downloadable: Boolean(recentResult?.timefreeUrl),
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

function mapRecentResultToContent(recentResult) {
  const contentKey = buildRadikoContentKeyFromRecent(recentResult);
  const availability = classifyRadikoAvailability(recentResult);
  return {
    id: contentKey,
    contentCode: contentKey,
    title: recentResult.title || '',
    latest: false,
    premium: availability.premium,
    free: availability.free,
    freePart: false,
    deliveryDateText: recentResult.date || '',
    displayDate: recentResult.startTime || '',
    uploadDate: recentResult.startTime || '',
    startTime: recentResult.startTime || '',
    endTime: recentResult.endTime || '',
    stationId: recentResult.stationId || '',
    stationName: recentResult.stationName || '',
    performer: recentResult.performer || '',
    timefreeUrl: recentResult.timefreeUrl || '',
    programUrl: recentResult.programUrl || '',
    mediaType: 2,
    downloadable: availability.downloadable,
    archiveRestricted: availability.archiveRestricted,
    availabilityLabel: availability.availabilityLabel,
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
  };
}

async function writeRadikoOnlyProgramFiles(programs, resultMap) {
  await mkdir(radikoProgramDirPath, { recursive: true });
  const activeFileNames = new Set();

  for (const program of programs) {
    const matched = resultMap.get(program.comparableKey) || { recentResults: [] };
    const contents = (matched.recentResults || []).map(mapRecentResultToContent);
    const latest = contents[0] || null;
    const payload = {
      source: 'radiko',
      id: program.slug,
      programId: program.slug,
      slug: program.slug,
      title: program.matchTitle,
      description: program.description || 'Radiko 전용으로 수동 등록한 라디오입니다.',
      imageUrl: program.imageUrl || null,
      officialUrl: program.officialUrl || latest?.programUrl || latest?.timefreeUrl || '',
      twitterUrl: null,
      sponsorName: latest?.stationName || 'Radiko',
      premiumEnabled: false,
      bonusEnabled: false,
      isFavorited: false,
      performers: program.performers || [],
      guests: [],
      radikoOnly: true,
      currentEpisode: latest ? {
        title: latest.title,
        deliveryDate: latest.displayDate,
        comments: [],
        announcements: [],
        updateImageUrls: [],
      } : null,
      latestContent: latest ? {
        id: latest.id,
        contentCode: latest.contentCode,
        title: latest.title,
        premium: latest.premium,
        free: latest.free,
        deliveryDateText: latest.deliveryDateText,
        displayDate: latest.displayDate,
        uploadDate: latest.uploadDate,
        streamingUrl: latest.timefreeUrl || null,
        downloaded: false,
      } : null,
      contents,
      updatedAt: new Date().toISOString(),
    };
    const fileName = `${program.slug}.json`;
    activeFileNames.add(fileName);
    await writeJsonFileAtomic(
      path.join(radikoProgramDirPath, fileName),
      payload,
    );
  }

  const existingFiles = (await readdir(radikoProgramDirPath)).filter((fileName) => fileName.endsWith('.json'));
  for (const fileName of existingFiles) {
    if (!activeFileNames.has(fileName)) {
      await unlink(path.join(radikoProgramDirPath, fileName)).catch(() => {});
    }
  }
}

async function main() {
  const rawConfig = await readJsonIfExists(sourceMapPath);
  const rawRadikoOnlyConfig = process.env.OTAKU_CHANNEL_LIST
    ? JSON.parse(await readFile(radikoOnlyConfigPath,'utf8'))
    : await readJsonIfExists(radikoOnlyConfigPath);
  const config = createConfigFromSourceMap(rawConfig);
  const radikoOnlyItems = loadRadikoOnlyItems(rawRadikoOnlyConfig);
  const programEntries = await loadProgramEntries();
  const programs = collectDatasetPrograms(programEntries, config.items, radikoOnlyItems);

  const matchedItems = [];
  const matchIndexItems = [];
  const searchResultMap = new Map();

  for (const program of programs) {
    const safeQuery = sanitizeSearchQuery(program.query);
    if (!safeQuery) {
      matchIndexItems.push({
        comparableKey: program.comparableKey,
        matchTitle: program.matchTitle,
        aliases: program.aliases,
        query: program.query,
        sources: program.sources,
        matched: false,
        confidence: 'none',
        resultCount: 0,
        error: 'empty query',
        recentResults: [],
      });
      continue;
    }
    const queryConfig = {
      areaId: String(program.areaId || config.defaults.areaId),
      regionId: String(program.regionId || config.defaults.regionId),
      rowLimit: Number(program.rowLimit || config.defaults.rowLimit),
      startDay: String(program.startDay || config.defaults.startDay),
    };
    try {
      const payload = await fetchSearchResults(safeQuery, queryConfig);
      const results = payload?.data || [];
      const preferredResults = applyPreferredStation(program, results);
      const confidence = computeMatchConfidence(program, results);

      matchIndexItems.push({
        comparableKey: program.comparableKey,
        matchTitle: program.matchTitle,
        aliases: program.aliases,
        query: safeQuery,
        sources: program.sources,
        matched: results.length > 0,
        confidence,
        resultCount: payload?.meta?.result_count || results.length || 0,
        areaId: queryConfig.areaId,
        regionId: queryConfig.regionId,
        recentResults: preferredResults.slice(0, 5).map(createRecentResultSummary),
      });
      searchResultMap.set(program.comparableKey, {
        recentResults: preferredResults.slice(0, 5).map(createRecentResultSummary),
      });

      if (results.length) {
        matchedItems.push(createVariantRecord({
          ...program,
          query: safeQuery,
        }, results, payload?.meta || {}, queryConfig));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      matchIndexItems.push({
        comparableKey: program.comparableKey,
        matchTitle: program.matchTitle,
        aliases: program.aliases,
        query: safeQuery,
        sources: program.sources,
        matched: false,
        confidence: 'error',
        resultCount: 0,
        areaId: queryConfig.areaId,
        regionId: queryConfig.regionId,
        error: message,
        recentResults: [],
      });
      searchResultMap.set(program.comparableKey, {
        recentResults: [],
      });
      console.warn(`Radiko match skipped: ${program.matchTitle} -> ${message}`);
    }
  }

  await mkdir(path.dirname(variantsOutputPath), { recursive: true });
  await writeJsonFileAtomic(variantsOutputPath, {
    version: 1,
    generatedAt: new Date().toISOString(),
    items: matchedItems,
  });

  await writeJsonFileAtomic(matchIndexOutputPath, {
    version: 1,
    generatedAt: new Date().toISOString(),
    programCount: programs.length,
    matchedCount: matchIndexItems.filter((item) => item.matched).length,
    items: matchIndexItems,
  });

  await writeRadikoOnlyProgramFiles(
    programs.filter((program) => program.radikoOnly),
    searchResultMap,
  );

  console.log(`Radiko programs scanned: ${programs.length}`);
  console.log(`Radiko matches found: ${matchedItems.length}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
