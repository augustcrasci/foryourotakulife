import {mountDownloadSettings} from './download-settings.js';
import {requestRefresh} from '../setup-dialog.js';
import {mountPriority} from './radio-priority.js';
import {mountRadioSources} from './radio-sources.js';
import {mountTabs,preferences} from './settings-tabs.js';
import {renderJobs} from './settings-jobs.js';
import { legacyReport } from './legacy-report.js';
import { mountSourceSetup } from './source-setup.js';
import { mountFavoriteBackup } from './favorite-backup.js';
import { api, esc, shortDate, toast } from '../ui.js';
export async function mount(el, ctx) {
  const [status, settings, jobs, legacy] = await Promise.all([api('/api/status', { signal: ctx.signal }), api('/api/settings', { signal: ctx.signal }), api('/api/jobs', { signal: ctx.signal }), document.documentElement.dataset.edition==='desktop'?{keys:[],snapshots:[]}:api('/api/legacy', { signal: ctx.signal })]);
  if (ctx.signal.aborted) return;
  const desktop=status.edition==='desktop';
  const states = { ready: '연결됨', stale: '오래된 자료', cached: '이전 자료 유지', pending: '준비 중', error: '확인 필요' };
  el.innerHTML = `<section class="page-heading"><div><div class="eyebrow">YOUR DESK</div><h1>설정과 데이터</h1><p>화면과 서비스 연결을 관리하고 자료를 갱신하세요.</p></div></section><section class="settings-block" data-pane="general"><h2>시작 화면</h2><form id="settings-form"><label for="start-page">실행기를 열었을 때 볼 페이지</label><div class="inline-controls"><select id="start-page" name="startPage">${[['/today', '오늘'], ['/radio', '라디오'], ['/anime', '애니메이션'], ['/imas', '아이마스'], ['/calendar', '통합 캘린더'], ['/records', '내 기록']].map(([key, label]) => `<option value="${key}" ${settings.startPage === key ? 'selected' : ''}>${label}</option>`).join('')}</select><button class="primary" type="submit">저장</button></div></form></section><section class="settings-block" data-pane="refresh"><h2>자료 연결 상태</h2><div class="inline-controls"><button class="primary" data-refresh-all>전체 자료 갱신</button><button data-settings-open="jobs">작업 내역 보기</button></div><p data-refresh-state role="status"></p><p class="muted">방송처에서 새 자료를 가져옵니다. 실패해도 마지막 정상 자료는 유지됩니다.</p><div class="source-list">${status.sources.map(s => `<article data-source-status="${s.id}"><div><h3>${esc(s.label)}</h3><span class="status-badge ${s.state}">${states[s.state]}</span></div><p>원본 갱신 <strong>${esc(shortDate(s.updatedAt))}</strong><span>연결 항목 ${s.count.toLocaleString()}개</span></p>${s.error ? `<p class="error-text">${esc(s.error)}</p>` : ''}<button data-refresh="${s.id}">이 소스 갱신</button> <button data-cancel-refresh="${s.id}" hidden>취소</button><small>통합 화면 반영 ${esc(s.indexedAt ? new Date(s.indexedAt).toLocaleString('ko') : '대기 중')}</small></article>`).join('')}</div></section><section class="settings-block" data-pane="backup"><h2>내 관심</h2><p>관심 항목 ${status.favoriteCount}개가 이 PC의 별도 사용자 저장소에 보관되어 있어요.</p><p class="muted">관심 항목과 후기는 수집 데이터와 별도로 저장됩니다. 다른 기기에서 저장한 관심 파일도 아래에서 가져올 수 있습니다.</p></section>`;
  el.querySelector('#settings-form').addEventListener('submit', async e => { e.preventDefault(); const button = e.currentTarget.querySelector('button'); button.disabled = true; try { await api('/api/settings', { method: 'POST', body: JSON.stringify({ startPage: e.currentTarget.startPage.value }) }); toast('시작 화면을 저장했어요.'); } catch (error) { toast(error.message); } finally { button.disabled = false; } }, { signal: ctx.signal });
  const script = `(()=>{if(!['localhost','127.0.0.1'].includes(location.hostname))throw Error('기존 로컬 캘린더에서 실행해 주세요.');const keys=${JSON.stringify(legacy.keys)};const values=Object.fromEntries(keys.filter(k=>localStorage.getItem(k)!==null).map(k=>[k,localStorage.getItem(k)]));const data={format:'otaku-legacy',origin:location.origin,values};const u=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=u;a.download='calendar-settings.json';a.click();setTimeout(()=>URL.revokeObjectURL(u),1000)})()`;
  el.insertAdjacentHTML('beforeend', `<section class="settings-block" data-pane="jobs"><h2>작업 내역</h2><p>${jobs.downloads.available ? '기존 다운로더가 연결된 개인용 설치입니다. 라디오 → 프로그램 → 회차 보기에서 다운로드할 수 있습니다.' : '이 설치는 다운로드를 제공하지 않습니다. 자료 조회와 갱신은 기존 캘린더 없이 사용할 수 있습니다.'}</p><p>${jobs.downloads.connected ? '기존 라디오 서버 연결됨' : jobs.downloads.available ? '다운로드할 때 기존 라디오 서버를 연결합니다.' : '내장 자료 수집기 사용 중'} · 대기열 ${jobs.downloads.queueLength}건</p><div id="jobs-list">${jobs.downloads.jobs.map(j => `<p>${esc(j.source)} · ${esc(j.slug)} <b>${esc(j.status)}</b>${j.error ? ` · ${esc(j.error)}` : ''}</p>`).join('')}${jobs.refresh.map(j => `<p>${esc(j.source)} · ${esc(j.message)}</p>`).join('') || '<p class="muted">실행한 수집 작업이 없습니다.</p>'}</div></section><section class="settings-block" data-pane="backup"><h2>기록 백업</h2><p>후기·관심·초안·회차 연결·가져온 날짜 메모를 함께 보관합니다. 가져오기 전에는 자동 백업을 만듭니다.</p><a class="button" href="/api/export" download>사용자 데이터 내보내기 ↓</a><form id="backup-import" class="import-form"><label>백업 파일<input name="file" type="file" accept="application/json,.json" required></label><label>같은 ID가 있으면<select name="conflict"><option value="keep">지금 데이터를 유지</option><option value="replace">가져온 데이터로 교체</option></select></label><button type="submit">백업 가져오기</button></form><p id="backup-state" role="status"></p></section><section class="settings-block" data-pane="legacy"><h2>기존 좋아요 가져오기</h2><div class="migration-steps"><article><h3>1. 라디오</h3><p>기존 서버에 저장된 프로그램·인물 좋아요를 바로 읽습니다. 아래에서 연결 결과를 확인한 뒤 가져오세요.</p><button id="radio-import">라디오 좋아요 확인하기</button></article><article><h3>2. 애니메이션</h3><p>좋아요를 누르던 Chrome의 기존 애니 캘린더에서 아래 방법으로 JSON을 내보내 주세요. 작품은 연결하고 인물·제작사는 별도로 보관합니다.</p></article><article><h3>3. 아이마스</h3><p>같은 Chrome의 기존 아이마스 캘린더에서도 JSON을 내보내 주세요. 일정 좋아요와 날짜 메모를 함께 가져옵니다.</p></article></div><p class="muted">애니와 아이마스는 파일을 각각 선택합니다. 현재 좋아요에 추가하며, 찾지 못한 항목도 원본과 함께 보관합니다.</p><details class="migration-help"><summary>기존 브라우저의 좋아요·날짜 메모 내보내기</summary><p>좋아요를 누르던 Google Chrome의 같은 프로필에서 기존 캘린더를 열어 주세요. 주소의 localhost/127.0.0.1과 포트도 기존과 같아야 합니다. 애니·아이마스 화면에서 각각 F12 → Console을 열고 아래 코드를 직접 검토한 뒤 실행하면 파일이 저장됩니다. Chrome이 붙여넣기를 막으면 코드를 직접 입력할 수 있습니다. 파일은 아래에서 먼저 내용을 확인한 뒤 가져옵니다.</p><textarea rows="5" readonly aria-label="기존 설정 내보내기 코드">${esc(script)}</textarea><p>지정된 캘린더 설정만 내보내며 로그인 정보는 포함하지 않습니다. 날짜 메모는 후기로 바꾸지 않고 그대로 보관합니다.</p></details><form id="legacy-import" class="import-form"><label>기존 설정 파일<input name="file" type="file" accept="application/json,.json" required></label><label>기존 가져오기와 충돌하면<select name="conflict"><option value="keep">지금 데이터를 유지</option><option value="replace">가져온 데이터로 교체</option></select></label><button type="submit">가져올 내용 확인</button></form><p id="legacy-state" role="status"></p><div id="legacy-preview"></div>${legacy.snapshots.map(s => `<details><summary>${esc(s.origin)}에서 보관한 날짜 메모</summary>${Object.entries(s.values.imas_memo || {}).map(([date, memo]) => `<p><b>${esc(date)}</b> ${esc(typeof memo === 'string' ? memo : memo.text || memo.memo || JSON.stringify(memo))}</p>`).join('') || '<p>날짜 메모가 없습니다. 인물·제작사 관심 설정은 원본 형식으로 보관됩니다.</p>'}</details>`).join('')}</section>`);
  el.addEventListener('click', async e => {
    const cancel=e.target.closest('[data-cancel-refresh]');if(cancel){try{await api('/api/refresh',{method:'POST',body:JSON.stringify({source:cancel.dataset.cancelRefresh,action:'cancel'})});toast('갱신 취소를 요청했습니다.');}catch(error){toast(error.message);}}
    const b = e.target.closest('[data-refresh]');
    if (b) {
      b.disabled=true;b.textContent='준비 상태 확인 중…';
      try{const job=await requestRefresh(b.dataset.refresh,ctx.signal);if(job)toast(job.message);}
      catch(error){if(!ctx.signal.aborted)toast(error.message);}
      finally{if(!ctx.signal.aborted)await updateJobs();}
    }
  }, { signal: ctx.signal });
  let pending;
  const preview = async input => {
    const result = await api('/api/legacy/preview', { method: 'POST', body: JSON.stringify(input) });
    if (ctx.signal.aborted) return;
    pending = input;
    el.querySelector('#legacy-preview').innerHTML = `${legacyReport(result)}<p class="muted">새 관심 ${result.newCount}개를 추가합니다. 미연결 항목과 원본 설정도 백업에 포함됩니다.</p><button id="confirm-legacy" class="primary">확인한 설정 가져오기</button>`;
    el.querySelector('#confirm-legacy').onclick = async e => {
      e.target.disabled = true;
      try {
        const result = await api(pending.radio ? '/api/legacy-radio' : '/api/legacy', { method: 'POST', body: JSON.stringify(pending.radio ? {} : pending) });
        if (ctx.signal.aborted) return;
        el.querySelector('#legacy-state').textContent = `새 관심 ${result.imported}개를 추가했어요. 인물·제작사와 미연결 항목은 내 관심에서 확인할 수 있어요.`;
        el.querySelector('#legacy-preview').innerHTML = legacyReport(result, { preserved: true }) + '<a href="/interests" data-nav class="button">내 관심 확인 →</a>';
      } catch (error) { el.querySelector('#legacy-state').textContent = error.message; e.target.disabled = false; }
    };
  };
  for (const formId of ['backup-import', 'legacy-import']) {
    el.querySelector(`#${formId}`).onsubmit = async e => {
      e.preventDefault(); const form = e.currentTarget, backup = formId === 'backup-import', state = el.querySelector(backup ? '#backup-state' : '#legacy-state'), button = form.querySelector('button');
      button.disabled = true; state.textContent = backup ? '가져오는 중…' : '연결할 항목을 확인하는 중…';
      try {
        const file = form.file.files[0]; if (!file || file.size > 25 * 1024 * 1024) throw new Error('25MB 이하의 JSON 파일을 선택해 주세요.');
        const input = { data: JSON.parse(await file.text()), conflict: form.conflict.value };
        if (backup) { const result = await api('/api/import', { method: 'POST', body: JSON.stringify(input) }); state.textContent = `후기 ${result.count}개를 포함한 백업을 가져왔어요.`; }
        else { await preview(input); state.textContent = '아래 내용을 확인한 뒤 가져오기를 눌러 주세요.'; }
      } catch (error) { state.textContent = error.message; } finally { button.disabled = false; }
    };
  }
  el.querySelector('#radio-import').onclick = async e => { e.target.disabled = true; try { await preview({ radio: true }); } catch (error) { el.querySelector('#legacy-state').textContent = error.message; } finally { e.target.disabled = false; } };
  let jobsRevision = JSON.stringify(jobs.refresh.map(x=>[x.source,x.state,x.finishedAt]));
  const updateJobs = async () => { if (document.hidden || ctx.signal.aborted) return; try { const j = await api('/api/jobs', { signal: ctx.signal }); const revision=JSON.stringify(j.refresh.map(x=>[x.source,x.state,x.finishedAt])); if(revision!==jobsRevision){const fresh=await api('/api/status',{signal:ctx.signal});for(const source of fresh.sources){const card=el.querySelector(`[data-source-status="${source.id}"]`);if(!card)continue;card.querySelector('.status-badge').textContent=states[source.state]||source.state;card.querySelector('.status-badge').className='status-badge '+source.state;card.querySelector('p strong').textContent=shortDate(source.updatedAt);card.querySelector('p span').textContent=`연결 항목 ${source.count.toLocaleString()}개`;card.querySelector('small').textContent='통합 화면 반영 '+(source.indexedAt?new Date(source.indexedAt).toLocaleString('ko'):'대기 중');card.querySelector('.error-text')?.remove();if(source.error)card.insertAdjacentHTML('beforeend',`<p class="error-text">${esc(source.error)}</p>`);}jobsRevision=revision;} for (const b of el.querySelectorAll('[data-refresh]')) { const job = j.refresh.find(x => x.source === b.dataset.refresh); b.disabled = !!job && ['queued', 'running'].includes(job.state); b.textContent = b.disabled ? '갱신 작업 중' : b.dataset.needsId==='true'?'Client ID 연결하기':'이 소스 갱신';const cancel=el.querySelector(`[data-cancel-refresh="${b.dataset.refresh}"]`);if(cancel)cancel.hidden=!b.disabled; } renderJobs(el,j);
    el.querySelector('[data-refresh-all]').disabled=j.refresh.some(x=>['queued','running'].includes(x.state));
    for(const job of j.refresh){
      const card=el.querySelector('[data-source-status="'+job.source+'"]');
      if(!card)continue;
      let note=card.querySelector('[data-job-note]');
      if(!note){note=document.createElement('p');note.dataset.jobNote='';card.append(note);}
      note.textContent=job.message;note.className=job.state==='failed'?'error-text':'muted';
    }
    } catch(error){if(!ctx.signal.aborted)el.querySelector('[data-refresh-state]').textContent=error.message;} };
  el.querySelector('[data-refresh-all]').onclick=async e=>{
    const button=e.currentTarget;button.disabled=true;
    try{const result=await requestRefresh('all',ctx.signal);if(result)el.querySelector('[data-refresh-state]').textContent=result.message;await updateJobs();}
    catch(error){button.disabled=false;el.querySelector('[data-refresh-state]').textContent=error.message;}
  };
  renderJobs(el,jobs);
  el.insertAdjacentHTML('beforeend',preferences());
  mountSourceSetup(el,ctx,{desktop});
  if(ctx.signal.aborted)return;
  mountFavoriteBackup(el,ctx);
  el.insertAdjacentHTML('beforeend','<section class="settings-block" data-pane="refresh"><h2>자료 품질 확인</h2><p>날짜 미상과 미래로 표시된 보관 회차를 확인합니다. 날짜를 추측해 바꾸지는 않습니다.</p><button data-check-quality>현재 DB 점검</button><div data-quality-report></div></section>');
  el.querySelector('[data-check-quality]').onclick=async()=>{try{const report=await api('/api/data-quality');el.querySelector('[data-quality-report]').innerHTML=`<p>${esc(report.note)}</p><ul>${report.missingDates.map(x=>`<li>${esc(x.source)} · 날짜 미확정 ${x.count}개</li>`).join('')}</ul><h3>미래 날짜의 보관 회차 ${report.futureSaved.length}개</h3>${report.futureSaved.map(x=>`<p>${esc(x.date)} · ${esc(x.title)}</p>`).join('')}`;}catch(e){toast(e.message);}};
  if (ctx.signal.aborted) return;
  el.querySelector('[data-import-favorites]').closest('section').dataset.pane='backup';
  if(desktop){
    el.querySelector('[data-pane="legacy"]').remove();
    el.querySelectorAll('[data-pane="jobs"] > p').forEach(p=>p.remove());
  }
  mountRadioSources(el,ctx);
  if(desktop&&jobs.downloads.available)mountDownloadSettings(el,ctx);
  if(jobs.downloads.available)mountPriority(el,ctx);
  mountTabs(el,ctx,[['general','일반'],['accounts','서비스 연결'],['channels','방송 등록'],['downloads','다운로드'],['refresh','자료 갱신'],['jobs','작업 내역'],['backup','백업·복원'],['legacy','기존 캘린더']]);
  void updateJobs();
  const interval=setInterval(updateJobs,5000);
  return ()=>clearInterval(interval);
}
