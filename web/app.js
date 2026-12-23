import {welcome,prepareDownload} from './setup-dialog.js';
import {mountQuickActions} from './quick-actions.js';
import {updateFavoriteBadges} from './favorite-types.js';
import { isPublic } from './public-client.js';
import { rememberDisclosures } from './disclosures.js';
import { api, esc, toast, setFavorite } from './ui.js';
import { normalizePageUrl, restorePageUrl } from './navigation.js';
import {createPageMemory} from './page-memory.js';

const main = document.querySelector('#main');
const pageNames = { '/applications': '티켓·응모', '/imas/past': '지난 라이브·행사', '/people': '성우·출연진', '/imas/history': '아이마스 자료실', '/today': '오늘', '/radio': '라디오', '/anime': '애니메이션', '/imas': '아이마스', '/calendar': '통합 캘린더', '/settings': '설정과 데이터', '/records': '내 기록', '/library': '보관함', '/interests': '내 관심' };
const modules = { '/applications': () => import('./pages/applications.js'), '/imas/past': () => import('./pages/past-events.js'), '/people': () => import('./pages/people.js'), '/imas/history': () => import('./pages/history.js'), '/today': () => import('./pages/home.js'), '/radio': () => import('./pages/radio.js'), '/anime': () => import('./pages/anime.js'), '/imas': () => import('./pages/imas.js'), '/calendar': () => import('./pages/calendar.js'), '/settings': () => import('./pages/settings.js'), '/records': () => import('./pages/records.js'), '/library': () => import('./pages/library.js'), '/interests': () => import('./pages/interests.js') };
let lifecycle, cleanup, generation = 0, status, statusStamp, statusTimer;
const pageMemory=createPageMemory({origin:location.origin});
function saved(url) { return pageMemory.read(url); }
function remember() { pageMemory.save(location.href,window.scrollY); }
export async function render({ restore = false } = {}) {
  const normalized = normalizePageUrl(location.href);
  if (normalized.href !== location.href) history.replaceState({}, '', normalized.pathname + normalized.search + normalized.hash);
  const gen = ++generation;
  cleanup?.(); lifecycle?.abort(); lifecycle = new AbortController();
  const signal = lifecycle.signal, path = location.pathname;
  document.body.dataset.section = path.split('/')[1];
  const previous = saved(location.href);
  document.querySelector('#breadcrumb').textContent = pageNames[path] || '오늘';
  document.title = `${pageNames[path] || '오늘'} · 취미의 시간`;
  document.querySelectorAll('[data-nav]').forEach(a => { if (a.pathname === path || (a.pathname === '/imas' && path === '/imas/history')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  main.setAttribute('aria-busy', 'true');
  main.innerHTML = '<div class="loading">저장된 자료를 불러오고 있어요…</div>';
  try {
    const module = await (isPublic && ['/settings','/records','/library'].includes(path) ? import('./pages/public-settings.js') : (modules[path] || modules['/today'])());
    if (gen !== generation) return;
    cleanup = await module.mount(main, { signal, status, navigate, reload: () => render(), params: new URLSearchParams(location.search) });
    if (gen !== generation) return;
    mountQuickActions(main,path,signal);
    rememberDisclosures(main,path);
    main.removeAttribute('aria-busy');
    window.scrollTo(0, restore && path!=='/settings' ? previous?.scroll || 0 : 0);
    remember();
  } catch (e) {
    if (e.name === 'AbortError' || gen !== generation) return;
    main.removeAttribute('aria-busy');
    main.innerHTML = `<div class="empty"><h1>자료를 불러오지 못했어요</h1><p>${esc(e.message)}</p><button id="retry">다시 시도</button></div>`;
    main.querySelector('#retry').onclick = () => render();
  }
}
export async function navigate(url, { replace = false, restore = false } = {}) {
  remember();
  let target = normalizePageUrl(url, location.href);
  if (target.origin !== location.origin || !modules[target.pathname]) return;
  if (restore && !target.search) target = restorePageUrl(target.href, saved(target.href));
  history[replace ? 'replaceState' : 'pushState']({}, '', target.pathname + target.search);
  pageMemory.save(target.href,restore?saved(target.href)?.scroll||0:0);
  document.querySelector('#detail').close();
  document.querySelector('#record-dialog')?.close();
  await render({ restore });
}
document.addEventListener('click', async e => {
  const link = e.target.closest('a[data-nav]');
  if (link && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0) { e.preventDefault(); navigate(link.href, { restore: !link.search }); return; }
  const favorite = e.target.closest('[data-favorite]');
  if (favorite) {
    favorite.disabled = true;
    try {
      const value = favorite.dataset.value === 'true';
      await setFavorite(favorite.dataset.favorite, value);
      updateFavoriteBadges(favorite.dataset.favorite,value);
      window.dispatchEvent(new CustomEvent('favorite-changed', { detail: { id: favorite.dataset.favorite, favorite: value } }));
      document.querySelectorAll('[data-favorite]').forEach(b => { if (b.dataset.favorite !== favorite.dataset.favorite) return; b.dataset.value = String(!value); b.textContent = value ? '★' : '☆'; b.classList.toggle('selected', value); b.setAttribute('aria-pressed', String(value)); b.setAttribute('aria-label', value ? '관심 해제' : '관심 등록'); });
      toast(value ? '내 관심에 저장했어요.' : '내 관심에서 해제했어요.');
    } catch (error) { toast(error.message); } finally { favorite.disabled = false; }
  }
  const work = e.target.closest('[data-work]');
  if (work) { document.querySelector('#record-dialog')?.close(); const { openWork } = await import('./pages/anime.js'); openWork(work.dataset.work); }
  const program = e.target.closest('[data-program]');
  if (program) { document.querySelector('#record-dialog')?.close(); const { openDetail } = await import('./pages/detail.js'); openDetail(program.dataset.program, program); }
  const review = e.target.closest('[data-review]');
  if (review && !review.closest('.library-list')) { const { openRecord } = await import('./pages/records.js'); openRecord(review.dataset.review); }
  const download = e.target.closest('[data-download]');
  if (download) { download.disabled = true; try {
    if(!await prepareDownload(download.dataset.provider==='youtube',lifecycle.signal)){download.disabled=false;return;}
    const result = await api('/api/archive', { method: 'POST', body: JSON.stringify({ id: download.dataset.download }) }); toast(result.skipped ? result.message : '라디오 다운로드 대기열에 추가했어요.'); download.textContent = result.skipped ? '저장됨' : '대기열에 추가됨'; refreshStatus(); } catch (error) { toast(error.message); download.disabled = false; } }
  const mapping = e.target.closest('[data-link-broadcast]');
  if (mapping) { const { openProgramLink } = await import('./pages/program-links.js'); openProgramLink(mapping.dataset.linkBroadcast); }
  const performance = e.target.closest('[data-performance]');
  if (performance) { const seed = JSON.parse(performance.dataset.performance); const { createManualTarget } = await import('./pages/records.js'); createManualTarget(seed); }
});
if(document.documentElement.dataset.edition==='desktop'){
  const b=document.querySelector('#reload');
  b.title='방송처별 자료 갱신과 상태 확인'; b.textContent='자료 갱신';b.onclick=()=>navigate('/settings?tab=refresh');
}else document.querySelector('#reload').onclick = async () => { try { await api('/api/reindex', { method: 'POST', body: '{}' }); toast('이 앱의 저장 자료를 다시 읽습니다.'); await refreshStatus(); } catch (e) { toast(e.message); } };
window.addEventListener('popstate', () => { document.querySelector('#detail').close(); document.querySelector('#record-dialog')?.close(); void render({ restore: true }); });
window.addEventListener('pagehide', remember);
window.addEventListener('program-links-saved', () => render());
async function refreshStatus() {
  clearTimeout(statusTimer);
  if (document.hidden) return;
  try {
    status = await api('/api/status');
    const stamp = status.today + '|' + status.sources.map(s => `${s.id}:${s.indexedAt}:${s.state}`).join('|');
    const el = document.querySelector('#connection');
    const problems = status.sources.filter(s => ['error', 'cached', 'stale'].includes(s.state)).length;
    el.textContent = status.indexing ? '저장 자료 확인 중…' : problems ? `자료 상태 확인 ${problems}개` : '저장 자료 연결됨';
    el.classList.toggle('busy', status.indexing);
    const jobSummary = document.querySelector('#job-summary');
    jobSummary.textContent = status.downloads?.queueLength ? `다운로드 ${status.downloads.queueLength}건` : '';
    const notice=status.downloads?.notice;
    jobSummary.href='/settings?tab=jobs';
    jobSummary.title=notice?.message||'작업 내역';
    if(notice){
      jobSummary.textContent='우선 저장 보류';
      if(sessionStorage.getItem('priority-notice')!==notice.id){
        toast(notice.message);
        sessionStorage.setItem('priority-notice',notice.id);
      }
    }
    if (statusStamp && stamp !== statusStamp && !status.indexing && location.pathname !== '/settings') void render();
    if (!statusStamp || !status.indexing) statusStamp = stamp;
  } catch { document.querySelector('#connection').textContent = '서버 연결을 확인해 주세요'; }
  statusTimer = setTimeout(refreshStatus, status?.indexing ? 1500 : status?.downloads?.queueLength || status?.refreshJobs?.some(j => j.state === 'running') ? 5000 : 30000);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) clearTimeout(statusTimer); else refreshStatus(); });
const initialUrl=restorePageUrl(location.href,saved(location.href));
if(initialUrl.href!==location.href)history.replaceState({},'',initialUrl.pathname+initialUrl.search+initialUrl.hash);
await refreshStatus();
void render({ restore: true }).then(()=>welcome(lifecycle.signal));
// Optional WebMCP: uses the exact navigation action exposed by the sidebar.
if (document.modelContext?.registerTool) {
  const toolsLifetime = new AbortController();
  window.addEventListener('pagehide', () => toolsLifetime.abort(), { once: true });
  try {
    await document.modelContext.registerTool({ name: 'navigate_content_page', title: '콘텐츠 페이지 열기', description: '오늘, 라디오, 애니메이션, 아이마스 또는 통합 캘린더 페이지를 엽니다.', inputSchema: { type: 'object', properties: { page: { type: 'string', enum: ['/today', '/radio', '/anime', '/imas', '/calendar'] } }, required: ['page'], additionalProperties: false }, annotations: { readOnlyHint: false, untrustedContentHint: false }, async execute(input) { if (!input || !['/today', '/radio', '/anime', '/imas', '/calendar'].includes(input.page) || Object.keys(input).some(k => k !== 'page')) throw new Error('지원하지 않는 페이지입니다.'); await navigate(input.page, { restore: true }); return { page: input.page, state: 'shown' }; } }, { signal: toolsLifetime.signal });
  } catch { /* Browsers without this optional API retain the normal UI. */ }
}
