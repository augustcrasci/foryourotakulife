import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { fetchYoutubeEntriesByUrls, formatYoutubeDisplayDate } from './youtube-utils.mjs';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';
import { loadYoutubeDetailCache, fetchYoutubeDetailsCached } from './youtube-detail-cache.mjs';

const inputDir = process.argv[2] || path.join(process.cwd(), 'data', 'youtube', 'programs');
const channelFilter = new Set(
  String(process.argv[3] || process.env.YOUTUBE_CHANNEL_FILTER || '')
    .split(/[\s,]+/)
    .map((item) => item.trim())
    .filter(Boolean),
);

function normalizeUploadDate(item) {
  return item?.upload_date || item?.release_date || null;
}

function buildDisplayDate(uploadDate) {
  if (!uploadDate || !/^\d{8}$/.test(String(uploadDate))) {
    return null;
  }
  return `${uploadDate.slice(0, 4)}-${uploadDate.slice(4, 6)}-${uploadDate.slice(6, 8)} 00:00:00`;
}

function chunkArray(items, size) {
  const chunks = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

function extractEpisodeNumber(content) {
  const text = String(content?.title || '');
  const match = text.match(/#(\d+)/);
  return match ? Number(match[1]) : null;
}

function applyUploadDate(content, uploadDate) {
  content.uploadDate = uploadDate;
  content.deliveryDateText = formatYoutubeDisplayDate(uploadDate);
  content.displayDate = buildDisplayDate(uploadDate);
}

function buildProgramLookup(entries) {
  const byChannelAndTitle = new Map();
  for (const entry of entries) {
    const program = entry.program;
    const channelSlug = program?.channelSlug || '';
    const title = program?.title || '';
    if (!channelSlug || !title) {
      continue;
    }
    byChannelAndTitle.set(`${channelSlug}::${title}`, program);
  }
  return byChannelAndTitle;
}

async function main() {
  const fileNames = (await readdir(inputDir))
    .filter((name) => name.toLowerCase().endsWith('.json'))
    .sort();

  const entries = [];
  for (const fileName of fileNames) {
    const filePath = path.join(inputDir, fileName);
    try {
      const program = JSON.parse(await readFile(filePath, 'utf8'));
      if (program?.source === 'youtube') {
        entries.push({ fileName, filePath, program });
      }
    } catch {
      continue;
    }
  }

  const lookup = buildProgramLookup(entries);
  const detailCache = await loadYoutubeDetailCache();
  const budget = { remaining: 40 };
  let scannedPrograms = 0;
  let changedPrograms = 0;
  let missingBeforeTotal = 0;
  let filledTotal = 0;
  let siblingFallbackTotal = 0;

  for (const entry of entries) {
    const { fileName, filePath, program } = entry;
    if (channelFilter.size && !channelFilter.has(program.channelSlug) && !channelFilter.has(program.slug)) {
      continue;
    }

    scannedPrograms += 1;
    const contents = Array.isArray(program.contents) ? program.contents : [];
    const missingItems = contents.filter((content) => !content.uploadDate && content.detailPath);
    if (!missingItems.length) {
      continue;
    }

    missingBeforeTotal += missingItems.length;
    console.log(`Backfilling YouTube dates: ${program.title} (${missingItems.length} missing)`);

    const detailsById = new Map();
    for (const itemChunk of chunkArray(missingItems, 25)) {
      const detailItems = await fetchYoutubeDetailsCached(itemChunk.map((item) => ({
        id: item.id || item.contentCode, webpage_url: item.detailPath,
      })), detailCache, { fetchDetails: fetchYoutubeEntriesByUrls, budget, onProgress: console.log });
      for (const detailItem of detailItems) {
        detailsById.set(detailItem.id, detailItem);
      }
    }

    let changed = false;
    let filledForProgram = 0;
    let siblingFilledForProgram = 0;

    for (const content of contents) {
      if (content.uploadDate) {
        continue;
      }
      const detail = detailsById.get(content.id || content.contentCode);
      const uploadDate = normalizeUploadDate(detail);
      if (!uploadDate) {
        continue;
      }
      applyUploadDate(content, uploadDate);
      filledForProgram += 1;
      changed = true;
    }

    if (program.title?.endsWith('アフタートーク')) {
      const baseTitle = program.title.replace(/\s*アフタートーク$/u, '').trim();
      const siblingProgram = lookup.get(`${program.channelSlug}::${baseTitle}`);
      if (siblingProgram) {
        for (const content of contents) {
          if (content.uploadDate) {
            continue;
          }
          const episodeNumber = extractEpisodeNumber(content);
          if (episodeNumber == null) {
            continue;
          }
          const siblingContent = (siblingProgram.contents || []).find((candidate) => extractEpisodeNumber(candidate) === episodeNumber && candidate.uploadDate);
          if (!siblingContent?.uploadDate) {
            continue;
          }
          applyUploadDate(content, siblingContent.uploadDate);
          siblingFilledForProgram += 1;
          changed = true;
        }
      }
    }

    if (changed) {
      program.contents = contents.sort((left, right) => String(right.uploadDate || '').localeCompare(String(left.uploadDate || ''), 'ja'));
      const latestContent = program.contents[0] || null;
      if (latestContent) {
        program.currentEpisode = {
          ...(program.currentEpisode || {}),
          title: latestContent.title || null,
          deliveryDate: latestContent.displayDate || null,
        };
      }
      await writeJsonFileAtomic(filePath, program);
      changedPrograms += 1;
      filledTotal += filledForProgram;
      siblingFallbackTotal += siblingFilledForProgram;
      console.log(`Filled ${filledForProgram} direct dates + ${siblingFilledForProgram} sibling dates in ${fileName}`);
    }
  }

  console.log(`YouTube programs scanned: ${scannedPrograms}`);
  console.log(`YouTube programs updated: ${changedPrograms}`);
  console.log(`YouTube missing dates before: ${missingBeforeTotal}`);
  console.log(`YouTube dates filled directly: ${filledTotal}`);
  console.log(`YouTube dates filled from sibling episodes: ${siblingFallbackTotal}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
