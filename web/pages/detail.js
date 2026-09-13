import { paginationTarget } from '../navigation.js';
import { api, esc, sourceNames, favoriteButton, pagination, empty, shortDate, toast } from '../ui.js';
let controller, currentId;
export async function openDetail(id, opener, page = 1) {
  controller?.abort(); controller = new AbortController();
  const signal = controller.signal, dialog = document.querySelector('#detail'), el = document.querySelector('#detail-content'); currentId = id;
  el.innerHTML = '<div class="detail-toolbar"><span>프로그램</span><button data-close aria-label="상세 닫기">닫기 ×</button></div><div class="loading">회차를 불러오고 있어요…</div>';
  if (!dialog.open) dialog.showModal();
  const close = () => { controller?.abort(); opener?.focus(); };
  dialog.onclose = close;
  el.onclick = e => { if (e.target.closest('[data-close]')) dialog.close(); const next = paginationTarget(e.target); if (next) openDetail(id, opener, Number(next.dataset.page)); };
  try {
    const data = await api(`/api/program?id=${encodeURIComponent(id)}&page=${page}`, { signal });
    if (signal.aborted || currentId !== id) return;
    const p = data.program;
    dialog.setAttribute('aria-labelledby', 'detail-title');
    el.innerHTML = `<div class="detail-toolbar"><span>${esc(sourceNames[p.source])} · 프로그램 상세</span><button data-close aria-label="상세 닫기">닫기 ×</button></div><div class="detail-header"><div><span class="eyebrow radio-ink">RADIO ARCHIVE</span><h2 id="detail-title">${esc(p.title)}</h2><p>${esc(p.performers.join(' · ') || '정규 출연자 정보 미등록')}</p></div>${favoriteButton(p)}</div><div class="detail-info"><p>${esc(p.scheduleText || '편성 정보 미정')}</p>${p.description ? `<details><summary>프로그램 소개</summary><p>${esc(p.description)}</p></details>` : ''}${p.url ? `<a class="button" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">프로그램 원문 열기 ↗</a>` : ''}<small>자료 갱신 ${esc(shortDate(p.updatedAt))}</small></div><div class="section-heading"><h3>회차 ${data.total.toLocaleString()}개</h3><small>날짜순 · 날짜 미확정은 원본 목록순</small></div><div class="episode-list">${data.items.map(ep => `<article class="episode-row"><div><div class="meta"><span class="badge ${ep.kind === 'bonus' ? 'imas' : 'radio'}">${ep.kind === 'bonus' ? '추가 방송' : '본편·기타 회차'}</span>${ep.premium ? '<span>회원 전용</span>' : ''}${ep.freePart ? '<span>일부 무료</span>' : ''}<span>${ep.date ? esc(shortDate(ep.date)) : ep.rawDate ? `${esc(ep.rawDate)} · 연도/날짜 미확정` : '날짜 미정'} ${esc(ep.time || '')}</span></div><h4>${esc(ep.title)}</h4>${ep.guests.length ? `<p>회차 출연 정보 ${esc(ep.guests.join(' · '))}</p>` : ''}<div class="episode-state"><button class="record-link" data-review="${esc(ep.id)}">후기 ${ep.reviewCount || 0} · 쓰기</button>${ep.downloadable && !ep.downloaded ? `<button class="primary" data-download="${esc(ep.id)}">다운로드</button>` : ''}<span class="${ep.downloaded ? 'saved' : ''}">${ep.downloaded ? '✓ 기존 보관함에 저장됨' : '저장 내역 없음'}</span>${ep.url ? `<a href="${esc(ep.url)}" target="_blank" rel="noopener noreferrer">${ep.linkLabel} ↗</a>` : ''}</div></div></article>`).join('') || empty('등록된 회차가 없어요', '프로그램 원문에서 공개 여부를 확인해 주세요.')}</div>${pagination(data)}`;
    dialog.scrollTop = 0;
  } catch (error) { if (error.name !== 'AbortError') el.innerHTML = `<div class="detail-toolbar"><span>불러오기 실패</span><button data-close>닫기 ×</button></div><p class="notice">${esc(error.message)}</p>`; }
}
