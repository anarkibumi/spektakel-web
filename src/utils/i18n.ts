export type Locale = 'id' | 'en';

export function getLocaleFromPath(currentPath: string = '/'): Locale {
  return currentPath === '/en' || currentPath.startsWith('/en/') ? 'en' : 'id';
}

export function getAlternatePaths(currentPath: string = '/'): { id: string; en: string } {
  const clean = currentPath === '/' ? '/' : currentPath.replace(/\/+$/, '');

  if (clean === '/' || clean === '/en') {
    return { id: '/', en: '/en' };
  }
  if (clean === '/tentang-kami' || clean === '/en/about') {
    return { id: '/tentang-kami', en: '/en/about' };
  }
  if (clean === '/rekam-jejak' || clean === '/en/track-record') {
    return { id: '/rekam-jejak', en: '/en/track-record' };
  }
  if (clean.startsWith('/rekam-jejak/')) {
    const slug = clean.slice('/rekam-jejak/'.length);
    return { id: `/rekam-jejak/${slug}`, en: `/en/track-record/${slug}` };
  }
  if (clean.startsWith('/en/track-record/')) {
    const slug = clean.slice('/en/track-record/'.length);
    return { id: `/rekam-jejak/${slug}`, en: `/en/track-record/${slug}` };
  }

  // Dynamic Indonesian-first pages link cleanly to the English Studio overview (/en)
  return { id: clean, en: '/en' };
}

export function formatDateEN(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return String(input);
  return new Intl.DateTimeFormat('en-US', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatDateRangeEN(start: string, end: string): string {
  if (!start) return '-';
  if (!end || start === end) return formatDateEN(start);
  return `${formatDateEN(start)} – ${formatDateEN(end)}`;
}
