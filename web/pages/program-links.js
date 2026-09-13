import { api, esc, sourceNames, toast } from '../ui.js';
let lifecycle;
export async function openProgramLink(titleId) {
  lifecycle?.abort(); lifecycle = new AbortController(); const signal = lifecycle.signal;
  const modal = document.querySelector('#detail'), el = document.querySelector('#detail-content');
  modal.removeAttribute('aria-labelledby'); modal.setAttribute('aria-label', '방송표 프로그램 연결');
  modal.onclose = () => lifecycle?.abort();
  el.innerHTML = `<div class="detail-toolbar"><span>방송표 프로그램 연결</span><button data-close>닫기 ×</button></div><form class="record-form"><h2>같은 방송의 프로그램을 선택하세요</h2><p class="muted">프로그램 제목만으로 자동 병합하지 않습니다. 방송표의 예정 정보와 실제 공개 회차는 각각 보존됩니다.</p><label>기존 라디오 검색<input name="q" type="search" maxlength="200" required></label><button type="submit">프로그램 찾기</button><div id="program-results"></div></form><section class="record-existing"><h3>직접 연결한 내역</h3><div id="mapping-history">불러오는 중…</div></section>`;
  if (!modal.open) modal.showModal();
  const history = async () => { const data = await api(`/api/program-links?titleId=${encodeURIComponent(titleId)}`, { signal }); if (signal.aborted) return; el.querySelector('#mapping-history').innerHTML = data.items.map(x => `<p>${esc(sourceNames[x.source] || '')} · ${esc(x.title)} ${x.undone_at ? '<small>해제된 연결</small>' : `<button data-undo="${esc(x.id)}">연결 해제</button>`}</p>`).join('') || '<p class="muted">직접 연결한 내역이 없습니다. 원문 URL이 일치하면 자동 연결됩니다.</p>'; };
  try { await history(); } catch (error) { if (!signal.aborted) toast(error.message); }
  el.querySelector('form').onsubmit = async e => { e.preventDefault(); const q = e.currentTarget.q.value; try { const data = await api(`/api/radio?q=${encodeURIComponent(q)}&limit=20`, { signal }); if (signal.aborted) return; el.querySelector('#program-results').innerHTML = data.items.map(p => `<p>${esc(sourceNames[p.source])} · ${esc(p.title)} <button type="button" data-connect="${esc(p.id)}">이 프로그램 연결</button></p>`).join('') || '<p>일치하는 프로그램이 없습니다. 검색어를 바꿔 주세요.</p>'; } catch (error) { if (!signal.aborted) toast(error.message); } };
  el.onclick = async e => {
    if (e.target.closest('[data-close]')) return modal.close();
    const connect = e.target.closest('[data-connect]'), undo = e.target.closest('[data-undo]'); if (!connect && !undo) return;
    const button = connect || undo; button.disabled = true;
    try { await api('/api/program-links', { method: 'POST', body: JSON.stringify(undo ? { undoId: undo.dataset.undo } : { titleId, programId: connect.dataset.connect }) }); toast(undo ? '직접 연결을 해제했어요.' : '방송표를 기존 프로그램에 연결했어요.'); window.dispatchEvent(new CustomEvent('program-links-saved')); await history(); } catch (error) { toast(error.message); } finally { button.disabled = false; }
  };
}
