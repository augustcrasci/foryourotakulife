import {readFileSync} from 'node:fs';
import {DEFAULT_YOUTUBE_CHANNEL_SOURCES} from '../collectors/radio/scripts/youtube-defaults.mjs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { openIndex } from './database.mjs';
import { publicMetadata } from './public-data.mjs';
export async function buildSnapshot(config, out) {
  await mkdir(path.join(out,'data'),{recursive:true});
  const counts = {};
  // Leave personal channels and their episode/event metadata out of shared seeds.
  const channels=new Set(DEFAULT_YOUTUBE_CHANNEL_SOURCES.map(x=>x.slug));
  const radiko=new Set(JSON.parse(readFileSync(new URL('../collectors/radio/config/radiko-only-programs.json',import.meta.url),'utf8')).items.map(x=>x.slug));
  const excluded=new Set();
const source=new DatabaseSync(path.join(config.dataDir,'index.sqlite'),{readOnly:true}), dest=openIndex(path.join(out,'data'));
const json=s=>JSON.stringify(publicMetadata(JSON.parse(s)));
try {
  source.exec('BEGIN'); dest.exec('BEGIN');
  for(const table of ['programs','episodes','events','works','past_events']) {
    const rows=source.prepare(`SELECT * FROM ${table}`).all().filter(row=>{
      if(table==='programs'&&['youtube','radiko'].includes(row.source)){
        const detail=JSON.parse(row.detail);
        if(row.source==='youtube'?!channels.has(detail.channelSlug):!radiko.has(detail.slug)){
          excluded.add(row.id);
          return false;
        }
      }
      return !excluded.has(row.program_id)&&!excluded.has(row.parent_id);
    });
    counts[table]=rows.length;
    const columns=source.prepare(`PRAGMA table_info(${table})`).all().map(x=>x.name);
    const insert=dest.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(()=>'?').join(',')})`);
    for(const row of rows) insert.run(...columns.map(k=>['summary','detail'].includes(k)?json(row[k]):row[k]));
  }
  for(const r of source.prepare('SELECT id,indexed_at,updated_at,count FROM sources').all())dest.prepare('INSERT INTO sources VALUES(?,?,?,?,?,NULL)').run(r.id,'public-snapshot',r.indexed_at,r.updated_at,['youtube','radiko'].includes(r.id)?dest.prepare('SELECT count(*) n FROM programs WHERE source=?').get(r.id).n:r.count);
  dest.exec('COMMIT');source.exec('COMMIT');dest.exec('PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE');
} finally {source.close();dest.close();}
const hsource=new DatabaseSync(path.join(config.dataDir,'history.sqlite'),{readOnly:true}), hdest=new DatabaseSync(path.join(out,'data','history.sqlite'));
try {
  hdest.exec('CREATE TABLE items(id TEXT PRIMARY KEY,kind TEXT,page_url TEXT,title_id TEXT,date TEXT,title TEXT,summary TEXT,detail TEXT); CREATE TABLE pages(url TEXT PRIMARY KEY,kind TEXT,title TEXT,fetched_at TEXT,error TEXT);');
  const rows=hsource.prepare('SELECT * FROM items').all(), put=hdest.prepare('INSERT INTO items VALUES(?,?,?,?,?,?,?,?)');counts.history=rows.length;
  hdest.exec('BEGIN');for(const r of rows)put.run(r.id,r.kind,publicMetadata(r.page_url,'url'),r.title_id,r.date,r.title,json(r.summary),json(r.detail));hdest.exec('COMMIT');
} finally {hsource.close();hdest.close();}
return counts;
}
