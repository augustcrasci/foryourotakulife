import { mountAdminRefresh } from '../admin-refresh.js';
import { mountFavoriteBackup } from './favorite-backup.js';
import { api, esc } from '../ui.js';
export async function mount(el, ctx) {
  const status = await api('/api/status', { signal: ctx.signal });
  if (ctx.signal.aborted) return;
  el.innerHTML = `<section class="page-heading"><div><h1>이 사이트와 내 관심</h1><p>라디오·애니메이션·아이마스 자료를 함께 보는 배포용 화면입니다.</p></div></section><section class="settings-block"><h2>내 관심 ${status.favoriteCount}개</h2><p>좋아요와 화면 테마는 지금 사용하는 브라우저에 저장됩니다. 다른 사람과 공유되지 않으며, 브라우저 데이터를 지우면 사라집니다.</p><button id="public-export">내 관심 파일로 저장</button><a class="button" href="/interests" data-nav>내 관심 보기 →</a></section><section class="settings-block"><h2>저장된 자료 기준</h2><p>방송 다운로드·개인 PC 연결은 제공하지 않습니다. 자료 갱신은 아래 관리자 메뉴에서 실행합니다. 프로그램의 공식 페이지에서 공개 여부를 확인해 주세요.</p>${status.sources.filter(x=>x.updatedAt).map(x=>`<p>${esc(x.label)} · ${esc(x.updatedAt.slice(0,10))}</p>`).join('')}</section>`;
  mountAdminRefresh(el, ctx);
  mountFavoriteBackup(el,ctx);
  el.querySelector('#public-export').onclick = () => el.querySelector('[data-export-favorites]').click();
}
