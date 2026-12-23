import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { mapLimit } from './async-utils.mjs';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

const FIELDS = ['id', 'title', 'description', 'thumbnail', 'thumbnails', 'webpage_url',
  'availability', 'upload_date', 'release_date', 'timestamp', 'release_timestamp', 'duration', 'live_status'];
const hasDate = (entry) => Boolean(entry?.upload_date || entry?.release_date || entry?.timestamp || entry?.release_timestamp);
const trimEntry = (entry) => Object.fromEntries(FIELDS.filter((field) => entry[field] !== undefined)
  .map((field) => [field, entry[field]]));

export async function loadYoutubeDetailCache({ cachePath, outputDir, files = [] } = {}) {
  const filePath = cachePath || path.join(process.cwd(), 'data/private/youtube-detail-cache.json');
  let cache = { version: 1, entries: {} };
  try {
    const value = JSON.parse(await readFile(filePath, 'utf8'));
    if (value.version === 1 && value.entries && typeof value.entries === 'object') cache = value;
  } catch { /* Bootstrap from already collected program metadata. */ }
  if (outputDir) {
    await mapLimit(files, 8, async (name) => {
      try {
        const file = path.join(outputDir, name);
        const [text, info] = await Promise.all([readFile(file, 'utf8'), stat(file)]);
        const program = JSON.parse(text);
        for (const content of program.contents || []) {
          if (!content.id || cache.entries[content.id]?.entry || content.sourceOrigin === 'fanbox'
            || !content.uploadDate || !content.description) continue;
          cache.entries[content.id] = {
            fetchedAt: info.mtimeMs,
            entry: {
              id: content.id, title: content.title, description: content.description,
              upload_date: content.uploadDate, duration: content.durationSeconds,
              thumbnail: content.thumbnailUrl, webpage_url: content.webpageUrl || content.detailPath,
              availability: content.premium ? 'subscriber_only' : 'public',
            },
          };
        }
      } catch { /* A broken program file must not invalidate other cached details. */ }
    });
  }
  return { ...cache, filePath };
}

export function needsYoutubeDetail(item, record, {
  now = Date.now(), recent = false, maxAgeMs = 90 * 86400000, force = false,
} = {}) {
  if (force) return true;
  if (record?.retryAfter > now) return false;
  if (!record?.entry || !record.fetchedAt) return true;
  const previous = record.entry;
  if (!hasDate(previous)) return true;
  if (item.title && previous.title && item.title !== previous.title) return true;
  if (item.availability && previous.availability && item.availability !== previous.availability) return true;
  const age = Math.max(0, now - record.fetchedAt);
  const live = item.live_status || previous.live_status;
  if (['is_live', 'is_upcoming', 'post_live'].includes(live) && age >= 5 * 60000) return true;
  if (recent && age >= 6 * 3600000) return true;
  return age >= maxAgeMs;
}

export async function fetchYoutubeDetailsCached(items, cache, {
  fetchDetails, recentIds = new Set(), now = Date.now(),
  force = /^(1|true)$/i.test(process.env.YOUTUBE_FORCE_DETAIL_REFRESH || ''),
  budget = { remaining: Infinity },
  onProgress = () => {},
} = {}) {
  const unique = [...new Map(items.filter((item) => item?.id).map((item) => [item.id, item])).values()];
  const pending = unique.filter((item) => needsYoutubeDetail(item, cache.entries[item.id], {
    now, recent: recentIds.has(item.id), force,
  })).sort((a,b) => Number(recentIds.has(b.id)) - Number(recentIds.has(a.id)));
  const targets = pending.slice(0, Math.max(0, budget.remaining));
  budget.remaining -= targets.length;
  onProgress('YouTube 상세 조회 ' + targets.length + '개 / 캐시 재사용 ' + (unique.length - pending.length) + '개 / 다음 갱신으로 이월 ' + (pending.length - targets.length) + '개');
  for (let index = 0; index < targets.length; index += 25) {
    const batch = targets.slice(index, index + 25);
    let fetched = [];
    try {
      fetched = await fetchDetails(batch.map((item) => item.webpage_url || 'https://www.youtube.com/watch?v=' + item.id));
    } catch {
      onProgress('YouTube 일부 상세 조회 실패: 기존 정보 유지, 잠시 후 재시도');
    }
    const byId = new Map(fetched.filter((entry) => entry?.id).map((entry) => [entry.id, entry]));
    for (const item of batch) {
      const detail = byId.get(item.id);
      if (detail) {
        cache.entries[item.id] = {
          entry: trimEntry(detail), fetchedAt: now,
          ...(!hasDate(detail) ? { retryAfter: now + 15 * 60000 } : {}),
        };
      } else {
        cache.entries[item.id] = { ...cache.entries[item.id], retryAfter: now + 15 * 60000 };
      }
    }
    // Checkpoint successful batches so interrupted crawls can resume cheaply.
    await writeJsonFileAtomic(cache.filePath, { version: 1, entries: cache.entries });
  }
  if (!targets.length) {
    await writeJsonFileAtomic(cache.filePath, { version: 1, entries: cache.entries });
  }
  return unique.map((item) => cache.entries[item.id]?.entry).filter(Boolean);
}
