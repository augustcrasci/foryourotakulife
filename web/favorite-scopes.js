import { esc, kinds } from './ui.js';
export const favoriteDomains = { radio: '라디오', anime: '애니메이션', imas: '아이마스 일정', imasdb: '캐스트 방송' };
export const scheduleKinds = ['birthday', 'event', 'deadline', 'scheduled', 'campaign', 'release'];
export function onlyFavorites(params, domain, kind) {
  const specific = domain === 'imas' && kind ? params.get(`favorites_imas_${kind}`) : null;
  return (specific ?? params.get(`favorites_${domain}`) ?? params.get('favorites')) === '1';
}
export function matchesFavoriteScope(item, params) {
  const domain = ['anime', 'imas', 'imasdb'].includes(item.source) ? item.source : 'radio';
  return !onlyFavorites(params, domain, item.kind) || item.favorite;
}
export function domainFavoriteControl(params, domain) {
  return `<label class="toggle scope-toggle"><input type="checkbox" name="favorites_${domain}" ${onlyFavorites(params, domain) ? 'checked' : ''}><span>${esc(favoriteDomains[domain])} 관심만</span></label>`;
}
export function scheduleFavoriteControls(params) {
  return `<details class="schedule-interest-controls"><summary>일정 종류별 관심 필터</summary><div>${scheduleKinds.map(kind => `<label>${esc(kinds[kind])}<select name="favorites_imas_${kind}" aria-label="${esc(kinds[kind])} 관심 필터">${[['', '일정 설정 따름'], ['0', '전체'], ['1', '내 관심만']].map(([value, label]) => `<option value="${value}" ${(params.get(`favorites_imas_${kind}`) || '') === value ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`).join('')}</div></details>`;
}
export function favoriteScopeChange(input) {
  if (input.name === 'favorites') return { favorites: input.checked ? '1' : null, ...Object.fromEntries([...Object.keys(favoriteDomains).map(d => `favorites_${d}`), ...scheduleKinds.map(k => `favorites_imas_${k}`)].map(k => [k, null])) };
  return { [input.name]: input.type === 'checkbox' ? input.checked ? '1' : '0' : input.value || null };
}
