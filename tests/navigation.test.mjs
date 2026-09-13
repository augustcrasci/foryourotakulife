import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizePageUrl, paginationTarget, pageMemoryKey, restorePageUrl } from '../web/navigation.js';
import {createPageMemory} from '../web/page-memory.js';

const storage=()=>{const values=new Map();return {getItem:key=>values.get(key)||null,setItem:(key,value)=>values.set(key,value)};};
test('필터는 새 탭에서도 복원되고 명시한 주소·오늘 날짜·라디오 화면 구분을 지킨다',()=>{
  const persistent=storage(),origin='http://localhost:4317';let memory=createPageMemory({origin,persistent:()=>persistent,session:storage});
  memory.save(origin+'/radio?source=onsen&favoriteType=direct&favorites=1&missing=latest&layout=cards',180);
  memory.save(origin+'/radio?view=cast&q=Actor');
  memory.save(origin+'/anime?view=finished&year=2025&favoriteType=studio&favorites=1');
  memory.save(origin+'/today?date=2026-01-01&favorites_radio=1');
  memory=createPageMemory({origin,persistent:()=>persistent,session:storage});
  const restored=restorePageUrl(origin+'/radio',memory.read('/radio'));assert.equal(restored.searchParams.get('missing'),'latest');assert.equal(restored.searchParams.get('layout'),'cards');assert.equal(memory.read('/radio').scroll,180);
  assert.equal(restorePageUrl(origin+'/anime',memory.read('/anime')).searchParams.get('year'),'2025');
  assert.equal(restorePageUrl(origin+'/radio?source=audee',memory.read('/radio')).search,'?source=audee');
  const today=restorePageUrl(origin+'/today',memory.read('/today'));assert.equal(today.searchParams.has('date'),false);assert.equal(today.searchParams.get('favorites_radio'),'1');
  memory.save(origin+'/radio');assert.equal(restorePageUrl(origin+'/radio',memory.read('/radio')).search,'');
});
test('기존 탭 필터를 이전하며 저장소 차단·손상은 화면 오류를 만들지 않는다',()=>{
  const persistent=storage(),session=storage(),origin='http://localhost:4317';session.setItem('page:/anime',JSON.stringify({url:'/anime?year=2024',scroll:20}));
  const memory=createPageMemory({origin,persistent:()=>persistent,session:()=>session});assert.equal(memory.read('/anime').url,'/anime?year=2024');assert.ok(persistent.getItem('otaku-page-memory-v1:page:/anime'));
  persistent.setItem('otaku-page-memory-v1:page:/radio',JSON.stringify({url:'https://other.example/radio?q=bad'}));assert.equal(memory.read('/radio'),null);
  const blocked=()=>{throw Error('blocked');};const unavailable=createPageMemory({origin,persistent:blocked,session:blocked});assert.doesNotThrow(()=>unavailable.save(origin+'/radio?day=MON'));assert.equal(unavailable.read('/radio'),null);
});

test('라디오 기본 목록은 선택 탐색의 저장 화면과 필터를 복원하지 않는다', () => {
  const base = 'http://localhost:4317/radio';
  for (const view of ['imasdb', 'schedule', 'cast']) {
    const explorer = `${base}?view=${view}&q=cast&page=2`;
    assert.notEqual(pageMemoryKey(base), pageMemoryKey(explorer));
    assert.equal(restorePageUrl(base, { url: explorer }).href, base);
  }
  assert.equal(restorePageUrl(base, { url: '/radio?source=onsen&day=MON&q=voice&page=2' }).search, '?source=onsen&day=MON&q=voice&page=2');
  assert.equal(restorePageUrl(`${base}?view=imasdb`, { url: '/radio?q=old' }).search, '?view=imasdb');
  assert.equal(restorePageUrl(base, { url: 'not a valid url' }).href, base);
});

test('잘못 저장된 페이지 번호 복구 시 검색·요일·기간은 유지', () => {
  for (const page of ['radio', 'anime', 'imas', 'NaN', '0', '-1', '10001', '', '1.5']) {
    const url = normalizePageUrl(`/radio?day=MON&q=test&page=${page}`, 'http://localhost:4317');
    assert.equal(url.searchParams.has('page'), false);
    assert.equal(url.searchParams.get('day'), 'MON'); assert.equal(url.searchParams.get('q'), 'test');
  }
  assert.equal(normalizePageUrl('http://localhost:4317/radio?page=2').searchParams.get('page'), '2');
  assert.equal(normalizePageUrl('http://localhost:4317/radio?page=10000').searchParams.get('page'), '10000');
});

test('일반 클릭·화면 구분 속성은 페이지 이동이 아니며 숫자 버튼만 처리', () => {
  const body = { dataset: { page: 'radio' } }, button = { dataset: { page: '2' }, disabled: false };
  // Mirrors closest() walking from a card/filter through body[data-page].
  const ordinary = { closest: selector => selector === '[data-page]' ? body : null };
  assert.equal(paginationTarget(ordinary), null);
  assert.equal(paginationTarget({ closest: selector => selector === 'button[data-page]' ? button : null }), button);
  for (const value of ['radio', 'NaN', '0', '10001']) assert.equal(paginationTarget({ closest: () => ({ dataset: { page: value } }) }), null);
  assert.equal(paginationTarget({ closest: () => ({ ...button, disabled: true }) }), null);
});
