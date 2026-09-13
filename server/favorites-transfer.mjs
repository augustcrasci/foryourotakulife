import { favoriteSnapshot, favoriteTransfer, readFavoriteTransfer, mergeFavorites } from '../web/favorites-transfer.js';
export function createFavoriteTransfer(db,user,records,resolve=()=>null) {
  const current = () => user.prepare('SELECT snapshot FROM favorites ORDER BY created_at,id').all().map(x=>{const old=JSON.parse(x.snapshot);return resolve(old.id)||old;});
  return { export:()=>favoriteTransfer(current()), async restore(input) {
    let result;try { result=mergeFavorites(current(),readFavoriteTransfer(input.data),input.conflict); } catch(e) {throw Object.assign(e,{status:400});}
    const items=result.items.map(x=>{const row=db.prepare('SELECT summary FROM programs WHERE id=? UNION ALL SELECT summary FROM works WHERE id=? UNION ALL SELECT summary FROM events WHERE id=? UNION ALL SELECT summary FROM past_events WHERE id=? LIMIT 1').get(x.id,x.id,x.id,x.id),latest=resolve(x.id)||(row&&JSON.parse(row.summary));return {...(latest?favoriteSnapshot(latest):x),unresolved:!latest};});
    const preview={added:result.added,duplicates:result.duplicates,total:result.total,unresolved:items.filter(x=>x.unresolved).length,items:items.slice(0,30)};
    if(input.preview!==false)return preview;
    await records.backup();user.exec('BEGIN IMMEDIATE');
    try {const put=user.prepare('INSERT INTO favorites VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET snapshot=excluded.snapshot');for(const x of items)put.run(x.id,JSON.stringify(x),new Date().toISOString());user.exec('COMMIT');}catch(e){user.exec('ROLLBACK');throw e;}
    return {...preview,saved:true};
  }};
}
