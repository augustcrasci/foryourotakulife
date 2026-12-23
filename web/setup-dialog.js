import {mountFavoriteBackup} from './pages/favorite-backup.js';
import {api,sourceNames,toast} from './ui.js';
import {isPublic} from './public-client.js';
import {mountServiceImport} from './pages/service-import.js';

const post=(url,body,signal)=>api(url,{method:'POST',body:JSON.stringify(body),signal});
const labels={ffmpeg:'FFmpeg',python:'Python',packages:'수집 패키지',browser:'Chromium',ytDlp:'yt-dlp'};
const requirements=(source,signal)=>api('/api/setup/requirements?source='+encodeURIComponent(source),{signal});
const services=ids=>ids.map(id=>sourceNames[id]||id).join(' · ');
let active=false;

export async function welcome(signal){
  if(isPublic)return;
  try{
    const state=await api('/api/settings',{signal});
    if(!state.firstRun||signal.aborted)return;
    if(document.documentElement.dataset.edition!=='desktop'){
      const settings=await api('/api/source-settings',{signal});
      if(settings.fields.MAL_CLIENT_ID.configured)return;
    }
    if(active||signal.aborted||document.querySelector('dialog[open]'))return;
    await promptSetup('all',null,signal,true);
    if(!signal.aborted)await post('/api/setup/welcome',{},signal);
  }catch(e){if(!signal.aborted)toast(e.message);}
}

export async function requestRefresh(source,signal){
  if(active||signal.aborted)return null;
  const plan=await requirements(source,signal);
  if(signal.aborted)return null;
  const choice=plan.missing.length?await promptSetup(source,plan,signal):{};
  if(!choice||signal.aborted)return null;
  return post('/api/refresh',{source,...choice},signal);
}

export async function prepareDownload(youtube,signal){
  if(document.documentElement.dataset.edition!=='desktop')return true;
  const source=youtube?'download-youtube':'download';
  const plan=await requirements(source,signal);
  if(signal.aborted)return false;
  if(!plan.missing.length)return true;
  return !!(await promptSetup(source,plan,signal,false,true));
}

function promptSetup(source,initial,outer,first=false,download=false){
  if(active||outer.aborted)return null;
  active=true;
  const lifetime=new AbortController(),{signal}=lifetime;
  const el=document.createElement('dialog');
  el.className='setup-dialog';
  el.setAttribute('aria-labelledby','setup-title');
  el.innerHTML=`<header><div><small>${first?'취미의 시간':download?'라디오 다운로드':'자료 갱신'}</small>
    <h2 id="setup-title">${first?'내 PC에서 시작하기':download?'다운로드 도구 준비':'갱신에 필요한 설정'}</h2></div>
    <button data-dismiss aria-label="닫기">×</button></header>
    <div class="setup-body">
    ${first?'<p>로그인 없이 기본 편성표를 볼 수 있어요. 내 관심과 연결 정보는 이 PC에만 저장됩니다.</p>':''}
    <p role="status" data-summary>수집 환경을 확인하고 있어요…</p>
    <section data-mal hidden><h3>애니메이션 · MyAnimeList</h3>
      <p><a href="https://myanimelist.net/apiconfig" target="_blank" rel="noopener noreferrer">앱 등록 및 Client ID 확인 ↗</a> 후 본인의 Client ID만 입력하세요. 비밀번호와 Client Secret은 필요 없어요.</p>
      <form autocomplete="off"><label for="setup-mal">Client ID</label><div class="inline-controls">
      <input type="password" id="setup-mal" autocomplete="off" maxlength="128" spellcheck="false" required>
      <button class="primary">연결 확인 후 저장</button></div></form>
      <p data-mal-result role="status"></p>
    </section>
    <section data-tools hidden><h3>수집 환경</h3><p data-needed></p>
      <div class="inline-controls"><button data-install>수집 환경 설치</button><button data-inspect>다시 확인</button></div>
      <p role="status" data-install-state></p></section>
    ${first?`<details data-import><summary>온센 · MyAnimeList 관심 가져오기 <small>선택</small></summary></details>
      <details data-backup><summary>내 PC의 관심 백업 파일 불러오기 <small>선택</small></summary></details>
      <details data-channels><summary>YouTube 채널 · 라지코 방송 등록 <small>선택</small></summary></details>
      <p class="muted">라디오 공개 편성표와 아이마스 자료 갱신에는 로그인이나 쿠키가 필요 없어요. 나중에 설정에서 변경하거나 백업을 복원할 수 있습니다.</p>`:''}
    </div><footer><button data-dismiss>${first?'기본 자료로 시작':'취소'}</button>
    <button data-continue class="primary" hidden></button></footer>`;
  const find=s=>el.querySelector(s),submit=find('[data-continue]'),form=find('form');
  let plan=initial,choice=null,timer,checking=false,installing=false,saving=false;
  function paint(){
    if(!plan)return;
    const tools=plan.missing.filter(key=>key!=='mal');
    find('[data-summary]').textContent=plan.blocked.length?
      '설정 필요 · '+services(plan.blocked):
      '자료 갱신 준비가 끝났어요.';
    find('[data-mal]').hidden=!plan.missing.includes('mal');
    find('[data-tools]').hidden=!tools.length;
    find('[data-needed]').textContent=tools.map(k=>labels[k]).join(' · ')+' 확인이 필요해요. Python이 없다면 install.cmd를 먼저 실행하세요.';
    submit.hidden=first||!plan.ready.length;
    submit.textContent=plan.blocked.length?'준비된 '+plan.ready.length+'개만 갱신':'갱신 시작';
    if(!first&&plan.blocked.length&&plan.ready.length)find('[data-summary]').textContent+='\n지금 갱신 가능 · '+services(plan.ready);
    if(download){
      find('[data-summary]').textContent=tools.length?'파일 저장에 필요한 도구를 설치하세요.':'다운로드 준비가 끝났어요.';
      submit.textContent='다운로드 계속';
    }
    controls();
  }
  function controls(){
    const busy=checking||saving||installing;
    submit.disabled=busy;
    find('[data-install]').disabled=busy;
    find('[data-inspect]').disabled=busy;
    form.querySelector('button').disabled=saving||checking;
  }
  async function inspect(){
    checking=true;controls();
    try{
      plan=await requirements(source,signal);
      if(!signal.aborted)paint();
    }catch(e){
      if(!signal.aborted){find('[data-summary]').textContent=e.message;find('[data-tools]').hidden=false;submit.hidden=true;}
    }finally{checking=false;controls();}
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    if(saving||checking)return;
    const input=find('#setup-mal'),value=input.value.trim(),out=find('[data-mal-result]');
    saving=true;controls();input.disabled=true;out.textContent='연결 확인 중…';
    try{
      const check=await post('/api/source-settings/check',{value},signal);
      if(!check.ok){out.textContent=check.message;return;}
      await post('/api/source-settings',{MAL_CLIENT_ID:value},signal);
      input.value='';out.textContent='이 PC에 저장했어요.';
      document.dispatchEvent(new Event('source-settings-changed'));
      await inspect();
      if(signal.aborted)return;
      if(!first&&!plan.blocked.length){choice={};el.close();}
      else find('[data-summary]').prepend('MyAnimeList 연결을 저장했어요. ');
    }catch(e){if(!signal.aborted)out.textContent=e.message;}
    finally{saving=false;input.disabled=false;controls();}
  };
  async function install(start){
    installing=true;controls();
    const out=find('[data-install-state]');
    try{
      const job=start?await post('/api/setup/install',{},signal):await api('/api/setup/install',{signal});
      if(signal.aborted)return;
      out.textContent=job.message;
      if(['queued','running'].includes(job.state)){
        timer=setTimeout(()=>install(false),2200);return;
      }
      if(job.state==='done')await inspect();
    }catch(e){if(!signal.aborted)out.textContent=e.message;}
    installing=false;controls();
  }
  find('[data-install]').onclick=()=>install(true);
  find('[data-inspect]').onclick=inspect;
  for(const b of el.querySelectorAll('[data-dismiss]'))b.onclick=()=>el.close();
  submit.onclick=()=>{choice=plan.blocked.length?{only:plan.ready}:{};el.close();};
  if(first){
    mountServiceImport(find('[data-import]'),{signal});
    const backup=find('[data-backup]');
    mountFavoriteBackup(backup,{signal});
    backup.querySelector('[data-export-favorites]').hidden=true;
    backup.addEventListener('click',e=>{if(e.target.closest('a[data-nav]'))el.close();});
    const channels=find('[data-channels]');
    channels.addEventListener('toggle',async()=>{
      if(!channels.open||channels.dataset.loaded)return;
      channels.dataset.loaded='1';
      try{
        const {mountRadioSources}=await import('./pages/radio-sources.js');
        if(signal.aborted)return;
        mountRadioSources(channels,{signal});
        channels.querySelector('[data-run-source]').hidden=true;
        channels.querySelector('[data-settings-open]').hidden=true;
        channels.dispatchEvent(new CustomEvent('settings-pane',{detail:'channels'}));
      }catch(e){if(!signal.aborted)channels.append(e.message);}
    },{signal});
  }
  document.body.append(el);
  const result=new Promise(resolve=>{
    el.onclose=()=>{
      active=false;clearTimeout(timer);lifetime.abort();form.reset();el.remove();
      if(first)document.dispatchEvent(new Event('setup-closed'));
      resolve(choice);
    };
    outer.addEventListener('abort',()=>el.close(),{once:true,signal});
  });
  el.showModal();
  if(plan)paint();else void inspect();
  return result;
}

