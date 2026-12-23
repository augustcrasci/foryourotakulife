import {radioPending} from './radio-pending.mjs';
import { brandMatches, addDays, DAY_KEYS, monday, parseSourceDate, SOURCES, today } from './common.mjs';
import { createFavoriteRelations } from './favorite-relations.mjs';

export function createQueries(db, user, { programInfo = () => null, personInfo = () => null, publicMode = false } = {}) {
  const relations = createFavoriteRelations(db, user);
  const directFavorites = () => new Set(user.prepare('SELECT id FROM favorites').all().map(x => x.id));
  const favoriteGroups = () => {
    const groups=relations.categories(directFavorites());
    for(const id of groups.direct)if(id.startsWith('person:')){const p=personInfo(id);if(p)for(const item of [...(p.radio||[]),...(p.anime||[]),...(p.broadcasts||[])])groups.person.add(item.id);}
    return groups;
  };
  const favorites = (type='all') => {const groups=favoriteGroups();return Object.hasOwn(groups,type)?groups[type]:new Set(Object.values(groups).flatMap(ids=>[...ids]));};
  const unpack = rows => rows.map(r => JSON.parse(r.summary));
  const mark = items => { const groups=favoriteGroups();return items.map(x=>{const favoriteTypes=Object.keys(groups).filter(type=>groups[type].has(x.id)||groups[type].has(x.parentId));return {...x,favoriteTypes,favorite:!!favoriteTypes.length,directFavorite:favoriteTypes.includes('direct'),relatedFavorite:!favoriteTypes.includes('direct')&&!!favoriteTypes.length};}); };
  function events(start, end, domain = 'all') {
    const sourceSql = domain === 'radio' ? "source NOT IN ('anime', 'imas', 'imasdb', 'onsen-tickets')" : domain === 'all' ? "source <> 'onsen-tickets'" : 'source=?';
    const params = ['all', 'radio'].includes(domain) ? [] : [domain];
    const rows = db.prepare(`SELECT * FROM events WHERE ${sourceSql} AND ((date <= ? AND COALESCE(end_date, date) >= ?) OR recurrence IN ('weekly', 'yearly'))`).all(...params, end, addDays(start, -1));
    const result = [], profiles = new Map();
    const programLinks = new Map(user.prepare('SELECT title_id, program_id FROM program_links WHERE undone_at IS NULL').all().map(x => [x.title_id, x.program_id]));
    const programExists = new Map();
    for (const row of rows) {
      const item = JSON.parse(row.summary);
      if (item.source === 'imasdb' && item.titleId) {
        if (!profiles.has(item.titleId)) profiles.set(item.titleId, programInfo(item.titleId));
        const profile = profiles.get(item.titleId);
        if (profile) { item.programOfficialUrl = profile.officialUrl || null; item.programPersonalities = profile.personalities || []; item.programPersonalityText = profile.personalityText || ''; item.programListenLinks = profile.listenLinks || []; }
      }
      if (item.source === 'imasdb' && programLinks.has(item.titleId)) { const linked = programLinks.get(item.titleId); if (!programExists.has(linked)) programExists.set(linked, !!db.prepare('SELECT 1 FROM programs WHERE id=?').get(linked)); if (programExists.get(linked)) { item.parentId = linked; item.manuallyLinked = true; } }
      if (!row.recurrence) { if (row.date <= end && (row.end_date || row.date) >= start) result.push({ ...item, date: row.date < start ? start : row.date, eventDate: row.date, endDate: row.end_date }); continue; }
      for (let d = addDays(start, -1); d <= end; d = addDays(d, 1)) {
        if (row.recurrence === 'yearly') { if (d >= start && d.slice(5) === row.date) result.push({ ...item, date: d }); continue; }
        if (DAY_KEYS[new Date(`${d}T00:00:00Z`).getUTCDay()] !== row.weekday || (row.start_date && d < row.start_date) || (row.end_limit && d > row.end_limit)) continue;
        const parsed = parseSourceDate(`${d} ${item.rawTime || ''}`);
        const date = parsed?.date || d;
        if (date >= start && date <= end) result.push({ ...item, date, broadcastDate: d, time: parsed?.time || null, precision: 'approximate' });
      }
    }
    if (!['anime', 'imas'].includes(domain)) {
      const published = domain === 'imasdb' ? [] : unpack(db.prepare('SELECT summary FROM episodes WHERE date >= ? AND date <= ?').all(start, end));
      const concrete = new Set(published.map(x => `${x.parentId}|${x.date}`));
      const discovered = new Set(result.filter(x => x.source === 'imasdb' && x.parentId).map(x => `${x.parentId}|${x.date}`));
      const grouped = new Map(), output = [];
      for (const item of result) {
        if (['broadcast', 'scheduleHint'].includes(item.kind) && (concrete.has(`${item.parentId}|${item.date}`) || discovered.has(`${item.parentId}|${item.date}`))) continue;
        if (item.source === 'imasdb' && item.episodeNumber) {
          const key = `${item.titleId}|${item.episodeNumber}|${item.kind}|${item.broadcastDate}|${item.time}`;
          const previous = grouped.get(key), platform = { sourceId: item.sourceId, label: item.platform, url: item.url, time: item.time, endAt: item.endAt, premium: item.premium, precision: item.precision };
          if (previous) { previous.platforms.push(platform); if (!previous.parentId && item.parentId) previous.parentId = item.parentId; continue; }
          const entry = { ...item, platforms: [platform] }; grouped.set(key, entry); output.push(entry);
        } else output.push(item);
      }
      return [...output, ...published];
    }
    return result;
  }
  const sort = items => items.sort((a, b) => `${a.date} ${a.time || '99:99'} ${a.id}`.localeCompare(`${b.date} ${b.time || '99:99'} ${b.id}`));
  const filterFavorites = (items, only) => { const marked = mark(items); return only ? marked.filter(x => x.favorite) : marked; };
  function timeline({ start, end, domain, page, limit, only, kind, brand, titleId, previews = false }) {
    const all = sort(filterFavorites(events(start, end, domain), only).filter(x => (!kind || kind === 'all' || x.kind === kind) && (!brand || brand === 'all' || brandMatches(x.brand, brand)) && (!titleId || String(x.titleId) === String(titleId))));
    const dayCounts = {}; for (const item of all) dayCounts[item.date] = (dayCounts[item.date] || 0) + 1;
    const dayPreviews = {}, calendarCounts = {};
    if (previews) for (const item of all) for (let d = item.date; d <= (item.endDate && item.endDate < end ? item.endDate : item.endDate ? end : item.date); d = addDays(d, 1)) {
      calendarCounts[d] = (calendarCounts[d] || 0) + 1;
      const entries = dayPreviews[d] ||= [];
      if (entries.length < 3) entries.push({ id: item.id, title: item.title, brand: item.brand, kind: item.kind, time: item.time, ongoing: (item.eventDate || item.date) < d });
    }
    return { items: all.slice((page - 1) * limit, page * limit), total: all.length, page, limit, start, end, dayCounts, ...(previews ? { dayPreviews, calendarCounts } : {}) };
  }
  function home(date, only) {
    const ids = favorites(), fallback = only && ids.size === 0;
    const pool = filterFavorites(['radio', 'anime', 'imas'].flatMap(domain => events(date, addDays(date, 7), domain)), only && !fallback);
    const groups = ['radio', 'anime', 'imas'].map(domain => {
      const subset = pool.filter(x => (domain === 'radio' ? !['anime', 'imas'].includes(x.source) : x.source === domain) && (x.date === date || x.kind === 'deadline') && !(date === today() && x.kind === 'deadline' && x.time && Date.parse(`${x.date}T${x.time}:00+09:00`) < Date.now()));
      // Confirmed upcoming deadlines precede the day's other IMAS entries.
      const sorted = sort(subset).sort((a, b) => Number(b.kind === 'deadline') - Number(a.kind === 'deadline'));
      return { domain, total: sorted.length, items: sorted.slice(0, 8) };
    });
    return { date, fallback, groups, favoriteCount: ids.size };
  }
  function radio({ week, source, day, q, page, limit, only, favoriteType, missing }) {
    const filters = [], params = [], ids = favorites(favoriteType), pending = publicMode ? new Map() : radioPending(db);
    if(missing){const selected=[...pending].filter(([,x])=>missing==='latest'?x.latestMissing:x.missingCount>0).map(([id])=>id);if(!selected.length)return {items:[],total:0,page,limit,week};filters.push(`id IN (${selected.map(()=>'?').join(',')})`);params.push(...selected);}
    if (source !== 'all') { filters.push('source=?'); params.push(source); }
    if (day !== 'all') { filters.push(day === 'UNKNOWN' ? "days=''" : 'instr(days, ?) > 0'); if (day !== 'UNKNOWN') params.push(day); }
    if (q) { filters.push("search LIKE ? ESCAPE '\\'"); params.push(`%${q.toLowerCase().replace(/[\\%_]/g, '\\$&')}%`); }
    if (only) {
      if (!ids.size) return { items: [], total: 0, page, limit, week, dayCounts: {} };
      filters.push(`id IN (${[...ids].map(() => '?').join(',')})`); params.push(...ids);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const total = db.prepare(`SELECT count(*) AS n FROM programs ${where}`).get(...params).n;
    const rows = db.prepare(`SELECT summary FROM programs ${where} ORDER BY title, id LIMIT ? OFFSET ?`).all(...params, limit, (page - 1) * limit);
    const unpacked = unpack(rows);
    const weekCounts = new Map();
    if (unpacked.length) {
      const pIds = unpacked.map(x => x.id);
      for (const r of db.prepare(`SELECT program_id, count(*) AS n FROM episodes WHERE program_id IN (${pIds.map(() => '?').join(',')}) AND date>=? AND date<=? GROUP BY program_id`).all(...pIds, week, addDays(week, 6))) weekCounts.set(r.program_id, r.n);
    }
    const items = mark(unpacked).map(x => ({ ...x, ...(pending.get(x.id)||{missingCount:0,latestMissing:false}), weekEpisodeCount: weekCounts.get(x.id) || 0 }));
    return { items, total, page, limit, week };
  }
  function detail(id, page, limit, durationFilter) {
    const p = db.prepare('SELECT detail FROM programs WHERE id=?').get(id);
    if (!p) return null;
    const program = mark([JSON.parse(p.detail)])[0];
    const minDuration = program.channelSlug === 'youtube-imas-official' ? (durationFilter ?? 900) : 0;
    const where = minDuration === -1 ? " AND json_extract(summary,'$.durationSeconds') IS NULL" : minDuration > 0 ? " AND json_extract(summary,'$.durationSeconds')>=?" : '';
    const params = minDuration > 0 ? [id, minDuration] : [id];
    const total = db.prepare('SELECT count(*) AS n FROM episodes WHERE program_id=?' + where).get(...params).n;
    return { program, minDuration, items: unpack(db.prepare("SELECT summary FROM episodes WHERE program_id=?" + where + " ORDER BY date DESC, json_extract(summary,'$.sourceOrder'), id LIMIT ? OFFSET ?").all(...params, limit, (page - 1) * limit)), total, page, limit };
  }
  function status(worker) {
    const saved = new Map(db.prepare('SELECT id, indexed_at, updated_at, count, error FROM sources').all().map(x => [x.id, x]));
    return { today: today(), indexing: worker.running, activeSource: worker.source, favoriteCount: user.prepare('SELECT count(*) AS n FROM favorites').get().n, sources: Object.entries(SOURCES).map(([id, label]) => {
      const s = saved.get(id);
      const date = parseSourceDate(s?.updated_at)?.date;
      return { id, label, indexedAt: s?.indexed_at || null, updatedAt: s?.updated_at || null, count: s?.count || 0, error: s?.error || null, state: s?.error ? (s.indexed_at ? 'cached' : 'error') : !s?.indexed_at ? 'pending' : date && date < addDays(today(), -3) ? 'stale' : 'ready' };
    }) };
  }
  function applications() {
    const items = mark(unpack(db.prepare("SELECT summary FROM events WHERE kind='deadline' AND source IN ('imas','onsen-tickets') ORDER BY date IS NULL,date,id").all()));
    const related = favorites();
    for (const item of items) if (!item.favorite && item.programIds?.some(id => related.has(id))) { item.favorite = true; item.relatedFavorite = true; }
    return { items, total: items.length, sources: status({ running: false }).sources.filter(x => ['imas','onsen-tickets'].includes(x.id)) };
  }
  return { timeline, home, radio, detail, status, favorites, mark, applications };
}
