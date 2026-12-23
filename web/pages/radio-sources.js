import {requestRefresh} from '../setup-dialog.js';
import {api,esc} from '../ui.js';

const labels={youtube:'YouTube',radiko:'라지코'};
const origins={default:'기본',legacy:'기존 설정',local:'직접 등록'};
const field=(name,label,placeholder='',required=false,max=150)=>`<label>${label}
  <input name="${name}" maxlength="${max}" ${required?'required':''} placeholder="${placeholder}"></label>`;
export function mountRadioSources(el,ctx){
  const section=document.createElement('section');
  section.className='settings-block radio-sources';section.dataset.pane='channels';
  section.innerHTML=`<h2>방송 등록</h2>
    <p>채널이나 프로그램을 저장한 뒤 해당 방송처를 갱신하면 편성표에 반영됩니다. 설정은 이 PC에만 저장합니다.</p>
    <div class="inline-controls source-choice" role="group" aria-label="방송처 선택">
      <button data-provider="youtube">YouTube 채널</button><button data-provider="radiko">라지코 프로그램</button>
    </div>
    <div data-editor></div>
    <div class="inline-controls source-actions">
      <button data-run-source disabled></button>
      <button data-load-sources>목록 다시 읽기</button>
      <button data-reset-sources hidden>이 방송처 기본값 복원</button>
      <button data-settings-open="jobs">작업 내역 보기</button>
    </div>
    <p data-list-state role="status" aria-live="polite"></p>
    <div data-subscriptions></div>`;
  el.append(section);
  const find=selector=>section.querySelector(selector);
  const state=find('[data-list-state]'),editor=find('[data-editor]'),list=find('[data-subscriptions]');
  const run=find('[data-run-source]'),reset=find('[data-reset-sources]');
  let source='youtube',data=null,busy=false;
  function lock(value){
    busy=value;
    for(const b of section.querySelectorAll('button:not([data-settings-open]),input'))b.disabled=value;
    run.disabled=value||!data;
  }
  function show(message,error=false){state.textContent=message;state.classList.toggle('error-text',error);}
  function edit(row=null){
    if(!data){editor.replaceChildren();return;}
    const youtube=source==='youtube';
    editor.innerHTML=`<form class="subscription-editor" autocomplete="off">
      <h3>${row?'등록 내용 수정':youtube?'채널 추가':'프로그램 추가'}</h3>
      <div class="subscription-fields">
      ${youtube?field('url','채널 주소 또는 핸들','@channel 또는 https://www.youtube.com/@channel',true,512)+field('title','표시 이름 · 선택','비워 두면 핸들을 사용합니다'):
        field('title','방송 제목','프로그램 이름',true)+field('query','검색어 · 선택','비워 두면 제목으로 검색합니다')+
        field('preferredStationId','우선 방송국 ID · 선택','예) LFR, BAYFM78 중 하나',false,32)+field('performers','출연진 · 선택','여러 명은 쉼표로 구분',false,600)}
      </div>
      ${youtube?'<p class="muted">채널의 동영상과 라이브 목록을 함께 확인합니다. 개별 영상이나 재생목록 주소는 등록할 수 없습니다.</p>':
        `<details ${row?'open':''}><summary>별칭 · 공식 주소 · 설명</summary><div class="subscription-fields">${field('aliases','다른 제목','여러 항목은 쉼표로 구분',false,600)+field('officialUrl','공식 주소','https://',false,1000)+field('description','설명','프로그램 소개',false,500)}</div></details>`}
      <div class="inline-controls"><button class="primary" type="submit">${row?'수정 저장':youtube?'채널 추가':'프로그램 추가'}</button>
      ${row?'<button type="button" data-cancel-edit>수정 취소</button>':''}</div></form>`;
    const form=editor.querySelector('form');
    if(row){
      for(const input of form.querySelectorAll('input')){
        const v=row[input.name];input.value=Array.isArray(v)?v.join(', '):v||'';
      }
      find('[data-cancel-edit]').onclick=()=>edit();
    }
    form.onsubmit=e=>{
      e.preventDefault();
      void change(row?'edit':'add',row?.slug,Object.fromEntries(new FormData(form)));
    };
  }
  function render(){
    for(const b of section.querySelectorAll('[data-provider]'))b.setAttribute('aria-pressed',String(source===b.dataset.provider));
    run.textContent=labels[source]+' 지금 갱신';
    reset.hidden=!data?.[source].changed;
    edit();
    if(!data){list.replaceChildren();return;}
    const rows=data[source].items;
    list.innerHTML=`<h3>등록 목록 · ${rows.length}개</h3>`+rows.map((r,i)=>{
      const note=source==='youtube'?r.url.replace('https://www.youtube.com/','').replace(/\/videos$/,''):
        [r.preferredStationId,'검색어 '+r.query,...r.performers].filter(Boolean).join(' · ');
      const title=esc(r.title);
      return `<div class="subscription-row"><div><strong>${title}</strong> <span>${origins[r.origin]}</span><small>${esc(note)}</small></div>
        ${source==='youtube'&&r.origin==='default'?'':`<div class="inline-controls">
        <button data-source-edit="${i}" aria-label="${title} 수정">수정</button>
        <button data-source-remove="${i}" aria-label="${title} 삭제">삭제</button></div>`}</div>`;
    }).join('');
  }
  async function request(options){
    if(busy)return;
    lock(true);show(options?'저장 중…':'등록 목록을 읽고 있어요…');
    try{
      const next=await api('/api/radio-sources',{...options,signal:ctx.signal});
      if(ctx.signal.aborted)return;
      data=next;render();
      show(options?labels[source]+' 목록을 저장했어요. ‘'+labels[source]+' 지금 갱신’을 누르면 편성표에 반영됩니다.':'');
    }catch(e){if(!ctx.signal.aborted)show(e.message,true);}
    finally{if(!ctx.signal.aborted)lock(false);}
  }
  function change(action,slug,item){
    return request({method:'POST',body:JSON.stringify({source,action,slug,item,revision:data[source].revision})});
  }
  for(const b of section.querySelectorAll('[data-provider]'))b.onclick=()=>{
    if(source===b.dataset.provider)return;
    source=b.dataset.provider;render();show('');
  };
  list.onclick=e=>{
    const b=e.target.closest('button');if(!b||busy)return;
    const row=data[source].items[b.dataset.sourceEdit??b.dataset.sourceRemove];
    if(!row)return;
    if(b.hasAttribute('data-source-edit')){
      edit(row);show('');editor.querySelector('input').focus();
    }else if(confirm('‘'+row.title+'’을 갱신 목록에서 삭제할까요? 기존 파일과 좋아요는 유지됩니다.'))void change('remove',row.slug);
  };
  reset.onclick=()=>{if(confirm(labels[source]+'의 직접 등록·수정 내용을 지우고 기본 목록과 기존 설정으로 복원할까요?'))void change('reset');};
  find('[data-load-sources]').onclick=()=>request();
  run.onclick=async()=>{
    if(busy)return;
    lock(true);
    try{
      const job=await requestRefresh(source,ctx.signal);
      if(!job)return;
      show(labels[source]+' · '+job.message+' · 작업 내역에서 진행 상황을 확인하세요.');
    }catch(e){if(!ctx.signal.aborted)show(e.message,true);}finally{lock(false);}
  };
  render();
  document.addEventListener('setup-closed',()=>{if(data)void request();},{signal:ctx.signal});
  el.addEventListener('settings-pane',e=>{if(e.detail==='channels'&&!data)void request();},{signal:ctx.signal});
}
