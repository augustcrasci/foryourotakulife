import { isPublic, publicApi } from './public-client.js';
export const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const sourceNames = { 'onsen-tickets': '온센 티켓·응모', onsen: '音泉', qlover: 'QloveR', culuchera: 'Culuchera', youtube: 'YouTube', radiko: 'Radiko', audee: 'AuDee', anime: '애니메이션', imas: '아이마스', imasdb: 'imas-db' };
export const kinds = { episode: '공개 회차', bonus: '추가 방송', broadcast: '주간 편성', scheduleHint: '요일 참고', scheduled: '방송 예정', rerun: '재방송', anime: '애니 방영', event: '행사', campaign: '캠페인', release: '상품·발매', deadline: '티켓 마감', birthday: '생일' };
export const sourceClass = source => `source-${['onsen', 'qlover', 'culuchera', 'youtube', 'radiko', 'audee', 'imasdb'].includes(source) ? source : 'other'}`;
export const domainOf = source => ['anime', 'imas'].includes(source) ? source : 'radio';
export const safeLink = value => { try { const u = new URL(value); return ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password ? u.href : ''; } catch { return ''; } };
export const dateLabel = date => date ? new Intl.DateTimeFormat('ko', { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)) : '날짜 미정';
export const shortDate = raw => raw ? String(raw).slice(0, 10).replaceAll('-', '.') : '갱신 시각 미상';
export const addDays = (day, n) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const monday = day => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
async function request(path, options = {}) { const response = await fetch(path, { ...options, headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers } }); const data = await response.json(); if (!response.ok) throw new Error(data.error || '불러오지 못했습니다.'); return data; }
export const api = (path, options = {}) => isPublic ? publicApi(path, options, request) : request(path, options);
export function toast(message) { const el = document.querySelector('#toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toast.timer); toast.timer = setTimeout(() => el.classList.remove('show'), 4000); }
export const favoriteButton = item => { const selected = item.directFavorite ?? item.favorite; return `<button class="star ${selected ? 'selected' : ''}" data-favorite="${esc(item.parentId || item.id)}" data-value="${!selected}" aria-label="${esc(item.title)} 관심 ${selected ? '해제' : '등록'}" aria-pressed="${!!selected}" title="${item.relatedFavorite ? '관심 인물·제작사 관련 항목 · 작품 자체 관심 ' : '관심 '}${selected ? '해제' : '등록'}">${selected ? '★' : '☆'}</button>`; };
export const empty = (title, text) => `<div class="empty"><span aria-hidden="true">—</span><h3>${esc(title)}</h3><p>${esc(text)}</p></div>`;
export function broadcastDestination(item) {
  const usable = value => {
    const safe = safeLink(value); if (!safe) return '';
    const u = new URL(safe);
    if (u.hostname === 'imas-db.jp' || /^\/timetable\/?$/.test(u.pathname)) return '';
    if (['www.openrec.tv', 'live.nicovideo.jp', 'www.youtube.com', 'youtube.com', 'asobistore.jp'].includes(u.hostname) && u.pathname === '/') return '';
    return safe;
  };
  return usable(item.programOfficialUrl) || (item.links || []).map(usable).find(Boolean) || usable(item.url) || '';
}
export function broadcastCast(item) {
  const unique = rows => [...new Map((rows || []).filter(p => p && (p.id || p.sourceId) && p.name).map(p => [String(p.id || p.sourceId), p])).values()];
  const hosts = unique(item.cast?.hosts?.length ? item.cast.hosts : item.programPersonalities), episode = unique(item.cast?.episodePeople);
  const hostText = !hosts.length ? String(item.programPersonalityText || '').trim() : '';
  const fallback = !hosts.length && !episode.length && !hostText ? unique(item.performers) : [];
  const group = (label, people) => people.length ? `<div class="broadcast-cast-row"><strong>${label}</strong><div>${people.map(p => `<a class="cast-chip" href="/people?q=${encodeURIComponent(p.name)}" data-nav title="${esc(p.credit || p.name)}">${esc(p.name)}</a>`).join('')}</div></div>` : '';
  return `<div class="broadcast-cast">${group('진행', hosts)}${hostText ? `<div class="broadcast-cast-row"><strong>진행</strong><span>${esc(hostText)}</span></div>` : ''}${group('회차 표기', episode)}${group('편성표 인물', fallback)}${!hosts.length && !episode.length && !fallback.length && !hostText ? '<span class="cast-unlisted">이 회차의 캐스트 정보 미등록</span>' : ''}${item.cast?.notes ? `<p class="cast-notes">${esc(item.cast.notes)}</p>` : ''}</div>`;
}
export function eventCard(item) {
  const isBroadcast = item.source === 'imasdb', programPath = /^\d+$/.test(item.titleId || '') ? `/radio?view=imasdb&titleId=${item.titleId}` : '';
  const destination = isBroadcast ? broadcastDestination(item) : '';
  const programSource = isBroadcast && /^\d+$/.test(item.titleId || '') ? `https://imas-db.jp/bangumi/title/${item.titleId}` : '';
  const title = item.source === 'anime' ? `<button class="text-link" data-work="${esc(item.id)}">${esc(item.title)}</button>` : destination ? `<a href="${esc(destination)}" target="_blank" rel="noopener noreferrer" title="방송 페이지 열기">${esc(item.programTitle || item.title)} ↗</a>` : item.parentId ? `<button class="text-link" data-program="${esc(item.parentId)}">${esc(item.programTitle || item.title)}</button>` : programSource ? `<a href="${esc(programSource)}" target="_blank" rel="noopener noreferrer" title="이 방송의 정보 페이지">${esc(item.programTitle || item.title)} ↗</a>` : item.url ? `<a href="${esc(safeLink(item.url))}" target="_blank" rel="noopener noreferrer">${esc(item.title)} ↗</a>` : esc(item.title);
  const platforms = item.platforms?.filter(p => isBroadcast ? broadcastDestination({ url: p.url }) : safeLink(p.url)) || [];
  return `<article class="event-row ${domainOf(item.source)} ${brandClass(item.brand)} ${sourceClass(item.source)}"><div class="event-time"><strong>${esc(item.time || (item.kind === 'birthday' ? '종일' : '시간 미정'))}</strong>${item.precision === 'approximate' ? '<small>대략·편성 기준</small>' : ''}</div><div class="event-body"><div class="meta"><span class="badge ${domainOf(item.source)}">${esc(kinds[item.kind] || item.kind)}</span><span>${esc(sourceNames[item.source])}${item.brand ? ` · ${esc(item.brand)}` : ''}</span>${item.kind === 'deadline' ? `<b class="deadline-date">${esc(shortDate(item.date))}</b>` : ''}</div><h3>${title}</h3>${item.episodeTitle || item.programTitle && item.parentId ? `<p class="episode-title">${esc(item.episodeTitle || item.title)}</p>` : ''}${isBroadcast ? broadcastCast(item) : ''}${item.endDate ? `<p class="note">기간 ${esc(shortDate(item.eventDate || item.date))} ~ ${esc(shortDate(item.endDate))}</p>` : ''}${item.relatedFavorite ? '<p class="note">관심 인물·제작사 관련</p>' : ''}${item.note ? `<p class="note">${esc(item.note)}</p>` : ''}${platforms.length ? `<div class="platform-links">${platforms.map(p => `<a href="${esc(safeLink(p.url))}" target="_blank" rel="noopener noreferrer">${esc(p.label)}${p.premium ? ' · 유료' : ''} ↗</a>`).join('')}</div>` : ''}${programPath ? `<div class="broadcast-actions"><a href="${esc(programPath)}" data-nav>방송 소개·캐스트·회차 →</a>${item.parentId ? `<button class="record-link" data-program="${esc(item.parentId)}">보관한 라디오 회차</button>` : ''}<details class="broadcast-mapping"><summary>연결 설정</summary><button class="record-link" data-link-broadcast="${esc(item.titleId)}">${item.parentId ? '프로그램 연결 설정' : '기존 프로그램 연결'}</button></details></div>` : ''}${item.kind === 'event' ? `<button class="record-link" data-review="${esc(item.id)}">행사 후기 쓰기</button><button class="record-link" data-performance="${esc(JSON.stringify({ domain: 'imas', parentId: item.id, parentTitle: item.title, title: item.title, eventDate: item.eventDate || item.date }))}">공연 구분해서 기록하기</button>` : ''}${item.kind === 'episode' && item.source !== 'imasdb' ? `<button class="record-link" data-review="${esc(item.id)}">후기 쓰기</button>` : ''}<small class="updated">자료 갱신 ${esc(shortDate(item.updatedAt))}</small></div>${favoriteButton(item)}</article>`;
}
export function pagination(data) { if (data.total <= data.limit) return ''; const pages = Math.ceil(data.total / data.limit); return `<nav class="pagination" aria-label="페이지 이동"><button data-page="${data.page - 1}" ${data.page === 1 ? 'disabled' : ''}>← 이전</button><span>${data.page} / ${pages} 페이지 · 전체 ${data.total.toLocaleString()}건</span><button data-page="${data.page + 1}" ${data.page >= pages ? 'disabled' : ''}>다음 →</button></nav>`; }
export function favoriteToggle(checked) { return `<label class="toggle"><input type="checkbox" name="favorites" ${checked ? 'checked' : ''}><span>내 관심만</span></label>`; }
export function updateParams(values) { const u = new URL(location.href); for (const [key, value] of Object.entries(values)) value === '' || value == null || value === false ? u.searchParams.delete(key) : u.searchParams.set(key, value); return u.pathname + u.search; }
export async function setFavorite(id, favorite) { await api('/api/favorites', { method: 'POST', body: JSON.stringify({ id, favorite }) }); }

export function brandClass(raw) {
  const parts = String(raw || '').split(/[,、]/).map(x => x.trim()).filter(Boolean);
  if (parts.length > 1) return 'brand-multi';
  const names = { '学園': 'gk', '학원마스': 'gk', '765PRO': 'as', '765AS': 'as', 'ミリオン': 'ml', '밀리언 라이브': 'ml', 'SideM': 'sm', 'シンデレラ': 'cg', '신데렐라 걸즈': 'cg', 'シャニ': 'sc', '샤이니 컬러즈': 'sc' };
  return `brand-${names[parts[0]] || 'other'}`;
}
