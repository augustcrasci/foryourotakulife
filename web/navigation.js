// Recover URLs persisted by the old data-page collision without discarding filters.
export function normalizePageUrl(value, base) {
  const url = new URL(value, base);
  const page = url.searchParams.get('page');
  if (page !== null && (!/^\d+$/.test(page) || Number(page) < 1 || Number(page) > 10000)) url.searchParams.delete('page');
  return url;
}

// Optional radio explorers must never replace the main program list's memory.
export function pageMemoryKey(value, base) {
  const url = new URL(value, base);
  const view = url.pathname === '/radio' ? url.searchParams.get('view') : null;
  return `page:${url.pathname}${['imasdb', 'schedule', 'cast'].includes(view) ? ':' + view : ''}`;
}

export function restorePageUrl(value, memory) {
  const target = normalizePageUrl(value);
  if (!memory?.url || target.search) return target;
  try {
    const previous = normalizePageUrl(memory.url, target.origin);
    // Also ignore old, mixed per-path memories saved before views were separated.
    if (previous.origin === target.origin && pageMemoryKey(previous) === pageMemoryKey(target)) { target.search = previous.search; if (target.pathname === '/today') target.searchParams.delete('date'); }
  } catch {}
  return target;
}

export function paginationTarget(target) {
  const button = target?.closest?.('button[data-page]');
  if (!button || button.disabled || !/^\d+$/.test(button.dataset.page) || Number(button.dataset.page) < 1 || Number(button.dataset.page) > 10000) return null;
  return button;
}
