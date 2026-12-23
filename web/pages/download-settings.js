import {api,esc} from '../ui.js';

const fields=[
  ['ONSEN_COOKIE','온센 쿠키','온센에서 로그인한 계정의 _session_id=값'],
  ['QLOVER_COOKIE','QloveR 쿠키','QloveR의 로그인 쿠키'],
  ['QLOVER_AUTH_JSON','QloveR Auth JSON','추가 인증이 필요한 경우 본인 계정의 Auth JSON'],
  ['CULUCHERA_COOKIE','Culuchera 쿠키','Culuchera에서 로그인한 계정의 쿠키'],
  ['CULUCHERA_TOKENKEY_JSON','Culuchera tokenkey','본인 계정의 tokenkey 값 또는 JSON'],
  ['AUDEE_COOKIE','AuDee 쿠키','AuDee Membership의 로그인 쿠키'],
  ['AUDEE_AUTH_JSON','AuDee Auth JSON','추가 인증에 사용하는 본인 계정의 Auth JSON'],
  ['YOUTUBE_COOKIES_FILE','YouTube 쿠키 파일','본인의 YouTube 전용 Netscape 형식 .txt 파일 전체 경로']
];

export function mountDownloadSettings(el,ctx){
  const section=document.createElement('section');
  section.dataset.pane='downloads';section.className='settings-block download-settings';
  section.innerHTML=`<h2>라디오 다운로드</h2>
    <p>저장할 수 있는 회차만 이용하세요. 라디오 프로그램 상세에서 방송처를 먼저 갱신하면 내려받을 수 있는 회차가 표시됩니다.</p>
    <div class="inline-controls"><button data-settings-open="channels">방송별 우선순위</button><button data-settings-open="jobs">작업 내역</button><a data-nav href="/library">보관함 열기</a></div>
    <h3>저장 폴더</h3><p>프로그램별로 하위 폴더를 만듭니다. 변경해도 기존 파일을 옮기거나 지우지 않아요.</p>
    <form data-key="folder" class="setup-form"><label>폴더 전체 경로<input name="entry" type="text" required autocomplete="off" placeholder="예시 D:\\Radio"></label>
    <div class="inline-controls"><button class="primary">폴더 저장</button><button type="button" data-remove>기본값 복원</button></div><p role="status"></p></form>
    <h3>회원 회차용 연결 · 선택</h3>
    <p>회원 회차가 필요할 때만 해당 서비스에 로그인하고 등록하세요. 쿠키는 이름=값 형식으로 입력하고 비밀번호는 넣지 마세요. 저장한 다음 해당 방송처를 갱신하세요.</p>
    <p class="cookie-notice">쿠키와 인증 정보는 이 PC의 앱 폴더에 평문으로 저장됩니다. 공용 PC에서는 등록하지 마세요. 관심 백업에는 포함되지 않아요.</p>
    <div class="setup-grid">${fields.map(([key,name,hint])=>`<article><h3>${esc(name)}</h3><form data-key="${key}" class="setup-form" autocomplete="off">
      <label>${esc(hint)}<input type="password" name="entry" spellcheck="false" autocomplete="off" required maxlength="16000"></label>
      <div class="inline-controls"><button>저장</button><button type="button" data-remove>삭제</button><span data-saved></span></div><p role="status"></p></form></article>`).join('')}</div>
    <p role="status" data-state></p>`;
  el.append(section);
  const forms=[...section.querySelectorAll('form')];
  const lock=busy=>section.querySelectorAll('form button').forEach(b=>b.disabled=busy);
  let loaded=false;
  async function update(form,clear=false){
    const key=form?.dataset.key;
    const input=form?.elements.entry;
    const status=form?.querySelector('[role=status]')||section.querySelector('[data-state]');
    lock(true);status.textContent='확인 중…';
    try{
      const result=await api('/api/archive/settings',{signal:ctx.signal,...(key?{method:'POST',body:JSON.stringify({[key]:clear?null:input.value})}:{})});
      if(ctx.signal.aborted)return;
      loaded=true;
      if(input)input.value='';
      for(const f of forms){
        const k=f.dataset.key;
        if(k==='folder'){
          if(!key||key==='folder')f.elements.entry.value=result.folder;
        }else f.querySelector('[data-saved]').textContent=result.configured[k]?'등록됨':'미등록';
      }
      status.textContent=key?(clear?'기본 설정으로 되돌렸어요.':key==='folder'?'다음 다운로드부터 적용됩니다.':'저장했어요. 해당 방송처를 다시 갱신하세요.'):'';
    }catch(error){if(!ctx.signal.aborted)status.textContent=error.message;}
    finally{lock(false);}
  }
  for(const form of forms){
    form.onsubmit=e=>{e.preventDefault();void update(form);};
    form.querySelector('[data-remove]').onclick=()=>update(form,true);
  }
  el.addEventListener('settings-pane',e=>{if(e.detail==='downloads'&&!loaded)void update();},{signal:ctx.signal});
}

