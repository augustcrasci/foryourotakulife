import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

import {
  fetchNuxtState,
  getOnsenCookie,
  getProgramMetadataPath,
  getProgramPrivateMetadataPath,
} from './onsen-utils.mjs';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

export function normalizePeople(items) {
  return (items || []).map((person) => ({
    id: person.id,
    name: person.name,
  }));
}

export function normalizeCurrentEpisode(currentEpisode) {
  if (!currentEpisode) {
    return null;
  }

  return {
    title: currentEpisode.title || null,
    deliveryDateText: currentEpisode.delivery_date || null,
    twitter: currentEpisode.twitter || null,
    comments: (currentEpisode.comments || []).map((comment) => ({
      caption: comment.caption || null,
      body: comment.body || null,
    })),
    announcements: (currentEpisode.additional_announcements || []).map((announcement) => ({
      caption: announcement.caption || null,
      linkUrl: announcement.link_url || null,
      imageUrl: announcement.image?.url || null,
    })),
    updateImageUrls: (currentEpisode.update_images || [])
      .map((item) => item.image?.url)
      .filter(Boolean),
  };
}

export function normalizeProgram(program, sourceUrl, options = {}) {
  const info = program.program_info || {};

  return {
    sourceUrl,
    fetchedAt: new Date().toISOString(),
    id: program.id,
    slug: program.directory_name,
    title: info.title || program.title || null,
    deliveryInterval: info.delivery_interval || program.delivery_interval || null,
    deliveryDayOfWeek: program.delivery_day_of_week || [],
    sponsorName: info.sponsor_name || program.sponsor_name || null,
    description: info.description || program.description || null,
    officialUrl: info.official_url || null,
    twitterUrl: info.twitter || null,
    premiumEnabled: Boolean(info.premium ?? program.premium),
    bonusEnabled: Boolean(info.bonus),
    isFavorited: Boolean(options.isFavorited),
    imageUrl: info.image?.url || program.image?.url || null,
    currentEpisode: normalizeCurrentEpisode(program.current_episode),
    performers: normalizePeople(program.performers),
    guests: normalizePeople(program.guests),
    contents: (program.contents || []).map((content) => ({
      id: content.id,
      title: content.title || null,
      latest: Boolean(content.latest),
      premium: Boolean(content.premium),
      free: Boolean(content.free),
      deliveryDateText: content.delivery_date || null,
      mediaType: content.media_type ?? null,
      posterImageUrl: content.poster_image_url || null,
      streamingUrl: content.streaming_url || null,
      guests: normalizePeople(content.guests),
    })),
  };
}

export async function fetchOnsenProgramDetail(
  slug,
  cookieHeader = getOnsenCookie(),
  options = {},
) {
  const sourceUrl = `https://www.onsen.ag/program/${encodeURIComponent(slug)}`;
  const state = await fetchNuxtState(sourceUrl, cookieHeader);
  const program = state.program?.program;
  if (!program) {
    throw new Error(`Program detail not found for slug: ${slug}`);
  }
  return normalizeProgram(program, sourceUrl, options);
}

function sanitizePublicProgram(program) {
  return {
    ...program,
    isFavorited: false,
    contents: (program.contents || []).map((content) => ({
      ...content,
      streamingUrl: content.premium ? null : content.streamingUrl || null,
    })),
  };
}

function buildPrivateProgramOverlay(program) {
  return {
    slug: program.slug,
    fetchedAt: program.fetchedAt,
    isFavorited: Boolean(program.isFavorited),
    contents: (program.contents || [])
      .filter((content) => content?.id)
      .map((content) => ({
        id: content.id,
        premium: Boolean(content.premium),
        streamingUrl: content.premium ? content.streamingUrl || null : null,
      }))
      .filter((content) => content.streamingUrl),
  };
}

async function readPrivateProgramOverlay(slug) {
  const privatePath = getProgramPrivateMetadataPath(slug);
  try {
    return JSON.parse(await readFile(privatePath, 'utf8'));
  } catch {
    return null;
  }
}

async function savePrivateProgramOverlay(program) {
  if (!getOnsenCookie()) {
    return null;
  }

  const privatePayload = buildPrivateProgramOverlay(program);
  const privatePath = getProgramPrivateMetadataPath(program.slug);
  await mkdir(path.dirname(privatePath), { recursive: true });
  await writeJsonFileAtomic(privatePath, privatePayload);
  return privatePath;
}

function mergePrivateProgramOverlay(program, privateOverlay) {
  if (!privateOverlay) {
    return { ...program };
  }

  const privateUrls = new Map(
    (privateOverlay.contents || [])
      .filter((content) => content?.id && content?.streamingUrl)
      .map((content) => [String(content.id), content.streamingUrl]),
  );

  return {
    ...sanitizePublicProgram(program),
    isFavorited: Boolean(privateOverlay.isFavorited),
    contents: (program.contents || []).map((content) => ({
      ...content,
      streamingUrl: content.streamingUrl
        || privateUrls.get(String(content.id))
        || (content.premium ? null : content.streamingUrl || null),
    })),
  };
}

export async function saveProgramMetadata(program, outputDir) {
  const hasCookie = Boolean(getOnsenCookie());
  const privateOverlay = hasCookie ? null : await readPrivateProgramOverlay(program.slug);
  const mergedProgram = hasCookie
    ? program
    : mergePrivateProgramOverlay(program, privateOverlay);
  const publicProgram = sanitizePublicProgram(mergedProgram);
  const outputPath = getProgramMetadataPath(program.slug, outputDir);

  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeJsonFileAtomic(outputPath, publicProgram);
  await savePrivateProgramOverlay(mergedProgram);

  return outputPath;
}




