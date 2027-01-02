import fs from 'node:fs';
import path from 'node:path';

export type Locale = 'id' | 'en';

export const RUBRIK_LABELS_EN: Record<string, string> = {
  sorotan: 'Spotlight',
  'ini-indonesia': 'This is Indonesia!',
  eksplorasi: 'Exploration',
};

export function hasEnglishArticle(col: 'gagasan' | 'jurnal', slug: string): boolean {
  const safe = path.basename(slug);
  const target = path.resolve(process.cwd(), 'src', 'content', `${col}-en`, `${safe}.md`);
  return fs.existsSync(target);
}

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

  // Gagasan <-> Ideas
  if (clean === '/gagasan' || clean === '/en/ideas') {
    return { id: '/gagasan', en: '/en/ideas' };
  }
  if (clean.startsWith('/gagasan/')) {
    const slug = clean.slice('/gagasan/'.length);
    return {
      id: `/gagasan/${slug}`,
      en: hasEnglishArticle('gagasan', slug) ? `/en/ideas/${slug}` : '/en/ideas',
    };
  }
  if (clean.startsWith('/en/ideas/')) {
    const slug = clean.slice('/en/ideas/'.length);
    return { id: `/gagasan/${slug}`, en: `/en/ideas/${slug}` };
  }

  // Jurnal Budaya <-> Cultural Journal
  if (clean === '/jurnal-budaya' || clean === '/en/journal') {
    return { id: '/jurnal-budaya', en: '/en/journal' };
  }
  if (clean.startsWith('/jurnal-budaya/')) {
    const slug = clean.slice('/jurnal-budaya/'.length);
    return {
      id: `/jurnal-budaya/${slug}`,
      en: hasEnglishArticle('jurnal', slug) ? `/en/journal/${slug}` : '/en/journal',
    };
  }
  if (clean.startsWith('/en/journal/')) {
    const slug = clean.slice('/en/journal/'.length);
    return { id: `/jurnal-budaya/${slug}`, en: `/en/journal/${slug}` };
  }

  // Direktori Sumber <-> Sources Directory
  if (clean === '/direktori-sumber' || clean === '/en/sources-directory') {
    return { id: '/direktori-sumber', en: '/en/sources-directory' };
  }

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
