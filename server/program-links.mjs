import { randomUUID } from 'node:crypto';
const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
export function createProgramLinks(user, index, records) {
  function list(titleId) {
    return user.prepare('SELECT * FROM program_links WHERE title_id=? ORDER BY created_at DESC LIMIT 30').all(titleId).map(row => {
      const program = index.prepare('SELECT title,source FROM programs WHERE id=?').get(row.program_id);
      return { ...row, title: program?.title || '원본 프로그램 없음', source: program?.source || null };
    });
  }
  async function save(input) {
    if (input.undoId) { await records.backup(true); user.prepare('UPDATE program_links SET undone_at=? WHERE id=? AND undone_at IS NULL').run(new Date().toISOString(), input.undoId); return { undone: true }; }
    if (!/^\d+$/.test(input.titleId || '') || !index.prepare("SELECT 1 FROM events WHERE source='imasdb' AND json_extract(summary,'$.titleId')=?").get(input.titleId)) fail('방송표 프로그램을 찾을 수 없습니다.');
    if (typeof input.programId !== 'string' || !index.prepare('SELECT 1 FROM programs WHERE id=?').get(input.programId)) fail('연결할 기존 라디오 프로그램을 선택해 주세요.');
    await records.backup(true);
    // Keep the old mapping as an undoable history entry, never rewrite source IDs.
    const id = randomUUID(), now = new Date().toISOString();
    user.exec('BEGIN IMMEDIATE');
    try { user.prepare('UPDATE program_links SET undone_at=? WHERE title_id=? AND undone_at IS NULL').run(now, input.titleId); user.prepare('INSERT INTO program_links VALUES (?,?,?,?,NULL)').run(id, input.titleId, input.programId, now); user.exec('COMMIT'); } catch (error) { user.exec('ROLLBACK'); throw error; }
    return { id, saved: true };
  }
  return { list, save };
}
