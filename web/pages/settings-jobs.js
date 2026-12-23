import {esc,sourceNames} from '../ui.js';
export function renderJobs(el,{downloads,refresh}){
  const labels={queued:'대기',running:'진행 중',failed:'실패',done:'완료',cancelled:'취소',interrupted:'중단',partial:'일부 실패'};
  const row=(title,state,note,date)=>`<div class="job-row"><strong>${esc(title)}</strong><span class="${state==='failed'||state==='partial'?'failed':state==='done'?'done':''}">${esc(labels[state]||state)}</span><small>${esc([date?new Date(date).toLocaleString('ko'):null,note].filter(Boolean).join(' · '))}</small></div>`;
  const active=new Set(downloads.jobs.map(j=>j.id));
  const history=[...downloads.jobs,...(downloads.history||[]).filter(h=>!active.has(h.id))];
  const radio=history.map(j=>{
    const counts=j.result?`저장 ${j.result.saved} · 기존 ${j.result.skipped} · 실패 ${j.result.failed}`:'';
    return row((sourceNames[j.source]||j.source)+' · '+(j.title||j.slug),j.result?.failed&&j.result?.saved?'partial':j.status,[counts,j.error].filter(Boolean).join(' · '),j.finishedAt||j.startedAt);
  }).join('');
  const jobs=refresh.map(j=>row(sourceNames[j.source]||j.source,j.state,j.message,j.finishedAt||j.startedAt)).join('');
  el.querySelector('#jobs-list').innerHTML=(downloads.available?`<h3>다운로드 · 대기 ${downloads.queueLength}건</h3>${downloads.notice?'<p role="status" class="priority-warning">'+esc(downloads.notice.message)+'</p>':''}${radio||'<p>표시할 다운로드 내역이 없습니다.</p>'}`:'')+'<h3>자료 갱신</h3>'+(jobs||'<p>실행한 갱신 작업이 없습니다.</p>');
}
