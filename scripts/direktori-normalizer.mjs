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
];

const LEGACY_CATEGORY_MAP = {
  'ritual & tradisi': 'Tradisi',
  'ritual': 'Tradisi',
  'lokakarya': 'Workshop',
  'diskusi & forum': 'Diskusi',
  'pertunjukan': 'Teater',
  'seni pertunjukan': 'Tari',
};

const PROVINCE_ALIASES = {
  'dki': 'DKI Jakarta',
  'jakarta': 'DKI Jakarta',
  'dki jakarta': 'DKI Jakarta',
  'diy': 'DI Yogyakarta',
  'jogja': 'DI Yogyakarta',
  'yogya': 'DI Yogyakarta',
  'yogyakarta': 'DI Yogyakarta',
  'daerah istimewa yogyakarta': 'DI Yogyakarta',
  'di yogyakarta': 'DI Yogyakarta',
  'jabar': 'Jawa Barat',
  'jawa barat': 'Jawa Barat',
  'jateng': 'Jawa Tengah',
  'jawa tengah': 'Jawa Tengah',
  'jatim': 'Jawa Timur',
  'jawa timur': 'Jawa Timur',
  'sumut': 'Sumatera Utara',
  'sumatera utara': 'Sumatera Utara',
  'sumbar': 'Sumatera Barat',
  'sumatera barat': 'Sumatera Barat',
  'sumsel': 'Sumatera Selatan',
  'sumatera selatan': 'Sumatera Selatan',
  'kepri': 'Kepulauan Riau',
  'kepulauan riau': 'Kepulauan Riau',
  'babel': 'Kepulauan Bangka Belitung',
  'bangka belitung': 'Kepulauan Bangka Belitung',
  'ntb': 'Nusa Tenggara Barat',
  'nusa tenggara barat': 'Nusa Tenggara Barat',
  'ntt': 'Nusa Tenggara Timur',
  'nusa tenggara timur': 'Nusa Tenggara Timur',
  'kalbar': 'Kalimantan Barat',
  'kalimantan barat': 'Kalimantan Barat',
  'kalteng': 'Kalimantan Tengah',
  'kalimantan tengah': 'Kalimantan Tengah',
  'kalsel': 'Kalimantan Selatan',
  'kalimantan selatan': 'Kalimantan Selatan',
  'kaltim': 'Kalimantan Timur',
  'kalimantan timur': 'Kalimantan Timur',
  'kalut': 'Kalimantan Utara',
  'kaltara': 'Kalimantan Utara',
  'kalimantan utara': 'Kalimantan Utara',
  'sulut': 'Sulawesi Utara',
  'sulawesi utara': 'Sulawesi Utara',
  'sulteng': 'Sulawesi Tengah',
  'sulawesi tengah': 'Sulawesi Tengah',
  'sulbar': 'Sulawesi Barat',
  'sulawesi barat': 'Sulawesi Barat',
  'sulsel': 'Sulawesi Selatan',
  'sulawesi selatan': 'Sulawesi Selatan',
  'sultra': 'Sulawesi Tenggara',
  'sulawesi tenggara': 'Sulawesi Tenggara',
  'malut': 'Maluku Utara',
  'maluku utara': 'Maluku Utara',
  'nad': 'Aceh',
  'aceh': 'Aceh',
  'bali': 'Bali',
  'banten': 'Banten',
  'bengkulu': 'Bengkulu',
  'jambi': 'Jambi',
  'lampung': 'Lampung',
  'riau': 'Riau',
  'gorontalo': 'Gorontalo',
  'maluku': 'Maluku',
  'papua': 'Papua',
  'papua barat': 'Papua Barat',
  'papua barat daya': 'Papua Barat Daya',
  'papua tengah': 'Papua Tengah',
  'papua pegunungan': 'Papua Pegunungan',
  'papua selatan': 'Papua Selatan',
};

const CITY_ALIASES = {
  'jogja': { city: 'Kota Yogyakarta', province: 'DI Yogyakarta' },
  'yk': { city: 'Kota Yogyakarta', province: 'DI Yogyakarta' },
  'yogya': { city: 'Kota Yogyakarta', province: 'DI Yogyakarta' },
  'yogyakarta': { city: 'Kota Yogyakarta', province: 'DI Yogyakarta' },
  'kota jogja': { city: 'Kota Yogyakarta', province: 'DI Yogyakarta' },
  'solo': { city: 'Kota Surakarta', province: 'Jawa Tengah' },
  'surakarta': { city: 'Kota Surakarta', province: 'Jawa Tengah' },
  'bandung': { city: 'Kota Bandung', province: 'Jawa Barat' },
  'bdg': { city: 'Kota Bandung', province: 'Jawa Barat' },
  'jakarta': { city: 'Kota Jakarta Pusat', province: 'DKI Jakarta' },
  'jkt': { city: 'Kota Jakarta Pusat', province: 'DKI Jakarta' },
  'jaksel': { city: 'Kota Jakarta Selatan', province: 'DKI Jakarta' },
  'jakarta selatan': { city: 'Kota Jakarta Selatan', province: 'DKI Jakarta' },
  'jakpus': { city: 'Kota Jakarta Pusat', province: 'DKI Jakarta' },
  'jakarta pusat': { city: 'Kota Jakarta Pusat', province: 'DKI Jakarta' },
  'jakbar': { city: 'Kota Jakarta Barat', province: 'DKI Jakarta' },
  'jakarta barat': { city: 'Kota Jakarta Barat', province: 'DKI Jakarta' },
  'jaktim': { city: 'Kota Jakarta Timur', province: 'DKI Jakarta' },
  'jakarta timur': { city: 'Kota Jakarta Timur', province: 'DKI Jakarta' },
  'jakut': { city: 'Kota Jakarta Utara', province: 'DKI Jakarta' },
  'jakarta utara': { city: 'Kota Jakarta Utara', province: 'DKI Jakarta' },
  'surabaya': { city: 'Kota Surabaya', province: 'Jawa Timur' },
  'sby': { city: 'Kota Surabaya', province: 'Jawa Timur' },
  'semarang': { city: 'Kota Semarang', province: 'Jawa Tengah' },
  'smg': { city: 'Kota Semarang', province: 'Jawa Tengah' },
  'malang': { city: 'Kota Malang', province: 'Jawa Timur' },
  'denpasar': { city: 'Kota Denpasar', province: 'Bali' },
  'ubud': { city: 'Kabupaten Gianyar', province: 'Bali' },
  'gianyar': { city: 'Kabupaten Gianyar', province: 'Bali' },
  'makassar': { city: 'Kota Makassar', province: 'Sulawesi Selatan' },
  'medan': { city: 'Kota Medan', province: 'Sumatera Utara' },
  'padang': { city: 'Kota Padang', province: 'Sumatera Barat' },
  'palembang': { city: 'Kota Palembang', province: 'Sumatera Selatan' },
  'bantul': { city: 'Kabupaten Bantul', province: 'DI Yogyakarta' },
  'sleman': { city: 'Kabupaten Sleman', province: 'DI Yogyakarta' },
  'klaten': { city: 'Kabupaten Klaten', province: 'Jawa Tengah' },
  'banyumas': { city: 'Kabupaten Banyumas', province: 'Jawa Tengah' },
  'purwokerto': { city: 'Kabupaten Banyumas', province: 'Jawa Tengah' },
  'purbalingga': { city: 'Kabupaten Purbalingga', province: 'Jawa Tengah' },
  'magelang': { city: 'Kabupaten Magelang', province: 'Jawa Tengah' },
  'bogor': { city: 'Kota Bogor', province: 'Jawa Barat' },
  'depok': { city: 'Kota Depok', province: 'Jawa Barat' },
  'bekasi': { city: 'Kota Bekasi', province: 'Jawa Barat' },
  'tangerang': { city: 'Kota Tangerang', province: 'Banten' },
  'tangsel': { city: 'Kota Tangerang Selatan', province: 'Banten' },
  'serang': { city: 'Kota Serang', province: 'Banten' },
  'cirebon': { city: 'Kota Cirebon', province: 'Jawa Barat' },
  'banda aceh': { city: 'Kota Banda Aceh', province: 'Aceh' },
  'pontianak': { city: 'Kota Pontianak', province: 'Kalimantan Barat' },
  'banjarmasin': { city: 'Kota Banjarmasin', province: 'Kalimantan Selatan' },
  'samarinda': { city: 'Kota Samarinda', province: 'Kalimantan Timur' },
  'manado': { city: 'Kota Manado', province: 'Sulawesi Utara' },
  'ambon': { city: 'Kota Ambon', province: 'Maluku' },
  'jayapura': { city: 'Kota Jayapura', province: 'Papua' },
  'mataram': { city: 'Kota Mataram', province: 'Nusa Tenggara Barat' },
  'kupang': { city: 'Kota Kupang', province: 'Nusa Tenggara Timur' },
};

export function normalizeProvince(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const key = s.toLowerCase().replace(/^provinsi\s+/, '').replace(/\s+/g, ' ');
  return PROVINCE_ALIASES[key] || s;
}

export function normalizeLocation(rawCity, rawProvince) {
  let city = String(rawCity || '').trim().replace(/^Kab\.?\s+/i, 'Kabupaten ');
  let province = normalizeProvince(rawProvince);

  const cityKey = city.toLowerCase().replace(/\s+/g, ' ');
  if (CITY_ALIASES[cityKey]) {
    city = CITY_ALIASES[cityKey].city;
    if (!province) province = CITY_ALIASES[cityKey].province;
  }
  return { city, province };
}

export function normalizeKegiatanCategories(inputCats, fallbackCat) {
  const rawList = Array.isArray(inputCats)
    ? inputCats
    : typeof inputCats === 'string' && inputCats.trim()
    ? inputCats.split(',')
    : [];
  if (rawList.length === 0 && fallbackCat) rawList.push(fallbackCat);

  const out = [];
  for (const item of rawList) {
    const clean = String(item || '').trim();
    if (!clean) continue;
    const lower = clean.toLowerCase();
    const mapped =
      KEGIATAN_CATEGORIES.find((c) => c.toLowerCase() === lower) ||
      LEGACY_CATEGORY_MAP[lower] ||
      null;
    if (mapped && !out.includes(mapped)) {
      out.push(mapped);
    }
    if (out.length >= 3) break;
  }
  return out.length > 0 ? out : ['Festival'];
}

export function normalizeKegiatanPayload(data) {
  const next = { ...data };
  const cats = normalizeKegiatanCategories(next.categories, next.category);
  next.categories = cats;
  next.category = cats[0];
  const loc = normalizeLocation(next.city, next.province);
  next.city = loc.city;
  next.province = loc.province;
  return next;
}
