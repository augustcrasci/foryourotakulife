import { esc, dateLabel, addDays, eventCard, empty, updateParams, favoriteButton, safeLink } from '../ui.js';
import { readAllPages, calendarRange, onCalendarDay, imasBrand, imasCategory } from '../calendar-data.js';
import { matchesFavoriteScope, favoriteScopeChange, scheduleFavoriteControls } from '../favorite-scopes.js';

const brands = { multi: '합동', as: '765PRO', cg: '신데렐라', ml: '밀리언', sm: 'SideM', sc: '샤이니', gk: '학원마스', other: '기타' };
const categories = { live: '라이브·행사', broadcast: '방송', goods: '굿즈/기타', birthday: '생일', ticket: '티켓' };
const icons = { live: '♪', broadcast: '◉', goods: '◇', birthday: '♧', ticket: '▣' };
function selected(params, key, values) { return new Set(params.has(key) ? params.get(key).split(',').filter(x => x in values) : Object.keys(values)); }
function itemKey(item) { return `${item.id}|${item.date}`; }
function eventButton(item, highlight, compact = false) {
  const category = imasCategory(item), emphasized = category === highlight;
  return `<div class="event-item brand-${imasBrand(item)} ${emphasized ? 'highlight' : ''}"><button class="event-title" data-imas-event="${esc(itemKey(item))}" title="${esc(item.title)}"><span class="event-icon" aria-hidden="true">${icons[category]}</span>${!compact && item.time ? `<span class="event-clock">${esc(item.time)}</span> ` : ''}${esc(item.title)}</button>${favoriteButton(item)}</div>`;
}

export async function mount(el, ctx) {
  const p = ctx.params, today = ctx.status?.today || new Date().toLocaleDateString('en-CA');
  const anchor = /^\d{4}-\d{2}-\d{2}$/.test(p.get('start') || '') && !Number.isNaN(Date.parse(p.get('start'))) ? p.get('start') : today;
  const view = ['week', 'list'].includes(p.get('view')) ? p.get('view') : 'month', range = calendarRange(anchor, view);
  const brandSet = selected(p, 'brands', brands), categorySet = selected(p, 'types', categories), highlight = p.get('highlight') || 'live';
  // Preserve links saved before the native calendar replaced the generic timeline.
  if (!p.has('brands') && p.get('brand') && p.get('brand') !== 'all') { brandSet.clear(); brandSet.add(imasBrand({ brand: p.get('brand') })); }
  if (!p.has('types') && p.get('kind') && p.get('kind') !== 'all') { categorySet.clear(); categorySet.add(imasCategory({ kind: p.get('kind') })); }
  const all = (await readAllPages('/api/events?' + new URLSearchParams({ domain: 'imas', start: range.start, end: range.end, favorites: '0' }), ctx.signal)).filter(x => matchesFavoriteScope(x, p));
  if (ctx.signal.aborted) return;
  const query = (p.get('q') || '').toLocaleLowerCase();
  const events = all.filter(x => brandSet.has(imasBrand(x)) && categorySet.has(imasCategory(x)) && (!query || `${x.title} ${x.brand}`.toLocaleLowerCase().includes(query)));
  const order = (a, b) => Number(imasCategory(b) === highlight) - Number(imasCategory(a) === highlight) || (a.time || '99:99').localeCompare(b.time || '99:99') || a.title.localeCompare(b.title);
  const days = Array.from({ length: Math.round((new Date(range.end) - new Date(range.start)) / 86400000) + 1 }, (_, i) => addDays(range.start, i));
  const chips = (key, values, selection) => Object.entries(values).map(([value, label]) => `<label class="pill-checkbox ${key === 'brands' ? 'brand-' + value : ''}"><input name="${key}" type="checkbox" value="${value}" ${selection.has(value) ? 'checked' : ''}><span>${key === 'brands' ? '<i aria-hidden="true"></i>' : ''}${label}</span></label>`).join('');
  const monthName = `${Number(anchor.slice(0, 4))}년 ${Number(anchor.slice(5, 7))}월`;
  const renderCell = d => {
    const daily = events.filter(x => onCalendarDay(x, d)).sort(order), multi = daily.filter(x => x.endDate && x.endDate !== (x.eventDate || x.date));
    const singles = daily.filter(x => !multi.includes(x));
    const heads = singles.filter(x => imasCategory(x) === highlight || ['live', 'birthday', 'ticket', 'goods'].includes(imasCategory(x)) || !/라디오|ラジオ|radio|매주|毎週/i.test(x.title));
    const dots = singles.filter(x => !heads.includes(x));
    const groups = Object.keys(brands).map(b => [b, multi.filter(x => imasBrand(x) === b)]).filter(([, entries]) => entries.length);
    return `<section class="day-cell ${d.slice(0, 7) !== anchor.slice(0, 7) ? 'other-month' : ''} ${d === today ? 'is-today' : ''}"><div class="date-header"><button class="date-num ${d === today ? 'today-badge' : ''}" data-imas-day="${d}" aria-label="${esc(dateLabel(d))} 일정 ${daily.length}건">${Number(d.slice(8))}</button><span>${daily.length ? daily.length + '건' : ''}</span></div>${groups.map(([b, entries]) => `<button class="long-term-bar brand-${b}" data-imas-group="${d}|${b}" title="${esc(entries.map(x => x.title).join('\n'))}" aria-label="${d} ${brands[b]} 진행 중 ${entries.length}건">${brands[b]} · 진행 중 ${entries.length}</button>`).join('')}${heads.slice(0, 5).map(x => eventButton(x, highlight, true)).join('')}${dots.length ? `<div class="dots-row">${dots.map(x => `<button class="event-dot brand-${imasBrand(x)}" data-imas-event="${esc(itemKey(x))}" title="${esc(x.title)}" aria-label="${esc(x.title)}"></button>`).join('')}</div>` : ''}${heads.length > 5 ? `<button class="more-events" data-imas-day="${d}">+${heads.length - 5}개 더 보기</button>` : ''}</section>`;
  };
  const renderWeek = () => {
    const multi = events.filter(x => x.endDate && x.endDate !== (x.eventDate || x.date));
    return `<div class="week-native-grid">${days.map((d, i) => `<div class="week-date" style="grid-column:${i + 1};grid-row:1"><button class="date-num ${d === today ? 'today-badge' : ''}" data-imas-day="${d}" aria-label="${esc(dateLabel(d))} 일정">${Number(d.slice(8))}</button></div>`).join('')}${multi.map((x, i) => {
      const start = Math.max(0, days.findIndex(d => d >= x.date)), end = days.filter(d => d <= x.endDate).length;
      return `<button class="week-spanning brand-${imasBrand(x)}" style="grid-column:${start + 1}/${end + 1};grid-row:${i + 2}" data-imas-event="${esc(itemKey(x))}">${esc(x.title)}</button>`;
    }).join('')}${days.map((d, i) => `<section class="week-day" style="grid-column:${i + 1};grid-row:${multi.length + 2}">${events.filter(x => x.date === d && !multi.includes(x)).sort(order).map(x => eventButton(x, highlight)).join('') || '<p class="column-empty">당일 일정 없음</p>'}</section>`).join('')}</div>`;
  };
  const renderList = () => {
    const visible = events.filter(x => onCalendarDay(x, range.first) || x.date >= range.first && x.date <= range.last);
    const sorted = [...visible].sort((a, b) => a.date.localeCompare(b.date) || order(a, b));
    const groups = new Map(); for (const item of sorted) { const d = item.date < range.first ? range.first : item.date; if (!groups.has(d)) groups.set(d, []); groups.get(d).push(item); }
    return [...groups].map(([date, entries]) => `<section class="imas-list-group"><h2>${esc(dateLabel(date))}</h2>${entries.map(x => `<article class="list-event brand-${imasBrand(x)}">${favoriteButton(x)}<button class="list-event-title" data-imas-event="${esc(itemKey(x))}">${icons[imasCategory(x)]} ${esc(x.title)}</button><div class="list-event-meta"><span class="list-chip">${brands[imasBrand(x)]}</span><span class="list-chip">${categories[imasCategory(x)]}</span><span>${esc(x.time || '종일·시간 미정')}</span>${x.endDate ? `<span>${esc(x.eventDate || x.date)} ~ ${esc(x.endDate)}</span>` : ''}</div>${safeLink(x.url) ? `<a class="list-link" href="${esc(safeLink(x.url))}" target="_blank" rel="noopener noreferrer">원문 ↗</a>` : ''}</article>`).join('')}</section>`).join('') || empty('표시할 일정이 없어요', '다른 달이나 필터를 선택해 보세요.');
  };
  el.innerHTML = `<div class="imas-native"><div class="native-title"><h1>아이마스 통합 캘린더</h1><div class="inline-controls"><a href="/imas/past" data-nav class="button">지난 라이브·행사</a><a href="/imas/history" data-nav>과거 방송 · 라이브 자료실 ↗</a></div></div><section class="panel header"><div class="month-nav"><button data-imas-period="${range.previous}" aria-label="이전 ${view === 'week' ? '주' : '달'}">‹</button><strong>${view === 'week' ? `${esc(dateLabel(range.start))} – ${esc(dateLabel(range.end))}` : monthName}</strong><button data-imas-period="${range.next}" aria-label="다음 ${view === 'week' ? '주' : '달'}">›</button></div><div class="header-controls"><label class="date-jump"><span class="sr-only">기준 날짜</span><input type="date" name="start" value="${anchor}" aria-label="기준 날짜"></label><button data-imas-period="${today}">오늘</button>${[['month', '월간'], ['week', '주간'], ['list', '리스트']].map(([key, label]) => `<button data-imas-view="${key}" class="${view === key ? 'active' : ''}" aria-pressed="${view === key}">${label}</button>`).join('')}</div></section>
  <form class="panel filter-section" id="imas-native-filter"><div class="filter-row"><span class="filter-label">브랜드</span>${chips('brands', brands, brandSet)}<button type="button" class="filter-all" data-imas-all="brands">${brandSet.size === Object.keys(brands).length ? '전체 해제' : '전체 선택'}</button></div><div class="filter-row"><span class="filter-label">종류</span>${chips('types', categories, categorySet)}<button type="button" class="filter-all" data-imas-all="types">${categorySet.size === Object.keys(categories).length ? '전체 해제' : '전체 선택'}</button></div><div class="filter-row"><label class="filter-label" for="imas-highlight">강조</label><select id="imas-highlight" name="highlight"><option value="none" ${highlight === 'none' ? 'selected' : ''}>강조 없음</option>${Object.entries(categories).map(([key, label]) => `<option value="${key}" ${highlight === key ? 'selected' : ''}>${label} 강조</option>`).join('')}</select><label class="pill-checkbox"><input type="checkbox" name="favorites" ${p.get('favorites') === '1' ? 'checked' : ''}><span>좋아요만 보기</span></label><label class="imas-search"><span class="sr-only">일정 검색</span><input name="q" type="search" value="${esc(p.get('q') || '')}" placeholder="이 달의 일정 검색" maxlength="200"><button type="submit">검색</button></label><button type="button" class="quiet" data-imas-reset>필터 초기화</button></div>${scheduleFavoriteControls(p)}</form>
  <div class="native-result"><strong>${view === 'week' ? '이번 주' : '이 달'} ${events.filter(x => view === 'week' || x.date <= range.last && (x.endDate || x.date) >= range.first).length}건</strong><span>제목은 상세 · 날짜는 하루 일정 · 색 막대는 진행 중인 일정</span></div>
  ${view === 'list' ? renderList() : `<div class="imas-calendar-scroll" role="region" aria-label="아이마스 ${view === 'week' ? '주간' : '월간'} 달력" tabindex="0"><div class="calendar-grid weekday-grid">${['일', '월', '화', '수', '목', '금', '토'].map(d => `<div class="weekday-header">${d}</div>`).join('')}</div>${view === 'week' ? renderWeek() : `<div class="calendar-grid calendar-body">${days.map(renderCell).join('')}</div>`}</div>`}</div>`;
  const change = values => ctx.navigate(updateParams({ ...values, page: null, days: null, kind: null, brand: null }), { replace: true });
  const form = el.querySelector('form');
  form.onsubmit = e => { e.preventDefault(); change({ q: new FormData(form).get('q') }); };
  form.onchange = e => {
    const name = e.target.name;
    if (['brands', 'types'].includes(name)) change({ [name]: [...form.querySelectorAll(`input[name=${name}]:checked`)].map(x => x.value).join(',') || 'none' });
    else if (name !== 'q') change(name.startsWith('favorites') ? favoriteScopeChange(e.target) : { [name]: e.target.value });
  };
  el.querySelector('input[name=start]').onchange = e => { if (e.target.value) change({ start: e.target.value }); };
  const open = (title, items) => {
    const modal = document.querySelector('#detail'), content = document.querySelector('#detail-content');
    content.innerHTML = `<div class="detail-toolbar"><span>${esc(title)} · ${items.length}건</span><button data-imas-close>닫기 ×</button></div><div class="imas-day-detail">${items.map(eventCard).join('') || empty('등록된 일정이 없어요', '다른 날짜를 선택해 보세요.')}</div>`;
    content.onclick = e => { if (e.target.closest('[data-imas-close]')) modal.close(); };
    if (!modal.open) modal.showModal();
  };
  el.addEventListener('click', e => {
    const period = e.target.closest('[data-imas-period]'), mode = e.target.closest('[data-imas-view]'), day = e.target.closest('[data-imas-day]'), item = e.target.closest('[data-imas-event]'), group = e.target.closest('[data-imas-group]'), toggle = e.target.closest('[data-imas-all]');
    if (period) change({ start: period.dataset.imasPeriod });
    if (mode) change({ view: mode.dataset.imasView });
    if (day) open(dateLabel(day.dataset.imasDay), events.filter(x => onCalendarDay(x, day.dataset.imasDay)).sort(order));
    if (item) { const entry = events.find(x => itemKey(x) === item.dataset.imasEvent); if (entry) open('일정 상세', [entry]); }
    if (group) { const [d, b] = group.dataset.imasGroup.split('|'); open(`${dateLabel(d)} · ${brands[b]} 진행 중`, events.filter(x => onCalendarDay(x, d) && imasBrand(x) === b && x.endDate && x.endDate !== (x.eventDate || x.date))); }
    if (toggle) { const key = toggle.dataset.imasAll, values = key === 'brands' ? brands : categories, set = key === 'brands' ? brandSet : categorySet; change({ [key]: set.size === Object.keys(values).length ? 'none' : Object.keys(values).join(',') }); }
    if (e.target.closest('[data-imas-reset]')) ctx.navigate('/imas?' + new URLSearchParams({ start: anchor, view }), { replace: true });
  }, { signal: ctx.signal });
  window.addEventListener('favorite-changed', e => { for (const x of events) if (x.id === e.detail.id) x.favorite = e.detail.favorite; }, { signal: ctx.signal });
}
