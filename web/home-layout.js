const storageKey = 'otaku-home-layout-v1';
const cleanOrder = value => Array.isArray(value) ? [...new Set(value.filter(x => typeof x === 'string' && x.length < 100))].slice(0, 100) : [];

export function orderedKeys(current, saved) {
  const available = new Set(current);
  return [...cleanOrder(saved).filter(key => available.has(key)), ...current.filter(key => !cleanOrder(saved).includes(key))];
}

// Replace only visible slots: a category hidden by today's date/filter retains its place.
export function mergeOrder(saved, current) {
  const remaining = [...current], visible = new Set(current);
  return [...cleanOrder(saved).map(key => visible.has(key) ? remaining.shift() : key), ...remaining];
}

export function mountHomeLayout(root, signal) {
  const board = root.querySelector('.home-sections');
  if (!board) return;
  let saved = {};
  try { const data = JSON.parse(localStorage.getItem(storageKey) || '{}'); if (data && typeof data === 'object' && !Array.isArray(data)) saved = data; } catch {}
  const groups = new Map(), defaults = new Map();
  const toolbar = document.createElement('div');
  toolbar.className = 'home-layout-toolbar';
  toolbar.innerHTML = '<button type="button" data-layout-edit aria-pressed="false">배치 편집</button><button type="button" data-layout-reset hidden>기본 배치로</button><span data-layout-help hidden>손잡이를 끌어 순서를 바꾸세요. 세부 카테고리는 같은 영역 안에서 이동합니다. 키보드는 손잡이에서 방향키 · 취소는 Esc.</span><span class="sr-only" role="status" aria-live="polite" data-layout-status></span>';
  board.before(toolbar);
  const edit = toolbar.querySelector('[data-layout-edit]'), reset = toolbar.querySelector('[data-layout-reset]'), help = toolbar.querySelector('[data-layout-help]'), status = toolbar.querySelector('[data-layout-status]');
  let editing = false, drag = null, frame = 0;
  const children = container => [...container.children].filter(node => node.dataset.homeLayoutKey);
  const keys = container => children(container).map(node => node.dataset.homeLayoutKey);
  const announce = text => { status.textContent = text; };
  function arrange(container, order) {
    const nodes = new Map(children(container).map(node => [node.dataset.homeLayoutKey, node]));
    for (const key of orderedKeys([...nodes.keys()], order)) container.append(nodes.get(key));
  }
  function setup(container, name, nodes, label, heading) {
    groups.set(container, name);
    for (const node of nodes) {
      node.dataset.homeLayoutKey = name === 'domains' ? node.querySelector('h2').id.replace('home-', '').replace('-title', '') : node.dataset.homeSubcategory;
      const handle = document.createElement('button');
      handle.type = 'button'; handle.className = 'home-drag-handle'; handle.hidden = true;
      handle.textContent = '⠿'; handle.dataset.layoutLabel = label(node);
      handle.setAttribute('aria-label', label(node) + ' 순서 이동');
      handle.title = '끌어서 이동 · 방향키로 순서 변경';
      node.querySelector(heading).prepend(handle);
    }
    defaults.set(container, keys(container));
    arrange(container, saved[name]);
  }
  const domains = [...board.querySelectorAll('.home-domain')];
  setup(board, 'domains', domains, node => node.querySelector('h2').textContent, '.home-domain-heading');
  for (const domain of domains) {
    const container = domain.querySelector('.home-subcategories');
    setup(container, domain.dataset.homeLayoutKey, [...container.querySelectorAll('.home-subcategory')], node => node.querySelector('h3').textContent, 'summary');
  }
  function persist(container, node) {
    saved[groups.get(container)] = mergeOrder(saved[groups.get(container)], keys(container));
    try { localStorage.setItem(storageKey, JSON.stringify(saved)); announce(`${node.querySelector('.home-drag-handle').dataset.layoutLabel}, ${keys(container).indexOf(node.dataset.homeLayoutKey) + 1}번째로 이동했습니다.`); }
    catch { announce('이 브라우저에 배치를 저장하지 못했습니다. 현재 화면에만 적용됩니다.'); }
  }
  function clearTarget() {
    board.querySelectorAll('.home-drop-before,.home-drop-after').forEach(node => node.classList.remove('home-drop-before', 'home-drop-after', 'home-drop-horizontal'));
  }
  function aim() {
    if (!drag?.active) return;
    clearTarget(); drag.target = null;
    const hit = document.elementFromPoint(drag.x, drag.y);
    const target = hit?.closest(drag.container === board ? '.home-domain' : '.home-subcategory');
    if (!target || target === drag.node || target.parentElement !== drag.container) return;
    const box = target.getBoundingClientRect(), origin = drag.node.getBoundingClientRect();
    const horizontal = drag.container === board && Math.abs(box.x - origin.x) > 10;
    drag.target = target; drag.after = horizontal ? drag.x > box.x + box.width / 2 : drag.y > box.y + box.height / 2;
    target.classList.add(drag.after ? 'home-drop-after' : 'home-drop-before');
    target.classList.toggle('home-drop-horizontal', horizontal);
  }
  function scroll() {
    if (!drag?.active) return;
    const amount = drag.y < 80 ? -12 : drag.y > innerHeight - 80 ? 12 : 0;
    if (amount) { window.scrollBy(0, amount); aim(); }
    frame = requestAnimationFrame(scroll);
  }
  function finish(commit) {
    if (!drag) return;
    const previous = drag; drag = null;
    cancelAnimationFrame(frame); clearTarget(); previous.node.classList.remove('home-dragging');
    if (previous.handle.hasPointerCapture(previous.pointerId)) previous.handle.releasePointerCapture(previous.pointerId);
    if (commit && previous.target) {
      previous.container.insertBefore(previous.node, previous.after ? previous.target.nextSibling : previous.target);
      persist(previous.container, previous.node);
    } else if (previous.active) announce('이동을 취소했습니다.');
    if (!signal.aborted) previous.handle.focus({ preventScroll: true });
  }
  edit.addEventListener('click', () => {
    finish(false); editing = !editing; board.classList.toggle('home-arranging', editing);
    edit.setAttribute('aria-pressed', String(editing)); edit.textContent = editing ? '배치 완료' : '배치 편집';
    reset.hidden = help.hidden = !editing;
    board.querySelectorAll('.home-drag-handle').forEach(handle => { handle.hidden = !editing; });
  }, { signal });
  reset.addEventListener('click', () => {
    finish(false); saved = {};
    for (const [container, order] of defaults) arrange(container, order);
    try { localStorage.removeItem(storageKey); announce('기본 배치로 되돌렸습니다.'); }
    catch { announce('현재 화면은 기본 배치로 되돌렸지만 브라우저 저장은 실패했습니다.'); }
  }, { signal });
  board.addEventListener('click', e => { if (e.target.closest('.home-drag-handle')) { e.preventDefault(); e.stopPropagation(); } }, { signal });
  board.addEventListener('pointerdown', e => {
    const handle = e.target.closest('.home-drag-handle');
    if (!editing || !handle || e.button !== 0 || !e.isPrimary || drag) return;
    e.preventDefault(); handle.focus({ preventScroll: true });
    const node = handle.closest('[data-home-layout-key]');
    drag = { handle, node, container: node.parentElement, pointerId: e.pointerId, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY, active: false };
    handle.setPointerCapture(e.pointerId);
  }, { signal });
  board.addEventListener('pointermove', e => {
    if (!drag || drag.pointerId !== e.pointerId) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.active && Math.hypot(drag.x - drag.startX, drag.y - drag.startY) > 6) {
      drag.active = true; drag.node.classList.add('home-dragging'); scroll();
    }
    aim();
  }, { signal });
  board.addEventListener('pointerup', e => { if (drag?.pointerId === e.pointerId) finish(true); }, { signal });
  for (const type of ['pointercancel', 'lostpointercapture']) board.addEventListener(type, e => { if (drag?.pointerId === e.pointerId) finish(false); }, { signal });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && drag) { e.preventDefault(); finish(false); } }, { signal });
  board.addEventListener('keydown', e => {
    const handle = e.target.closest('.home-drag-handle');
    if (!editing || !handle || drag || !['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) return;
    e.preventDefault();
    const node = handle.closest('[data-home-layout-key]'), container = node.parentElement, nodes = children(container), index = nodes.indexOf(node);
    const before = ['ArrowLeft', 'ArrowUp'].includes(e.key), target = nodes[index + (before ? -1 : 1)];
    if (!target) return;
    container.insertBefore(node, before ? target : target.nextSibling); persist(container, node); handle.focus();
  }, { signal });
  signal.addEventListener('abort', () => finish(false), { once: true });
}
