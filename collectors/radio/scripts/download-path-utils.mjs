import { readFileSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import path from 'node:path';

function resolveConfiguredDownloadRoot() {
  if(process.env.OTAKU_DESKTOP_OUTPUT)return path.resolve(process.env.OTAKU_DESKTOP_OUTPUT);
  const envPath = path.join(process.cwd(), '.env');
  let parentDir = String(process.env.RADIO_DOWNLOAD_PARENT_DIR || '').trim();
  if (!parentDir) {
    try {
      const envText = readFileSync(envPath, 'utf8');
      for (const rawLine of envText.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || !line.startsWith('RADIO_DOWNLOAD_PARENT_DIR=')) {
          continue;
        }
        parentDir = rawLine
          .split('=')
          .slice(1)
          .join('=')
          .trim()
          .replace(/^['"]|['"]$/g, '');
        break;
      }
    } catch {
      parentDir = '';
    }
  }

  return parentDir
    ? path.join(path.resolve(parentDir), 'Radio_Calender')
    : path.join(process.cwd(), 'downloads');
}

export const DOWNLOAD_ROOT = resolveConfiguredDownloadRoot();
export const DEFAULT_DOWNLOAD_ROOT = path.join(process.cwd(), 'downloads');
export const LEGACY_DOWNLOAD_ROOT = path.join(process.cwd(), 'data', 'downloads');
export const METADATA_FOLDER_NAME = 'metadata';

const MEDIA_EXTENSIONS = new Set(['.mp4', '.m4a', '.mkv', '.webm']);
const EPISODE_PATTERNS = [
  /(SEASON\s*\d+\s*第\s*\d+\s*回)/i,
  /(第\s*\d+\s*回)/,
  /([#＃]\s*\d+)/,
  /(\d+\s*화)/i,
  /(ep\.?\s*\d+)/i,
];

export function getProgramDownloadDir(folderName, outputRoot = DOWNLOAD_ROOT) {
  return path.join(outputRoot, folderName);
}

export function getProgramMetadataDir(programOutputDir) {
  return path.join(programOutputDir, METADATA_FOLDER_NAME);
}

export function getEpisodeMetadataDir(programOutputDir, episodeFolderName) {
  return path.join(getProgramMetadataDir(programOutputDir), episodeFolderName);
}

export function buildMediaRelativePath(folderName, fileName) {
  return fileName ? `downloads/${folderName}/${fileName}` : null;
}

export function buildMetadataRelativePath(folderName, fileName) {
  return fileName ? `downloads/${folderName}/${METADATA_FOLDER_NAME}/${fileName}` : null;
}

function normalizeEpisodeToken(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/[\s　]+/g, ' ')
    .trim();
}

export function extractEpisodeLabel(content) {
  const title = normalizeEpisodeToken(content?.title);
  for (const pattern of EPISODE_PATTERNS) {
    const match = title.match(pattern);
    if (match?.[1]) {
      const label = normalizeEpisodeToken(match[1])
        .replace(/\s+/g, '')
        .replace(/^＃/, '#');
      if (label) {
        const trailingPart = title
          .replace(match[1], '')
          .replace(/^[\s\-_:：()（）【】\[\]]+|[\s\-_:：()（）【】\[\]]+$/g, '')
          .trim();
        const variantMatch = trailingPart.match(
          /^(本編|予告|おまけ|オマケ|アフタートーク|after\s*talk)(?=\s*(?:$|【|\[|\())/i,
        );
        if (variantMatch) {
          return `${label}_${variantMatch[1].replace(/\s+/g, '')}`;
        }
        return label;
      }
    }
  }

  if (title) {
    return title;
  }

  return String(content?.contentCode || content?.id || 'unknown-episode').trim() || 'unknown-episode';
}

export function buildGuestSuffix(content) {
  const names = [...new Set((content?.guests || [])
    .map((guest) => normalizeEpisodeToken(guest?.name))
    .filter(Boolean))];
  return names.length ? `(${names.join(',')})` : '';
}

export function buildEpisodeBaseName(program, content) {
  const programTitle = normalizeEpisodeToken(program?.title || program?.slug || 'radio');
  const episodeLabel = extractEpisodeLabel(content);
  const guestSuffix = buildGuestSuffix(content);
  return `${programTitle}_${episodeLabel}${guestSuffix}`;
}

export function sanitizeEpisodeBaseName(program, content, sanitizeFn) {
  const baseName = buildEpisodeBaseName(program, content);
  return sanitizeFn(baseName, 'episode');
}

async function collectArchiveFiles(directoryPath, relativeDir, snapshot) {
  let entries;
  try {
    entries = await readdir(directoryPath, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    const fullPath = path.join(directoryPath, entry.name);
    const relativePath = `${relativeDir}/${entry.name}`;
    if (entry.isDirectory()) {
      await collectArchiveFiles(fullPath, relativePath, snapshot);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }

    const ext = path.extname(entry.name).toLowerCase();
    const isMetadata = relativePath.includes(`/${METADATA_FOLDER_NAME}/`) || !MEDIA_EXTENSIONS.has(ext);
    const names = isMetadata ? snapshot.metadataNames : snapshot.mediaNames;
    const pathMap = isMetadata ? snapshot.metadataRelativePaths : snapshot.mediaRelativePaths;

    names.add(entry.name);
    if (!pathMap.has(entry.name)) {
      pathMap.set(entry.name, relativePath);
    }
  }
}

export async function readProgramArchiveSnapshot(folderName, { outputRoot = DOWNLOAD_ROOT, legacyRoots = [] } = {}) {
  const folderPath = getProgramDownloadDir(folderName, outputRoot);
  const snapshot = {
    folderName,
    folderPath,
    mediaNames: new Set(),
    metadataNames: new Set(),
    mediaRelativePaths: new Map(),
    metadataRelativePaths: new Map(),
  };

  await collectArchiveFiles(folderPath, `downloads/${folderName}`, snapshot);

  if (path.resolve(outputRoot) !== path.resolve(DEFAULT_DOWNLOAD_ROOT)) {
    await collectArchiveFiles(
      getProgramDownloadDir(folderName, DEFAULT_DOWNLOAD_ROOT),
      `downloads/${folderName}`,
      snapshot,
    );
  }

  for (const legacyRoot of legacyRoots) {
    const legacyFolderPath = path.join(legacyRoot, folderName);
    const legacyRelativeDir = path.relative(process.cwd(), legacyFolderPath)
      .split(path.sep)
      .join('/');
    await collectArchiveFiles(legacyFolderPath, legacyRelativeDir, snapshot);
  }

  return snapshot;
}



