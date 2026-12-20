#!/usr/bin/env python3
"""
Ekstraktor Metadata & Penataan Nama File PDF Otomatis untuk Spektakel.id
Membaca seluruh PDF dari:
  /Volumes/AnarkiBumi/02. SPEKTAKEL/SPTKL 2027/SPEKTAKEL WEB NEW/Material to upload/
    ├── Arsip/<subfolder>/*.pdf
    └── Publikasi/*.pdf

Menghasilkan:
  1. Salinan PDF dengan nama slug rapi di:
       <OUTPUT_CLEAN_DIR>/arsip/*.pdf
       <OUTPUT_CLEAN_DIR>/publikasi/*.pdf
     (Siap langsung di-upload drag-and-drop ke Cloudflare R2 / S3 bucket!)
  2. File JSON individual Astro Content Collections di:
       src/content/arsip/*.json
       src/content/publikasi/*.json
  3. File katalog master gabungan berformat ringkas di:
       <OUTPUT_CLEAN_DIR>/arsip-master.json
       <OUTPUT_CLEAN_DIR>/publikasi-master.json
"""

import hashlib
import json
import os
import re
import shutil
import unicodedata
from datetime import datetime
from pypdf import PdfReader

SOURCE_ROOT = "/Volumes/AnarkiBumi/02. SPEKTAKEL/SPTKL 2027/SPEKTAKEL WEB NEW/Material to upload"
PROJECT_ROOT = "/Users/anarkibumi/.gemini/antigravity/scratch/spektakel-web"
STAGING_ROOT = "/Volumes/AnarkiBumi/02. SPEKTAKEL/SPTKL 2027/SPEKTAKEL WEB NEW/Ready_For_R2_Upload"

# Default base URL for R2/CDN (dapat diubah satu baris di src/utils/format.ts atau env nanti)
DEFAULT_ARSIP_BASE_URL = "https://files.spektakel.id/arsip"
DEFAULT_PUBLIKASI_BASE_URL = "https://files.spektakel.id/publikasi"

SUBFOLDER_CATEGORY_MAP = {
    "01_Kebijakan_dan_Strategi_Kebudayaan_Indonesia": ("Kebijakan & Regulasi", "Indonesia", "ID", "Public Domain"),
    "02_Pokok_Pikiran_Kebudayaan_Daerah": ("PPKD Daerah", "Indonesia", "ID", "Public Domain"),
    "03_Kebijakan_Budaya_Global_dan_Kota_Kreatif": ("Kebijakan & Regulasi", "Internasional", "EN", "Open License"),
    "04_Tata_kelola_Organisasi_dan_Strategi": ("Tata Kelola", "Indonesia", "ID", "Open License"),
    "05_Manajemen_Seni_dan_Kerangka_Kerja": ("Tata Kelola", "Internasional", "EN", "Open License"),
    "06_Ekonomi_Kreatif_dan_IP": ("Riset Ekosistem", "Internasional", "EN", "Open License"),
    "07_Pengembangan_Audiens_dan_Riset_Pasar": ("Riset Ekosistem", "Internasional", "EN", "Open License"),
    "08_Kajian_Seni_Budaya": ("Sejarah & Tradisi", "Internasional", "EN", "Open License"),
    "09_Teknologi_dan_Kebudayaan": ("Teknologi & Budaya", "Internasional", "EN", "Open License"),
    "10_Tradisi_dan_Kebudayaan_Indonesia": ("Sejarah & Tradisi", "Indonesia", "ID", "Public Domain"),
}


def slugify(text):
    text = unicodedata.normalize("NFKD", str(text)).encode("ascii", "ignore").decode("ascii")
    text = text.lower()
    text = re.sub(r"\(1\)$", "", text)
    text = re.sub(r"[^a-z0-9]+", "-", text)
    text = re.sub(r"-{2,}", "-", text).strip("-")
    return text[:85].rstrip("-") or "dokumen"


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        while chunk := f.read(1024 * 1024):
            h.update(chunk)
    return h.hexdigest()


def clean_ws(s):
    return re.sub(r"\s+", " ", (s or "")).strip()


def clean_title_from_filename(fname):
    base = os.path.splitext(fname)[0]
    # Only strip numbered list prefix 01..05 followed by space (e.g. "02 UU No.11", "03 PP_NO_66")
    base = re.sub(r"^0[1-9]\s+", "", base)
    base = re.sub(r"[_+]+", " ", base)
    base = re.sub(r"\s*\(1\)$", "", base)
    base = re.sub(r"\.\.+$", "", base)
    base = re.sub(r"\s*-\s*", " - ", base) if " - " not in base and base.count("-") > 3 else base
    base = clean_ws(base)
    base = base.replace("Drirektori", "Direktori")
    return base


def detect_year(fname, meta, text_sample, mtime, prefer_meta_date=False):
    # Check PDF CreationDate first if prefer_meta_date (e.g., Publikasi Spektakel)
    cdate = str((meta or {}).get("/CreationDate") or "")
    m3 = re.search(r"D:(\d{4})", cdate)
    if prefer_meta_date and m3:
        yr = int(m3.group(1))
        if 2017 <= yr <= 2026:
            return yr
    # 1. Explicit 4-digit year in filename (<= 2026; for ranges like 2025-2029 take first valid)
    m = [int(y) for y in re.findall(r"\b(19[8-9]\d|20[0-2]\d)\b", fname) if int(y) <= 2026]
    if m:
        return m[0]
    # 2. Text sample (first 2 pages)
    if not prefer_meta_date:
        m2 = [int(x) for x in re.findall(r"\b(19[8-9]\d|20[0-2]\d)\b", text_sample[:1500]) if 1980 <= int(x) <= 2026]
        if m2:
            return m2[0]
    # 3. PDF CreationDate
    if m3:
        yr = int(m3.group(1))
        if 1990 <= yr <= 2026:
            return yr
    # 4. File mtime fallback
    yr_m = datetime.fromtimestamp(mtime).year
    return min(yr_m, 2026)


def detect_language(text_sample, default_lang):
    sample = (" " + text_sample[:1200].lower() + " ")
    id_words = sum(sample.count(w) for w in [" dan ", " yang ", " untuk ", " dengan ", " dalam ", " kebudayaan ", " daerah ", " tentang ", " pemerintah "])
    en_words = sum(sample.count(w) for w in [" the ", " and ", " for ", " with ", " culture ", " cultural ", " report ", " policy ", " of "])
    if id_words > en_words + 1:
        return "ID"
    if en_words > id_words + 1:
        return "EN"
    return default_lang


def extract_pdf_info(filepath):
    pages = None
    meta = {}
    text_parts = []
    try:
        reader = PdfReader(filepath, strict=False)
        pages = len(reader.pages)
        meta = dict(reader.metadata or {})
        for pg in reader.pages[:3]:
            try:
                t = pg.extract_text() or ""
                if t.strip():
                    text_parts.append(t)
            except Exception:
                pass
    except Exception:
        pass
    return pages, meta, clean_ws(" ".join(text_parts))


def is_uuid_or_gibberish(title):
    return bool(re.match(r"^[0-9a-f]{8}-[0-9a-f]{4}", title.lower())) or len(title) < 4


def infer_title(fname, meta, text_sample):
    fn_title = clean_title_from_filename(fname)
    meta_title = clean_ws(str((meta or {}).get("/Title") or ""))
    # Ignore unhelpful metadata titles
    bad_meta = (
        not meta_title
        or "microsoft word" in meta_title.lower()
        or "powerpoint" in meta_title.lower()
        or "untitled" in meta_title.lower()
        or meta_title.lower().endswith(".pdf")
        or meta_title.lower().endswith(".doc")
        or meta_title.lower().endswith(".docx")
        or len(meta_title) < 5
    )
    if is_uuid_or_gibberish(fn_title) and not bad_meta:
        # Clean leading FINAL or underscore
        t = re.sub(r"^FINAL\s*", "", meta_title).replace("_", " ")
        return clean_ws(t)
    # Clean some specific patterns
    if fn_title.upper().startswith("PPKD "):
        loc = fn_title[5:].strip().title()
        loc = re.sub(r"\bKab\b\.?", "Kabupaten", loc)
        loc = re.sub(r"\bKota\b\.?", "Kota", loc)
        return f"Pokok Pikiran Kebudayaan Daerah (PPKD) {loc}"
    return fn_title


def infer_publisher(subfolder, fname, meta, text_sample, default_region):
    low = (fname + " " + text_sample[:600]).lower()
    if subfolder == "02_Pokok_Pikiran_Kebudayaan_Daerah":
        loc = clean_title_from_filename(fname)[5:].strip().title()
        loc = re.sub(r"\bKab\b\.?", "Pemerintah Kabupaten", loc)
        if not loc.startswith("Pemerintah"):
            loc = "Pemerintah Daerah " + loc
        return loc.replace("(Draft) (Sk Menyusul)", "").strip()
    if "undang-undang" in low or "uu no" in low or "pp_no" in low or "pp no" in low:
        return "Pemerintah Republik Indonesia"
    if "permendikbud" in low or "kemendikbud" in low or "dikbud" in low:
        return "Kementerian Pendidikan dan Kebudayaan RI"
    if "kemenlu" in low:
        return "Kementerian Luar Negeri RI"
    if "unesco" in low:
        return "UNESCO"
    if "bfi" in low:
        return "British Film Institute (BFI)"
    if "wipo" in low:
        return "WIPO"
    if "netflix" in low:
        return "Netflix / Bekraf"
    if "jaff" in low or "cinepoint" in low:
        return "JAFF Market x Cinepoint"
    if "bpi" in low or "badan perfilman" in low:
        return "Badan Perfilman Indonesia (BPI)"
    if "spektakel" in low:
        return "Spektakel"
    if "wac " in low:
        return "WAC Lab / We Are Museums"
    author = clean_ws(str((meta or {}).get("/Author") or ""))
    if author and len(author) > 2 and "user" not in author.lower() and "admin" not in author.lower() and "hp" not in author.lower():
        return author[:80]
    return "Arsip Publik Indonesia" if default_region == "Indonesia" else "International Cultural Archive"


def infer_summary(title, text_sample, subfolder, category, lang):
    # Clean noise like wwww.spektakel.id, Merajut Budaya, page numbers
    txt = text_sample
    txt = re.sub(r"Merajut Budaya\s*w+\.spektakel\.id", "", txt, flags=re.I)
    txt = re.sub(r"\b\d+\s*\|\s*Page\b", "", txt, flags=re.I)
    txt = clean_ws(txt)

    if subfolder == "02_Pokok_Pikiran_Kebudayaan_Daerah":
        return f"Dokumen resmi {title} yang memuat pendataan objek pemajuan kebudayaan, identifikasi persoalan, serta rekomendasi strategi kebudayaan daerah."

    # Pick a clean informative snippet from extracted text if readable
    if len(txt) > 90:
        # Skip leading title repeat
        snippet = txt[:320]
        # Ensure it's mostly normal text, not garbled OCR symbols
        alpha_ratio = sum(c.isalpha() or c.isspace() for c in snippet) / max(1, len(snippet))
        if alpha_ratio > 0.72:
            cut = snippet[:220]
            if "." in cut[80:]:
                cut = cut[: cut.rfind(".") + 1]
            elif " " in cut:
                cut = cut[: cut.rfind(" ")] + "..."
            return cut

    if lang == "ID":
        return f"Dokumen rujukan {category.lower()} mengenai {title} untuk kajian tata kelola dan ekosistem seni budaya."
    return f"Reference document ({category.lower()}): {title} for arts, culture, and ecosystem governance research."


def main():
    os.makedirs(os.path.join(STAGING_ROOT, "arsip"), exist_ok=True)
    os.makedirs(os.path.join(STAGING_ROOT, "publikasi"), exist_ok=True)

    arsip_dir = os.path.join(PROJECT_ROOT, "src", "content", "arsip")
    pub_dir = os.path.join(PROJECT_ROOT, "src", "content", "publikasi")

    # Clear previous sample JSONs in arsip and publikasi so catalog is 100% aligned with user's material
    for d in (arsip_dir, pub_dir, os.path.join(STAGING_ROOT, "arsip"), os.path.join(STAGING_ROOT, "publikasi")):
        for f in os.listdir(d):
            if f.endswith((".json", ".pdf")):
                os.remove(os.path.join(d, f))

    seen_hashes = {}
    duplicates = []
    arsip_master = []
    used_arsip_slugs = set()

    # 1. Process Arsip (10 subfolders)
    arsip_src = os.path.join(SOURCE_ROOT, "Arsip")
    idx_counter = 1
    for subfolder in sorted(os.listdir(arsip_src)):
        subpath = os.path.join(arsip_src, subfolder)
        if not os.path.isdir(subpath):
            continue
        cat, def_region, def_lang, def_license = SUBFOLDER_CATEGORY_MAP.get(
            subfolder, ("Riset Ekosistem", "Indonesia", "ID", "Open License")
        )
        # Sort so descriptive filenames come before UUID-prefixed duplicates
        sorted_files = sorted(
            [f for f in os.listdir(subpath) if not f.startswith(".") and f.lower().endswith(".pdf")],
            key=lambda fn: (1 if re.match(r"^[0-9a-f]{8}-[0-9a-f]{4}", fn.lower()) else 0, fn),
        )
        for fname in sorted_files:
            fpath = os.path.join(subpath, fname)
            fhash = sha256_file(fpath)
            if fhash in seen_hashes:
                duplicates.append((subfolder + "/" + fname, seen_hashes[fhash]))
                continue
            seen_hashes[fhash] = subfolder + "/" + fname

            size_mb = round(os.path.getsize(fpath) / (1024 * 1024), 2)
            mtime = os.path.getmtime(fpath)
            pages, meta, text_sample = extract_pdf_info(fpath)

            title = infer_title(fname, meta, text_sample)
            base_slug = slugify(title)
            slug = base_slug
            n = 2
            while slug in used_arsip_slugs:
                slug = f"{base_slug}-{n}"
                n += 1
            used_arsip_slugs.add(slug)

            lang = detect_language(text_sample, def_lang)
            region = "Indonesia" if lang == "ID" or def_region == "Indonesia" else "Internasional"
            year = detect_year(fname, meta, text_sample, mtime, prefer_meta_date=True)
            publisher = infer_publisher(subfolder, fname, meta, text_sample, region)
            summary = infer_summary(title, text_sample, subfolder, cat, lang)

            clean_pdf_name = f"{slug}.pdf"
            shutil.copy2(fpath, os.path.join(STAGING_ROOT, "arsip", clean_pdf_name))

            tags = [cat]
            if subfolder == "02_Pokok_Pikiran_Kebudayaan_Daerah":
                tags = ["PPKD", "Pemajuan Kebudayaan", "Data Daerah"]
            elif "film" in title.lower() or "sinema" in title.lower() or "perfilman" in title.lower():
                tags.append("Perfilman")
            elif "festival" in title.lower():
                tags.append("Festival")
            elif "wayang" in title.lower() or "keris" in title.lower():
                tags.append("Warisan Tradisi")

            file_url = f"{DEFAULT_ARSIP_BASE_URL}/{clean_pdf_name}"

            doc_json = {
                "id": f"arsip-{idx_counter:03d}",
                "title": title,
                "publisher": publisher,
                "year": year,
                "region": region,
                "language": lang,
                "category": cat,
                "tags": tags,
                "license_type": def_license,
                "action_type": "download_pdf",
                "file_or_url": file_url,
                "file_size_mb": size_mb,
                "page_count": pages,
                "summary": summary,
                "status": "published",
            }
            with open(os.path.join(arsip_dir, f"{slug}.json"), "w", encoding="utf-8") as f:
                json.dump(doc_json, f, indent=2, ensure_ascii=False)
                f.write("\n")

            arsip_master.append({"slug": slug, **doc_json, "local_clean_pdf": clean_pdf_name})
            idx_counter += 1

    # 2. Process Publikasi (7 PDFs)
    pub_src = os.path.join(SOURCE_ROOT, "Publikasi")
    pub_master = []
    used_pub_slugs = set()
    cover_pool = [
        "/images/design-2025/photo-4.jpg",
        "/images/design-2025/photo-5.jpg",
        "/images/design-2025/photo-2.jpg",
        "/images/design-2025/photo-6.jpg",
        "/images/design-2025/photo-8.jpg",
        "/images/design-2025/photo-11.jpg",
        "/images/design-2025/photo-14.jpg",
    ]
    for p_idx, fname in enumerate(sorted(os.listdir(pub_src))):
        if fname.startswith(".") or not fname.lower().endswith(".pdf"):
            continue
        fpath = os.path.join(pub_src, fname)
        size_mb = round(os.path.getsize(fpath) / (1024 * 1024), 2)
        mtime = os.path.getmtime(fpath)
        pages, meta, text_sample = extract_pdf_info(fpath)

        title = infer_title(fname, meta, text_sample)
        slug = slugify(title)
        if slug in used_pub_slugs:
            slug = f"{slug}-{p_idx+1}"
        used_pub_slugs.add(slug)

        year = detect_year(fname, meta, text_sample, mtime, prefer_meta_date=True)
        clean_pdf_name = f"{slug}.pdf"
        shutil.copy2(fpath, os.path.join(STAGING_ROOT, "publikasi", clean_pdf_name))

        low = title.lower()
        if "zine" in low or "tukak lambung" in low:
            pcat = "E-Zine"
        elif "direktori" in low:
            pcat = "Kerangka Kerja"
        elif "sejarah" in low or "kulturvisual" in low or "pengobatan" in low:
            pcat = "Riset Tematik"
        else:
            pcat = "Studi Tata Kelola"

        synopsis = infer_summary(title, text_sample, "Publikasi", pcat, "ID")
        pub_json = {
            "title": title,
            "published_year": year,
            "published_at": f"{year}-09-01",
            "category": pcat,
            "authors": ["Tim Riset Spektakel"],
            "synopsis": synopsis,
            "cover_image": cover_pool[p_idx % len(cover_pool)],
            "pdf_url": f"{DEFAULT_PUBLIKASI_BASE_URL}/{clean_pdf_name}",
            "file_size": f"{size_mb:.2f} MB",
            "page_count": pages or 24,
            "featured": p_idx < 3,
            "status": "published",
        }
        with open(os.path.join(pub_dir, f"{slug}.json"), "w", encoding="utf-8") as f:
            json.dump(pub_json, f, indent=2, ensure_ascii=False)
            f.write("\n")
        pub_master.append({"slug": slug, **pub_json, "local_clean_pdf": clean_pdf_name})

    with open(os.path.join(STAGING_ROOT, "arsip-master.json"), "w", encoding="utf-8") as f:
        json.dump(arsip_master, f, indent=2, ensure_ascii=False)
    with open(os.path.join(STAGING_ROOT, "publikasi-master.json"), "w", encoding="utf-8") as f:
        json.dump(pub_master, f, indent=2, ensure_ascii=False)

    print(f"Arsip diproses: {len(arsip_master)} dokumen unik")
    print(f"Duplikat persis dilewati: {len(duplicates)} -> {duplicates}")
    print(f"Publikasi diproses: {len(pub_master)} dokumen")
    print(f"Staging folder R2 siap di: {STAGING_ROOT}")


if __name__ == "__main__":
    main()
