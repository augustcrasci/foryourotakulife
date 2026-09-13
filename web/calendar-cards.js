import { brandClass, kinds, sourceNames } from './ui.js';

const nativeProgram = id => /^(onsen|qlover|culuchera|youtube|radiko|audee):program:/.test(id || '');
const domainOf = source => ['imas', 'anime', 'imasdb'].includes(source) ? source : 'radio';

// Group presentation only. A shared program and date do not prove that an
// upload and a broadcast are the same episode; retain every item inside.
export function calendarCards(items, together = true) {
  const linked = new Set(together ? items.filter(x => x.source === 'imasdb' && nativeProgram(x.parentId)).map(x => `${x.parentId}|${x.date}`) : []);
  const cards = new Map();
  for (const item of items) {
    const key = linked.has(`${item.parentId}|${item.date}`) ? `program:${item.parentId}|${item.date}` : `item:${item.id}|${item.date}`;
    if (!cards.has(key)) cards.set(key, { key, items: [] });
    cards.get(key).items.push(item);
  }
  return [...cards.values()].map(card => {
    const primary = card.items.find(x => x.source !== 'imasdb') || card.items[0];
    const combined = card.key.startsWith('program:');
    const source = combined ? primary.parentId.split(':')[0] : primary.source;
    return { ...card, primary, source, domain: domainOf(source), hasCast: card.items.some(x => x.source === 'imasdb'), title: primary.programTitle || primary.title };
  });
}

export function calendarCardLabel(item, source = item.source, hasCast = source === 'imasdb') {
  if (source === 'imas') {
    const brands = { 'brand-as': '765AS', 'brand-cg': '신데렐라', 'brand-ml': '밀리언', 'brand-sm': 'SideM', 'brand-sc': '샤이니', 'brand-gk': '학원마스', 'brand-multi': '합동', 'brand-other': item.brand || '아이마스' };
    return `${item.kind === 'event' ? '라이브·행사' : kinds[item.kind] || '일정'} · ${brands[brandClass(item.brand)]}`;
  }
  if (source === 'anime') return '애니메이션';
  if (source === 'imasdb') return '캐스트 방송';
  return `${sourceNames[source] || '라디오'}${hasCast ? ' · 캐스트 방송' : ''}`;
}
