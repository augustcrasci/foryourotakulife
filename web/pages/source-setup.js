import {radioAccountHelp} from './radio-account-help.js';
import {mountServiceImport} from './service-import.js';
import { api, esc } from '../ui.js';

export function mountSourceSetup(el,ctx,{desktop=false}={}) {
  let status={fields:{}};
  const state=key=>status.fields[key]?.savedHere?'이 앱에 저장됨':status.fields[key]?.configured?'기존 설정 사용 중':'연결 전';
  const field=(key,title,description)=>{
    const mal=key==='MAL_CLIENT_ID',path=key.endsWith('_PATH'),cookie=key.endsWith('_COOKIE');
    const prompt=key==='ONSEN_COOKIE'?'_session_id=값':cookie?'이름=값':'입력해 주세요';
    return `<article><h3>${title}</h3><p id="help-${key}">${description}</p>
      ${mal?'<p><a href="https://myanimelist.net/apiconfig" target="_blank" rel="noopener noreferrer">MyAnimeList에서 앱 등록·Client ID 확인 ↗</a></p>':''}
      <form class="setup-form" data-source-setting="${key}" autocomplete="off">
      <label>${path?'실행 파일의 전체 경로':mal?'Client ID':title}<input type="${path?'text':'password'}" name="value" aria-describedby="help-${key}" spellcheck="false" autocomplete="off" maxlength="${mal?128:16000}" placeholder="${status.fields[key]?.configured?'교체할 때만 입력하세요':prompt}"></label>
      <div class="inline-controls"><button type="submit" class="primary">${mal?'연결 확인 후 저장':'저장'}</button>
      ${mal?'<button type="button" data-check-current>저장된 ID 확인</button>':''}
      <button type="button" data-clear-setting="${key}">저장값 삭제</button></div>
      <p class="setup-state" data-setting-state="${key}">${state(key)}</p><p role="status" class="setup-state"></p></form></article>`;
  };
  el.insertAdjacentHTML('beforeend',`
    <section class="settings-block" data-pane="general"><h2>처음 시작</h2>
    <p>포함된 기본 자료로 바로 시작할 수 있어요. 새 편성표가 필요할 때 원하는 방송처만 갱신하세요.</p>
    <div class="setup-grid"><article><h3>기본 자료</h3><p>별도 캘린더와 로그인 없이 라디오·애니·아이마스 일정을 볼 수 있습니다.</p><button data-settings-open="refresh">자료 갱신하기</button></article>
    <article><h3>애니메이션 갱신</h3><p data-mal-summary></p><button data-settings-open="accounts">MyAnimeList 연결 관리</button></article>
    <article><h3>관심과 기록</h3><p>이 PC에서 작성한 후기와 관심은 기본 자료를 갱신해도 유지돼요.</p><button data-settings-open="backup">백업·복원 열기</button></article></div>
    <h3>수집 환경</h3><ul class="setup-checklist" data-setup-list></ul>
    <div class="inline-controls"><button data-setup-check>수집 환경 확인</button><button data-setup-install>수집 환경 설치</button></div>
    <p class="muted">Windows용 설치기가 Python 패키지와 Chromium, yt-dlp를 앱 폴더에 준비합니다. Python이 없다면 ${desktop?'install.cmd를 실행하세요.':'Python을 먼저 설치하세요.'}</p><p data-setup-state role="status"></p></section>
    <section class="settings-block" data-pane="accounts"><h2>서비스 연결</h2>
    <p data-status-error role="status" hidden></p>
    <p>앱 가입 없이 기본 자료를 볼 수 있어요. 관심 목록만 옮기려면 아래 <strong>내 계정에서 관심 가져오기</strong>를 이용하세요.</p>
    <div class="setup-grid">
    ${field('MAL_CLIENT_ID','애니 갱신 · MyAnimeList','MyAnimeList에 로그인하고 앱을 등록한 뒤 <strong>Client ID</strong>만 입력하세요. 비밀번호와 Client Secret은 필요 없어요. 연결 전에는 전체 갱신에서 애니만 건너뜁니다.')}
    <article><h3>로그인 없이 갱신</h3>
    <dl class="service-notes">
    <dt>라디오</dt><dd>온센 · QloveR · AuDee · Culuchera · Radiko · YouTube 공개 편성표</dd>
    <dt>아이마스</dt><dd>공식 일정과 imas-db 방송표</dd>
    </dl>
    <p>공개 자료에는 쿠키가 필요 없어요. 회원 전용 콘텐츠는 해당 사이트에서 로그인과 이용 권한을 확인하세요.</p>
    <button data-settings-open="refresh">방송처별 상태 확인</button></article></div>
    <p class="muted">저장한 연결 정보는 이 PC의 앱 폴더에 보관하며 관심·기록 백업에는 포함하지 않습니다.</p>
    ${desktop?'':radioAccountHelp(field)}
    ${desktop?'':`
    <details class="setup-detail"><summary>고급 설정 · 실행 파일과 기존 연결</summary><p>자동으로 찾지 못하는 실행 파일만 지정하세요. 저장값을 지우면 기존 설정을 다시 사용합니다.</p><div class="setup-grid">${field('PYTHON_PATH','Python','수집에 사용할 Python 실행 파일')}${field('YTDLP_PATH','yt-dlp','YouTube 목록 수집에 사용할 실행 파일')}</div></details>`}
    </section>`);
  function sync(){
    el.querySelector('[data-mal-summary]').textContent=status.fields.MAL_CLIENT_ID.configured?'Client ID가 설정돼 있어요. 서비스 연결에서 유효성을 확인할 수 있습니다.':'Client ID를 연결하면 새 분기 자료도 받을 수 있어요.';
    for(const f of el.querySelectorAll('[data-source-setting]')){
      const key=f.dataset.sourceSetting;
      f.querySelector('[data-setting-state]').textContent=state(key);
      f.querySelector('[data-clear-setting]').disabled=!status.fields[key].savedHere;
      if(f.querySelector('[data-check-current]'))f.querySelector('[data-check-current]').disabled=!status.fields[key].configured;
    }
    const anime=el.querySelector('[data-refresh="anime"]');
    if(anime){anime.dataset.needsId=String(!status.fields.MAL_CLIENT_ID.configured);anime.textContent=anime.dataset.needsId==='true'?'Client ID 연결하기':'이 소스 갱신';}
  }
  // Mount the panels synchronously. Slow or unavailable credentials must not block navigation.
  const alert=el.querySelector('[data-status-error]');
  async function loadStatus(){
    alert.hidden=true;
    el.querySelector('[data-mal-summary]').textContent='연결 상태 확인 중…';
    for(const form of el.querySelectorAll('[data-source-setting]')){
      form.querySelector('[data-setting-state]').textContent='확인 중…';
      form.querySelectorAll('button').forEach(b=>b.disabled=true);
    }
    try{
      const response=await api('/api/source-settings',{signal:ctx.signal});
      if(ctx.signal.aborted)return;
      status=response;
      for(const form of el.querySelectorAll('[data-source-setting]')){
        const field=status.fields[form.dataset.sourceSetting];
        if(field?.configured)form.elements.value.placeholder='교체할 때만 입력하세요';
        form.querySelector('button[type=submit]').disabled=false;
      }
      sync();
    }catch(error){
      if(ctx.signal.aborted)return;
      alert.hidden=false;alert.textContent='연결 정보를 읽지 못했어요. ';
      const retry=document.createElement('button');retry.textContent='다시 확인';retry.onclick=loadStatus;alert.append(retry);
      el.querySelector('[data-mal-summary]').textContent='서비스 연결에서 다시 확인하세요.';
      el.querySelectorAll('[data-setting-state]').forEach(s=>s.textContent='확인 필요');
    }
  }
  document.addEventListener('source-settings-changed',loadStatus,{signal:ctx.signal});
  void loadStatus();
  mountServiceImport(el,ctx);
  for(const form of el.querySelectorAll('[data-source-setting]')){
    const key=form.dataset.sourceSetting,result=form.querySelector('[role=status]');
    async function submit(action){
      if(form.dataset.busy||!status.fields[key])return;
      const value=form.elements.value.value.trim();
      if(action==='save'&&!value){result.textContent='새 값을 입력해 주세요.';return;}
      if(action==='save'&&key.endsWith('_COOKIE')&&(!value.includes('=')||/^cookie:/i.test(value))){result.textContent='이름=값 형태로 쿠키 값만 입력하세요.';return;}
      form.dataset.busy='1';form.querySelectorAll('button').forEach(b=>b.disabled=true);
      result.textContent='확인 중…';delete result.dataset.ok;
      try{
        if(key==='MAL_CLIENT_ID'&&action!=='clear'){
          const check=await api('/api/source-settings/check',{method:'POST',body:JSON.stringify(action==='check'?{}:{value}),signal:ctx.signal});
          result.dataset.ok=String(check.ok);result.textContent=check.message;
          if(!check.ok||action==='check')return;
        }
        status=await api('/api/source-settings',{method:'POST',body:JSON.stringify({[key]:action==='clear'?null:value}),signal:ctx.signal});
        form.reset();result.dataset.ok='true';result.textContent=action==='clear'?'앱에 저장한 값을 삭제했어요.':key==='MAL_CLIENT_ID'?'연결을 확인하고 저장했어요. 애니메이션 갱신을 사용할 수 있습니다.':key.endsWith('_COOKIE')?'이 PC에 저장했어요. 다음 다운로드에서 사용합니다.':'저장했어요. 다음 갱신부터 적용됩니다.';
      }catch(e){if(!ctx.signal.aborted){result.dataset.ok='false';result.textContent=e.message;}}
      finally{delete form.dataset.busy;form.querySelectorAll('button').forEach(b=>b.disabled=false);sync();}
    }
    form.onsubmit=e=>{e.preventDefault();void submit('save');};
    form.querySelector('[data-clear-setting]').onclick=()=>submit('clear');
    const check=form.querySelector('[data-check-current]');if(check)check.onclick=()=>submit('check');
  }
  const check=el.querySelector('[data-setup-check]'),install=el.querySelector('[data-setup-install]'),out=el.querySelector('[data-setup-state]');
  async function inspect(){
    check.disabled=true;out.textContent='설치 상태를 확인하고 있어요…';
    try{const r=await api('/api/setup',{signal:ctx.signal});
      el.querySelector('[data-setup-list]').innerHTML=[['내장 수집기',r.standalone],['Python',r.python],['수집 패키지',r.packages],['Chromium',r.browser],['yt-dlp',r.ytDlp]].map(([name,ok])=>`<li class="${ok?'ready':'missing'}">${esc(name)} · ${ok?'준비됨':'확인 필요'}</li>`).join('');
      out.textContent=r.packages&&r.browser&&r.ytDlp?'수집 환경이 준비됐어요.':'부족한 항목이 있으면 수집 환경 설치를 실행해 주세요.';
    }catch(e){out.textContent=e.message;}finally{check.disabled=false;}
  }
  check.onclick=inspect;
  el.addEventListener('settings-pane',e=>{
    if(e.detail==='general'&&!check.disabled&&!install.disabled&&!out.textContent)void inspect();
  },{signal:ctx.signal});
  let timer;ctx.signal.addEventListener('abort',()=>clearTimeout(timer),{once:true});
  async function poll(start=false){
    try{const job=await api('/api/setup/install',{...(start?{method:'POST',body:'{}'}:{}),signal:ctx.signal});
      const busy=['queued','running'].includes(job.state);install.disabled=busy;
      if(busy){out.textContent=job.message;timer=setTimeout(()=>poll(),2500);}
      else if(start||timer){out.textContent=job.message;if(job.state==='done')await inspect();}
      else if(!ctx.signal.aborted&&!check.disabled&&el.querySelector('#panel-general:not([hidden])')&&!out.textContent)void inspect();
    }catch(e){out.textContent=e.message;install.disabled=false;}
  }
  install.onclick=()=>{install.disabled=true;void poll(true);};
  void poll();
}
