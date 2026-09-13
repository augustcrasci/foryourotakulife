export function library(db, { source = '', q = '', page = 1, limit = 48, view = '', programId = '' } = {}) {
  const where = ["json_extract(summary,'$.downloaded')=1"], values = [];
  if (q) { where.push("(title LIKE ? ESCAPE '\\' OR json_extract(summary,'$.programTitle') LIKE ? ESCAPE '\\')"); const pattern = `%${q.replace(/[\\%_]/g, '\\$&')}%`; values.push(pattern, pattern); }
  const groups = db.prepare(`SELECT source, count(*) AS count FROM episodes WHERE ${where.join(' AND ')} GROUP BY source ORDER BY source`).all(...values);
  if (source && source !== 'all') { where.push('source=?'); values.push(source); }
  if (programId) { where.push('program_id=?'); values.push(programId); }
  if(view==='programs') {
    const clause=where.join(' AND '),total=db.prepare(`SELECT count(DISTINCT program_id) AS n FROM episodes WHERE ${clause}`).get(...values).n;
    const currentPage=Math.min(page,Math.max(1,Math.ceil(total/limit)));
    const items=db.prepare(`SELECT program_id AS id,source,COALESCE(json_extract(summary,'$.programTitle'),'라디오') AS title,count(*) AS episodeCount,max(CASE WHEN date<=date('now','+9 hours') THEN date END) AS date FROM episodes WHERE ${clause} GROUP BY program_id ORDER BY date DESC,title LIMIT ? OFFSET ?`).all(...values,limit,(currentPage-1)*limit);
    return {items,total,groups,page:currentPage,limit,view};
  }
  const clause = where.join(' AND '), total = db.prepare(`SELECT count(*) AS n FROM episodes WHERE ${clause}`).get(...values).n;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(total / limit)));
  const items = db.prepare(`SELECT summary FROM episodes WHERE ${clause} ORDER BY CASE WHEN date>date('now','+9 hours') THEN 1 ELSE 0 END,date DESC,source,id LIMIT ? OFFSET ?`).all(...values, limit, (currentPage - 1) * limit).map(r => JSON.parse(r.summary));
  return { items, total, groups, page: currentPage, limit };
}
