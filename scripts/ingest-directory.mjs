#!/usr/bin/env node
/**
 * Semi-Automated Directory Ingestion & Validation Pipeline (Human-in-the-Loop)
 *
 * Cara kerja ramping untuk solo-principal:
 * 1. Menerima file input JSON hasil ekstraksi/RSS/AI dari sumber terkurasi di scripts/sources.json.
 * 2. Memvalidasi tanggal (end_date >= start_date), wajib ada source_url, dan mencegah duplikat.
 * 3. Menulis file baru ke src/content/kegiatan/ atau src/content/dukungan/ dengan status: "draft".
 * 4. Pengelola cukup memeriksa file draft lalu mengubah "status": "published" agar tayang saat build.
 *
 * Penggunaan:
 *   node scripts/ingest-directory.mjs --type kegiatan --input scripts/sample-inbox.json
 *   node scripts/ingest-directory.mjs --approve src/content/kegiatan/contoh-draft.json
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

function isValidIsoDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
}

function loadExistingSourceUrls(dirPath) {
  const urls = new Set();
  if (!fs.existsSync(dirPath)) return urls;
  for (const file of fs.readdirSync(dirPath)) {
    if (!file.endsWith('.json')) continue;
    try {
      const data = JSON.parse(fs.readFileSync(path.join(dirPath, file), 'utf-8'));
      if (data.source_url) urls.add(data.source_url.trim());
    } catch {
      // ignore malformed
    }
  }
  return urls;
}

function validateAndNormalizeKegiatan(item) {
  if (!item.title || !item.source_url) {
    throw new Error('Wajib memiliki title dan source_url');
  }
  if (!isValidIsoDate(item.start_date)) {
    throw new Error(`start_date tidak valid: ${item.start_date}`);
  }
  const endDate = item.end_date || item.start_date;
  if (!isValidIsoDate(endDate) || endDate < item.start_date) {
    throw new Error(`end_date (${endDate}) harus >= start_date (${item.start_date})`);
  }
  return {
    title: item.title.trim(),
    status: 'draft', // Selalu masuk sebagai draft untuk human-in-the-loop review
    category: item.category || 'Festival',
    start_date: item.start_date,
    end_date: endDate,
    time_display: item.time_display || '',
    city: item.city || 'Indonesia',
    province: item.province || 'Nasional',
    venue: item.venue || '',
    organizer: item.organizer || 'Penyelenggara Terkait',
    ticket_type: item.ticket_type || 'Gratis',
    description: item.description || '',
    cover_image: item.cover_image || '/images/design-2025/photo-6.jpg',
    source_url: item.source_url.trim(),
    last_verified_at: new Date().toISOString().slice(0, 10),
  };
}

function validateAndNormalizeDukungan(item) {
  if (!item.title || !item.source_url) {
    throw new Error('Wajib memiliki title dan source_url');
  }
  const isRolling = Boolean(item.is_rolling);
  const deadline = isRolling ? null : item.deadline_date;
  if (!isRolling && !isValidIsoDate(deadline)) {
    throw new Error(`deadline_date tidak valid untuk program non-rolling: ${deadline}`);
  }
  return {
    title: item.title.trim(),
    status: 'draft', // Selalu masuk sebagai draft untuk human-in-the-loop review
    support_type: item.support_type || 'Hibah',
    scope: item.scope || 'Nasional',
    provider: item.provider || 'Lembaga Penyelenggara',
    deadline_date: deadline,
    is_rolling: isRolling,
    summary: item.summary || '',
    eligibility_notes: item.eligibility_notes || '',
    source_url: item.source_url.trim(),
    last_verified_at: new Date().toISOString().slice(0, 10),
  };
}

const args = process.argv.slice(2);
const approveIdx = args.indexOf('--approve');

if (approveIdx !== -1 && args[approveIdx + 1]) {
  const target = path.resolve(ROOT, args[approveIdx + 1]);
  const data = JSON.parse(fs.readFileSync(target, 'utf-8'));
  data.status = 'published';
  data.last_verified_at = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(target, JSON.stringify(data, null, 2) + '\n', 'utf-8');
  console.log(`Approved & published: ${path.relative(ROOT, target)}`);
  process.exit(0);
}

const typeIdx = args.indexOf('--type');
const inputIdx = args.indexOf('--input');
if (typeIdx === -1 || inputIdx === -1) {
  console.log('Usage:');
  console.log('  node scripts/ingest-directory.mjs --type <kegiatan|dukungan> --input <path.json>');
  console.log('  node scripts/ingest-directory.mjs --approve <path-to-draft.json>');
  process.exit(0);
}

const kind = args[typeIdx + 1];
const inputPath = path.resolve(ROOT, args[inputIdx + 1]);
if (!['kegiatan', 'dukungan'].includes(kind)) {
  console.error('Type harus "kegiatan" atau "dukungan"');
  process.exit(1);
}

const targetDir = path.join(ROOT, 'src', 'content', kind);
const existingUrls = loadExistingSourceUrls(targetDir);
const rawItems = JSON.parse(fs.readFileSync(inputPath, 'utf-8'));
const items = Array.isArray(rawItems) ? rawItems : [rawItems];

let created = 0;
let skipped = 0;

for (const item of items) {
  try {
    if (item.source_url && existingUrls.has(item.source_url.trim())) {
      console.log(`SKIP (duplikat source_url): ${item.title}`);
      skipped += 1;
      continue;
    }
    const normalized =
      kind === 'kegiatan'
        ? validateAndNormalizeKegiatan(item)
        : validateAndNormalizeDukungan(item);
    const slug = slugify(normalized.title);
    const outFile = path.join(targetDir, `${slug}.json`);
    if (fs.existsSync(outFile)) {
      console.log(`SKIP (file sudah ada): ${slug}.json`);
      skipped += 1;
      continue;
    }
    fs.writeFileSync(outFile, JSON.stringify(normalized, null, 2) + '\n', 'utf-8');
    existingUrls.add(normalized.source_url);
    console.log(`DRAFT dibuat: src/content/${kind}/${slug}.json`);
    created += 1;
  } catch (err) {
    console.error(`GAGAL validasi [${item.title || 'tanpa judul'}]:`, err.message);
  }
}

console.log(`Selesai. Draft baru: ${created}, Dilewati: ${skipped}.`);
