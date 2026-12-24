export const KEGIATAN_CATEGORIES = [
  'Festival',
  'Pameran',
  'Musik',
  'Film',
  'Tradisi',
  'Tari',
  'Seni Rupa',
  'Teater',
  'Diskusi',
  'Workshop',
] as const;

export type KegiatanCategory = (typeof KEGIATAN_CATEGORIES)[number];

export const DUKUNGAN_TYPES = [
  'Hibah',
  'Residensi',
  'Kompetisi',
  'Lokakarya',
  'Beasiswa',
] as const;

export const DUKUNGAN_SCOPES = [
  { value: 'Nasional', label: 'Nasional (Indonesia)' },
  { value: 'Regional', label: 'Regional (Asia Tenggara / Asia Pasifik)' },
  { value: 'Internasional', label: 'Internasional (Global / Lintas Benua)' },
] as const;

export const DUKUNGAN_QUARTERS = [
  { val: 'Q1', label: 'Q1 (Jan – Mar)' },
  { val: 'Q2', label: 'Q2 (Apr – Jun)' },
  { val: 'Q3', label: 'Q3 (Jul – Sep)' },
  { val: 'Q4', label: 'Q4 (Okt – Des)' },
] as const;

export const INDONESIA_PROVINCES = [
  'Aceh',
  'Sumatera Utara',
  'Sumatera Barat',
  'Riau',
  'Kepulauan Riau',
  'Jambi',
  'Sumatera Selatan',
  'Kepulauan Bangka Belitung',
  'Bengkulu',
  'Lampung',
  'DKI Jakarta',
  'Banten',
  'Jawa Barat',
  'Jawa Tengah',
  'DI Yogyakarta',
  'Jawa Timur',
  'Bali',
  'Nusa Tenggara Barat',
  'Nusa Tenggara Timur',
  'Kalimantan Barat',
  'Kalimantan Tengah',
  'Kalimantan Selatan',
  'Kalimantan Timur',
  'Kalimantan Utara',
  'Sulawesi Utara',
  'Gorontalo',
  'Sulawesi Tengah',
  'Sulawesi Barat',
  'Sulawesi Selatan',
  'Sulawesi Tenggara',
  'Maluku',
  'Maluku Utara',
  'Papua',
  'Papua Barat',
  'Papua Barat Daya',
  'Papua Tengah',
  'Papua Pegunungan',
  'Papua Selatan',
] as const;

export function getQuarterFromDate(dateStr?: string | null): string {
  if (!dateStr || dateStr.length < 7) return 'rolling';
  const m = Number(dateStr.slice(5, 7));
  if (m >= 1 && m <= 3) return 'Q1';
  if (m >= 4 && m <= 6) return 'Q2';
  if (m >= 7 && m <= 9) return 'Q3';
  if (m >= 10 && m <= 12) return 'Q4';
  return 'rolling';
}

export function getEventCategories(data: { categories?: string[]; category?: string }): string[] {
  if (Array.isArray(data.categories) && data.categories.length > 0) {
    return data.categories;
  }
  if (data.category) return [data.category];
  return ['Festival'];
}
