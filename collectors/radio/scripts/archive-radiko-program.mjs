import { spawn } from 'node:child_process';
import { loadRadikoVariantForSlug, buildRadikoContentKey } from './radiko-utils.mjs';

const slug = process.argv[2];
const contentKey = process.argv[3] || null;

if (!slug) {
  console.error('Usage: node .\\scripts\\archive-radiko-program.mjs <slug> [station_start_end]');
  process.exit(1);
}

function runNodeScript(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: process.cwd(),
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true,
    });

    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${args.join(' ')} exited with code ${code}`));
      }
    });
  });
}

function selectRadikoArchiveKeys(variantItem, now = Date.now()) {
  const parse = (value) => new Date(String(value || '').replace(' ', 'T') + '+09:00').getTime();
  return [...new Set((variantItem?.variants || []).flatMap((variant) => variant.recentResults || [])
    .filter((recent) => {
      const start = parse(recent.startTime), end = parse(recent.endTime);
      return Number.isFinite(start) && Number.isFinite(end) && start < end && end <= now && now - start <= 7 * 86400000;
    }).map(buildRadikoContentKey).filter(Boolean))];
}

async function main() {
  const keys = contentKey ? [contentKey] : selectRadikoArchiveKeys((await loadRadikoVariantForSlug(slug)).variantItem);
  if (!keys.length) {
    console.log('현재 기본 TimeFree 기간 안에 저장할 방송이 없습니다.');
    return;
  }
  const failures = [];
  for (const [index, key] of keys.entries()) {
    try {
      await runNodeScript(['./scripts/download-radiko-program.mjs', slug, key]);
    } catch (error) {
      failures.push(key);
      console.error(error.message);
    }
    console.log('[archive-progress] ' + (index + 1) + '/' + keys.length + ' Radiko 회차 처리');
  }
  await runNodeScript(['./scripts/build-radiko-calendar.mjs']);
  if (failures.length) throw new Error('Radiko ' + keys.length + '개 중 ' + failures.length + '개 실패: ' + failures.join(', '));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
