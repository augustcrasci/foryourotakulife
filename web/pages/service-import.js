import {api,esc} from '../ui.js';

async function animeIds(file,status){
  if(!file||file.size>12*1024*1024)throw Error('12MB 이하의 MyAnimeList XML 또는 XML.GZ 파일을 선택하세요.');
  const stream=/\.gz$/i.test(file.name)?file.stream().pipeThrough(new DecompressionStream('gzip')):file.stream();
  const reader=stream.getReader(),decoder=new TextDecoder();
  let raw='',bytes=0;
  while(true){
    const {value,done}=await reader.read();
    if(done)break;
    if((bytes+=value.length)>32*1024*1024){await reader.cancel();throw Error('압축을 푼 파일의 크기가 32MB를 넘습니다.');}
    raw+=decoder.decode(value,{stream:true});
  }
  raw+=decoder.decode();
  if(/<!DOCTYPE/i.test(raw))throw Error('지원하지 않는 XML 형식입니다.');
  const doc=new DOMParser().parseFromString(raw,'application/xml');
  if(doc.querySelector('parsererror')||doc.documentElement.localName!=='myanimelist')throw Error('MyAnimeList 애니 목록 XML 파일을 확인하세요.');
  const ids=Array.from(doc.querySelectorAll('myanimelist > anime'))
    .filter(x=>!status||x.querySelector('my_status')?.textContent.trim()===status)
    .map(x=>x.querySelector('series_animedb_id')?.textContent.trim()).filter(x=>/^\d+$/.test(x));
  if(!ids.length)throw Error('해당 상태의 작품이 없습니다. 다른 상태를 선택해 주세요.');
  return ids;
}

export function mountServiceImport(el,ctx){
  const section=document.createElement('section');
  section.className='settings-block';section.dataset.pane='accounts';
  section.innerHTML=`<h2>내 계정에서 관심 가져오기</h2>
  <p>현재 편성표에서 일치하는 항목만 추가합니다. 기존 관심은 유지하며, 원본 사이트의 목록은 바꾸지 않아요.</p>
  <div class="setup-grid">
    <article><h3>온센 즐겨찾기</h3>
    <p>쿠키를 입력할 필요 없어요. 아래 버튼으로 연 전용 창에서 온센 계정으로 로그인한 뒤 <strong>5분 안에</strong> 여기로 돌아와 <strong>관심 방송 확인</strong>을 누르세요.</p>
    <p>Edge 또는 Chrome과 수집 환경이 필요합니다. 앱은 비밀번호나 로그인 세션을 저장하지 않습니다.</p>
    <button data-onsen-open>온센 로그인 창 열기</button>
    <div data-onsen-live hidden><button data-onsen-read>관심 방송 확인</button> <button data-onsen-close>연결 종료</button></div></article>
    <article><h3>MyAnimeList 애니 목록</h3>
    <p>MyAnimeList에 로그인해 내보낸 애니 목록 파일을 선택하고 <strong>작품 확인</strong>을 누르세요. Client ID와 쿠키는 필요 없어요. 파일은 브라우저 안에서만 읽습니다.</p>
    <form data-anime-list><label>목록 파일 (.xml, .xml.gz)<input type="file" accept=".xml,.gz" required name="list"></label>
    <label>가져올 범위 <select name="scope"><option value="Watching">보는 중</option><option value="Plan to Watch">볼 예정</option><option value="Completed">완료</option><option value="">전체</option></select></label>
    <button>작품 확인</button></form></article>
  </div><div role="status" data-account-state></div>`;
  el.append(section);
  const open=section.querySelector('[data-onsen-open]'),live=section.querySelector('[data-onsen-live]'),form=section.querySelector('form'),out=section.querySelector('[data-account-state]');
  const post=(route,body)=>api(route,{method:'POST',body:JSON.stringify(body),signal:ctx.signal});
  const importItems=input=>post('/api/service-import',input);
  let timer,connected=false,opening=false;
  function display(on){
    clearTimeout(timer);connected=on;open.hidden=on;live.hidden=!on;
    if(on)timer=setTimeout(()=>{display(false);out.textContent='온센 연결 시간이 만료됐습니다.';},300000);
  }
  ctx.signal.addEventListener('abort',()=>{
    clearTimeout(timer);
    if(connected||opening)void api('/api/service-import',{method:'POST',body:JSON.stringify({source:'onsen',action:'close'})}).catch(()=>{});
  },{once:true});
  async function work(task){
    const buttons=section.querySelectorAll('button,input,select');
    buttons.forEach(b=>b.disabled=true);out.textContent='확인 중…';
    try{await task();}catch(error){if(!ctx.signal.aborted)out.textContent=error.message;}
    finally{buttons.forEach(b=>b.disabled=false);}
  }
  async function preview(input){
    const {data,unmatched}=await importItems(input);
    const save=preview=>post('/api/favorites/restore',{data,conflict:'keep',preview});
    const result=await save(true);
    out.innerHTML=`<p>새 관심 ${result.added}개 · 중복 ${result.duplicates}개 · 편성표에 없음 ${unmatched}개</p>
    <details><summary>일치한 목록 ${data.items.length}개 확인</summary><ul>${data.items.map(x=>'<li>'+esc(x.title)+'</li>').join('')}</ul></details>
    <button class="primary" ${result.added?'':'disabled'}>새 관심 ${result.added}개 추가</button> <button data-dismiss>취소</button>`;
    out.querySelector('[data-dismiss]').onclick=()=>out.replaceChildren();
    out.querySelector('.primary').onclick=()=>work(async()=>{const saved=await save(false);out.textContent='관심 '+saved.added+'개를 추가했어요. 내 관심에서 확인할 수 있어요.';});
  }
  open.onclick=()=>work(async()=>{opening=true;try{await importItems({source:'onsen',action:'open'});}finally{opening=false;}display(true);out.textContent='온센에 로그인한 후 관심 방송 확인을 눌러 주세요.';});
  section.querySelector('[data-onsen-read]').onclick=()=>work(async()=>{display(false);await preview({source:'onsen',action:'read'});});
  section.querySelector('[data-onsen-close]').onclick=()=>work(async()=>{display(false);await importItems({source:'onsen',action:'close'});out.textContent='온센 연결을 종료했어요.';});
  form.onchange=()=>out.replaceChildren();
  form.onsubmit=e=>{e.preventDefault();void work(async()=>preview({source:'anime',ids:await animeIds(form.elements.list.files[0],form.elements.scope.value)}));};
}
