import { calendarCards, calendarCardLabel } from '../calendar-cards.js';
import { domainFavoriteControl, scheduleFavoriteControls, matchesFavoriteScope, favoriteScopeChange } from '../favorite-scopes.js';
import { esc, dateLabel, addDays, monday, eventCard, favoriteToggle, updateParams, brandClass, sourceClass, kinds } from '../ui.js';
import { readAllPages, onCalendarDay } from '../calendar-data.js';

export function calendarDays(items, start, end) {
  const days = [];
  for (let date = start; date <= end; date = addDays(date, 1)) days.push({ date, items: items.filter(item => onCalendarDay(item, date)) });
  return days;
}

export function isLongSchedule(item) {
  return item.source === 'imas' && item.endDate && (Date.parse(item.endDate) - Date.parse(item.eventDate || item.date)) / 86400000 >= 6;
}
export function calendarPriority(item) { return item.source === 'imas' ? ({ birthday: 0, event: 1 }[item.kind] ?? 2) : item.source === 'anime' ? 4 : item.source === 'imasdb' ? 5 : 3; }
export async function mount(el, ctx) {
  const p = ctx.params, today = ctx.status?.today || new Date().toLocaleDateString('en-CA');
  const anchor = p.get('start') || today, view = p.get('days') === '1' ? 'day' : ['day', 'list', 'month'].includes(p.get('view')) ? p.get('view') : 'week';
  const first = anchor.slice(0, 7) + '-01', last = addDays(new Date(Date.UTC(Number(anchor.slice(0, 4)), Number(anchor.slice(5, 7)), 1)).toISOString().slice(0, 10), -1);
  const start = view === 'day' ? anchor : monday(view === 'month' ? first : anchor), end = view === 'day' ? anchor : view === 'month' ? addDays(monday(last), 6) : addDays(start, 6);
  const previous = view === 'month' ? addDays(first, -1) : addDays(start, view === 'day' ? -1 : -7), next = view === 'month' ? addDays(last, 1) : addDays(start, view === 'day' ? 1 : 7);
  const params = new URLSearchParams({ start, end, domain: p.get('domain') || 'all', favorites: '0', kind: p.get('kind') || 'all', brand: p.get('brand') || 'all' });
  const items = (await readAllPages('/api/events?' + params, ctx.signal)).filter(item => matchesFavoriteScope(item, p));
  if (ctx.signal.aborted) return;
  const detailItems = new Map(), together = p.get('together') !== '0';
  const longItems = items.filter(isLongSchedule), days = calendarDays(items.filter(item => !isLongSchedule(item)).sort((a, b) => calendarPriority(a) - calendarPriority(b)), start, end), labels = { birthday: '생일', live: '라이브·이벤트', other: '기타 일정', radio: '라디오', anime: '애니메이션', imasdb: '캐스트 방송' };
  const groupKey = card => card.domain === 'imas' ? card.primary.kind === 'birthday' ? 'birthday' : card.primary.kind === 'event' ? 'live' : 'other' : card.domain;
  const dayPanel = day => {
    const cards = calendarCards(day.items, together);
    return `<section class="unified-day ${day.date === today ? 'is-today' : ''}" data-calendar-date="${day.date}"><header><h2>${esc(dateLabel(day.date))}</h2><span>${cards.length}개</span></header>${Object.entries(labels).map(([key, label]) => {
      const rows = cards.filter(card => groupKey(card) === key);
      if (!rows.length) return '';
      return `<details class="unified-category ${key}" open><summary>${label}<span>${rows.length}</span></summary><div>${rows.map((card, i) => {
        const item = card.primary, detailKey = `${day.date}|${card.key}`;
        detailItems.set(detailKey, card.items);
        const time = (item.eventDate || item.date) < day.date ? '진행 중' : item.time || (item.kind === 'birthday' ? '종일' : item.kind === 'scheduleHint' ? '요일 참고 · 공개 미확인' : '시간 미정');
        return `<div class="unified-entry" ${i >= 3 ? 'hidden data-calendar-extra' : ''}><details class="calendar-event ${brandClass(item.brand)} ${sourceClass(card.source)} ${card.domain}"><summary><span class="calendar-entry-meta"><span class="calendar-time">${esc(time)}</span><span class="calendar-card-label" aria-label="일정 분류">${esc(calendarCardLabel(item, card.source, card.hasCast))}</span></span><span class="calendar-title">${esc(card.title)}</span>${card.items.length > 1 ? `<span class="calendar-group-count">회차·편성 ${card.items.length}건 함께 보기</span>` : ''}</summary><div class="calendar-event-detail" data-calendar-detail="${esc(detailKey)}"></div></details></div>`;
      }).join('')}</div>${rows.length > 3 ? `<button class="calendar-more" data-calendar-more>${rows.length - 3}개 더 보기</button>` : ''}</details>`;
    }).join('') || '<p class="calendar-empty">일정 없음</p>'}</section>`;
  };
  el.innerHTML = `<section class="page-heading"><div><div class="eyebrow">${view === 'day' ? 'THIS DAY' : view === 'month' ? 'THIS MONTH' : 'THIS WEEK'}</div><h1>통합 캘린더</h1><p>${view === 'day' ? '선택한 하루의 라디오·애니·아이마스 일정.' : view === 'month' ? '날짜별 일정을 한 달 안에서.' : '월요일부터 일요일까지, 한 주를 함께 봅니다.'}</p></div><div class="calendar-heading-tools"><div class="week-control"><button data-date="${previous}" aria-label="이전 기간">←</button><strong>${view === 'month' ? esc(first.slice(0, 7)) : `${esc(dateLabel(start))}${start === end ? '' : ' — ' + esc(dateLabel(end))}`}</strong><button data-date="${next}" aria-label="다음 기간">→</button><button data-date="${today}">오늘</button></div></div></section>
    <form class="filter-panel filter-line" id="calendar-filter"><label>보기 <select name="view">${[['week', '주간 보드'], ['list', '주간 목록'], ['day', '하루'], ['month', '월간']].map(([key, label]) => `<option value="${key}" ${key === view ? 'selected' : ''}>${label}</option>`).join('')}</select></label><label>콘텐츠 <select name="domain">${[['all', '전체'], ['radio', '라디오'], ['anime', '애니메이션'], ['imas', '아이마스 일정'], ['imasdb', '아이마스 캐스트 방송']].map(([key, label]) => `<option value="${key}" ${params.get('domain') === key ? 'selected' : ''}>${label}</option>`).join('')}</select></label>${favoriteToggle(p.get('favorites') === '1')}<label class="toggle"><input type="checkbox" name="together" ${together ? 'checked' : ''}><span>연결된 방송 함께 보기</span></label><span class="result-total">${items.length.toLocaleString()}개 일정 · ${days.length}일</span><div class="calendar-favorite-scopes">${['radio','anime','imas','imasdb'].map(d => domainFavoriteControl(p, d)).join('')}${scheduleFavoriteControls(p)}</div></form>
    ${[p.get('kind'), p.get('brand')].some(x => x && x !== 'all') ? `<p class="calendar-help">추가 필터: ${esc([p.get('kind') && p.get('kind') !== 'all' ? kinds[p.get('kind')] || p.get('kind') : '', p.get('brand') !== 'all' ? p.get('brand') : ''].filter(Boolean).join(' · '))} · <a href="${esc(updateParams({ kind: null, brand: null, page: null }))}" data-nav>추가 필터 해제</a></p>` : ''}
    <p class="calendar-help">카드 우상단에 방송처·분가·일정 종류를 표시합니다. 연결된 방송은 날짜별 한 카드로 모으며, 펼치면 각 회차·캐스트 정보를 볼 수 있어요. 생일 → 라이브·이벤트 → 기타 일정 순서입니다. 7일 이상 이어지는 일정은 아래에 모았습니다.</p>
    <div class="unified-calendar-scroll"><div class="unified-calendar view-${view}">${days.map(dayPanel).join('')}</div></div>
    ${longItems.length ? `<section class="calendar-long-term"><h2>장기간 진행 중인 일정 <span>${longItems.length}건</span></h2><p>7일 이상 이어지는 콜라보·캠페인 등을 기간당 한 번 표시합니다.</p>${['event','campaign','release','scheduled','deadline','birthday'].map(kind => { const rows = longItems.filter(x => x.kind === kind); return rows.length ? `<details class="long-term-group"><summary>${esc(kinds[kind])} · ${rows.length}건</summary>${rows.map(item => `<div class="calendar-long-item ${brandClass(item.brand)}"><span class="calendar-card-label" aria-label="일정 분류">${esc(calendarCardLabel(item))}</span>${eventCard(item)}</div>`).join('')}</details>` : ''; }).join('')}</section>` : ''}`;
  el.querySelector('#calendar-filter').addEventListener('change', e => {
    const input = e.target;
    ctx.navigate(updateParams({ ...(input.name.startsWith('favorites') ? favoriteScopeChange(input) : { [input.name]: input.name === 'together' ? input.checked ? null : '0' : input.value }), days: null, page: null, ...(input.name === 'domain' ? { kind: null, brand: null } : {}) }), { replace: true });
  }, { signal: ctx.signal });
  el.addEventListener('toggle', e => {
    if (!e.target.matches?.('.calendar-event') || !e.target.open) return;
    const target = e.target.querySelector('[data-calendar-detail]'), entries = detailItems.get(target?.dataset.calendarDetail);
    if (entries && !target.childElementCount) target.innerHTML = entries.map(eventCard).join('');
  }, { capture: true, signal: ctx.signal });
  el.addEventListener('click', e => {
    const date = e.target.closest('[data-date]');
    if (date) ctx.navigate(updateParams({ start: date.dataset.date, page: null }), { replace: true });
    const more = e.target.closest('[data-calendar-more]');
    if (more) { more.closest('.unified-category').querySelectorAll('[data-calendar-extra]').forEach(x => { x.hidden = false; }); more.hidden = true; }
  }, { signal: ctx.signal });
}
