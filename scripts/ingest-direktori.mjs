#!/usr/bin/env node
/**
 * Spektakel Hybrid Directory Ingestion Engine (Opsi A — Hibrida Gratis)
 *
 * 1. Pipeline Web Dukungan (100% Gratis, tanpa Apify):
 *    Memindai situs resmi lembaga donor/budaya di src/data/ig-watchlist.json -> dukungan_web.
 * 2. Pipeline Instagram Watchlist (via Apify Free Tier):
 *    Memindai akun terpercaya di src/data/ig-watchlist.json -> kegiatan & dukungan
 *    dengan pagar kuota ketat (max_posts_per_account, lookback_days, tanpa hashtag).
 *
 * AI Redaktur (Gemini Flash):
 * - Membuang postingan recap ("Terima kasih sudah hadir"), ucapan, iklan, & duplikat.
 * - Menggunakan tanggal unggah IG sebagai acuan jika ada kata "besok" / "akhir pekan ini".
 * - Membaca gambar poster (Vision) HANYA jika tanggal/lokasi tidak ditemukan di teks caption.
 * - Mengunduh gambar poster ke public/images/direktori/ agar tidak kedaluwarsa (24 jam IG CDN).
 * - Selalu menulis status: "draft" agar melewati Gerbang Kurasi 10 Menit di /studio!
 *
 * Penggunaan:
 *   GEMINI_API_KEY=... [APIFY_TOKEN=...] node scripts/ingest-direktori.mjs [--mode=all|web|ig|kegiatan|dukungan] [--dry-run]
 */

import fs from 'node:fs';
import path from 'node:path';
import { normalizeKegiatanPayload, KEGIATAN_CATEGORIES } from './direktori-normalizer.mjs';

const ROOT = process.cwd();
const WATCHLIST_PATH = path.join(ROOT, 'src', 'data', 'ig-watchlist.json');
const KEGIATAN_DIR = path.join(ROOT, 'src', 'content', 'kegiatan');
const DUKUNGAN_DIR = path.join(ROOT, 'src', 'content', 'dukungan');
const IMG_OUT_DIR = path.join(ROOT, 'public', 'images', 'direktori');

const DUKUNGAN_TYPES = ['Hibah', 'Residensi', 'Kompetisi', 'Lokakarya', 'Beasiswa'];
const DUKUNGAN_SCOPES = ['Nasional', 'Regional', 'Internasional'];
const TODAY = new Date().toISOString().slice(0, 10);

const args = process.argv.slice(2);
const modeArg = (args.find((a) => a.startsWith('--mode=')) || '--mode=all').split('=')[1];
const MODE = ['all', 'web', 'ig', 'kegiatan', 'dukungan'].includes(modeArg) ? modeArg : 'all';
const DRY_RUN = args.includes('--dry-run');

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const APIFY_TOKEN = (process.env.APIFY_TOKEN || '').trim();
const PREFERRED_MODELS = [
  process.env.GEMINI_MODEL,
  'gemini-3.5-flash-lite',
  'gemini-flash-lite-latest',
  'gemini-3.5-flash',
  'gemini-3.6-flash',
].filter(Boolean);

function slugify(text) {
  return (
    String(text || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 82) || 'item'
  );
}

function normUrl(u) {
  return String(u || '')
    .trim()
    .toLowerCase()
    .replace(/\/+$/, '')
    .replace(/\?.*$/, '');
}

function loadExistingIndex(dir) {
  const urls = new Set();
  const slugs = new Set();
  const titleKeys = new Set();
  if (!fs.existsSync(dir)) return { urls, slugs, titleKeys };
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const slug = f.replace(/\.json$/, '');
    slugs.add(slug);
    try {
      const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8'));
      if (d.source_url) urls.add(normUrl(d.source_url));
      if (d.title) {
        const key = `${slugify(d.title)}::${d.start_date || d.deadline_date || ''}`;
        titleKeys.add(key);
      }
    } catch {
      // skip malformed
    }
  }
  return { urls, slugs, titleKeys };
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 20000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function extractReadableWebText(html, baseUrl) {
  // Extract important links first
  const links = [];
  const linkRe = /<a\b[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = linkRe.exec(html)) !== null && links.length < 120) {
    const hrefRaw = m[1].trim();
    const label = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    if (!label || label.length < 6 || /^mailto:|^javascript:/i.test(hrefRaw)) continue;
    try {
      const resolved = new URL(hrefRaw, baseUrl).href;
      links.push(`- ${label.slice(0, 120)} => ${resolved}`);
    } catch {
      // ignore invalid URL
    }
  }

  const stripped = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<\/(p|div|li|h1|h2|h3|h4|tr|article|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return (
    `TEKS HALAMAN:\n${stripped.slice(0, 14000)}\n\n` +
    `DAFTAR TAUTAN PENTING:\n${links.slice(0, 80).join('\n')}`
  );
}

let activeGeminiModel = null;
let lastGeminiCallAt = 0;
const MIN_GEMINI_GAP_MS = 4300; // <= 14 RPM, stays safely inside Gemini Free Tier 15 RPM limit

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function callGeminiJson(promptText, inlineImages = []) {
  if (!GEMINI_API_KEY) {
    throw new Error('GEMINI_API_KEY belum dipasang. Setel env GEMINI_API_KEY terlebih dahulu.');
  }

  const parts = [{ text: promptText }];
  for (const img of inlineImages) {
    parts.push({
      inlineData: {
        mimeType: img.mimeType || 'image/jpeg',
        data: img.base64,
      },
    });
  }

  // Always try preferred models starting with the last healthy model, falling back to others on 429/503
  const candidates = activeGeminiModel
    ? [activeGeminiModel, ...PREFERRED_MODELS.filter((m) => m !== activeGeminiModel)]
    : [...PREFERRED_MODELS];

  let lastErr = null;

  for (let round = 0; round < 2; round++) {
    for (const model of candidates) {
      const waitMs = MIN_GEMINI_GAP_MS - (Date.now() - lastGeminiCallAt);
      if (waitMs > 0) await sleep(waitMs);
      lastGeminiCallAt = Date.now();

      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`;
        const res = await fetchWithTimeout(
          endpoint,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              contents: [{ role: 'user', parts }],
              generationConfig: {
                temperature: 0.1,
                responseMimeType: 'application/json',
              },
            }),
          },
          40000
        );

        if (res.status === 404) {
          lastErr = new Error(`Model ${model} tidak tersedia (404).`);
          continue;
        }

        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          const msg = json?.error?.message || 'Unknown error';
          lastErr = new Error(`Gemini API (${model}) HTTP ${res.status}: ${msg}`);
          if (res.status === 429 || res.status >= 500) {
            continue;
          }
          throw lastErr;
        }

        activeGeminiModel = model;
        const rawText = json?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
        const cleaned = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
        return JSON.parse(cleaned);
      } catch (err) {
        lastErr = err;
        if (err?.name === 'AbortError' || /timeout|fetch failed|503|429/i.test(String(err?.message || ''))) {
          continue;
        }
        throw err;
      }
    }
    // If every model was busy/rate-limited, wait 16s and retry once cleanly
    if (round === 0) {
      console.log('  - [Jeda 16 dtk] Menunggu reset batas menit Gemini Free Tier...');
      await sleep(16000);
    }
  }

  throw lastErr || new Error('Gagal memanggil Gemini API.');
}

async function downloadImagePermanent(imageUrl, slug) {
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl)) {
    return '/images/design-2025/photo-6.jpg';
  }
  try {
    const res = await fetchWithTimeout(
      imageUrl,
      { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SpektakelBot/1.0)' } },
      15000
    );
    if (!res.ok) return '/images/design-2025/photo-6.jpg';
    const ct = (res.headers.get('content-type') || 'image/jpeg').toLowerCase();
    const ext = ct.includes('png') ? '.png' : ct.includes('webp') ? '.webp' : '.jpg';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1500 || buf.length > 6 * 1024 * 1024) {
      return '/images/design-2025/photo-6.jpg';
    }
    const fileName = `${slug}${ext}`;
    if (!DRY_RUN) {
      fs.mkdirSync(IMG_OUT_DIR, { recursive: true });
      fs.writeFileSync(path.join(IMG_OUT_DIR, fileName), buf);
    }
    return `/images/direktori/${fileName}`;
  } catch {
    return '/images/design-2025/photo-6.jpg';
  }
}

async function fetchImageAsInline(imageUrl) {
  try {
    const res = await fetchWithTimeout(
      imageUrl,
      { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; SpektakelBot/1.0)' } },
      15000
    );
    if (!res.ok) return null;
    const ct = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1500 || buf.length > 4 * 1024 * 1024) return null;
    return { mimeType: ct.startsWith('image/') ? ct : 'image/jpeg', base64: buf.toString('base64') };
  } catch {
    return null;
  }
}

function isValidIsoDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

// ============================================================================
// PIPELINE A: WEB SUMBER DUKUNGAN (100% GRATIS TANPA APIFY)
// ============================================================================
async function runWebDukunganPipeline(watchlist, existingDukungan, report) {
  const sources = (watchlist.dukungan_web || []).filter((s) => s.active !== false && s.url);
  if (sources.length === 0) {
    console.log('[Web Dukungan] Tidak ada sumber web aktif.');
    return;
  }
  console.log(`\n[Web Dukungan] Memindai ${sources.length} situs resmi lembaga donor (tanpa Apify)...`);

  for (const src of sources) {
    try {
      const res = await fetchWithTimeout(
        src.url,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          },
        },
        18000
      );
      if (!res.ok) {
        console.log(`  - [Lewati] ${src.name}: HTTP ${res.status}`);
        report.errors.push(`Web ${src.name}: HTTP ${res.status}`);
        continue;
      }
      const html = await res.text();
      const readable = extractReadableWebText(html, src.url);

      const prompt = `Anda adalah Redaktur Direktori Dukungan untuk Spektakel (Studio Riset & Tata Kelola Seni Budaya Indonesia).
Hari ini tanggal: ${TODAY}.
Sumber situs: ${src.name} (${src.url}), perkiraan wilayah: ${src.scope_hint || 'Internasional'}.

TUGAS:
Ekstrak HANYA peluang nyata (hibah, pendanaan, residensi, kompetisi, lokakarya, atau beasiswa seni/budaya/arsip/riset) yang:
1. Terbuka untuk pelaku/komunitas/peneliti seni budaya dari Indonesia (Global, Asia, Asia Tenggara, atau khusus Indonesia). TOLAK peluang yang secara tegas dibatasi hanya untuk warga/domisili wilayah lain di luar Indonesia (misalnya "for artists in the Baltics", "EU citizens only", "UK/US residents only", "Africa only").
2. Masih BUKA (deadline >= ${TODAY}) atau terbuka sepanjang tahun (is_rolling: true).
3. BUKAN berita umum, BUKAN pengumuman pemenang, BUKAN laporan acara yang sudah lewat.
4. KEBIJAKAN KURASI WAJIB — BEBAS BIAYA PENDAFTARAN (NO PAY-TO-PLAY):
   - TOLAK kompetisi, open call, penghargaan, atau pameran yang mengenakan biaya pendaftaran (entry fee / submission fee / application fee), terlebih yang bersifat non-refundable atau rasio biaya masuk vs. manfaat/hadiahnya timpang.
   - TOLAK "residensi" atau "lokakarya" komersial / berbayar penuh (self-funded) yang tidak menyediakan dukungan dana, beasiswa penuh, akomodasi, uang saku, atau dukungan produksi yang nyata.
   - HANYA terima program yang benar-benar memberi dukungan nyata (bebas biaya pendaftaran, atau residensi/beasiswa/lokakarya dengan dukungan dana/ruang/pendampingan yang jelas dan kredibel).
   - Jika tidak yakin apakah suatu kompetisi/residensi gratis atau berbayar dan ada indikasi biaya masuk/fee, LEBIH BAIK TOLAK daripada meloloskan program pay-to-play.

ATURAN KETAT:
- support_type WAJIB salah satu dari: ${DUKUNGAN_TYPES.join(', ')}
- scope WAJIB salah satu dari:
  - "Nasional" (khusus Indonesia)
  - "Regional" (Asia Tenggara / Asia Pasifik / Asia-Eropa)
  - "Internasional" (global / lintas benua)
- deadline_date: format "YYYY-MM-DD" atau null jika is_rolling = true.
- summary & eligibility_notes ditulis dalam Bahasa Indonesia baku, dewasa, lugas (2-3 kalimat).
- source_url WAJIB URL lengkap (https://...) yang benar-benar ada di teks/daftar tautan di bawah (atau gunakan ${src.url} jika detail ada di halaman itu).
- Maksimal 5 program paling relevan per situs. Jika tidak ada peluang aktif yang jelas, kembalikan {"items": []}.

KEMBALIKAN JSON DENGAN FORMAT:
{
  "items": [
    {
      "title": "...",
      "support_type": "Hibah",
      "scope": "Internasional",
      "provider": "...",
      "is_rolling": false,
      "deadline_date": "2027-03-31",
      "summary": "...",
      "eligibility_notes": "...",
      "source_url": "https://..."
    }
  ]
}

KONTEN SITUS:
${readable}`;

      const parsed = await callGeminiJson(prompt);
      const items = Array.isArray(parsed?.items) ? parsed.items : [];
      let added = 0;

      for (const it of items.slice(0, 5)) {
        const title = String(it?.title || '').trim();
        const sourceUrl = String(it?.source_url || src.url).trim();
        if (!title || !/^https?:\/\//i.test(sourceUrl)) continue;

        const isRolling = Boolean(it?.is_rolling) || !isValidIsoDate(it?.deadline_date);
        const deadline = isRolling ? null : it.deadline_date;
        if (!isRolling && deadline < TODAY) {
          report.skippedExpired++;
          continue;
        }

        const slug = slugify(title);
        const titleKey = `${slug}::${deadline || ''}`;
        if (
          existingDukungan.urls.has(normUrl(sourceUrl)) ||
          existingDukungan.slugs.has(slug) ||
          existingDukungan.titleKeys.has(titleKey)
        ) {
          report.skippedDuplicates++;
          continue;
        }

        const record = {
          title,
          status: 'draft',
          support_type: DUKUNGAN_TYPES.includes(it.support_type) ? it.support_type : 'Hibah',
          scope: DUKUNGAN_SCOPES.includes(it.scope) ? it.scope : src.scope_hint || 'Internasional',
          provider: String(it.provider || src.name).trim(),
          deadline_date: deadline,
          is_rolling: isRolling,
          summary: String(it.summary || '').trim() || `Program dukungan dari ${src.name}.`,
          eligibility_notes: String(it.eligibility_notes || '').trim() || undefined,
          source_url: sourceUrl,
          last_verified_at: TODAY,
        };

        if (!DRY_RUN) {
          fs.mkdirSync(DUKUNGAN_DIR, { recursive: true });
          fs.writeFileSync(path.join(DUKUNGAN_DIR, `${slug}.json`), JSON.stringify(record, null, 2) + '\n', 'utf-8');
        }
        existingDukungan.urls.add(normUrl(sourceUrl));
        existingDukungan.slugs.add(slug);
        existingDukungan.titleKeys.add(titleKey);
        added++;
        report.dukunganDrafts.push({ slug, ...record, origin: `Web: ${src.name}` });
      }
      console.log(`  - [OK] ${src.name}: ${added} draft baru`);
    } catch (err) {
      console.log(`  - [Error] ${src.name}: ${err.message}`);
      report.errors.push(`Web ${src.name}: ${err.message}`);
    }
  }
}

// ============================================================================
// PIPELINE B: INSTAGRAM WATCHLIST VIA APIFY FREE TIER
// ============================================================================
async function fetchApifyInstagramPosts(usernames, maxPostsPerAccount, lookbackDays) {
  const actorUrl = `https://api.apify.com/v2/acts/apify~instagram-post-scraper/run-sync-get-dataset-items?token=${encodeURIComponent(APIFY_TOKEN)}`;
  const res = await fetchWithTimeout(
    actorUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: usernames,
        resultsLimit: maxPostsPerAccount,
        onlyPostsNewerThan: `${lookbackDays} days`,
      }),
    },
    180000
  );
  if (!res.ok) {
    const errTxt = await res.text().catch(() => '');
    throw new Error(`Apify HTTP ${res.status}: ${errTxt.slice(0, 200)}`);
  }
  const items = await res.json();
  return Array.isArray(items) ? items : [];
}

// Batch-analyze up to 15 Instagram Kegiatan posts in 1 SINGLE Gemini call (stays 100% inside Free Tier 15 RPM!)
async function processIgKegiatanBatch(posts, metaByUser, existingKegiatan, report) {
  const candidates = [];
  for (const post of posts) {
    const postUrl = String(post.url || (post.shortCode ? `https://www.instagram.com/p/${post.shortCode}/` : '')).trim();
    if (!postUrl || existingKegiatan.urls.has(normUrl(postUrl))) {
      report.skippedDuplicates++;
      continue;
    }
    const owner = String(post.ownerUsername || '').toLowerCase();
    const hintMeta = metaByUser.get(owner);
    candidates.push({
      idx: candidates.length,
      post,
      postUrl,
      owner,
      hintMeta,
      postDate: String(post.timestamp || TODAY).slice(0, 10),
      caption: String(post.caption || '').trim().slice(0, 1100),
      displayImg: post.displayUrl || (Array.isArray(post.images) && post.images[0]) || '',
      slide2Img:
        (Array.isArray(post.childPosts) && post.childPosts[1]?.displayUrl) ||
        (Array.isArray(post.images) && post.images[1]) ||
        '',
    });
  }

  if (candidates.length === 0) return;

  const BATCH_SIZE = 15;
  for (let start = 0; start < candidates.length; start += BATCH_SIZE) {
    const batch = candidates.slice(start, start + BATCH_SIZE);
    const serialized = batch
      .map(
        (c) =>
          `[POST #${c.idx}] Akun: @${c.owner} (${c.hintMeta?.label || '-'}, kota acuan: ${c.hintMeta?.city_hint || '-'})\nTanggal Upload IG: ${c.postDate}\nCaption: ${c.caption || '(Caption kosong — mungkin info di poster)'}`
      )
      .join('\n\n---\n\n');

    const batchPrompt = `Anda adalah Redaktur Direktori Kegiatan Budaya untuk Spektakel (Indonesia).
Hari ini: ${TODAY}.

TUGAS:
Analisis ${batch.length} postingan Instagram di bawah ini sekaligus.
1. Hanya sertakan postingan yang merupakan PENGUMUMAN ACARA SENI/BUDAYA YANG AKAN atau SEDANG BERLANGSUNG (end_date >= ${TODAY}).
2. TOLAK (is_event: false) jika: postingan RECAP/dokumentasi acara yang sudah lewat ("Terima kasih sudah hadir kemarin", "Keseruan minggu lalu"), ucapan hari raya, promo produk, lowongan kerja, atau kutipan biasa.
3. Gunakan "Tanggal Upload IG" sebagai patokan jika caption menyebut "besok", "Sabtu ini", "akhir pekan ini".
4. Jika postingan tampak seperti pengumuman acara tapi tanggal pelaksanaan atau kota TIDAK ada di caption (misal "jadwal lengkap geser slide", "detail di poster"), setel "needs_poster_ocr": true.
5. categories WAJIB 1–3 label dari daftar ini SAJA: ${KEGIATAN_CATEGORIES.join(', ')}.
6. start_date & end_date WAJIB format "YYYY-MM-DD" (tanggal acara, bukan tanggal post IG), dengan end_date >= start_date.
7. city (Kota/Kabupaten baku) & province (Provinsi baku Indonesia).
8. description ditulis ringkas & informatif dalam Bahasa Indonesia baku (2-3 kalimat).

KEMBALIKAN JSON (kembalikan HANYA post yang is_event=true atau needs_poster_ocr=true):
{
  "results": [
    {
      "idx": 0,
      "is_event": true,
      "needs_poster_ocr": false,
      "title": "...",
      "categories": ["Festival", "Musik"],
      "start_date": "2027-01-18",
      "end_date": "2027-01-19",
      "time_display": "10:00 – 21:00 WIB",
      "city": "Kota Yogyakarta",
      "province": "DI Yogyakarta",
      "venue": "...",
      "organizer": "...",
      "ticket_type": "Gratis",
      "description": "..."
    }
  ]
}

DAFTAR POSTINGAN:
${serialized}`;

    let batchRes;
    try {
      batchRes = await callGeminiJson(batchPrompt);
    } catch (err) {
      report.errors.push(`Batch IG Kegiatan (${start + 1}-${start + batch.length}): ${err.message}`);
      continue;
    }

    const returned = Array.isArray(batchRes?.results) ? batchRes.results : [];
    const byIdx = new Map(returned.map((r) => [Number(r.idx), r]));

    for (const c of batch) {
      let extracted = byIdx.get(c.idx);
      if (!extracted) {
        report.skippedRecaps++;
        continue;
      }

      // Stage 2: Poster Vision OCR ONLY for the few posts flagged needs_poster_ocr (capped at 6 per run for speed & quota)
      if (extracted.needs_poster_ocr && c.displayImg && report.posterVisionCalls < 6) {
        const imgs = [];
        const im1 = await fetchImageAsInline(c.displayImg);
        if (im1) imgs.push(im1);
        if (c.slide2Img) {
          const im2 = await fetchImageAsInline(c.slide2Img);
          if (im2) imgs.push(im2);
        }
        if (imgs.length > 0) {
          try {
            report.posterVisionCalls++;
            extracted = await callGeminiJson(
              `Hari ini ${TODAY}. Tanggal upload IG: ${c.postDate}. Akun: @${c.owner} (kota acuan: ${c.hintMeta?.city_hint || '-'}).
Baca gambar poster terlampir + caption berikut untuk melengkapi data acara seni budaya Indonesia (tolak jika sudah lewat sebelum ${TODAY} atau bukan acara).
categories WAJIB 1-3 dari: ${KEGIATAN_CATEGORIES.join(', ')}.
Kembalikan JSON: {"is_event":true,"title":"...","categories":["Pameran"],"start_date":"YYYY-MM-DD","end_date":"YYYY-MM-DD","time_display":"","city":"...","province":"...","venue":"...","organizer":"...","ticket_type":"Gratis","description":"..."}
Caption: ${c.caption}`,
              imgs
            );
          } catch (err) {
            report.errors.push(`Poster Vision @${c.owner}: ${err.message}`);
            continue;
          }
        }
      }

      if (!extracted?.is_event) {
        report.skippedRecaps++;
        continue;
      }

      const title = String(extracted.title || '').trim();
      const startDate = extracted.start_date;
      const endDate = isValidIsoDate(extracted.end_date) ? extracted.end_date : startDate;
      if (!title || !isValidIsoDate(startDate) || endDate < startDate || endDate < TODAY) {
        report.skippedExpired++;
        continue;
      }

      const slug = slugify(`${title}-${startDate.slice(0, 7)}`);
      const titleKey = `${slugify(title)}::${startDate}`;
      if (existingKegiatan.slugs.has(slug) || existingKegiatan.titleKeys.has(titleKey)) {
        report.skippedDuplicates++;
        continue;
      }

      const localCover = await downloadImagePermanent(c.displayImg, slug);
      const ticketType = ['Gratis', 'Berbayar', 'Pendaftaran'].includes(extracted.ticket_type)
        ? extracted.ticket_type
        : 'Gratis';

      const normalized = normalizeKegiatanPayload({
        title,
        status: 'draft',
        categories: extracted.categories,
        start_date: startDate,
        end_date: endDate,
        time_display: String(extracted.time_display || '').trim() || undefined,
        city: extracted.city || c.hintMeta?.city_hint || 'Kota Jakarta Pusat',
        province: extracted.province || '',
        venue: String(extracted.venue || '').trim() || undefined,
        organizer: String(extracted.organizer || c.hintMeta?.label || `@${c.owner}`).trim(),
        ticket_type: ticketType,
        description: String(extracted.description || '').trim() || title,
        cover_image: localCover,
        source_url: c.postUrl,
        last_verified_at: TODAY,
      });

      if (!normalized.province) normalized.province = 'DKI Jakarta';

      if (!DRY_RUN) {
        fs.mkdirSync(KEGIATAN_DIR, { recursive: true });
        fs.writeFileSync(path.join(KEGIATAN_DIR, `${slug}.json`), JSON.stringify(normalized, null, 2) + '\n', 'utf-8');
      }

      existingKegiatan.urls.add(normUrl(c.postUrl));
      existingKegiatan.slugs.add(slug);
      existingKegiatan.titleKeys.add(titleKey);
      report.kegiatanDrafts.push({ slug, ...normalized, origin: `IG: @${c.owner}` });
    }
    console.log(`  - Batch ${start + 1}–${start + batch.length} selesai diproses (total draft kegiatan sejauh ini: ${report.kegiatanDrafts.length}).`);
  }
}

// Batch-analyze up to 15 Instagram Dukungan posts in 1 SINGLE Gemini call
async function processIgDukunganBatch(posts, metaByUser, existingDukungan, report) {
  const candidates = [];
  for (const post of posts) {
    const postUrl = String(post.url || (post.shortCode ? `https://www.instagram.com/p/${post.shortCode}/` : '')).trim();
    if (!postUrl || existingDukungan.urls.has(normUrl(postUrl))) {
      report.skippedDuplicates++;
      continue;
    }
    const owner = String(post.ownerUsername || '').toLowerCase();
    const hintMeta = metaByUser.get(owner);
    candidates.push({
      idx: candidates.length,
      postUrl,
      owner,
      hintMeta,
      postDate: String(post.timestamp || TODAY).slice(0, 10),
      caption: String(post.caption || '').trim().slice(0, 1100),
      displayImg: post.displayUrl || (Array.isArray(post.images) && post.images[0]) || '',
    });
  }
  if (candidates.length === 0) return;

  const BATCH_SIZE = 15;
  for (let start = 0; start < candidates.length; start += BATCH_SIZE) {
    const batch = candidates.slice(start, start + BATCH_SIZE);
    const serialized = batch
      .map(
        (c) =>
          `[POST #${c.idx}] Akun: @${c.owner} (${c.hintMeta?.label || '-'})\nTanggal Upload IG: ${c.postDate}\nCaption: ${c.caption || '(Caption kosong)'}`
      )
      .join('\n\n---\n\n');

    const prompt = `Anda adalah Redaktur Direktori Dukungan Spektakel (Indonesia). Hari ini: ${TODAY}.
Analisis ${batch.length} postingan Instagram berikut sekaligus.
Ekstrak HANYA pengumuman OPEN CALL / HIBAH / RESIDENSI / KOMPETISI / LOKAKARYA / BEASISWA seni budaya yang masih BUKA (deadline >= ${TODAY} atau rolling) dan terbuka bagi pelaku budaya Indonesia.
TOLAK recap, ucapan, berita umum, atau pengumuman pemenang.
KEBIJAKAN KURASI WAJIB — BEBAS BIAYA PENDAFTARAN (NO PAY-TO-PLAY):
- TOLAK kompetisi, open call, atau penghargaan yang menarik biaya pendaftaran (entry fee / submission fee / registration fee), terlebih yang non-refundable atau berpola pay-to-play.
- TOLAK residensi/lokakarya komersial berbayar penuh (self-funded) tanpa hibah, beasiswa penuh, tunjangan, atau dukungan produksi nyata.
- HANYA loloskan peluang yang gratis didaftar dan benar-benar memberi dukungan nyata serta kredibel bagi pelaku budaya Indonesia.
support_type WAJIB salah satu dari: ${DUKUNGAN_TYPES.join(', ')}.
scope WAJIB salah satu dari: Nasional, Regional, Internasional.

KEMBALIKAN JSON (hanya post yang is_opportunity=true):
{
  "results": [
    {
      "idx": 0,
      "is_opportunity": true,
      "title": "...",
      "support_type": "Hibah",
      "scope": "Nasional",
      "provider": "...",
      "is_rolling": false,
      "deadline_date": "2027-02-28",
      "summary": "...",
      "eligibility_notes": "..."
    }
  ]
}

DAFTAR POSTINGAN:
${serialized}`;

    let batchRes;
    try {
      batchRes = await callGeminiJson(prompt);
    } catch (err) {
      report.errors.push(`Batch IG Dukungan (${start + 1}-${start + batch.length}): ${err.message}`);
      continue;
    }

    const returned = Array.isArray(batchRes?.results) ? batchRes.results : [];
    const byIdx = new Map(returned.map((r) => [Number(r.idx), r]));

    for (const c of batch) {
      const extracted = byIdx.get(c.idx);
      if (!extracted?.is_opportunity) {
        report.skippedRecaps++;
        continue;
      }
      const title = String(extracted.title || '').trim();
      const isRolling = Boolean(extracted.is_rolling) || !isValidIsoDate(extracted.deadline_date);
      const deadline = isRolling ? null : extracted.deadline_date;
      if (!title || (!isRolling && deadline < TODAY)) {
        report.skippedExpired++;
        continue;
      }
      const slug = slugify(title);
      if (existingDukungan.slugs.has(slug)) {
        report.skippedDuplicates++;
        continue;
      }
      const localBanner = await downloadImagePermanent(c.displayImg, `duk-${slug}`);
      const record = {
        title,
        status: 'draft',
        support_type: DUKUNGAN_TYPES.includes(extracted.support_type) ? extracted.support_type : 'Hibah',
        scope: DUKUNGAN_SCOPES.includes(extracted.scope) ? extracted.scope : 'Nasional',
        provider: String(extracted.provider || c.hintMeta?.label || `@${c.owner}`).trim(),
        deadline_date: deadline,
        is_rolling: isRolling,
        summary: String(extracted.summary || '').trim() || title,
        eligibility_notes: String(extracted.eligibility_notes || '').trim() || undefined,
        banner_image: localBanner,
        source_url: c.postUrl,
        last_verified_at: TODAY,
      };
      if (!DRY_RUN) {
        fs.mkdirSync(DUKUNGAN_DIR, { recursive: true });
        fs.writeFileSync(path.join(DUKUNGAN_DIR, `${slug}.json`), JSON.stringify(record, null, 2) + '\n', 'utf-8');
      }
      existingDukungan.urls.add(normUrl(c.postUrl));
      existingDukungan.slugs.add(slug);
      report.dukunganDrafts.push({ slug, ...record, origin: `IG: @${c.owner}` });
    }
  }
}

async function runInstagramApifyPipeline(watchlist, existingKegiatan, existingDukungan, report, target = 'both') {
  const maxPosts = Math.min(15, Math.max(1, Number(watchlist.settings?.max_posts_per_account) || 5));
  const lookbackDays = Math.min(30, Math.max(1, Number(watchlist.settings?.lookback_days) || 7));

  const runKeg = target === 'both' || target === 'kegiatan';
  const runDuk = target === 'both' || target === 'dukungan';
  const igKegiatan = runKeg ? (watchlist.kegiatan || []).filter((a) => a.active !== false && a.username) : [];
  const igDukungan = runDuk ? (watchlist.dukungan || []).filter((a) => a.active !== false && a.username) : [];

  if (igKegiatan.length === 0 && igDukungan.length === 0) {
    console.log('\n[Instagram Apify] Daftar akun IG Watchlist untuk target ini masih kosong — dilewati.');
    return;
  }
  if (!APIFY_TOKEN) {
    console.log('\n[Instagram Apify] APIFY_TOKEN belum diatur — bagian Instagram dilewati (hanya Web Sumber Dukungan yang berjalan).');
    return;
  }

  if (igKegiatan.length > 0) {
    console.log(`\n[Instagram Apify] Menarik maks ${maxPosts} post (${lookbackDays} hari terakhir) dari ${igKegiatan.length} akun Kegiatan...`);
    try {
      const metaByUser = new Map(igKegiatan.map((a) => [a.username.toLowerCase(), a]));
      const posts = await fetchApifyInstagramPosts(
        igKegiatan.map((a) => a.username),
        maxPosts,
        lookbackDays
      );
      console.log(`  - Diterima ${posts.length} postingan mentah dari Apify. Mengolah dalam batch 15 post (hemat kuota Gemini)...`);
      await processIgKegiatanBatch(posts, metaByUser, existingKegiatan, report);
    } catch (err) {
      console.log(`  - [Error Apify Kegiatan]: ${err.message}`);
      report.errors.push(`Apify Kegiatan: ${err.message}`);
    }
  }

  if (igDukungan.length > 0) {
    console.log(`\n[Instagram Apify] Menarik maks ${maxPosts} post (${lookbackDays} hari terakhir) dari ${igDukungan.length} akun Dukungan...`);
    try {
      const metaByUser = new Map(igDukungan.map((a) => [a.username.toLowerCase(), a]));
      const posts = await fetchApifyInstagramPosts(
        igDukungan.map((a) => a.username),
        maxPosts,
        lookbackDays
      );
      console.log(`  - Diterima ${posts.length} postingan mentah dari Apify. Mengolah dalam batch 15 post...`);
      await processIgDukunganBatch(posts, metaByUser, existingDukungan, report);
    } catch (err) {
      console.log(`  - [Error Apify Dukungan]: ${err.message}`);
      report.errors.push(`Apify Dukungan: ${err.message}`);
    }
  }
}

async function main() {
  console.log(`=== Spektakel Hybrid Directory Ingestion (${TODAY}) | mode=${MODE}${DRY_RUN ? ' | DRY-RUN' : ''} ===`);
  if (!fs.existsSync(WATCHLIST_PATH)) {
    throw new Error(`Berkas watchlist tidak ditemukan: ${WATCHLIST_PATH}`);
  }
  const watchlist = JSON.parse(fs.readFileSync(WATCHLIST_PATH, 'utf-8'));
  const existingKegiatan = loadExistingIndex(KEGIATAN_DIR);
  const existingDukungan = loadExistingIndex(DUKUNGAN_DIR);

  const report = {
    kegiatanDrafts: [],
    dukunganDrafts: [],
    skippedRecaps: 0,
    skippedDuplicates: 0,
    skippedExpired: 0,
    posterVisionCalls: 0,
    errors: [],
  };

  if (MODE === 'all' || MODE === 'web' || MODE === 'dukungan') {
    await runWebDukunganPipeline(watchlist, existingDukungan, report);
  }
  if (MODE === 'all' || MODE === 'ig') {
    await runInstagramApifyPipeline(watchlist, existingKegiatan, existingDukungan, report, 'both');
  } else if (MODE === 'kegiatan') {
    await runInstagramApifyPipeline(watchlist, existingKegiatan, existingDukungan, report, 'kegiatan');
  } else if (MODE === 'dukungan') {
    await runInstagramApifyPipeline(watchlist, existingKegiatan, existingDukungan, report, 'dukungan');
  }

  console.log('\n==================== RINGKASAN KURASI (STATUS: DRAFT) ====================');
  console.log(`Draft Kegiatan Baru : ${report.kegiatanDrafts.length}`);
  console.log(`Draft Dukungan Baru : ${report.dukunganDrafts.length}`);
  console.log(`Dibuang (Recap/Non) : ${report.skippedRecaps}`);
  console.log(`Dilewati (Duplikat) : ${report.skippedDuplicates}`);
  console.log(`Dilewati (Lewat Tgl): ${report.skippedExpired}`);
  console.log(`Baca Poster (Vision): ${report.posterVisionCalls} kali`);
  if (report.kegiatanDrafts.length > 0) {
    console.log('\n-- Daftar Draft Kegiatan Baru --');
    report.kegiatanDrafts.forEach((k, i) => {
      console.log(`${i + 1}. ${k.title} | ${k.start_date}..${k.end_date} | ${k.categories.join(', ')} | ${k.city}, ${k.province} | ${k.source_url}`);
    });
  }
  if (report.dukunganDrafts.length > 0) {
    console.log('\n-- Daftar Draft Dukungan Baru --');
    report.dukunganDrafts.forEach((d, i) => {
      console.log(`${i + 1}. ${d.title} | Tenggat: ${d.is_rolling ? 'Rolling' : d.deadline_date} | ${d.support_type} · ${d.scope} | ${d.source_url}`);
    });
  }
  if (report.errors.length > 0) {
    console.log('\n-- Catatan Kendala --');
    report.errors.forEach((e) => console.log('  *', e));
  }
  console.log('==========================================================================');
}

main().catch((err) => {
  console.error('FATAL:', err.message);
  process.exit(1);
});
