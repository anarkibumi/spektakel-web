import { defineCollection, z } from 'astro:content';
import { glob, file } from 'astro/loaders';

const jurnal = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/jurnal' }),
  schema: z.object({
    title: z.string(),
    rubrik: z.enum(['sorotan', 'ini-indonesia', 'eksplorasi']),
    published_at: z.coerce.date(),
    authors: z.array(z.string()).default(['Redaksi']),
    photographers: z.array(z.string()).default([]),
    lead: z.string(),
    cover_image: z.string(),
    cover_caption: z.string().optional(),
    cover_credit: z.string().optional(),
    tags: z.array(z.string()).default([]),
    related_slugs: z.array(z.string()).default([]),
    reading_time: z.number().int().positive().default(5),
    featured: z.boolean().default(false),
    status: z.enum(['draft', 'published']).default('published'),
  }),
});

const gagasan = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/gagasan' }),
  schema: z.object({
    title: z.string(),
    published_at: z.coerce.date(),
    authors: z.array(z.string()).default(['Redaksi']),
    photographers: z.array(z.string()).default([]),
    lead: z.string(),
    cover_image: z.string(),
    cover_caption: z.string().optional(),
    cover_credit: z.string().optional(),
    tags: z.array(z.string()).default([]),
    related_slugs: z.array(z.string()).default([]),
    reading_time: z.number().int().positive().default(6),
    featured: z.boolean().default(false),
    references: z
      .array(
        z.object({
          label: z.string(),
          url: z.string().url().optional(),
        })
      )
      .default([]),
    status: z.enum(['draft', 'published']).default('published'),
  }),
});

const publikasi = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/content/publikasi' }),
  schema: z.object({
    title: z.string(),
    published_year: z.number().int().min(2017).max(2100),
    published_at: z.coerce.date(),
    category: z.enum(['E-Zine', 'Riset Tematik', 'Studi Tata Kelola', 'Kerangka Kerja']),
    authors: z.array(z.string()).default(['Tim Riset Spektakel']),
    synopsis: z.string(),
    cover_image: z.string(),
    pdf_url: z.string(),
    file_size: z.string().default('PDF'),
    page_count: z.number().int().positive().optional(),
    featured: z.boolean().default(false),
    status: z.enum(['draft', 'published']).default('published'),
  }),
});

const arsip = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/content/arsip' }),
  schema: z.object({
    id: z.string().optional(),
    title: z.string(),
    publisher: z.string(),
    year: z.number().int().min(1900).max(2100),
    region: z.enum(['Indonesia', 'Internasional']),
    language: z.enum(['ID', 'EN']).default('ID'),
    category: z.enum([
      'Kebijakan & Regulasi',
      'PPKD Daerah',
      'Tata Kelola',
      'Riset Ekosistem',
      'Sejarah & Tradisi',
      'Teknologi & Budaya',
      'Kebijakan Kebudayaan',
    ]),
    tags: z.array(z.string()).default([]),
    license_type: z.enum(['Public Domain', 'Open License', 'External Reference']),
    action_type: z.enum(['download_pdf', 'external_link']),
    file_or_url: z.string(),
    file_size_mb: z.number().nonnegative().optional(),
    page_count: z.number().int().positive().nullable().optional(),
    summary: z.string(),
    status: z.enum(['draft', 'published']).default('published'),
  }),
});

const kegiatanCategoryEnum = z.enum([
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
]);

const kegiatan = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/content/kegiatan' }),
  schema: z
    .object({
      title: z.string(),
      status: z.enum(['draft', 'published', 'archived']).default('draft'),
      category: kegiatanCategoryEnum,
      categories: z.array(kegiatanCategoryEnum).min(1).max(3).optional(),
      start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      time_display: z.string().optional(),
      city: z.string(),
      province: z.string(),
      venue: z.string().optional(),
      organizer: z.string(),
      ticket_type: z.enum(['Gratis', 'Berbayar', 'Pendaftaran']).default('Gratis'),
      description: z.string(),
      cover_image: z.string(),
      source_url: z.string().url(),
      last_verified_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .refine((data) => data.end_date >= data.start_date, {
      message: 'end_date harus >= start_date (mencegah kesalahan tanggal mundur)',
      path: ['end_date'],
    }),
});

const dukungan = defineCollection({
  loader: glob({ pattern: '**/*.json', base: './src/content/dukungan' }),
  schema: z.object({
    title: z.string(),
    status: z.enum(['draft', 'published', 'archived']).default('draft'),
    support_type: z.enum(['Hibah', 'Residensi', 'Kompetisi', 'Lokakarya', 'Beasiswa']),
    scope: z.enum(['Nasional', 'Internasional', 'Regional']),
    provider: z.string(),
    deadline_date: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable(),
    is_rolling: z.boolean().default(false),
    summary: z.string(),
    eligibility_notes: z.string().optional(),
    banner_image: z.string().optional(),
    source_url: z.string().url(),
    last_verified_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  }),
});

const rekamJejak = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/rekam-jejak' }),
  schema: z.object({
    title: z.string(),
    year_range: z.string(),
    sort_year: z.number().int(),
    partner: z.string(),
    location: z.string().optional(),
    role_scope: z.array(
      z.enum(['Riset Konteks', 'Arsitektur Program', 'Tata Kelola', 'Pendampingan'])
    ),
    featured: z.boolean().default(false),
    cover_image: z.string(),
    cover_caption: z.string().optional(),
    context_challenge: z.string(),
    governance_approach: z.string(),
    impact_learnings: z.string(),
    key_outcomes: z.array(z.string()).default([]),
    status: z.enum(['draft', 'published']).default('published'),
  }),
});

const jurnalEn = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/jurnal-en' }),
  schema: z.object({
    title: z.string(),
    rubrik: z.enum(['sorotan', 'ini-indonesia', 'eksplorasi']),
    published_at: z.coerce.date(),
    authors: z.array(z.string()).default(['Redaksi']),
    photographers: z.array(z.string()).default([]),
    lead: z.string(),
    cover_image: z.string(),
    cover_caption: z.string().optional(),
    cover_credit: z.string().optional(),
    tags: z.array(z.string()).default([]),
    related_slugs: z.array(z.string()).default([]),
    reading_time: z.number().int().positive().default(5),
    featured: z.boolean().default(false),
    status: z.enum(['draft', 'published']).default('published'),
  }),
});

const gagasanEn = defineCollection({
  loader: glob({ pattern: '**/*.md', base: './src/content/gagasan-en' }),
  schema: z.object({
    title: z.string(),
    published_at: z.coerce.date(),
    authors: z.array(z.string()).default(['Redaksi']),
    photographers: z.array(z.string()).default([]),
    lead: z.string(),
    cover_image: z.string(),
    cover_caption: z.string().optional(),
    cover_credit: z.string().optional(),
    tags: z.array(z.string()).default([]),
    related_slugs: z.array(z.string()).default([]),
    reading_time: z.number().int().positive().default(6),
    featured: z.boolean().default(false),
    references: z
      .array(
        z.object({
          label: z.string(),
          url: z.string().url().optional(),
        })
      )
      .default([]),
    status: z.enum(['draft', 'published']).default('published'),
  }),
});

const sumberCategoryEnum = z.enum([
  'Musik & Arsip Suara',
  'Seni Rupa & Memori Visual',
  'Sastra, Manuskrip & Bahasa',
  'Film & Seni Pertunjukan',
  'Warisan Budaya & Data Publik',
  'Riset, Sejarah & Jejaring Kota',
  'Wastra & Tekstil Nusantara',
  'Arsitektur Vernakular',
  'Kuliner & Gastronomi Nusantara',
]);

const sumber = defineCollection({
  loader: file('./src/data/direktori-sumber.json'),
  schema: z
    .object({
      id: z.string(),
      slug: z.string(),
      category: sumberCategoryEnum,
      name: z.string(),
      url: z.string(),
      focus: z.string(),
      verification_status: z.string(),
      access_group: z.enum(['aktif', 'catatan_khusus']),
      access_note: z.string().default(''),
      internal_note: z.string().default(''),
      status: z.enum(['draft', 'published']).default('draft'),
      last_verified: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .refine((data) => data.status !== 'published' || /^https?:\/\/.+/.test(data.url), {
      message: 'Entri berstatus published wajib memiliki tautan http:// atau https:// yang valid',
      path: ['url'],
    }),
});

export const collections = {
  jurnal,
  gagasan,
  'jurnal-en': jurnalEn,
  'gagasan-en': gagasanEn,
  publikasi,
  arsip,
  kegiatan,
  dukungan,
  sumber,
  'rekam-jejak': rekamJejak,
};
