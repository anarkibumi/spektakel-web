import { RUBRIK_LABELS } from './format';
import { RUBRIK_LABELS_EN, type Locale } from './i18n';

export interface ArticleCandidate {
  id: string;
  collection: 'jurnal' | 'gagasan';
  title: string;
  lead: string;
  cover_image: string;
  published_at: Date;
  reading_time: number;
  tags: string[];
  authors: string[];
  rubrik?: 'sorotan' | 'ini-indonesia' | 'eksplorasi';
}

export function getRelatedArticles(
  current: ArticleCandidate,
  pool: ArticleCandidate[],
  manualSlugs: string[] = [],
  limit = 3,
  lang: Locale = 'id'
) {
  const bySlug = new Map(pool.filter((p) => !(p.id === current.id && p.collection === current.collection)).map((p) => [p.id, p]));
  const picked: ArticleCandidate[] = [];
  const used = new Set<string>();

  // 1. Prioritaskan pilihan manual dari panel editor ("related_slugs")
  for (const raw of manualSlugs) {
    const clean = raw.trim().replace(/^\/?(jurnal-budaya|gagasan)\//, '');
    const found = bySlug.get(clean);
    if (found && !used.has(`${found.collection}:${found.id}`)) {
      picked.push(found);
      used.add(`${found.collection}:${found.id}`);
    }
    if (picked.length >= limit) break;
  }

  if (picked.length >= limit) {
    return picked.map((a) => toDisplayCard(a, lang));
  }

  // 2. Lengkapi otomatis berdasarkan kemiripan topik (tags), rubrik/koleksi, penulis, dan kebaruan
  const currentTags = new Set(current.tags.map((t) => t.toLowerCase()));
  const currentAuthors = new Set(current.authors.map((a) => a.toLowerCase()));

  const scored = Array.from(bySlug.values())
    .filter((cand) => !used.has(`${cand.collection}:${cand.id}`))
    .map((cand) => {
      let score = 0;
      for (const t of cand.tags) {
        if (currentTags.has(t.toLowerCase())) score += 4;
      }
      if (cand.collection === current.collection) score += 2;
      if (cand.rubrik && current.rubrik && cand.rubrik === current.rubrik) score += 2;
      for (const a of cand.authors) {
        if (currentAuthors.has(a.toLowerCase())) score += 1;
      }
      return { cand, score };
    })
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.cand.published_at.getTime() - a.cand.published_at.getTime();
    });

  for (const { cand } of scored) {
    picked.push(cand);
    if (picked.length >= limit) break;
  }

  return picked.map((a) => toDisplayCard(a, lang));
}

function toDisplayCard(a: ArticleCandidate, lang: Locale = 'id') {
  if (lang === 'en') {
    return {
      id: a.id,
      href: a.collection === 'gagasan' ? `/en/ideas/${a.id}` : `/en/journal/${a.id}`,
      badge: a.collection === 'gagasan' ? 'Ideas' : RUBRIK_LABELS_EN[a.rubrik ?? 'sorotan'] || 'Journal',
      title: a.title,
      lead: a.lead,
      cover_image: a.cover_image,
      reading_time: a.reading_time,
      published_at: a.published_at,
    };
  }
  return {
    id: a.id,
    href: a.collection === 'gagasan' ? `/gagasan/${a.id}` : `/jurnal-budaya/${a.id}`,
    badge: a.collection === 'gagasan' ? 'Gagasan' : RUBRIK_LABELS[a.rubrik ?? 'sorotan'],
    title: a.title,
    lead: a.lead,
    cover_image: a.cover_image,
    reading_time: a.reading_time,
    published_at: a.published_at,
  };
}
