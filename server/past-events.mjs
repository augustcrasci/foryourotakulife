export function pastEvents(db, history, { before, year = '', q = '', page = 1, limit = 50 }) {
  const events = db.prepare("SELECT id,date,end_date,summary FROM events WHERE source='imas' AND kind='event' AND recurrence IS NULL UNION ALL SELECT id,date,end_date,summary FROM past_events").all().map(r => ({ ...JSON.parse(r.summary), date: r.date, endDate: r.end_date, origin: 'calendar' }));
  const catalog = history.list({ kind: 'catalog', limit: 10000 }).items.map(x => {
    const dates = [...new Set([x.date, ...(x.dateCandidates || [])].filter(Boolean))].sort();
    return { ...x, source: 'imas', kind: 'event', date: dates[0], endDate: dates.at(-1), url: x.sourceUrl, origin: 'catalog' };
  });
  const seen = new Set(), items = [...events, ...catalog].filter(x => {
    if (!x.date || x.dateConflict || (x.endDate || x.date) >= before || (year && !x.date.startsWith(year)) || !`${x.title} ${x.brand || ''}`.toLowerCase().includes(q.toLowerCase())) return false;
    const key = `${x.url || x.id}|${x.date}|${x.title}`;
    if (seen.has(key)) return false; seen.add(key); return true;
  }).sort((a, b) => b.date.localeCompare(a.date) || a.title.localeCompare(b.title));
  return { items: items.slice((page - 1) * limit, page * limit), total: items.length, page, limit };
}
