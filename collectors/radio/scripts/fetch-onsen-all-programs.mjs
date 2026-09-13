import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { fetchOnsenProgramDetail, saveProgramMetadata } from './onsen-program-detail.mjs';
import { fetchNuxtState, getOnsenCookie, loadLocalEnv } from './onsen-utils.mjs';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';
import { mapLimit } from './async-utils.mjs';

loadLocalEnv();

const limitArg = process.argv[2] ? Number(process.argv[2]) : null;
const outputDir = process.argv[3] || path.join(process.cwd(), 'data', 'programs');
const indexPath = process.argv[4] || path.join(process.cwd(), 'data', 'onsen_program_index.json');
const configuredDelay = Number(process.env.ONSEN_FETCH_DELAY_MS || 250);
const delayMs = Number.isFinite(configuredDelay) ? Math.max(0, configuredDelay) : 250;
const concurrency = Math.max(1, Math.min(6, Math.floor(Number(process.env.ONSEN_FETCH_CONCURRENCY) || 3)));

if (limitArg !== null && (!Number.isFinite(limitArg) || limitArg <= 0)) {
  console.error('Usage: node .\\scripts\\fetch-onsen-all-programs.mjs [limit] [output-dir] [index-path]');
  process.exit(1);
}

function normalizeIndexEntry(item, favoriteSlugSet) {
  const slug = item.directory_name;
  return {
    id: item.id,
    slug,
    title: item.title || null,
    deliveryInterval: item.delivery_interval || null,
    deliveryDayOfWeek: item.delivery_day_of_week || [],
    premium: Boolean(item.premium),
    updated: item.updated || null,
    isNew: Boolean(item.new),
    isFavorited: favoriteSlugSet.has(slug),
    contentCount: Array.isArray(item.contents) ? item.contents.length : 0,
  };
}

function buildProgramIndex(programsState) {
  const allItems = Array.isArray(programsState?.all) ? programsState.all : [];
  const favoritedItems = Array.isArray(programsState?.favorited) ? programsState.favorited : [];
  const favoriteSlugSet = new Set(
    favoritedItems.map((item) => item?.directory_name).filter(Boolean),
  );

  const seen = new Set();
  const programs = [];
  for (const item of allItems) {
    const slug = item?.directory_name;
    if (!slug || seen.has(slug)) {
      continue;
    }
    seen.add(slug);
    programs.push(normalizeIndexEntry(item, favoriteSlugSet));
  }

  return {
    programs,
    favoriteSlugs: [...favoriteSlugSet].sort(),
  };
}

async function saveProgramIndex(programs, favoriteSlugs) {
  const fetchedAt = new Date().toISOString();
  const payload = {
    sourceUrl: 'https://www.onsen.ag/',
    fetchedAt,
    programCount: programs.length,
    favoritedCount: 0,
    favoriteSlugs: [],
    programs: programs.map((program) => ({
      ...program,
      isFavorited: false,
    })),
  };

  await mkdir(path.dirname(indexPath), { recursive: true });
  await writeJsonFileAtomic(indexPath, payload);

  if (getOnsenCookie()) {
    const privateIndexPath = path.join(process.cwd(), 'data', 'private', 'onsen_program_index.json');
    const privatePayload = {
      sourceUrl: 'https://www.onsen.ag/',
      fetchedAt,
      favoritedCount: favoriteSlugs.length,
      favoriteSlugs,
    };
    await mkdir(path.dirname(privateIndexPath), { recursive: true });
    await writeJsonFileAtomic(privateIndexPath, privatePayload);
  }

  return payload;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  console.log('Fetching Onsen program index...');
  const state = await fetchNuxtState('https://www.onsen.ag/');
  const { programs: allPrograms, favoriteSlugs } = buildProgramIndex(state.programs?.programs || {});
  const targets = limitArg === null ? allPrograms : allPrograms.slice(0, limitArg);

  await saveProgramIndex(allPrograms, favoriteSlugs);

  console.log(`Index saved: ${indexPath}`);
  console.log(`Total programs on Onsen: ${allPrograms.length}`);
  console.log(`Favorited programs: ${favoriteSlugs.length}`);
  console.log(`Fetching detail pages: ${targets.length} (concurrency=${concurrency})`);
  const startedAt = performance.now();

  let successCount = 0;
  let failCount = 0;

  await mapLimit(targets, concurrency, async (target, index) => {
    const prefix = `[${index + 1}/${targets.length}] ${target.slug}`;

    try {
      const program = await fetchOnsenProgramDetail(target.slug, undefined, {
        isFavorited: target.isFavorited,
      });
      const outputPath = await saveProgramMetadata(program, outputDir);
      successCount += 1;
      console.log(`${prefix} OK ${program.title || '-'}${program.isFavorited ? ' ★' : ''} -> ${outputPath}`);
    } catch (error) {
      failCount += 1;
      console.error(`${prefix} FAIL ${error instanceof Error ? error.message : String(error)}`);
    }

    if (delayMs > 0 && index + 1 < targets.length) {
      await sleep(delayMs);
    }
  });

  console.log(`Done. success=${successCount} fail=${failCount} elapsed=${((performance.now() - startedAt) / 1000).toFixed(1)}s`);

  if (successCount === 0) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

