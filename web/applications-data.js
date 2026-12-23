export function applicationState(item, now = Date.now()) {
  const localDay = new Date(now + 9 * 3600000).toISOString().slice(0, 10);
  const date = item.date;
  const exact = date && item.time ? Date.parse(`${date}T${item.time}:00+09:00`) : null;
  const start = item.startAt ? Date.parse(item.startAt.includes('T') ? item.startAt : item.startAt.replace(' ', 'T') + (item.startAt.length > 10 ? ':00+09:00' : 'T00:00:00+09:00')) : null;
  if (date && (exact !== null ? exact <= now : date < localDay)) return 'closed';
  if (Number.isFinite(start) && start > now) return 'upcoming';
  if (!date) return 'unknown';
  const days = (Date.parse(date) - Date.parse(localDay)) / 86400000;
  return days <= 7 ? 'soon' : 'open';
}
export function applicationMatches(item, params, now = Date.now()) {
  const state = applicationState(item, now), selected = params.get('state') || 'current';
  return (selected === 'all' || selected === 'current' ? selected === 'all' || state !== 'closed' : selected === 'open' ? ['open','soon'].includes(state) : state === selected)
    && (!params.get('source') || params.get('source') === item.source)
    && (!params.get('type') || params.get('type') === (item.applicationType || 'ticket'))
    && (params.get('favorites') !== '1' || item.favorite)
    && (!params.get('q') || `${item.title} ${item.phase || ''} ${item.brand || ''} ${(item.performers || []).join(' ')}`.toLocaleLowerCase().includes(params.get('q').toLocaleLowerCase()));
}
