# Spektakel.id — Panduan Pengelolaan (Tanpa Coding)

Website ini dibangun dengan **Astro + Tailwind CSS** dan konten berbasis berkas **Markdown & JSON** sehingga nyaris bebas biaya pemeliharaan server.

## 1. Menjalankan Website & Panel Redaksi Visual (CMS) di Komputer Anda
1. Jalankan perintah berikut di terminal:
   ```bash
   npm run cms
   ```
2. Buka website di browser: `http://localhost:4321`
3. Buka **Panel Redaksi Visual (Decap CMS)** di: `http://localhost:4321/admin/`
   Di sana Anda dapat:
   - Menulis artikel **Jurnal Budaya** atau **Gagasan** baru,
   - Mengunggah PDF **Publikasi** & menambah **Arsip**,
   - Memeriksa entri berstatus **`draft`** pada **Direktori Kegiatan** dan **Direktori Dukungan**, lalu mengubahnya menjadi **`published`** dengan satu klik.

## 2. Alur Kurasi Direktori Semi-Otomatis
- Untuk memasukkan kandidat kegiatan atau program dukungan dari sumber resmi (`scripts/sources.json`), jalankan:
  ```bash
  node scripts/ingest-directory.mjs --type kegiatan --input file-kandidat.json
  ```
- Setiap entri baru selalu masuk sebagai **`draft`** dan otomatis melewati validasi tanggal (`end_date >= start_date`) serta pencegahan duplikat `source_url`.
- Anda cukup meninjau hasilnya di `/admin/` lalu menerbitkannya, atau langsung lewat terminal:
  ```bash
  node scripts/ingest-directory.mjs --approve src/content/kegiatan/nama-file.json
  ```

## 3. Menyambungkan ke Domain Asli Saat Tayang (Deployment)
- Unggah folder ini ke repositori GitHub Anda, lalu hubungkan ke **Vercel** atau **Cloudflare Pages** (gratis/sangat hemat, build command: `npm run build`, output directory: `dist`).
- Sesuaikan baris `repo:` di `public/admin/config.yml` dengan nama repositori GitHub Anda agar `/admin/` juga bisa dipakai langsung secara online.
