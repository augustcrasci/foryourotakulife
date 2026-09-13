import { esc, api, dateLabel, monday, addDays, eventCard, updateParams } from '../ui.js';
import { readAllPages } from '../calendar-data.js';

export function castMatches(item, q) {
  const people = [...(item.programPersonalities || []), ...(item.cast?.hosts || []), ...(item.cast?.episodePeople || []), ...(item.performers || [])];
  return [item.title, item.programTitle, item.episodeTitle, item.programPersonalityText, item.cast?.notes, ...people.map(x => typeof x === 'string' ? x : x.name)].join(' ').toLocaleLowerCase().includes(q.trim().toLocaleLowerCase());
}
export async function mount(el, ctx) {
  const p = ctx.params, start = monday(p.get('week') || ctx.status?.today || new Date().toLocaleDateString('en-CA')), end = addDays(start, 6);
  const q = p.get('q') || '', day = p.get('day') || 'all';
  const items = await readAllPages('/api/events?' + new URLSearchParams({ domain: 'imasdb', start, end }), ctx.signal);
  if (ctx.signal.aborted) return;
  const days = Array.from({ length: 7 }, (_, i) => ({ date: addDays(start, i), key: ['MON','TUE','WED','THU','FRI','SAT','SUN'][i], label: ['월','화','수','목','금','토','일'][i] }));
  const filtered = items.filter(x => castMatches(x, q));
  el.innerHTML = `<section class="page-heading"><div><div class="eyebrow radio-ink">RADIO · CAST</div><h1>아이마스 캐스트 방송</h1><p>진행자와 회차에 표기된 인물을 함께 찾습니다. 편성이 확인된 방송만 날짜별로 표시합니다.</p></div><div class="week-control"><button data-week="${addDays(start, -7)}" aria-label="이전 주">←</button><strong>${esc(dateLabel(start))} — ${esc(dateLabel(end))}</strong><button data-week="${addDays(start, 7)}" aria-label="다음 주">→</button><button data-week="${ctx.status?.today || start}">이번 주</button></div></section><nav class="view-tabs"><a href="/radio" data-nav>라디오 프로그램</a><a href="/radio?view=cast" data-nav class="active">캐스트 방송 · 요일별</a><a href="/radio?view=imasdb" data-nav>전체 프로그램·캐스트 사전</a></nav><form id="cast-filter" class="filter-panel"><div class="filter-line"><label class="search"><input name="q" type="search" maxlength="200" aria-label="프로그램·진행자·회차 인물 검색" placeholder="프로그램·진행자·회차 인물 검색" value="${esc(q)}"><button type="submit">찾기</button></label><span class="result-total">이번 주 ${filtered.length}건</span></div><div class="day-tabs">${[['all','전체'],...days.map(x=>[x.key,x.label])].map(([key,label])=>`<button type="button" data-day="${key}" class="${key===day?'active':''}" aria-pressed="${key===day}">${label}</button>`).join('')}</div></form><div class="cast-week">${days.filter(d => day === 'all' || day === d.key).map(d=>{const rows=filtered.filter(x=>x.date===d.date);return `<section class="cast-day"><header><h2>${d.label}요일 <small>${d.date.slice(5).replace('-','/')}</small></h2><span>${rows.length}건</span></header>${rows.map(eventCard).join('')||'<p class="column-empty">이 날짜에 확인된 방송이 없어요.</p>'}</section>`;}).join('')}</div>`;
  el.querySelector('#cast-filter').onsubmit = e => { e.preventDefault(); ctx.navigate(updateParams({ q: new FormData(e.currentTarget).get('q'), page: null }), { replace: true }); };
  el.addEventListener('click', e => { const w=e.target.closest('[data-week]'),d=e.target.closest('[data-day]');if(w)ctx.navigate(updateParams({week:w.dataset.week,page:null}),{replace:true});if(d)ctx.navigate(updateParams({day:d.dataset.day,page:null}),{replace:true}); }, {signal:ctx.signal});
}
