import { api, esc, safeLink, favoriteButton, updateParams, empty, brandClass } from '../ui.js';
import { applicationState, applicationMatches } from '../applications-data.js';

const states = { soon: '7일 이내 마감', open: '접수 기한 있음', upcoming: '접수 시작 전', unknown: '기한 확인 필요', closed: '마감된 접수' };
export async function mount(el, ctx) {
  const data = await api('/api/applications', { signal: ctx.signal });
  if (ctx.signal.aborted) return;
  const p = ctx.params, now = Date.now();
  const select = (name, label, options, fallback = '') => `<label>${label}<select name="${name}">${options.map(([value, text]) => `<option value="${value}" ${(p.get(name) || fallback) === value ? 'selected' : ''}>${text}</option>`).join('')}</select></label>`;
  const items = data.items.filter(x => applicationMatches(x, p, now)).sort((a, b) => `${a.date || '9999'} ${a.time || '99:99'}`.localeCompare(`${b.date || '9999'} ${b.time || '99:99'}`));
  const row = (item, index) => {
    const title = item.source === 'imas' ? item.title.split(' · ')[0] : item.title;
    let phase = item.phase || (item.source === 'imas' ? item.title.split(' · ').slice(1).join(' · ') : '');
    if (phase.startsWith(title)) phase = phase.slice(title.length).trim();
    const detailId = `application-detail-${index}`;
    return `<article class="application-row ${brandClass(item.brand)}">
      <div class="application-deadline">${item.date ? `<span>${esc(item.date)}</span><small>${esc(item.time || '시간 미정')} 마감</small>` : '<span>기한 미정</span><small>원문 확인 필요</small>'}</div>
      <div class="application-title"><h3>${esc(title)}</h3><div class="application-meta"><span class="badge">${item.source === 'imas' ? '아이마스' : '온센'}</span><span>${esc(item.brand || item.programTitle || '')}</span>${item.note ? `<span class="application-condition">${esc(item.note)}</span>` : ''}</div></div>
      <p class="application-phase">${esc(phase || '접수 안내')}</p>
      <div class="application-actions">${favoriteButton(item)}${safeLink(item.url) ? `<a class="button" href="${esc(safeLink(item.url))}" target="_blank" rel="noopener noreferrer" aria-label="${esc(title)} 응모·접수 안내">접수 ↗</a>` : ''}<button type="button" data-application-expand aria-expanded="false" aria-controls="${detailId}" aria-label="${esc(title)} 접수 상세">상세 ▾</button></div>
      <div class="application-detail" id="${detailId}" hidden>${item.startAt ? `<p><b>접수 시작</b> ${esc(item.startAt.replace('T', ' ').replace(/:00\+09:00$/, ''))}</p>` : ''}${item.rawPeriod ? `<p><b>접수 원문</b> ${esc(item.rawPeriod)}</p>` : ''}${item.holdingText ? `<p class="application-holding"><b>행사 일시</b> ${esc(item.holdingText)}</p>` : ''}${safeLink(item.sourceUrl) && item.sourceUrl !== item.url ? `<a href="${esc(safeLink(item.sourceUrl))}" target="_blank" rel="noopener noreferrer">행사 원문 ↗</a>` : ''}<small class="muted">자료 확인 ${esc((item.updatedAt || '').slice(0, 10) || '시각 미상')}</small></div>
    </article>`;
  };
  el.innerHTML = `<section class="page-heading"><div><h1>티켓·응모</h1><p>아이마스와 온센의 선행 추첨·일반 판매·응모 안내를 마감순으로 모았습니다.</p></div></section><form class="filter-panel filter-line" id="application-filter">${select('source','출처',[['','전체'],['imas','아이마스'],['onsen-tickets','온센']])}${select('state','접수 상태',[['current','현재·예정'],['open','기한 있는 접수'],['upcoming','시작 전'],['unknown','기한 확인 필요'],['closed','마감됨'],['all','전체']], 'current')}${select('type','종류',[['','전체'],['ticket','티켓'],['giveaway','경품 응모'],['info','행사·응모 안내']])}<label>검색<input type="search" name="q" value="${esc(p.get('q') || '')}" placeholder="행사·프로그램·출연진" maxlength="200"></label><label class="toggle"><input name="favorites" type="checkbox" ${p.get('favorites') === '1' ? 'checked' : ''}>내 관심만</label><button type="submit">검색</button><span>${items.length}건</span></form><p class="calendar-help">접수 기간 기준 표시입니다. 완매·추가 공지·회원 조건은 연결된 공식 안내에서 확인하세요. 연도나 종료 시간이 불명확한 항목은 임의로 채우지 않습니다.</p><div class="application-source-status">${data.sources.map(s => `<span>${s.id === 'imas' ? '아이마스' : '온센'} · ${esc((s.updatedAt || '').slice(0, 10) || '아직 수집하지 않음')}${s.error ? ' · 갱신 실패, 이전 자료 표시' : ''}</span>`).join('')}</div>${Object.entries(states).map(([state,label]) => { const group = items.filter(x => applicationState(x, now) === state); return group.length ? `<details class="application-group" data-application-state="${state}" ${['unknown','closed'].includes(state) && p.get('state') !== state ? '' : 'open'}><summary>${label}<span>${group.length}건</span></summary><div class="application-list">${group.map(item => row(item, items.indexOf(item))).join('')}</div></details>` : ''; }).join('') || empty('표시할 접수가 없어요', data.total ? '출처·관심·접수 상태 필터를 바꿔 보세요.' : '티켓·응모 갱신으로 자료를 불러와 주세요.')}`;
  el.addEventListener('click', e => {
    const button = e.target.closest('[data-application-expand]');
    if (!button) return;
    const detail = document.getElementById(button.getAttribute('aria-controls'));
    detail.hidden = !detail.hidden;
    button.setAttribute('aria-expanded', String(!detail.hidden));
    button.textContent = detail.hidden ? '상세 ▾' : '접기 ▴';
  }, { signal: ctx.signal });
  const form = el.querySelector('form');
  form.onchange = e => { if (e.target.name !== 'q') ctx.navigate(updateParams({ [e.target.name]: e.target.name === 'favorites' ? e.target.checked ? '1' : null : e.target.value }), { replace: true }); };
  form.onsubmit = e => { e.preventDefault(); ctx.navigate(updateParams({ q: new FormData(form).get('q') }), { replace: true }); };
  window.addEventListener('favorite-changed', () => ctx.reload(), { signal: ctx.signal });
}
