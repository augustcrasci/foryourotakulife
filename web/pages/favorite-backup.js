import {favoriteTransfer} from '../favorites-transfer.js';
import {api,esc,toast} from '../ui.js';
export function mountFavoriteBackup(el,ctx) {
  el.insertAdjacentHTML('beforeend',`<section class="settings-block"><h2>관심 백업 · 다른 PC로 옮기기</h2><p>로컬판과 공개판에서 같은 관심 파일을 사용할 수 있습니다. 기존 공개판의 내 관심 파일도 복원합니다.</p><button data-export-favorites>관심 파일 저장</button><form data-import-favorites class="import-form"><label>관심 백업 파일<input type="file" name="file" accept=".json,application/json" required></label><label>같은 항목이 있으면<select name="conflict"><option value="keep">현재 항목 유지</option><option value="replace">가져온 정보 사용</option></select></label><button type="submit">가져올 내용 확인</button></form><div data-favorite-preview role="status"></div></section>`);
  el.querySelector('[data-export-favorites]').onclick=async()=>{try{const data=await api('/api/favorites/transfer');const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='otaku-favorites.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}catch(e){toast(e.message);}};
  let pending;const preview=el.querySelector('[data-favorite-preview]'),form=el.querySelector('[data-import-favorites]');
  form.onchange=()=>{pending=null;preview.innerHTML='';};
  form.onsubmit=e=>{e.preventDefault();void showPreview(form.querySelector('button'));};
  if(document.documentElement.dataset.edition==='desktop'){
    try{
      const old=Object.values(JSON.parse(localStorage.getItem('otaku-public-favorites-v1')||'{}'));
      if(old.length){
        const b=document.createElement('button');b.type='button';
        b.textContent='이 브라우저에 남아 있는 이전 공개판 관심 '+old.length+'개 확인';
        form.before(b);b.onclick=()=>showPreview(b,favoriteTransfer(old));
      }
    }catch{}
  }
  async function showPreview(button,data){
    button.disabled=true;pending=null;
    try{
      if(!data){
        const file=form.elements.file.files[0];
        if(!file||file.size>10*1024*1024)throw Error('10MB 이하의 관심 JSON 파일을 선택해 주세요.');
        data=JSON.parse(await file.text());
      }
      const input={data,conflict:form.elements.conflict.value,preview:true};const result=await api('/api/favorites/restore',{method:'POST',body:JSON.stringify(input)});pending=input;preview.innerHTML=`<p>새 관심 ${result.added}개 · 중복 ${result.duplicates}개 · 복원 후 ${result.total}개</p><p class="muted">원본 DB에 없는 항목도 이름과 ID를 보존합니다. 아래는 최대 30개 미리보기입니다.</p><ul>${result.items.map(x=>`<li>${esc(x.title)}</li>`).join('')}</ul><button data-confirm-favorites>확인한 관심 가져오기</button>`;preview.querySelector('button').onclick=async ev=>{if(!pending)return;ev.target.disabled=true;try{const done=await api('/api/favorites/restore',{method:'POST',body:JSON.stringify({...pending,preview:false})});pending=null;preview.innerHTML=`<p>관심 ${done.total}개를 저장했습니다. 복원 전 관심은 별도로 백업했습니다.</p><a href="/interests" data-nav class="button">내 관심 확인</a>`;}catch(err){toast(err.message);ev.target.disabled=false;}};}catch(err){preview.textContent=err.message;}finally{button.disabled=false;}};
}
