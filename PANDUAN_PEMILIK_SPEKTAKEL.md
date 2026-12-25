# Panduan Pemilik Website Spektakel (`www.spektakel.id`)

Dokumen ringkas ini disusun khusus untuk pengelolaan non-teknis sehari-hari, cadangan keamanan (*safety net*), serta rujukan jika suatu saat Anda ingin menyerahkan pemeliharaan website kepada tim atau programmer profesional.

---

## 1. Alamat Penting Website

- **Website Publik (ID):** https://www.spektakel.id
- **Website Publik (EN):** https://www.spektakel.id/en
- **Dashboard Pengelolaan (Spektakel Studio):** https://www.spektakel.id/studio
- **Cek Kesehatan Server:** https://www.spektakel.id/healthz *(normalnya tampil `"mode": "production"`)*
- **Peta Situs untuk Google:** https://www.spektakel.id/sitemap.xml

---

## 2. Peta 6 Akun Kunci yang Menggerakkan Website

Simpan informasi akses (email login & kata sandi) ke-6 layanan ini di tempat pribadi yang aman *(jangan disimpan di dalam folder kode atau folder berbagi Google Drive)*:

| No | Layanan | Fungsi Utama | Catatan Pengelolaan |
|---|---|---|---|
| 1 | **GitHub** (`anarkibumi/spektakel-web`) | Brankas utama seluruh kode, teks artikel, foto, dan riwayat perubahan. | Setiap kali ada perubahan disimpan, Railway otomatis membangun ulang website. |
| 2 | **Railway** (proyek `spektakel-web-new`) | Mesin server yang menayangkan `www.spektakel.id` dan `/studio` 24 jam. | Tempat menyimpan kata sandi Studio & API Key di menu **Variables**. |
| 3 | **DomaiNesia** (`spektakel.id`) | Pemilik nama domain & pengatur jalur DNS (**cPanel → Zone Editor**). | **Jangan pernah ubah/hapus baris `MX`** (penjaga email `kontak@spektakel.id` & `dimas@spektakel.id`). |
| 4 | **Google Drive** (`kontak@spektakel.id`) | Gudang penyimpanan 226 PDF Arsip, 8 PDF Publikasi, & Master Backup ini. | Jangan hapus file PDF yang sudah dibagikan publik karena tautan unduhnya dipakai website. |
| 5 | **Google AI Studio (Gemini)** | Otak AI Redaktur untuk merapikan draf Direktori Kegiatan & Dukungan. | Kuncinya (`GEMINI_API_KEY`) tersimpan di Railway Variables. |
| 6 | **Apify** | Mesin pengambil unggahan Instagram untuk Watchlist Direktori Kegiatan. | Kuncinya (`APIFY_TOKEN`) tersimpan di Railway Variables. |

---

## 3. Cara Mengelola Konten Sehari-hari (Tanpa Coding)

1. Buka **https://www.spektakel.id/studio** dari laptop atau HP, lalu masuk menggunakan username & password Studio Anda.
2. Dari bilah kiri Studio, Anda bisa langsung:
   - Menambah/mengedit **Jurnal Budaya**, **Gagasan**, **Publikasi**, **Arsip**, **Rekam Jejak**, **Tim Ahli**, dan **Kontributor**.
   - Mengunggah foto artikel (otomatis dikompres ringan oleh Studio).
   - Membuka menu **Watchlist IG & Web** → klik **`⚡ Tarik Web Dukungan`** atau **`⚡ Tarik IG Watchlist`** → semua hasil masuk aman sebagai **Draft** (tidak langsung tayang), lalu Anda kurasi dan klik **Publikasikan**.
3. Setiap kali klik **Simpan / Publikasikan**, tunggu **±1–2 menit** agar Railway selesai memperbarui `www.spektakel.id`.

---

## 4. Protokol Anti-Rusak & Serah Terima ke Programmer

- **Jika bekerja lagi dengan AI / Programmer di laptop:** Selalu minta mereka menarik versi terbaru dari GitHub (`git pull`) terlebih dahulu agar perubahan yang pernah Anda lakukan lewat `/studio` tidak tertimpa.
- **Jika suatu saat ingin menyerahkan proyek ke programmer profesional:**
  1. Berikan file **`HANDOVER_DEVELOPER.md`** beserta salinan paket master di folder backup ini (atau undang akun GitHub mereka sebagai kolaborator di `anarkibumi/spektakel-web`).
  2. Jangan berikan password utama akun pemilik secara sembarangan — buat akses kolaborator terpisah di GitHub/Railway bila perlu, dan ganti `STUDIO_PASSWORD` / `GITHUB_TOKEN` setelah pekerjaan selesai.
- **Rencana Darurat (*Rollback*):**
  - Jika suatu saat ada perubahan kode yang keliru, seluruh riwayat versi tersimpan di GitHub (termasuk titik rilis resmi **`v1.0.0`**) dan bisa dikembalikan dalam hitungan menit.
  - Proyek Railway lama (`happy-contentment` / `c9f1zbew.up.railway.app`) dapat dibiarkan non-domain sebagai cadangan selama 7 hari pertama, lalu dimatikan agar tidak memakan biaya kuota Railway.
