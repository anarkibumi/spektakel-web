import { getCollection } from 'astro:content';

export async function GET() {
  const [jurnal, gagasan, publikasi, arsip, kegiatan, dukungan, rekamJejak] = await Promise.all([
    getCollection('jurnal', ({ data }) => data.status === 'published'),
    getCollection('gagasan', ({ data }) => data.status === 'published'),
    getCollection('publikasi', ({ data }) => data.status === 'published'),
    getCollection('arsip', ({ data }) => data.status === 'published'),
    getCollection('kegiatan', ({ data }) => data.status === 'published'),
    getCollection('dukungan', ({ data }) => data.status === 'published'),
    getCollection('rekam-jejak', ({ data }) => data.status === 'published'),
  ]);

  const index = [
    ...jurnal.map((i) => ({
      type: 'Jurnal Budaya',
      title: i.data.title,
      summary: i.data.lead,
      url: `/jurnal-budaya/${i.id}`,
      meta: i.data.authors.join(', '),
    })),
    ...gagasan.map((i) => ({
      type: 'Gagasan',
      title: i.data.title,
      summary: i.data.lead,
      url: `/gagasan/${i.id}`,
      meta: i.data.tags.join(' · '),
    })),
    ...publikasi.map((i) => ({
      type: 'Publikasi PDF',
      title: i.data.title,
      summary: i.data.synopsis,
      url: `/publikasi/${i.id}`,
      meta: `${i.data.category} · ${i.data.published_year}`,
    })),
    ...arsip.map((i) => ({
      type: 'Arsip',
      title: i.data.title,
      summary: i.data.summary,
      url: `/arsip?q=${encodeURIComponent(i.data.title)}`,
      meta: `${i.data.publisher} (${i.data.year})`,
    })),
    ...kegiatan.map((i) => ({
      type: 'Kegiatan Budaya',
      title: i.data.title,
      summary: i.data.description,
      url: `/direktori-kegiatan/${i.id}`,
      meta: `${i.data.city}, ${i.data.province}`,
    })),
    ...dukungan.map((i) => ({
      type: 'Direktori Dukungan',
      title: i.data.title,
      summary: i.data.summary,
      url: `/direktori-dukungan/${i.id}`,
      meta: `${i.data.support_type} · ${i.data.provider}`,
    })),
    ...rekamJejak.map((i) => ({
      type: 'Rekam Jejak',
      title: i.data.title,
      summary: i.data.context_challenge,
      url: `/rekam-jejak/${i.id}`,
      meta: `${i.data.partner} (${i.data.year_range})`,
    })),
  ];

  return new Response(JSON.stringify(index), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}
