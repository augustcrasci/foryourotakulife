import {requestRefresh} from '../setup-dialog.js';
import {priorityControl} from './radio-priority.js';
import { paginationTarget } from '../navigation.js';
import { api, esc, sourceNames, favoriteButton, pagination, empty, shortDate, toast } from '../ui.js';
let controller, currentId;
const durationOptions = [[900,'15분 이상'],[1800,'30분 이상'],[0,'전체 영상'],[-1,'길이 미확인']];
function savedDuration() { try { const raw = localStorage.getItem('otaku-life:imas-video-min-duration'); return raw !== null && durationOptions.some(([n])=>n===Number(raw)) ? Number(raw) : 900; } catch { return 900; } }
export async function openDetail(id, opener, page = 1, minDuration = savedDuration()) {
  controller?.abort(); controller = new AbortController();
  const signal = controller.signal, dialog = document.querySelector('#detail'), el = document.querySelector('#detail-content'); currentId = id;
  el.innerHTML = '<div class="detail-toolbar"><span>프로그램</span><button data-close aria-label="상세 닫기">닫기 ×</button></div><div class="loading">회차를 불러오고 있어요…</div>';
  if (!dialog.open) dialog.showModal();
  const close = () => { controller?.abort(); opener?.focus(); };
  dialog.onclose = close;
  el.onclick = e => { if (e.target.closest('[data-close]')) dialog.close(); const next = paginationTarget(e.target); if (next) openDetail(id, opener, Number(next.dataset.page), minDuration); };
  try {
    const data = await api(`/api/program?id=${encodeURIComponent(id)}&page=${page}&minDuration=${minDuration}`, { signal });
    if (signal.aborted || currentId !== id) return;
    const p = data.program;
    dialog.setAttribute('aria-labelledby', 'detail-title');
    el.innerHTML = `<div class="detail-toolbar"><span>${esc(sourceNames[p.source])} · 프로그램 상세</span><button data-close aria-label="상세 닫기">닫기 ×</button></div><div class="detail-header"><div><span class="eyebrow radio-ink">RADIO ARCHIVE</span><h2 id="detail-title">${esc(p.title)}</h2><p>${esc(p.performers.join(' · ') || '정규 출연자 정보 미등록')}</p></div>${favoriteButton(p)}</div><div class="detail-info"><p>${esc(p.scheduleText || '편성 정보 미정')}</p>${p.description ? `<details><summary>프로그램 소개</summary><p>${esc(p.description)}</p></details>` : ''}${p.url ? `<a class="button" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">프로그램 원문 열기 ↗</a>` : ''}<small>자료 갱신 ${esc(shortDate(p.updatedAt))}</small></div>${p.channelSlug === 'youtube-imas-official' ? `<div class="detail-info"><label class="filter-line">영상 길이 <select data-video-duration aria-label="아이마스 채널 영상 길이">${durationOptions.map(([n,label])=>`<option value="${n}" ${n===data.minDuration?'selected':''}>${label}</option>`).join('')}</select></label><p class="muted">짧은 영상도 전체 영상에서 볼 수 있습니다. 길이만으로 본편·클립을 구분하지 않으며, 길이 미확인 영상은 별도로 확인할 수 있습니다. ${document.documentElement.dataset.edition ? '' : '프로그램 일괄 받기는 15분 이상만 대상으로 합니다.'}</p></div>` : ''}<div class="section-heading"><h3>회차 ${data.total.toLocaleString()}개</h3><small>날짜순 · 날짜 미확정은 원본 목록순</small></div><div class="episode-list">${data.items.map(ep => `<article class="episode-row"><div><div class="meta"><span class="badge ${ep.kind === 'bonus' ? 'imas' : 'radio'}">${ep.kind === 'bonus' ? '추가 방송' : '본편·기타 회차'}</span>${ep.source === 'youtube' ? `<span>${ep.durationSeconds ? `${Math.floor(ep.durationSeconds/60)}분 ${Math.floor(ep.durationSeconds%60)}초` : '길이 미확인'}</span>` : ''}${ep.premium ? '<span>회원 전용</span>' : ''}${ep.freePart ? '<span>일부 무료</span>' : ''}<span>${ep.date ? esc(shortDate(ep.date)) : ep.rawDate ? `${esc(ep.rawDate)} · 연도/날짜 미확정` : '날짜 미정'} ${esc(ep.time || '')}</span></div><h4>${esc(ep.title)}</h4>${ep.guests.length ? `<p>회차 출연 정보 ${esc(ep.guests.join(' · '))}</p>` : ''}<div class="episode-state"><button class="record-link" data-review="${esc(ep.id)}">후기 ${ep.reviewCount || 0} · 쓰기</button>${data.priority?.blocked ? '<span class="priority-warning">우선 방송처 외 저장 보류</span>' : ep.downloadable && (!ep.downloaded || (data.priority?.source&&ep.downloadedAsFreePart)) ? `<button class="primary" data-provider="${esc(p.source)}" data-download="${esc(ep.id)}">다운로드</button>` : ''}<span class="${ep.downloaded ? 'saved' : ''}">${ep.downloadedAsFreePart?'무료 부분만 저장됨':ep.downloaded ? '✓ 기존 보관함에 저장됨' : '저장 내역 없음'}</span>${ep.url ? `<a href="${esc(ep.url)}" target="_blank" rel="noopener noreferrer">${ep.linkLabel} ↗</a>` : ''}</div></div></article>`).join('') || empty('등록된 회차가 없어요', '프로그램 원문에서 공개 여부를 확인해 주세요.')}</div>${pagination(data)}`;
    if(document.documentElement.dataset.edition==='desktop'){
      const panel=document.createElement('div');
      panel.className='desktop-archive';
      const label=sourceNames[p.source]||p.source;
      const intro=data.needsDownloadRefresh?'기본 자료에는 다운로드 정보가 없습니다. 이 방송처를 한 번 갱신한 뒤 회차를 선택하세요.':'회원 회차가 안 보이면 로그인 정보를 등록하고 해당 방송처를 갱신하세요.';
      panel.innerHTML=`<p>${intro}</p><div class="inline-controls"><button data-fetch-archive>${esc(label)} 갱신</button>
        <a href="/settings?tab=downloads" data-nav>저장 폴더·회원 연결</a><a href="/settings?tab=jobs" data-nav>작업 내역</a></div><p role="status"></p>`;
      panel.querySelectorAll('a').forEach(a=>a.onclick=()=>dialog.close());
      el.querySelector('.detail-info').after(panel);
      const refresh=panel.querySelector('button'),status=panel.querySelector('[role=status]');
      refresh.onclick=async()=>{
        refresh.disabled=true;status.textContent='준비 상태 확인 중…';
        try{
          const work=await requestRefresh(p.source,signal);
          if(!work){status.textContent='';refresh.disabled=false;return;}
          const poll=async()=>{
            if(signal.aborted)return;
            try{
              const jobs=await api('/api/jobs',{signal});
              const job=jobs.refresh.find(x=>x.source===p.source);
              status.textContent=job?.message||'작업 내역을 확인하세요.';
              if(job?.state==='done'){void openDetail(id,opener,1,minDuration);return;}
              if(['running','queued'].includes(job?.state))setTimeout(poll,3000);
              else refresh.disabled=false;
            }catch(e){if(!signal.aborted){refresh.disabled=false;status.textContent=e.message;}}
          };
          void poll();
        }catch(e){if(!signal.aborted){refresh.disabled=false;status.textContent=e.message;}}
      };
    }
    if(data.priority){
      const control=priorityControl(data.priority,{signal},()=>openDetail(id,opener,page,minDuration));
      el.querySelector('.detail-info').after(control);
    }
    const durationSelect = el.querySelector('[data-video-duration]');
    if (durationSelect) durationSelect.onchange = () => { const value=Number(durationSelect.value); try { localStorage.setItem('otaku-life:imas-video-min-duration',String(value)); } catch {} openDetail(id,opener,1,value); };
    dialog.scrollTop = 0;
  } catch (error) { if (error.name !== 'AbortError') el.innerHTML = `<div class="detail-toolbar"><span>불러오기 실패</span><button data-close>닫기 ×</button></div><p class="notice">${esc(error.message)}</p>`; }
}
