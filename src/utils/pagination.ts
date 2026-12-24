export interface PaginateOptions {
  container: HTMLElement | null;
  infoEl?: HTMLElement | null;
  items: HTMLElement[];
  perPage: number;
  currentPage: number;
  onPageChange: (page: number) => void;
  lang?: 'id' | 'en';
  itemLabel?: string;
  scrollTarget?: HTMLElement | null;
}

/**
 * Applies pagination visibility to already-filtered matched items,
 * updates summary text ("Menampilkan 1–12 dari 179 artikel"),
 * and renders crisp numbered buttons: Prev | 1 2 3 ... N | Next.
 */
export function renderPagination(opts: PaginateOptions): number {
  const {
    container,
    infoEl,
    items,
    perPage,
    onPageChange,
    lang = 'id',
    itemLabel = lang === 'en' ? 'items' : 'entri',
    scrollTarget,
  } = opts;

  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / perPage));
  const safePage = Math.min(Math.max(1, opts.currentPage), totalPages);

  const startIdx = (safePage - 1) * perPage;
  const endIdx = Math.min(startIdx + perPage, total);

  items.forEach((el, idx) => {
    const show = idx >= startIdx && idx < endIdx;
    el.classList.toggle('hidden', !show);
    if (el.style.display === 'none') el.style.display = '';
  });

  if (infoEl) {
    if (total === 0) {
      infoEl.textContent = lang === 'en' ? `0 ${itemLabel}` : `0 ${itemLabel}`;
    } else {
      infoEl.textContent =
        lang === 'en'
          ? `Showing ${startIdx + 1}–${endIdx} of ${total} ${itemLabel}`
          : `Menampilkan ${startIdx + 1}–${endIdx} dari ${total} ${itemLabel}`;
    }
  }

  if (!container) return safePage;

  if (totalPages <= 1) {
    container.innerHTML = '';
    container.classList.add('hidden');
    return safePage;
  }

  container.classList.remove('hidden');

  // Build smart compact page list with ellipsis: e.g. [1, '...', 4, 5, 6, '...', 15]
  const pages: (number | '...')[] = [];
  if (totalPages <= 7) {
    for (let p = 1; p <= totalPages; p++) pages.push(p);
  } else {
    pages.push(1);
    if (safePage > 3) pages.push('...');
    const from = Math.max(2, safePage - 1);
    const to = Math.min(totalPages - 1, safePage + 1);
    for (let p = from; p <= to; p++) pages.push(p);
    if (safePage < totalPages - 2) pages.push('...');
    pages.push(totalPages);
  }

  const prevLabel = lang === 'en' ? '← Prev' : '← Sebelumnya';
  const nextLabel = lang === 'en' ? 'Next →' : 'Berikutnya →';

  const btnBase =
    'min-w-[36px] h-9 px-3 rounded-md text-xs font-semibold transition inline-flex items-center justify-center cursor-pointer';
  const btnNormal =
    `${btnBase} bg-white border border-border-subtle text-ink-primary hover:border-brand-primary hover:text-brand-primary`;
  const btnActive = `${btnBase} bg-brand-primary text-white border border-brand-primary`;
  const btnDisabled =
    `${btnBase} bg-surface-muted border border-border-subtle text-ink-muted/50 cursor-not-allowed`;

  let html = '<nav class="flex flex-wrap items-center justify-center gap-1.5" aria-label="Pagination">';
  html += `<button type="button" data-page="${safePage - 1}" ${safePage <= 1 ? 'disabled' : ''} class="${safePage <= 1 ? btnDisabled : btnNormal}">${prevLabel}</button>`;

  for (const p of pages) {
    if (p === '...') {
      html += '<span class="px-2 text-xs text-ink-muted select-none">…</span>';
    } else {
      html += `<button type="button" data-page="${p}" aria-current="${p === safePage ? 'page' : 'false'}" class="${p === safePage ? btnActive : btnNormal}">${p}</button>`;
    }
  }

  html += `<button type="button" data-page="${safePage + 1}" ${safePage >= totalPages ? 'disabled' : ''} class="${safePage >= totalPages ? btnDisabled : btnNormal}">${nextLabel}</button>`;
  html += '</nav>';

  container.innerHTML = html;

  container.querySelectorAll<HTMLButtonElement>('button[data-page]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      const next = Number(btn.getAttribute('data-page'));
      if (!Number.isFinite(next) || next < 1 || next > totalPages || next === safePage) return;

      // Sync ?page=N cleanly in URL without reloading
      const url = new URL(window.location.href);
      if (next === 1) url.searchParams.delete('page');
      else url.searchParams.set('page', String(next));
      window.history.replaceState({}, '', url.toString());

      onPageChange(next);
      if (scrollTarget) {
        const y = scrollTarget.getBoundingClientRect().top + window.scrollY - 88;
        window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' });
      }
    });
  });

  return safePage;
}

export function getInitialPageFromUrl(): number {
  const raw = Number(new URLSearchParams(window.location.search).get('page'));
  return Number.isInteger(raw) && raw > 0 ? raw : 1;
}

export function resetPageParamInUrl() {
  const url = new URL(window.location.href);
  if (url.searchParams.has('page')) {
    url.searchParams.delete('page');
    window.history.replaceState({}, '', url.toString());
  }
}
