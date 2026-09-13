import { randomBytes } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

function hasNullPrefix(value) {
  const buffer = Buffer.isBuffer(value) ? value : Buffer.from(String(value), 'utf8');
  const sampleLength = Math.min(buffer.length, 4096);
  if (sampleLength === 0) {
    return false;
  }
  for (let index = 0; index < sampleLength; index += 1) {
    if (buffer[index] !== 0) {
      return false;
    }
  }
  return true;
}

export async function writeFileAtomic(filePath, value, encoding = undefined) {
  if (hasNullPrefix(value)) {
    throw new Error(`Refusing to write NULL-prefixed file: ${filePath}`);
  }

  await mkdir(path.dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  try {
    await writeFile(tempPath, value, encoding);
    await rename(tempPath, filePath);
  } catch (error) {
    await rm(tempPath, { force: true }).catch(() => {});
    throw error;
  }
}

export async function writeJsonFileAtomic(filePath, payload) {
  await writeFileAtomic(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}
