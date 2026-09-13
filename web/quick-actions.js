import {api,esc,sourceNames,toast} from './ui.js';
import {isPublic} from './public-client.js';
const radio=['onsen','qlover','culuchera','youtube','radiko','audee'];
const groups={radio,all:[...radio,'anime','imas','imasdb'],'imas-all':['imas','imasdb']};
export function mountQuickActions(el,path,signal) {
  if(isPublic||!['/today','/calendar','/radio','/anime','/imas','/settings'].includes(path))return;
  const source=new URLSearchParams(location.search).get('source');
  const local=path==='/radio'?(radio.includes(source)?[source,sourceNames[source]+' 갱신']:['radio','라디오 전체 갱신']):path==='/anime'?['anime','애니 갱신']:path==='/imas'?['imas-all','아이마스 일정·방송 갱신']:null;
  const panel=document.createElement('section');panel.className='quick-actions';panel.setAttribute('aria-label','자료 갱신과 다운로드');
  panel.innerHTML=`<div class="inline-controls">${local?`<button data-quick-refresh="${local[0]}">${local[1]}</button>`:''}<button data-quick-refresh="all">전체 자료 갱신</button>${path==='/radio'?'<button data-favorite-download hidden>프로그램 관심 미저장 받기</button>':''}<a href="/settings" data-nav>갱신 상태·설정 →</a></div><p data-quick-status role="status"></p><div data-download-plan></div>`;
  el.prepend(panel);let timer;
  const update=async()=>{if(signal.aborted)return;try{const data=await api('/api/jobs',{signal});if(signal.aborted)return;const busy=data.refresh.filter(j=>['running','queued'].includes(j.state));for(const b of panel.querySelectorAll('[data-quick-refresh]'))b.disabled=busy.some(j=>(groups[b.dataset.quickRefresh]||[b.dataset.quickRefresh]).includes(j.source));const download=panel.querySelector('[data-favorite-download]');if(download)download.hidden=!data.downloads.available;
    panel.querySelector('[data-quick-status]').textContent=busy.length?busy.map(j=>`${sourceNames[j.source]||j.source}: ${j.message}`).join(' · '):data.refresh.length?'최근 갱신 · '+data.refresh.map(j=>`${sourceNames[j.source]||j.source}: ${j.message}`).join(' · '):'';
    clearTimeout(timer);if(busy.length)timer=setTimeout(update,4000);
  }catch(error){if(error.name!=='AbortError')panel.querySelector('[data-quick-status]').textContent=error.message;}};
  panel.addEventListener('click',async e=>{
    const refresh=e.target.closest('[data-quick-refresh]');if(refresh){refresh.disabled=true;try{await api('/api/refresh',{method:'POST',body:JSON.stringify({source:refresh.dataset.quickRefresh}),signal});await update();}catch(error){if(error.name!=='AbortError')toast(error.message);refresh.disabled=false;}return;}
    const download=e.target.closest('[data-favorite-download]');if(!download)return;download.disabled=true;
    try{const plan=await api('/api/archive/favorites',{method:'POST',body:JSON.stringify({preview:true}),signal});if(signal.aborted)return;const target=panel.querySelector('[data-download-plan]'),items=plan.items.slice(0,200);target.innerHTML=`<p>프로그램에 직접 관심을 누른 방송 ${plan.total}개 · 수집 자료 기준 미저장 ${plan.episodes}회차</p><p class="muted">기존 다운로더가 프로그램 자료를 갱신한 뒤 받을 수 있는 미저장 회차를 저장합니다. 실제 수신 가능한 회차 수는 달라질 수 있습니다.</p>${plan.total>200?'<p>이번에는 앞의 200개 프로그램을 처리합니다.</p>':''}<details open><summary>받을 프로그램 ${items.length}개 확인</summary><ul>${items.map(x=>`<li>${esc(sourceNames[x.source])} · ${esc(x.title)} · ${x.missingCount}회차</li>`).join('')}</ul></details>${items.length?'<button data-confirm-download>확인한 프로그램 받기</button>':''}<button data-close-plan>닫기</button>`;
      target.querySelector('[data-close-plan]').onclick=()=>{target.innerHTML='';};
      const confirm=target.querySelector('[data-confirm-download]');if(confirm)confirm.onclick=async()=>{confirm.disabled=true;try{const r=await api('/api/archive/favorites',{method:'POST',body:JSON.stringify({preview:false,programIds:items.map(x=>x.id)}),signal});target.innerHTML=`<p>${r.queued}개 프로그램을 다운로드 대기열에 넣었습니다.${r.failed?` ${r.failed}개 연결 실패. 다시 확인해 주세요.`:''}</p>`;}catch(error){if(error.name!=='AbortError')toast(error.message);confirm.disabled=false;}};
    }catch(error){if(error.name!=='AbortError')toast(error.message);}finally{download.disabled=false;}
  },{signal});
  signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});void update();
}
