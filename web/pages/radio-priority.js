import {api,esc,sourceNames,toast} from '../ui.js';

export function priorityControl(info,ctx,onSaved){
  const box=document.createElement('div');
  box.className='radio-priority';
  const active=sourceNames[info.source]||'';
  const choices=info.options.map(p=>`<option value="${esc(p.id)}" ${p.id===info.preferredId?'selected':''}>${esc(sourceNames[p.source])}만 받기</option>`).join('');
  box.innerHTML=`<label>${info.title?esc(info.title):'우선 방송처'}
    <select aria-label="${esc(info.title||'프로그램')} 우선 방송처">
      <option value="">지정 안 함</option>
      ${info.source&&!info.preferredId?`<option disabled selected>${esc(active)} · 목록에 없음</option>`:''}
      ${choices}
    </select></label><button type="button" data-save-priority>적용</button>
    ${info.blocked&&info.preferredId&&!info.title?`<button type="button" data-program="${esc(info.preferredId)}">${esc(active)} 회차 열기</button>`:''}
    <small>${active?esc(active)+'만 받습니다. 다른 곳의 저장 기록과 구분하며, 미공개·인증 실패 시 대체 없이 보류합니다.':'지정하면 관심 일괄 받기와 개별 회차에 적용됩니다.'}${info.radiko?' 라지코 자동 매칭 있음. 목록에 없는 방송처는 방송 등록에서 추가하세요.':''}</small>
    ${info.notices.map(x=>'<p class="priority-warning">'+esc(x)+'</p>').join('')}`;
  const button=box.querySelector('[data-save-priority]'),select=box.querySelector('select');
  button.disabled=true;
  select.onchange=()=>{button.disabled=select.selectedOptions[0].disabled||(select.value===(info.preferredId||'')&&!(info.source&&!info.preferredId));};
  button.onclick=async()=>{
    button.disabled=true;select.disabled=true;
    try{
      await api('/api/archive/priority',{method:'POST',body:JSON.stringify({id:info.id,preferredId:select.value||null}),signal:ctx.signal});
      if(ctx.signal.aborted)return;
      toast(select.value?'우선 방송처를 저장했어요. 자동 대체하지 않습니다.':'우선 방송처 지정을 해제했어요.');
      await onSaved();
    }catch(e){if(!ctx.signal.aborted){toast(e.message);button.disabled=false;}}
    finally{select.disabled=false;}
  };
  return box;
}

export function mountPriority(el,ctx){
  const section=document.createElement('section');
  section.className='settings-block';section.dataset.pane='channels';
  section.innerHTML='<h2>방송별 다운로드 우선순위</h2><p>같은 방송의 여러 버전 중 받을 곳을 하나 고르세요. 지정한 곳에 회차가 없거나 인증에 실패하면 다른 버전을 받지 않습니다. 프로그램 상세에서도 지정할 수 있어요.</p><div data-rules></div>';
  el.append(section);
  const rules=section.querySelector('[data-rules]');
  async function refresh(){
    try{
      const {groups}=await api('/api/archive/priority',{signal:ctx.signal});
      if(ctx.signal.aborted)return;
      rules.replaceChildren(...groups.map(info=>priorityControl(info,ctx,refresh)));
      if(!groups.length)rules.textContent='연결된 방송이 없습니다. 라디오의 프로그램 상세에서 지정하세요.';
    }catch(e){if(!ctx.signal.aborted)rules.textContent=e.message;}
  }
  el.addEventListener('settings-pane',e=>{if(e.detail==='channels')void refresh();},{signal:ctx.signal});
}
