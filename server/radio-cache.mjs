// Refreshing public metadata must not discard the user's existing library.
export function retainRadioLibrary(rows, savedEpisodes, originalEpisodes = [], savedPrograms = []) {
  const byId = new Map(rows.episodes.map(x => [x.id, x]));
  // The personal launcher can see member items which the public catalog marks locked.
  for(const old of originalEpisodes){
    const current=byId.get(old.id),ep=typeof old.summary==='string'?JSON.parse(old.summary):old.summary;
    if(current&&ep.source==='culuchera'&&ep.premium&&ep.downloadable)current.summary.downloadable=true;
  }
  for (const old of [...savedEpisodes, ...originalEpisodes]) {
    const previous = typeof old.summary === 'string' ? JSON.parse(old.summary) : old.summary;
    if (!previous.downloaded) continue;
    const current = byId.get(old.id);
    if(current){
      current.summary.downloaded=true;
      if(previous.source==='audee'&&previous.downloadedAsFreePart!==undefined)current.summary.downloadedAsFreePart=previous.downloadedAsFreePart;
    }
    else byId.set(old.id, { id: old.id, source: old.source, programId: old.programId || old.program_id, date: old.date, title: old.title, summary: previous });
  }
  rows.episodes = [...byId.values()];
  const counts = new Map();
  for (const ep of rows.episodes) if (ep.summary.downloaded) counts.set(ep.programId, (counts.get(ep.programId) || 0) + 1);
  const programs = new Set(rows.programs.map(p => p.id));
  for (const old of savedPrograms) if (counts.has(old.id) && !programs.has(old.id)) {
    rows.programs.push({ ...old, summary: typeof old.summary === 'string' ? JSON.parse(old.summary) : old.summary, detail: typeof old.detail === 'string' ? JSON.parse(old.detail) : old.detail });
    programs.add(old.id);
  }
  for (const p of rows.programs) { p.summary.downloadedCount = counts.get(p.id) || 0; p.detail.downloadedCount = p.summary.downloadedCount; }
  rows.count = rows.programs.length;
  return rows;
}
