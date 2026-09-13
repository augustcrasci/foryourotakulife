export function favoriteTypeSelect(value, anime=false) {
  const choices=[['all','관심 전체'],['direct',anime?'작품에 누른 관심':'프로그램에 누른 관심'],['person',anime?'캐스트·스태프를 통한 관심':'캐스트를 통한 관심'],...(anime?[['studio','제작사를 통한 관심']]:[])];
  return `<label class="favorite-type-select">관심 기준 <select name="favoriteType">${choices.map(([key,label])=>`<option value="${key}" ${key===value?'selected':''}>${label}</option>`).join('')}</select></label>`;
}
export function favoriteTypeBadges(item, anime=false) {
  const labels={direct:anime?'작품 관심':'프로그램 관심',person:anime?'캐스트·스태프 관심':'캐스트 관심',studio:'제작사 관심'};
  return `<div class="favorite-reasons" data-favorite-reasons="${encodeURIComponent(item.parentId||item.id)}" data-direct-label="${labels.direct}">${(item.favoriteTypes||[]).filter(type=>labels[type]).map(type=>`<span class="favorite-reason favorite-${type}">${labels[type]}</span>`).join('')}</div>`;
}

export function updateFavoriteBadges(id, value) {
  for(const el of document.querySelectorAll('[data-favorite-reasons]')){
    if(el.dataset.favoriteReasons!==encodeURIComponent(id))continue;
    el.querySelector('.favorite-direct')?.remove();
    if(value){const badge=document.createElement('span');badge.className='favorite-reason favorite-direct';badge.textContent=el.dataset.directLabel;el.prepend(badge);}
  }
}
