import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export function openIndex(directory) {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(path.join(directory, 'index.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, fingerprint TEXT, indexed_at TEXT, updated_at TEXT, count INTEGER NOT NULL DEFAULT 0, error TEXT);
    CREATE TABLE IF NOT EXISTS programs (id TEXT PRIMARY KEY, source TEXT NOT NULL, title TEXT NOT NULL, search TEXT NOT NULL, days TEXT NOT NULL, cadence TEXT NOT NULL, summary TEXT NOT NULL, detail TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS episodes (id TEXT PRIMARY KEY, source TEXT NOT NULL, program_id TEXT NOT NULL, date TEXT, title TEXT NOT NULL, summary TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_programs_source_title ON programs(source, title);
    CREATE INDEX IF NOT EXISTS idx_episodes_program_date ON episodes(program_id, date DESC, id);
    CREATE INDEX IF NOT EXISTS idx_episodes_date ON episodes(date, source);
    CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, source TEXT NOT NULL, parent_id TEXT, kind TEXT NOT NULL, date TEXT, end_date TEXT, weekday TEXT, recurrence TEXT, start_date TEXT, end_limit TEXT, summary TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_events_source_date ON events(source, date);
    CREATE INDEX IF NOT EXISTS idx_events_recurrence ON events(recurrence, weekday);
    CREATE TABLE IF NOT EXISTS past_events (id TEXT PRIMARY KEY, date TEXT, end_date TEXT, summary TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS works (id TEXT PRIMARY KEY, source TEXT NOT NULL, title TEXT NOT NULL, search TEXT NOT NULL, year INTEGER, quarter TEXT, status TEXT, media_type TEXT, summary TEXT NOT NULL, detail TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_works_season ON works(year, quarter, title);
  `);
  return db;
}
export function openUser(directory) {
  mkdirSync(directory, { recursive: true });
  const db = new DatabaseSync(path.join(directory, 'user.sqlite'));
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS favorites (id TEXT PRIMARY KEY, snapshot TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);
  return db;
}
