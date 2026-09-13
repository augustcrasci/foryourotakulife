import { domainFavoriteControl, scheduleFavoriteControls, matchesFavoriteScope, favoriteScopeChange, onlyFavorites } from '../favorite-scopes.js';
import { api, esc, dateLabel, addDays, monday, sourceNames, kinds, eventCard, empty, favoriteToggle, updateParams, sourceClass } from '../ui.js';
import { readAllPages } from '../calendar-data.js';

export function homeDestination(domain, date, filters) {
  const day = ['SUN','MON','TUE','WED','THU','FRI','SAT'][new Date(date + 'T00:00:00Z').getUTCDay()];
  const params = new URLSearchParams(domain === 'radio' ? { layout: 'board', day, week: monday(date) } : domain === 'anime' ? { day } : { view: 'week', start: date });
  if (onlyFavorites(filters, domain)) params.set('favorites', '1');
  if (domain === 'imas') for (const [key, value] of filters) if (key.startsWith('favorites_imas_')) params.set(key, value);
  return `/${domain}?${params}`;
}

function categoriesFor(group) {
  const categories = new Map();
  for (const item of group.items) {
    const key = group.domain === 'radio' ? item.source : group.domain === 'anime' ? (item.broadcastDate ? 'weekly' : 'premiere') : item.kind;
    const label = group.domain === 'radio' ? (sourceNames[key] || key) : group.domain === 'anime' ? ({ weekly: '정규 방영', premiere: '첫 방영·공개 예정' }[key]) : (kinds[key] || key);
    if (!categories.has(key)) categories.set(key, { key: group.domain + ':' + key, label, items: [] });
    categories.get(key).items.push(item);
  }
  return [...categories.values()];
}

export async function mount(el, ctx) {
  const date = ctx.params.get('date') || ctx.status?.today || new Date().toLocaleDateString('en-CA'), only = ctx.params.get('favorites') === '1';
  const data = await api(`/api/home?date=${date}&favorites=${only ? 1 : 0}`, { signal: ctx.signal });
  if (ctx.signal.aborted) return;
  // Home's summary API only includes eight items. Read complete categories from
  // existing paginated endpoints so a source beyond those eight is not hidden.
  const favorites = '0';
  data.fallback = false;
  const [daily, deadlines] = await Promise.all([
    Promise.all(['radio', 'anime', 'imas'].map(domain => readAllPages('/api/events?' + new URLSearchParams({ start: date, end: date, domain, favorites }), ctx.signal))).then(groups => groups.flat()),
    readAllPages('/api/events?' + new URLSearchParams({ start: addDays(date, 1), end: addDays(date, 7), domain: 'imas', kind: 'deadline', favorites }), ctx.signal)
  ]);
  if (ctx.signal.aborted) return;
  const pool = [...daily, ...deadlines].filter(x => matchesFavoriteScope(x, ctx.params)).filter(x => !(date === ctx.status?.today && x.kind === 'deadline' && x.time && Date.parse(`${x.date}T${x.time}:00+09:00`) < Date.now()));
  data.groups = data.groups.map(g => { const items = pool.filter(x => g.domain === 'radio' ? !['anime', 'imas', 'imasdb'].includes(x.source) : x.source === g.domain); return { ...g, items, total: items.length }; });
  let foldState = {}; try { const saved = JSON.parse(localStorage.getItem('otaku-home-category-folds-v2') || '{}'); if (saved && typeof saved === 'object' && !Array.isArray(saved)) foldState = saved; } catch {}
  const more = domain => homeDestination(domain, date, ctx.params);
  const total = data.groups.reduce((n, g) => n + g.total, 0), labels = { radio: '오늘의 라디오', anime: '오늘의 애니메이션', imas: '아이마스 일정' }, subtitles = { radio: '공개 회차 · 편성·요일 참고 (공개 여부 별도 확인)', anime: '일본 최속 방영 기준', imas: '오늘의 일정 · 앞으로 7일의 티켓 마감' };
  const stale = ctx.status?.sources.filter(s => ['stale', 'cached', 'error'].includes(s.state)) || [];
  el.innerHTML = `<section class="page-heading"><div><div class="eyebrow">YOUR DAILY CONTENTS</div><h1>오늘, 무엇을 즐길까요?</h1><p>${esc(dateLabel(date))} <span class="separator">/</span> 확인할 콘텐츠와 일정 <strong>${total.toLocaleString()}건</strong></p></div><form id="home-filters" class="inline-controls"><label class="sr-only" for="home-date">날짜</label><input id="home-date" name="date" type="date" value="${esc(date)}">${favoriteToggle(only)}</form></section>
    ${data.fallback ? '<div class="notice">아직 관심 항목이 없어요. 전체 자료를 먼저 보여드릴게요. 별을 눌러 나만의 목록을 만들어 보세요.</div>' : ''}
    ${stale.length ? `<details class="notice subtle home-source-status"><summary>자료 상태 확인 ${stale.length}개</summary><p>${esc(stale.map(s => s.label).join(' · '))} 자료의 갱신 시각을 확인해 주세요. <a href="/settings" data-nav>설정에서 확인 →</a></p></details>` : ''}
    <div class="home-sections">${data.groups.map(g => `<section class="home-domain ${g.domain}" aria-labelledby="home-${g.domain}-title"><header class="home-domain-heading"><span class="category-symbol" aria-hidden="true">${{ radio: '◉', anime: '▤', imas: '✦' }[g.domain]}</span><div><h2 id="home-${g.domain}-title">${labels[g.domain]}</h2><p>${subtitles[g.domain]}</p></div><strong>${g.total.toLocaleString()}<small>건</small></strong></header><div class="home-interest-controls">${domainFavoriteControl(ctx.params, g.domain)}${g.domain === 'imas' ? scheduleFavoriteControls(ctx.params) : ''}</div><div class="home-subcategories">${categoriesFor(g).map(c => `<details class="home-subcategory ${g.domain === 'radio' ? sourceClass(c.items[0].source) : ''}" data-home-subcategory="${esc(c.key)}" ${foldState[c.key] ? 'open' : ''}><summary><h3>${esc(c.label)}</h3><span>${c.items.length.toLocaleString()}건</span><span class="fold-chevron" aria-hidden="true">⌄</span></summary><div class="category-preview">${c.items.map((item, i) => `<div class="category-entry" ${i >= 3 ? 'hidden data-home-extra' : ''}>${eventCard(item)}</div>`).join('')}</div>${c.items.length > 3 ? `<button class="home-category-more" data-home-more>${c.items.length - 3}개 더 펼치기</button>` : ''}</details>`).join('') || empty('표시할 일정이 없어요', only ? '관심 항목이나 날짜를 바꿔 보세요.' : '이 날짜에 등록된 일정이 없습니다.')}</div><a class="section-more" href="${esc(more(g.domain))}" data-nav>전체 ${g.domain === 'radio' ? '방송표' : g.domain === 'anime' ? '방영표' : '일정'} 보기 <span aria-hidden="true">→</span></a></section>`).join('')}</div>`;
  for (const section of el.querySelectorAll('[data-home-subcategory]')) section.addEventListener('toggle', () => { foldState[section.dataset.homeSubcategory] = section.open; try { localStorage.setItem('otaku-home-category-folds-v2', JSON.stringify(foldState)); } catch {} }, { signal: ctx.signal });
  el.addEventListener('click', e => { const button = e.target.closest('[data-home-more]'); if (!button) return; const section = button.closest('[data-home-subcategory]'); section.querySelectorAll('[data-home-extra]').forEach(entry => { entry.hidden = false; }); button.hidden = true; }, { signal: ctx.signal });
  el.addEventListener('change', e => { const input = e.target; if (!input.name) return; ctx.navigate(updateParams(input.name.startsWith('favorites') ? favoriteScopeChange(input) : { date: input.value }), { replace: true }); }, { signal: ctx.signal });
}
