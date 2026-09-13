import { isPublic } from '../public-client.js';
import { api, esc, safeLink, empty, pagination, updateParams, addDays, eventCard } from '../ui.js';
import { paginationTarget } from '../navigation.js';
import { openHistory } from './history.js';

const categories = [['1', '아이마스 공식'], ['2', '765AS 성우'], ['3', 'DS 성우'], ['5', '신데렐라 성우'], ['6', '밀리언 성우'], ['4', 'SideM 성우'], ['8', '무대 배우'], ['7', '샤이니 성우'], ['9', '학원마스 성우'], ['0', '기타']];
const href = values => '/radio?' + new URLSearchParams({ view: 'imasdb', ...values });
const external = (url, text) => safeLink(url) ? `<a class="button" href="${esc(safeLink(url))}" target="_blank" rel="noopener noreferrer">${text} ↗</a>` : '';
const people = item => `<p class="program-cast-label">${/交代|週替|月替/.test(item.notes || '') ? '교대 출연 프로그램 · 회차별 출연진은 아래 편성표에서 확인' : '프로그램 진행자'}</p><div class="program-cast">${item.personalities?.length ? item.personalities.map(p => `<a href="${esc('/people?q=' + encodeURIComponent(p.name))}" data-nav title="${esc(p.credit)}">${esc(p.name)}${p.credit ? `<small>${esc(p.credit)}</small>` : ''}</a>`).join('') : `<span class="muted">${esc(item.personalityText || '고정 진행자 정보 미등록 · 교대 출연은 프로그램 설명에서 확인')}</span>`}</div>${item.personalities?.length && item.personalityText ? `<p class="cast-source-text">${esc(item.personalityText)}</p>` : ''}`;

export async function mount(el, ctx) {
  const titleId = /^\d+$/.test(ctx.params.get('titleId') || '') ? ctx.params.get('titleId') : '', category = ctx.params.get('categoryId') || '';
  const source = titleId ? `https://imas-db.jp/bangumi/title/${titleId}` : category ? `https://imas-db.jp/bangumi/title/category/${category}` : 'https://imas-db.jp/bangumi/title/';
  try {
    if (titleId) return await program(el, ctx, titleId);
    const p = new URLSearchParams(ctx.params); p.set('kind', 'programs'); p.set('limit', '36');
    const data = await api('/api/history?' + p, { signal: ctx.signal }); if (ctx.signal.aborted) return;
    el.innerHTML = `<div class="broadcast-directory"><section class="page-heading"><div><div class="eyebrow">PROGRAMS & CAST</div><h1>아이마스 캐스트 방송 찾기</h1><p>카테고리에서 방송을 고르고, 진행자와 회차별 출연 내용을 확인하세요.</p></div><a href="/radio" data-nav class="button">← 라디오 프로그램으로 돌아가기</a></section><nav class="view-tabs"><a href="/radio?view=cast" data-nav>캐스트 방송 · 요일별</a><a href="/radio?view=imasdb" data-nav class="active">전체 프로그램·캐스트 사전</a></nav><nav class="category-tabs" aria-label="프로그램 카테고리">${[['', '전체'], ...categories].map(([id, label]) => `<a href="${esc(href({ categoryId: id }))}" data-nav ${id === category ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav><form class="filter-panel filter-line" id="broadcast-search"><label class="search"><input name="q" type="search" maxlength="200" placeholder="프로그램 제목 또는 진행자 이름" aria-label="프로그램 제목 또는 진행자 이름" value="${esc(ctx.params.get('q') || '')}"><button type="submit">찾기</button></label><button type="button" id="refresh-programs">${category ? '이 카테고리' : '전체 카테고리'} 자료 갱신</button>${external(source, '카테고리 원문')}</form><p id="program-status" class="muted" role="status"></p><div class="results-heading"><h2>${data.total.toLocaleString()}개 프로그램</h2><p>종영 프로그램 포함 · 제목을 누르면 해당 방송 상세</p></div><div class="broadcast-grid">${data.items.map(x => `<article class="broadcast-card"><div class="meta"><span>${esc(categories.find(([id]) => id === x.categoryId)?.[1] || x.categoryLabel)}</span><span>${esc(x.station)}</span></div><h2><a href="${esc(href({ titleId: x.titleId }))}" data-nav>${esc(x.title)}</a></h2>${people(x)}<div class="broadcast-foot"><small>${x.firstEnd ? `첫 방영 종료 ${esc(x.firstEnd)}` : x.nextBroadcast ? `다음 방송 ${esc(x.nextBroadcast)}` : '현재 편성은 방송 상세에서 확인'}</small><a href="${esc(href({ titleId: x.titleId }))}" data-nav>방송·출연진 보기 →</a></div></article>`).join('') || empty('표시할 프로그램이 없어요', '카테고리를 바꾸거나 자료를 갱신해 주세요.')}</div>${pagination(data)}</div>`;
    el.querySelector('form').onsubmit = e => { e.preventDefault(); ctx.navigate(updateParams({ q: new FormData(e.currentTarget).get('q'), page: null }), { replace: true }); };
    el.querySelector('#refresh-programs').onclick = async e => {
      e.target.disabled = true; const state = el.querySelector('#program-status');
      try {
        const targets = category ? categories.filter(([id]) => id === category) : categories;
        for (const [id, label] of targets) { if (ctx.signal.aborted) return; state.textContent = `${label} 프로그램을 확인하고 있어요…`; await api('/api/history/collect', { method: 'POST', body: JSON.stringify({ kind: 'programs', url: `https://imas-db.jp/bangumi/title/category/${id}` }), signal: ctx.signal }); }
        if (!ctx.signal.aborted) ctx.reload();
      } catch (error) { if (error.name !== 'AbortError') state.textContent = error.message; }
      finally { e.target.disabled = false; }
    };
    el.addEventListener('click', e => { const pg = paginationTarget(e.target); if (pg) ctx.navigate(updateParams({ page: pg.dataset.page }), { replace: true }); }, { signal: ctx.signal });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    el.innerHTML = `<section class="page-heading"><div><h1>${titleId ? '방송 상세' : '아이마스·성우 방송'}</h1><p>방송별 출연진과 회차 자료</p></div></section><div class="notice">프로그램 자료 기능을 아직 불러오지 못했습니다. ${esc(error.message)}</div><div class="settings-block"><h2>${titleId ? '선택한 방송 페이지' : '카테고리별 방송 목록'}</h2><p>아래에서 해당 방송의 원문을 바로 열 수 있습니다.</p>${external(source, titleId ? '이 방송 상세 열기' : '프로그램 목록 열기')}<a class="button" href="/radio" data-nav>라디오로 돌아가기</a></div>`;
  }
}
async function program(el, ctx, titleId) {
  const query = new URLSearchParams({ titleId, limit: '20', page: ctx.params.get('page') || '1' });
  const today = ctx.status?.today || new Date().toLocaleDateString('en-CA');
  const range = new URLSearchParams({ domain: 'imasdb', titleId, start: addDays(today, -7), end: addDays(today, 30), limit: '100' });
  const [profiles, catalog, episodes, broadcasts] = await Promise.all([api(`/api/history?kind=profile&titleId=${titleId}`, { signal: ctx.signal }), api(`/api/history?kind=programs&titleId=${titleId}`, { signal: ctx.signal }), api('/api/history?kind=episodes&' + query, { signal: ctx.signal }), api('/api/events?' + range, { signal: ctx.signal })]);
  if (ctx.signal.aborted) return;
  const item = { title: `프로그램 ${titleId}`, sourceUrl: `https://imas-db.jp/bangumi/title/${titleId}`, ...(catalog.items[0] || {}), ...(profiles.items[0] || {}) };
  el.innerHTML = `<div class="broadcast-directory"><a class="back-link" href="${esc(href({ categoryId: item.categoryId || '' }))}" data-nav>← ${esc(categories.find(([id]) => id === item.categoryId)?.[1] || '전체')} 방송 목록</a><section class="broadcast-profile panel"><div class="meta">${esc(item.categoryLabel || '')}</div><h1>${esc(item.title)}</h1>${people(item)}<div class="profile-links">${external(item.officialUrl, '이 방송의 공식 페이지')}${(item.listenLinks || []).map(x => external(x.url, esc(x.label))).join('')}${external(item.sourceUrl, '프로그램 정보 원문')}</div>${item.notes ? `<details class="profile-notes"><summary>${/交代|週替|月替/.test(item.notes || '') ? '교대 출연·과거 진행 이력 원문' : '방송 설명 원문'}</summary><p>${esc(item.notes)}</p></details>` : ''}<p id="program-status" role="status" class="muted">${profiles.items.length ? '정규 진행자와 회차별 게스트·본문 등장 인물은 구분해서 표시합니다.' : '프로그램 소개와 공식 방송 링크를 확인하고 있어요…'}</p><button id="profile-refresh">프로그램 소개 갱신</button></section><section class="program-broadcasts"><div class="results-heading"><div><h2>편성표 · 회차별 출연 정보</h2><p>${esc(range.get('start'))} ~ ${esc(range.get('end'))} · ${broadcasts.total}건</p></div></div>${broadcasts.items.length ? `<div class="broadcast-appearances">${broadcasts.items.map(x => `<section><h3 class="broadcast-date">${esc(x.date)}</h3>${eventCard(x)}</section>`).join('')}</div>` : '<p class="notice subtle">이 기간에 등록된 방송 편성이 없습니다.</p>'}</section><div class="results-heading"><div><h2>방송 회차 · ${episodes.total.toLocaleString()}개</h2><p>방송 내용에서 게스트·출연·결석 정보를 확인하세요.</p></div><button id="episodes-refresh">이 방송의 회차 가져오기</button></div><div class="program-episodes">${episodes.items.map(x => `<article class="history-card"><div class="meta"><span>${esc(x.rawDate || x.date)}</span><span>${{ main: '본편', bonus: '추가 방송', special: '특별 방송' }[x.category] || ''}</span></div><h3><button class="text-link" data-history="${esc(x.id)}">${esc(x.title)}</button></h3><p>${esc(x.notes || '방송 내용 미등록')}</p><button data-history="${esc(x.id)}">방송 내용 · 등장 인물 보기 →</button></article>`).join('') || empty('아직 보관한 회차가 없어요', '이 방송의 회차 가져오기를 누르면 지난 방송 내용도 볼 수 있어요.')}</div>${pagination(episodes)}</div>`;
  const collect = async (kind, button) => {
    if (button.disabled) return; button.disabled = true;
    const state = el.querySelector('#program-status'); state.textContent = kind === 'profile' ? '프로그램 소개를 가져오고 있어요…' : '회차와 방송 내용을 가져오고 있어요…';
    try { await api('/api/history/collect', { method: 'POST', body: JSON.stringify({ kind, url: `https://imas-db.jp/bangumi/title/${titleId}${kind === 'episodes' ? '/program' : ''}` }), signal: ctx.signal }); if (!ctx.signal.aborted) ctx.reload(); }
    catch (error) { if (error.name !== 'AbortError') state.textContent = error.message; }
    finally { button.disabled = false; }
  };
  el.querySelector('#profile-refresh').onclick = e => collect('profile', e.target);
  el.querySelector('#episodes-refresh').onclick = e => collect('episodes', e.target);
  el.addEventListener('click', e => { const row = e.target.closest('[data-history]'), pg = paginationTarget(e.target); if (row) openHistory(row.dataset.history); if (pg) ctx.navigate(updateParams({ page: pg.dataset.page }), { replace: true }); }, { signal: ctx.signal });
  if (!isPublic && !profiles.items.length) void collect('profile', el.querySelector('#profile-refresh'));
}
