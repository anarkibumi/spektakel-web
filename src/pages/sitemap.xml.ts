import { getCollection } from 'astro:content';

export async function GET() {
  const site = 'https://www.spektakel.id';
  const [jurnal, gagasan, jurnalEn, gagasanEn, publikasi, kegiatan, dukungan, rekamJejak] = await Promise.all([
    getCollection('jurnal', ({ data }) => data.status === 'published'),
    getCollection('gagasan', ({ data }) => data.status === 'published'),
    getCollection('jurnal-en', ({ data }) => data.status === 'published'),
    getCollection('gagasan-en', ({ data }) => data.status === 'published'),
    getCollection('publikasi', ({ data }) => data.status === 'published'),
    getCollection('kegiatan', ({ data }) => data.status === 'published'),
    getCollection('dukungan', ({ data }) => data.status === 'published'),
    getCollection('rekam-jejak', ({ data }) => data.status === 'published'),
  ]);

  const staticRoutes = [
    '/',
    '/jurnal-budaya',
    '/gagasan',
    '/publikasi',
    '/arsip',
    '/direktori-kegiatan',
    '/direktori-dukungan',
    '/direktori-sumber',
    '/tentang-kami',
    '/rekam-jejak',
    '/kontributor',
    '/en',
    '/en/about',
    '/en/track-record',
    '/en/ideas',
    '/en/journal',
    '/en/sources-directory',
  ];

  const dynamicRoutes = [
    ...jurnal.map((i) => `/jurnal-budaya/${i.id}`),
    ...gagasan.map((i) => `/gagasan/${i.id}`),
    ...jurnalEn.map((i) => `/en/journal/${i.id}`),
    ...gagasanEn.map((i) => `/en/ideas/${i.id}`),
    ...publikasi.map((i) => `/publikasi/${i.id}`),
    ...kegiatan.map((i) => `/direktori-kegiatan/${i.id}`),
    ...dukungan.map((i) => `/direktori-dukungan/${i.id}`),
    ...rekamJejak.map((i) => `/rekam-jejak/${i.id}`),
    ...rekamJejak.map((i) => `/en/track-record/${i.id}`),
  ];

  const urls = [...staticRoutes, ...dynamicRoutes]
    .map((path) => `  <url><loc>${site}${path}</loc></url>`)
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;

  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
