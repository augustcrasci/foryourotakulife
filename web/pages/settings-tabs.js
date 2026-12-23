import { esc } from '../ui.js';

export function preferences() {
  return `<section class="settings-block" data-pane="general"><h2>화면과 탐색</h2>
    <div class="preference-row"><label for="setting-theme">화면 테마<small>앱 전체에 바로 적용됩니다.</small></label>
      <select id="setting-theme" data-theme-select><option value="system">기기 설정</option><option value="light">라이트</option><option value="dark">다크</option></select></div>
    <div class="preference-row"><label for="setting-memory">페이지별 필터 기억<small>검색어와 선택한 조건을 이 브라우저에서 기억합니다.</small></label><input id="setting-memory" type="checkbox"></div>
    <div class="preference-row"><span>저장한 필터<small>관심 항목과 기록은 유지됩니다.</small></span><button type="button" data-reset-filters>필터 초기화</button></div>
    <p class="muted" role="status" data-pref-state></p></section>`;
}

export function mountTabs(el,ctx,groups) {
  const activeGroups = groups.filter(([key])=>el.querySelector('[data-pane="'+key+'"]'));
  const nav=document.createElement('div');
  nav.className='settings-tabs';nav.setAttribute('role','tablist');nav.setAttribute('aria-label','설정 메뉴');
  nav.innerHTML=activeGroups.map(([key,title])=>`<button role="tab" type="button" id="tab-${key}" aria-controls="panel-${key}" data-tab="${key}">${esc(title)}</button>`).join('');
  el.querySelector('.page-heading').after(nav);
  const panels=new Map();
  for(const [key] of activeGroups){
    const panel=document.createElement('div');panel.id='panel-'+key;panel.setAttribute('role','tabpanel');
    panel.setAttribute('aria-labelledby','tab-'+key);panel.tabIndex=0;
    panel.hidden=true;panel.append(...el.querySelectorAll('[data-pane="'+key+'"]'));el.append(panel);panels.set(key,panel);
  }
  const buttons=[...nav.querySelectorAll('button')];
  function select(key,save=true) {
    if(!panels.has(key))key=activeGroups[0][0];
    for(const b of buttons){
      const current=b.dataset.tab===key;
      b.setAttribute('aria-selected',String(current));b.tabIndex=current?0:-1;
      panels.get(b.dataset.tab).hidden=!current;
    }
    if(save){
      const url=new URL(location.href);
      if((url.searchParams.get('tab')||activeGroups[0][0])!==key){
        url.hash='';url.searchParams.set('tab',key);history.pushState({},'',url);
      }
      if(nav.getBoundingClientRect().top<0)window.scrollTo(0,0);
    }
    el.dispatchEvent(new CustomEvent('settings-pane',{detail:key}));
  }
  nav.onclick=e=>{const b=e.target.closest('button');if(b)select(b.dataset.tab);};
  nav.onkeydown=e=>{
    const i=buttons.indexOf(e.target);
    const to={ArrowLeft:(i+buttons.length-1)%buttons.length,ArrowRight:(i+1)%buttons.length,Home:0,End:buttons.length-1}[e.key];
    if(typeof to==='number'){e.preventDefault();buttons[to].focus();select(buttons[to].dataset.tab);}
  };
  el.addEventListener('click',e=>{const b=e.target.closest('[data-settings-open]');if(b){select(b.dataset.settingsOpen);nav.querySelector('[aria-selected=true]').focus();}},{signal:ctx.signal});
  select(ctx.params.get('tab'),false);
  el.querySelector('#setting-theme').value=document.documentElement.dataset.themePreference||'system';
  const memory=el.querySelector('#setting-memory'),state=el.querySelector('[data-pref-state]');
  try {memory.checked=localStorage.getItem('otaku-filter-memory')!=='off';}catch{memory.disabled=true;}
  memory.onchange=()=>{try{localStorage.setItem('otaku-filter-memory',memory.checked?'on':'off');state.textContent='필터 기억 설정을 저장했어요.';}catch{state.textContent='브라우저 저장 권한을 확인해 주세요.';}};
  el.querySelector('[data-reset-filters]').onclick=()=>{
    try{
      for(const k of Object.keys(localStorage))if(k.startsWith('otaku-page-memory-v1:page:/'))localStorage.removeItem(k);
      for(const k of Object.keys(sessionStorage))if(k.startsWith('page:/'))sessionStorage.removeItem(k);
      localStorage.removeItem('otaku-life:imas-video-min-duration');
      state.textContent='저장한 검색어와 필터를 초기화했어요.';
    }catch{state.textContent='브라우저 저장 권한을 확인해 주세요.';}
  };
}
