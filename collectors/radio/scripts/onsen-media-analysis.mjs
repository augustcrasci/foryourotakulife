import { createDecipheriv, createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeJsonFileAtomic } from './safe-file-utils.mjs';

export const ANALYSIS_VERSION = 1;
const FRAME_BYTES = 160 * 90;
const SAMPLE_FRAMES = 8;
const FIRST_POSITIONS = [0.1, 0.3, 0.5, 0.7, 0.9];
const EXTRA_POSITIONS = [0.05, 0.2, 0.4, 0.6, 0.8, 0.95];

function attributes(text) {
  return Object.fromEntries([...text.matchAll(/([A-Z0-9-]+)=("[^"]*"|[^,]*)/g)]
    .map((match) => [match[1], match[2].replace(/^"|"$/g, '')]));
}

// Unsupported HLS formats preserve video; FFmpeg still handles the download.
export function parseMediaPlaylist(text, baseUrl) {
  const segments = [];
  let key = null;
  let sequence = 0n;
  let duration = 0;
  let elapsed = 0;
  if (!text.startsWith('#EXTM3U') || !text.includes('#EXT-X-ENDLIST')) throw new Error('not-vod-playlist');
  if (/#EXT-X-(?:MAP|BYTERANGE|GAP):?/.test(text)) throw new Error('unsupported-segments');
  for (const line of text.split(/\r?\n/).map((line) => line.trim())) {
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) sequence = BigInt(line.split(':')[1]);
    else if (line.startsWith('#EXT-X-KEY:')) {
      const value = attributes(line.slice(11));
      if (value.METHOD === 'NONE') key = null;
      else {
        if (value.METHOD !== 'AES-128' || !value.URI
          || (value.KEYFORMAT && value.KEYFORMAT !== 'identity')) throw new Error('unsupported-key');
        key = { ...value, URI: new URL(value.URI, baseUrl).href };
      }
    } else if (line.startsWith('#EXTINF:')) duration = parseFloat(line.slice(8));
    else if (line && !line.startsWith('#')) {
      if (!(duration > 0)) throw new Error('missing-duration');
      segments.push({ url: new URL(line, baseUrl).href, key, sequence, start: elapsed, duration });
      sequence += 1n;
      elapsed += duration;
      duration = 0;
    }
  }
  if (!segments.length) throw new Error('empty-playlist');
  return { segments, duration: elapsed };
}

export function measureFrames(raw) {
  const frameCount = Math.floor(raw.length / FRAME_BYTES);
  if (frameCount < SAMPLE_FRAMES) throw new Error('insufficient-frames');
  const differences = [];
  for (let frame = 1; frame < frameCount; frame += 1) {
    let difference = 0;
    for (let pixel = 0; pixel < FRAME_BYTES; pixel += 1) {
      difference += Math.abs(raw[frame * FRAME_BYTES + pixel] - raw[(frame - 1) * FRAME_BYTES + pixel]);
    }
    differences.push(difference / FRAME_BYTES);
  }
  return {
    frameCount,
    meanDifference: differences.reduce((sum, value) => sum + value, 0) / differences.length,
    maxDifference: Math.max(...differences),
    movingTransitions: differences.filter((value) => value >= 0.8).length,
  };
}

export function classifySamples(samples, complete = false) {
  // Protect video when even one sampled interval has sustained motion.
  if (samples.some((sample) => sample.movingTransitions >= 3 && sample.meanDifference >= 0.8)) return 'video';
  if (complete && samples.length >= FIRST_POSITIONS.length
    && samples.every((sample) => sample.meanDifference <= 0.2 && sample.maxDifference <= 0.35)) return 'audio';
  return 'unknown';
}

export function decodeSample(data, ffmpegCandidates, timeoutMs = 15000) {
  const attempt = (index) => new Promise((resolve, reject) => {
    const child = spawn(ffmpegCandidates[index] || 'ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-an',
      '-vf', 'fps=2,scale=160:90,format=gray',
      '-frames:v', String(SAMPLE_FRAMES), '-f', 'rawvideo', 'pipe:1',
    ], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const chunks = [];
    let bytes = 0;
    let failure = null;
    let spawnFailed = false;
    const timer = setTimeout(() => { failure = new Error('decode-timeout'); child.kill(); }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length;
      if (bytes > FRAME_BYTES * SAMPLE_FRAMES) {
        failure = new Error('decode-output-limit');
        child.kill();
      } else chunks.push(chunk);
    });
    child.stderr.resume();
    child.stdin.on('error', () => {});
    child.on('error', (error) => {
      spawnFailed = true;
      clearTimeout(timer);
      if (error.code === 'ENOENT' && index + 1 < ffmpegCandidates.length) {
        attempt(index + 1).then(resolve, reject);
      } else reject(new Error('decoder-unavailable'));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (spawnFailed) return;
      if (failure || code !== 0) reject(failure || new Error('decode-failed'));
      else resolve(Buffer.concat(chunks));
    });
    child.stdin.end(data);
  });
  return attempt(0);
}

export async function analyzeOnsenMedia(content, {
  cookie = '', ffmpegCandidates = ['ffmpeg'], fetchImpl = fetch,
  decode = (data, timeout) => decodeSample(data, ffmpegCandidates, timeout),
  maxBytes = 64 * 1024 * 1024, timeoutMs = 90000,
} = {}) {
  const samples = [];
  let bytesRead = 0;
  const deadline = Date.now() + timeoutMs;
  const remaining = () => {
    const value = deadline - Date.now();
    if (value <= 0) throw new Error('analysis-timeout');
    return Math.min(15000, value);
  };
  const get = async (input, limit) => {
    const url = new URL(input);
    if (!['https:', 'http:'].includes(url.protocol)) throw new Error('unsupported-url');
    const response = await fetchImpl(url.href, {
      headers: {
        'user-agent': 'Mozilla/5.0', referer: 'https://www.onsen.ag/', origin: 'https://www.onsen.ag',
        ...((url.hostname === 'onsen.ag' || url.hostname.endsWith('.onsen.ag')) && cookie ? { cookie } : {}),
      },
      signal: AbortSignal.timeout(remaining()),
    });
    if (!response.ok) throw new Error('stream-unavailable');
    const reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        bytesRead += value.length;
        if (size > limit || bytesRead > maxBytes) throw new Error('analysis-byte-limit');
        chunks.push(Buffer.from(value));
      }
    } finally { await reader.cancel().catch(() => {}); }
    return Buffer.concat(chunks);
  };
  try {
    if (content.mediaType === 'sound') return { kind: 'audio', reason: 'source-audio', samples, bytesRead };
    let url = content.streamingUrl;
    let playlist;
    for (let depth = 0; depth < 3; depth += 1) {
      const text = (await get(url, 2 * 1024 * 1024)).toString('utf8').trim();
      if (!text.includes('#EXT-X-STREAM-INF:')) {
        playlist = parseMediaPlaylist(text, url);
        break;
      }
      const lines = text.split(/\r?\n/).map((line) => line.trim());
      const variants = [];
      for (let index = 0; index < lines.length - 1; index += 1) {
        if (!lines[index].startsWith('#EXT-X-STREAM-INF:')) continue;
        const info = attributes(lines[index]);
        // Never mistake an audio-only rendition for stationary video.
        if (!info.RESOLUTION || !lines[index + 1] || lines[index + 1].startsWith('#')) continue;
        if (Number(info.RESOLUTION.split('x')[1]) < 90) continue;
        variants.push({ url: new URL(lines[index + 1], url).href, bandwidth: Number(info.BANDWIDTH) || Infinity });
      }
      variants.sort((left, right) => left.bandwidth - right.bandwidth);
      if (!variants.length) throw new Error('no-video-rendition');
      url = variants[0].url;
    }
    if (!playlist) throw new Error('playlist-depth-limit');
    const sampled = new Set();
    const keys = new Map();
    for (const fraction of [...FIRST_POSITIONS, ...EXTRA_POSITIONS]) {
      const time = fraction * playlist.duration;
      const segment = playlist.segments.find((item) => time < item.start + item.duration);
      if (!segment || sampled.has(segment.sequence.toString())) continue;
      sampled.add(segment.sequence.toString());
      let data = await get(segment.url, 16 * 1024 * 1024);
      if (segment.key) {
        if (!keys.has(segment.key.URI)) keys.set(segment.key.URI, await get(segment.key.URI, 16));
        const key = keys.get(segment.key.URI);
        if (key.length !== 16) throw new Error('invalid-key');
        const ivText = segment.key.IV?.replace(/^0x/i, '');
        if (ivText && !/^[0-9a-f]{1,32}$/i.test(ivText)) throw new Error('invalid-iv');
        const iv = ivText ? Buffer.from(ivText.padStart(32, '0'), 'hex') : Buffer.alloc(16);
        if (!ivText) iv.writeBigUInt64BE(segment.sequence, 8);
        const decipher = createDecipheriv('aes-128-cbc', key, iv);
        data = Buffer.concat([decipher.update(data), decipher.final()]);
      }
      const raw = await decode(data, remaining());
      samples.push({ positionSeconds: segment.start, ...measureFrames(raw) });
      if (classifySamples(samples) === 'video') {
        return { kind: 'video', reason: 'sustained-motion', duration: playlist.duration, samples, bytesRead };
      }
    }
    const kind = classifySamples(samples, true);
    return { kind, reason: kind === 'audio' ? 'stationary-samples' : 'uncertain-motion', duration: playlist.duration, samples, bytesRead };
  } catch {
    // Do not leak signed URLs, cookies or playback keys into logs/caches.
    return { kind: 'unknown', reason: 'analysis-incomplete', samples, bytesRead };
  }
}

export function mediaOutputOptions(kind) {
  return kind === 'audio'
    ? { extension: '.m4a', args: ['-map', '0:a:0', '-vn', '-c:a', 'copy'] }
    : { extension: '.mp4', args: ['-map', '0:v:0?', '-map', '0:a:0', '-c', 'copy'] };
}

export async function getOnsenMediaPlan(program, content, options = {}) {
  let policy = {};
  try { policy = JSON.parse(await readFile(options.policyPath || 'config/onsen-media-policy.json', 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw new Error('온센 저장 정책 JSON을 확인해 주세요.'); }
  const mode = policy.programs?.[program.slug] || policy.default || 'auto';
  if (!['auto', 'audio', 'video'].includes(mode)) throw new Error('온센 저장 정책은 auto, audio, video 중 하나여야 합니다.');
  if (content.mediaType === 'sound') {
    return { version: ANALYSIS_VERSION, kind: 'audio', reason: 'source-audio' };
  }
  if (mode !== 'auto') {
    return { version: ANALYSIS_VERSION, kind: mode, reason: 'program-policy' };
  }
  const source = new URL(content.streamingUrl);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([ANALYSIS_VERSION, program.slug, content.id, content.mediaType, source.origin, source.pathname]))
    .digest('hex');
  const cachePath = path.join(options.cacheDir || 'data/private/onsen-media-analysis', fingerprint + '.json');
  try {
    const cached = JSON.parse(await readFile(cachePath, 'utf8'));
    if (cached.version === ANALYSIS_VERSION && cached.fingerprint === fingerprint
      && ['audio', 'video'].includes(cached.kind)) return { ...cached, cached: true };
  } catch { /* Analyze missing or corrupt entries again. */ }
  const result = {
    version: ANALYSIS_VERSION, fingerprint, analyzedAt: new Date().toISOString(),
    ...await analyzeOnsenMedia(content, options),
  };
  if (result.kind !== 'unknown') await writeJsonFileAtomic(cachePath, result);
  return result;
}
