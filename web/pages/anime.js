import {favoriteTypeSelect,favoriteTypeBadges} from '../favorite-types.js';
import { paginationTarget } from '../navigation.js';
import { api, esc, safeLink, favoriteButton, pagination, empty, updateParams } from '../ui.js';
import { readAllPages, ANIME_DAYS, animeDay, animeTime, animeMatches } from '../calendar-data.js';
const quarters = { WINTER: '1분기', SPRING: '2분기', SUMMER: '3분기', FALL: '4분기' }, states = { currently_airing: '방영 중', not_yet_aired: '방영 예정', finished_airing: '완결' };
const dayLabels = { MON: '월', TUE: '화', WED: '수', THU: '목', FRI: '금', SAT: '토', SUN: '일', UNKNOWN: '요일 미정' };
let catalogCache;
function workCard(w, list = false) {
  const time = animeTime(w), day = animeDay(w);
  return `<article class="anime-card ${list ? 'is-list-card' : ''}"><div class="list-card-main"><div class="card-top"><div class="schedule-line"><span class="schedule-day">${dayLabels[day]}</span><span class="time-badge">${time === '99:99' ? '시간 미정' : time}</span></div>${favoriteButton(w)}</div><h3><button class="title-button" data-work="${esc(w.id)}">${esc(w.title)}</button></h3><p class="title-secondary">${esc(w.subtitle)}</p>${favoriteTypeBadges(w,true)}<div class="meta-row"><span class="pill">${esc(w.mediaType.toUpperCase())}</span><span class="pill">${states[w.status] || esc(w.status)}</span>${w.year ? `<span class="pill">${w.year} ${quarters[w.quarter] || ''}</span>` : ''}</div></div>${list ? `<aside class="list-card-side"><div data-work-preview="${esc(w.id)}" class="credit-preview"><span class="muted">제작·출연 정보 확인 중…</span></div><button data-work="${esc(w.id)}">작품 상세 · 감상 기록 →</button>${safeLink(w.url) ? `<a href="${esc(safeLink(w.url))}" target="_blank" rel="noopener noreferrer">공식 사이트 ↗</a>` : ''}</aside>` : ''}</article>`;
}
export async function mount(el, ctx) {
  const p = ctx.params, view = ['list', 'movies', 'finished'].includes(p.get('view')) ? p.get('view') : 'board';
  const status = ['currently_airing', 'not_yet_aired', 'finished_airing'].includes(p.get('status')) ? p.get('status') : 'currently_airing';
  const filters = { view, status, year: p.get('year') || '', quarter: p.get('quarter') || '', media: p.get('media') || '', day: p.get('day') || '', only: p.get('favorites') === '1' };
  const stamp = ctx.status?.sources?.find(s => s.id === 'anime')?.indexedAt || '', query = p.get('q') || '';
  if (!catalogCache || catalogCache.stamp !== stamp || Date.now() - catalogCache.time > 300000) {
    const items = await readAllPages('/api/works', ctx.signal);
    catalogCache = { items, stamp, time: Date.now() };
  }
  const [favorites, matches] = await Promise.all([readAllPages('/api/works?favorites=1', ctx.signal), query ? readAllPages('/api/works?' + new URLSearchParams({ q: query }), ctx.signal) : null]);
  if (ctx.signal.aborted) return;
  const favoriteMap = new Map(favorites.map(x => [x.id, x])), ids = new Set(favorites.map(x => x.id)), matchIds = matches && new Set(matches.map(x => x.id));
  const catalog = catalogCache.items.map(x => ({ ...x, favorite: ids.has(x.id), directFavorite: favoriteMap.get(x.id)?.directFavorite ?? false, relatedFavorite: favoriteMap.get(x.id)?.relatedFavorite ?? false, favoriteTypes:favoriteMap.get(x.id)?.favoriteTypes||[] }));
  const items = catalog.filter(w => (!matchIds || matchIds.has(w.id)) && animeMatches(w, filters) && (!filters.only || !p.get('favoriteType') || p.get('favoriteType')==='all' || w.favoriteTypes.includes(p.get('favoriteType')))).sort((a, b) => animeTime(a).localeCompare(animeTime(b)) || a.title.localeCompare(b.title));
  const limit = 24, page = Math.min(Math.max(Number(p.get('page')) || 1, 1), Math.max(1, Math.ceil(items.length / limit))), shown = view === 'board' ? items : items.slice((page - 1) * limit, page * limit);
  const chips = (name, values, selected) => values.map(([key, text]) => `<button type="button" class="switch-btn ${key === selected ? 'is-active' : ''}" data-anime-filter="${name}" data-choice="${key}" aria-pressed="${key === selected}">${text}</button>`).join('');
  const years = [...new Set(catalog.map(w => w.year).filter(Boolean))].sort((a, b) => b - a);
  const source = ctx.status?.sources?.find(s => s.id === 'anime');
  el.innerHTML = `<div class="anime-native"><section class="hero panel"><div class="hero-copy"><p class="hero-eyebrow">애니메이션 캘린더</p><h1>일본 최속 방영표</h1><p>요일별 방영표부터 극장판, 완결작까지.</p></div><div class="hero-meta"><div class="meta-block"><span>현재 방영작</span><strong>${catalog.filter(w => w.status === 'currently_airing' && w.mediaType !== 'movie').length}</strong></div><div class="meta-block"><span>완결작 DB</span><strong>${catalog.filter(w => w.status === 'finished_airing').length.toLocaleString()}</strong></div><div class="meta-block"><span>DB 업데이트</span><strong class="meta-date">${esc((source?.updatedAt || source?.indexedAt || '').slice(0, 10) || '저장 자료')}</strong></div></div></section>
  <form class="toolbar panel" id="anime-native-filter"><div class="toolbar-row toolbar-top-row"><label class="search-box"><span class="sr-only">작품·스태프·스튜디오 검색</span><input name="q" type="search" maxlength="200" placeholder="제목, 성우, 스태프, 스튜디오 검색" value="${esc(query)}"><button type="submit">검색</button></label><label class="toggle"><input type="checkbox" name="favorites" ${filters.only ? 'checked' : ''}>좋아요만 보기</label>${favoriteTypeSelect(p.get('favoriteType')||'all',true)}<a href="/interests" data-nav class="button">☆ 내 관심</a></div>
  <div class="toolbar-row"><div class="view-switch major-switch" aria-label="작품 보기">${chips('view', [['board', '요일별 방영표'], ['list', '리스트'], ['movies', '극장판'], ['finished', '완결작']], view)}</div></div>
  <div class="toolbar-row">${view !== 'finished' ? `<div class="view-switch" aria-label="방영 상태">${chips('status', [['currently_airing', view === 'movies' ? '상영 중' : '방영 중'], ['not_yet_aired', view === 'movies' ? '개봉 예정' : '방영 예정'], ...(view === 'movies' ? [['finished_airing', '개봉작 전체']] : [])], status)}</div>` : ''}${view === 'board' || view === 'list' ? `<div class="day-filters" aria-label="방영 요일">${chips('day', [['', '전체 요일'], ...ANIME_DAYS.map(d => [d, dayLabels[d]]), ['UNKNOWN', '미정']], filters.day)}</div>` : ''}</div>
  <div class="toolbar-row toolbar-filters"><label class="filter-select">연도<select name="year"><option value="">전체 연도</option>${years.map(y => `<option value="${y}" ${String(y) === filters.year ? 'selected' : ''}>${y}년</option>`).join('')}</select></label><div class="day-filters" aria-label="분기">${chips('quarter', [['', '전체 분기'], ...Object.entries(quarters)], filters.quarter)}</div>${view !== 'movies' ? `<div class="day-filters" aria-label="매체">${chips('media', [['', '전체 매체'], ['tv', 'TV'], ['ona', 'ONA'], ['ova', 'OVA'], ['special', '스페셜'], ...(view === 'finished' ? [['movie', '극장판']] : [])], filters.media)}</div>` : ''}<button type="button" class="quiet" data-anime-reset>필터 초기화</button></div></form>
  <div class="native-result"><strong>${view === 'finished' ? '완결작' : view === 'movies' ? '극장판' : states[status]} ${items.length.toLocaleString()}작품</strong><span>${view === 'board' ? '시간순 · 일본 최속 편성 기준 · 제목을 누르면 상세' : '작품을 누르면 상세와 감상 기록'}</span></div>
  ${items.length ? view === 'board' ? `<div class="board-scroll" role="region" aria-label="애니메이션 요일별 방영표" tabindex="0"><div class="board-grid ${filters.day ? 'compact' : ''}">${(filters.day ? [filters.day] : ANIME_DAYS).map(d => `<section class="day-column day-${d.toLowerCase()}"><div class="day-head"><h2>${dayLabels[d]}<small>${d === 'UNKNOWN' ? '' : '요일'}</small></h2><span class="day-count">${items.filter(w => animeDay(w) === d).length}</span></div><div class="anime-stack">${items.filter(w => animeDay(w) === d).map(w => workCard(w)).join('') || '<p class="column-empty">등록된 작품이 없어요</p>'}</div></section>`).join('')}</div></div>${!filters.day && items.some(w => animeDay(w) === 'UNKNOWN') ? `<section class="undated-group"><h2>요일 미정 · 공개 예정</h2><div class="finished-grid">${items.filter(w => animeDay(w) === 'UNKNOWN').map(w => workCard(w)).join('')}</div></section>` : ''}` : `<div class="${view === 'list' ? 'list-wrap' : 'finished-grid'}">${shown.map(w => workCard(w, view === 'list')).join('')}</div>${pagination({ total: items.length, page, limit })}` : empty('조건에 맞는 작품이 없어요', '방영 상태나 연도·분기 필터를 바꿔 보세요.')}
  <div class="summary-strip panel"><span>TV·ONA·OVA · 저장된 편성 기준</span><span>24시 이후 표기는 원본의 방송 요일을 유지합니다.</span></div></div>`;
  const change = values => ctx.navigate(updateParams({ ...values, page: null, start: null }), { replace: true });
  el.querySelector('form').onsubmit = e => { e.preventDefault(); change({ q: new FormData(e.currentTarget).get('q') }); };
  el.querySelector('form').onchange = e => { if (e.target.name === 'q') return; if(e.target.name==='favoriteType'){change({favoriteType:e.target.value,favorites:'1'});return;} change({ [e.target.name]: e.target.name === 'favorites' ? (e.target.checked ? '1' : null) : e.target.value }); };
  el.addEventListener('click', e => {
    const filter = e.target.closest('[data-anime-filter]'), pg = paginationTarget(e.target);
    if (filter) change({ [filter.dataset.animeFilter]: filter.dataset.choice, ...(filter.dataset.animeFilter === 'view' ? { day: null, media: null, status: null } : {}) });
    if (e.target.closest('[data-anime-reset]')) ctx.navigate('/anime?view=' + view, { replace: true });
    if (pg) ctx.navigate(updateParams({ page: pg.dataset.page }), { replace: true });
  }, { signal: ctx.signal });
  // Only the visible list cards need the larger credits payload.
  if (view === 'list') void (async () => {
    for (let i = 0; i < shown.length && !ctx.signal.aborted; i += 4) await Promise.all(shown.slice(i, i + 4).map(async w => {
      const target = [...el.querySelectorAll('[data-work-preview]')].find(x => x.dataset.workPreview === w.id);
      try {
        const detail = await api('/api/work?id=' + encodeURIComponent(w.id), { signal: ctx.signal });
        if (ctx.signal.aborted || !target?.isConnected) return;
        target.innerHTML = `<p><b>제작</b> ${esc(detail.studios?.join(' · ') || '정보 없음')}</p><p><b>출연</b> ${esc(detail.people?.slice(0, 3).map(x => x.name).join(' · ') || '정보 없음')}</p>`;
      } catch (error) { if (error.name !== 'AbortError' && target?.isConnected) target.textContent = '제작·출연 정보는 작품 상세에서 확인해 주세요.'; }
    }));
  })();
}

export async function openWork(id) {
  const modal = document.querySelector('#detail'), el = document.querySelector('#detail-content');
  el.innerHTML = '<div class="detail-toolbar"><span>작품 상세</span><button data-close>닫기 ×</button></div><div class="loading">작품을 불러옵니다…</div>'; if (!modal.open) modal.showModal();
  const controller = new AbortController(), signal = controller.signal; modal.onclose = () => controller.abort(); el.onclick = e => { if (e.target.closest('[data-close]')) modal.close(); };
  try {
    const [work, targets] = await Promise.all([api(`/api/work?id=${encodeURIComponent(id)}`, { signal }), api(`/api/targets?parentId=${encodeURIComponent(id)}`, { signal })]); if (signal.aborted) return;
    el.innerHTML = `<div class="detail-toolbar"><span>애니메이션 · 작품 상세</span><button data-close>닫기 ×</button></div><div class="detail-header"><div><span class="badge anime">${esc(states[work.status])}</span><h2>${esc(work.title)}</h2><p>${esc(work.subtitle)}</p></div>${favoriteButton(work)}</div><div class="detail-info"><p>${(work.studioFavorites||[]).map(x=>`${esc(x.title)} ${favoriteButton(x)}`).join(' · ')||esc(work.studios.join(' · '))}</p><p>${esc(work.scheduleText.replace('99:99', '시간 미정'))} · 화수는 자동 확정하지 않습니다.</p>${work.synopsis ? `<details><summary>줄거리</summary><p>${esc(work.synopsis)}</p></details>` : ''}${work.url ? `<a class="button" href="${esc(work.url)}" target="_blank" rel="noopener noreferrer">작품 원문 ↗</a>` : ''}</div><section class="record-existing"><h3>회차와 감상 기록</h3><button id="add-anime-episode" class="primary">회차 추가 · 후기 쓰기</button><div>${targets.items.map(t => `<p><button class="text-link" data-target="${esc(t.id)}">${esc(t.title)} · ${esc(t.eventDate || '방영일 미정')}</button></p>`).join('') || '<p class="muted">아직 연결한 회차가 없습니다.</p>'}</div></section><section class="record-existing"><h3>캐스트</h3><div class="people-list">${work.people.map(p => `<p><strong><a href="/people?q=${encodeURIComponent(p.name)}" data-nav>${esc(p.name)}</a></strong><span>${esc(p.character)}</span></p>`).join('') || '캐스트 정보 없음'}</div><details><summary>스태프</summary>${work.staff.map(p => `<p>${esc(p.name)} · ${esc(p.role)}</p>`).join('')}</details></section>`;
    el.querySelector('#add-anime-episode').onclick = async () => { const { createManualTarget } = await import('./records.js'); createManualTarget({ domain: 'anime', parentId: work.id, parentTitle: work.title }); };
    el.addEventListener('click', async e => { const target = e.target.closest('[data-target]'); if (target) { const { openRecord } = await import('./records.js'); openRecord(target.dataset.target); } }, { signal });
  } catch (error) { if (error.name !== 'AbortError') el.innerHTML = `<div class="detail-toolbar"><span>작품 상세</span><button data-close>닫기 ×</button></div><p class="notice">${esc(error.message)}</p>`; }
}
