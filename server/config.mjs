import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export function loadConfig() {
  const defaults = JSON.parse(readFileSync(path.join(ROOT, 'config/default.json'), 'utf8'));
  let overrides = {};
  try { overrides = JSON.parse(readFileSync(path.join(ROOT, 'config/local.json'), 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { if (e.code !== 'ENOENT') throw new Error('config/local.json 형식을 확인해 주세요.'); }
  const config = { ...defaults, ...overrides };
  if (!Number.isInteger(config.port) || config.port < 1024 || config.port > 65535) throw new Error('port는 1024~65535 정수여야 합니다.');
  if (config.radioPort !== undefined && (!Number.isInteger(config.radioPort) || config.radioPort < 1024 || config.radioPort > 65535 || config.radioPort === config.port)) throw new Error('radioPort는 통합 화면과 다른 1024~65535 포트여야 합니다.');
  for (const key of ['pythonPath', 'playwrightBrowsersPath']) if (config[key] !== undefined && (typeof config[key] !== 'string' || !path.isAbsolute(config[key]))) throw new Error(`${key}는 절대 경로여야 합니다.`);
  for (const key of ['radioPath', 'animePath', 'imasPath']) { if (typeof config[key] !== 'string' || !config[key].trim()) throw new Error(`${key} 경로를 확인해 주세요.`); config[key] = path.resolve(ROOT, config[key]); }
  config.dataDir = process.env.OTAKU_DATA_DIR ? path.resolve(process.env.OTAKU_DATA_DIR) : path.join(ROOT, 'data');
  if (existsSync(path.join(ROOT, 'collectors/manifest.json'))) config.collectorRoot = path.join(ROOT, 'collectors');
  return config;
}
