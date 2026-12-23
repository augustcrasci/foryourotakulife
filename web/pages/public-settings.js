import {mountTabs,preferences} from './settings-tabs.js';
import { mountAdminRefresh } from '../admin-refresh.js';
import { mountFavoriteBackup } from './favorite-backup.js';
import { api, esc } from '../ui.js';
export async function mount(el, ctx) {
  const status = await api('/api/status', { signal: ctx.signal });
  if (ctx.signal.aborted) return;
  el.innerHTML = `<section class="page-heading"><div><h1>설정과 데이터</h1><p>라디오·애니메이션·아이마스 자료를 함께 보는 배포용 화면입니다.</p></div></section><section class="settings-block" data-pane="backup"><h2>내 관심 ${status.favoriteCount}개</h2><p>좋아요와 화면 테마는 지금 사용하는 브라우저에 저장됩니다. 다른 사람과 공유되지 않으며, 브라우저 데이터를 지우면 사라집니다.</p><button id="public-export">내 관심 파일로 저장</button><a class="button" href="/interests" data-nav>내 관심 보기 →</a></section><section class="settings-block" data-pane="sources"><h2>저장된 자료 기준</h2><p>공개 자료 조회와 관심 저장에는 로그인이나 쿠키가 필요 없습니다. 회원 전용 방송은 각 사이트에 직접 로그인하세요. 개인 계정 연결과 관심 목록 가져오기는 PC 설치판의 설정 → 서비스 연결에서 지원합니다. 서버 갱신은 관리자 탭에서 실행합니다.</p>${status.sources.filter(x=>x.updatedAt).map(x=>`<p>${esc(x.label)} · ${esc(x.updatedAt.slice(0,10))}</p>`).join('')}</section>`;
  el.insertAdjacentHTML('beforeend',preferences());
  mountAdminRefresh(el, ctx);
  el.querySelector('#admin-refresh-login').closest('section').dataset.pane='admin';
  mountFavoriteBackup(el,ctx);
  el.querySelector('[data-import-favorites]').closest('section').dataset.pane='backup';
  mountTabs(el,ctx,[['general','일반'],['backup','내 관심·백업'],['sources','자료 상태'],['admin','관리자']]);
  el.querySelector('#public-export').onclick = () => el.querySelector('[data-export-favorites]').click();
}
