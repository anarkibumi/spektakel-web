#!/usr/bin/env python3
"""
Skrip Migrasi Penuh Satu Kali dari api.spektakel.id ke proyek Astro Spektakel.
- Sorotan, Ini Indonesia!, Eksplorasi -> src/content/jurnal/
- Opini -> src/content/gagasan/
- Direktori Kegiatan (2024+) -> src/content/kegiatan/ (divalidasi tanggal & source_url)
- Mengabaikan total: Plesir, Video, Folklor, dan artikel bertema Futuloka/Web3/NFT.
"""
import concurrent.futures
import html as html_lib
import json
import os
import re
import subprocess

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
JURNAL_RUBRIKS = ["sorotan", "ini-indonesia", "eksplorasi"]
PROVINCE_MAP = {
    "11": "Aceh",
    "12": "Sumatera Utara",
    "13": "Sumatera Barat",
    "14": "Riau",
    "15": "Jambi",
    "16": "Sumatera Selatan",
    "17": "Bengkulu",
    "18": "Lampung",
    "19": "Kepulauan Bangka Belitung",
    "21": "Kepulauan Riau",
    "31": "DKI Jakarta",
    "32": "Jawa Barat",
    "33": "Jawa Tengah",
    "34": "DI Yogyakarta",
    "35": "Jawa Timur",
    "36": "Banten",
    "51": "Bali",
    "52": "Nusa Tenggara Barat",
    "53": "Nusa Tenggara Timur",
    "61": "Kalimantan Barat",
    "62": "Kalimantan Tengah",
    "63": "Kalimantan Selatan",
    "64": "Kalimantan Timur",
    "65": "Kalimantan Utara",
    "71": "Sulawesi Utara",
    "72": "Sulawesi Tengah",
    "73": "Sulawesi Selatan",
    "74": "Sulawesi Tenggara",
    "75": "Gorontalo",
    "76": "Sulawesi Barat",
    "81": "Maluku",
    "82": "Maluku Utara",
    "91": "Papua Barat",
    "94": "Papua",
}
WEB3_KEYWORDS = ("futuloka", "web3", "nft", "blockchain")


def fetch_text(url):
    return subprocess.check_output(
        ["curl", "-sSL", "--max-time", "25", url],
        stderr=subprocess.DEVNULL,
    ).decode("utf-8", errors="replace")


def fetch_json(url):
    return json.loads(fetch_text(url))


def strip_html_to_markdown(s):
    if not s:
        return ""
    s = re.sub(r"<h2[^>]*>(.*?)</h2>", r"\n\n## \1\n\n", s, flags=re.I | re.S)
    s = re.sub(r"<h3[^>]*>(.*?)</h3>", r"\n\n### \1\n\n", s, flags=re.I | re.S)
    s = re.sub(r"<blockquote[^>]*>(.*?)</blockquote>", lambda m: "\n\n> " + re.sub(r"<[^>]+>", "", m.group(1)).strip() + "\n\n", s, flags=re.I | re.S)
    s = re.sub(r"</p\s*>", "\n\n", s, flags=re.I)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = html_lib.unescape(s)
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def clean_plain(s):
    if not s:
        return ""
    s = re.sub(r"<[^>]+>", " ", s)
    s = html_lib.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def is_web3_artifact(title, slug, tags):
    hay = f"{title} {slug} {' '.join(tags)}".lower()
    return any(k in hay for k in WEB3_KEYWORDS)


def process_article(item):
    rubrik = item["_rubrik"]
    slug = item.get("slug")
    if not slug:
        return ("skip", slug, "no slug")

    target_col = "gagasan" if rubrik == "opini" else "jurnal"
    out_dir = os.path.join(ROOT, "src", "content", target_col)
    os.makedirs(out_dir, exist_ok=True)
    out_path = os.path.join(out_dir, f"{slug}.md")
    if os.path.exists(out_path):
        return ("exists", target_col, slug)

    try:
        page_html = fetch_text(f"https://www.spektakel.id/{rubrik}/{slug}")
        m = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', page_html, re.S)
        if not m:
            return ("err", slug, "no __NEXT_DATA__")
        detail = json.loads(m.group(1)).get("props", {}).get("pageProps", {}).get("data") or {}
        if not detail:
            return ("err", slug, "empty data")

        title = clean_plain(detail.get("title") or slug)
        tags = [clean_plain(t.get("title")) for t in (detail.get("tags") or []) if t.get("title")]
        subcat = clean_plain((detail.get("subcategory") or {}).get("title"))
        if subcat and subcat not in tags:
            tags.insert(0, subcat)
        tags = [t for t in tags if t]

        if is_web3_artifact(title, slug, tags):
            return ("filtered_web3", target_col, slug)

        body = strip_html_to_markdown(detail.get("content", ""))
        lead = clean_plain(detail.get("lead", "")) or (body[:200] + "..." if len(body) > 200 else body)
        if not lead:
            lead = title

        created = (detail.get("created_at") or "2020-01-01")[:10]
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", created):
            created = "2020-01-01"

        authors = [clean_plain(a.get("name")) for a in (detail.get("authors") or []) if a.get("name")] or ["Redaksi"]
        photographers = [clean_plain(p.get("name")) for p in (detail.get("photographers") or []) if p.get("name")]
        img_name = detail.get("image")
        cover_url = f"https://data.spektakel.id/images/{img_name}" if img_name else "/images/design-2025/photo-6.jpg"
        words = max(1, len(body.split()))
        read_min = max(1, round(words / 200))

        fm = {
            "title": title,
            "published_at": created,
            "authors": authors,
            "lead": lead,
            "cover_image": cover_url,
            "tags": tags,
            "reading_time": read_min,
            "featured": False,
            "status": "published",
        }
        if target_col == "jurnal":
            fm["rubrik"] = rubrik
            fm["photographers"] = photographers
        else:
            fm["references"] = []

        lines = ["---"]
        for k, v in fm.items():
            lines.append(f"{k}: {json.dumps(v, ensure_ascii=False)}")
        lines.append("---\n")
        lines.append((body or lead) + "\n")

        with open(out_path, "w", encoding="utf-8") as f:
            f.write("\n".join(lines))
        return ("ok", target_col, slug)
    except Exception as e:
        return ("err", slug, str(e))


def migrate_all_articles():
    queue = []
    for rubrik in JURNAL_RUBRIKS + ["opini"]:
        page = 1
        while True:
            d = fetch_json(f"https://api.spektakel.id/api/rubrik/{rubrik}?per_page=12&page={page}")
            items = d.get("data", [])
            if not items:
                break
            for it in items:
                it["_rubrik"] = rubrik
                queue.append(it)
            if page >= d.get("last_page", 1):
                break
            page += 1

    print(f"Total article candidates collected: {len(queue)}")
    stats = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for res in ex.map(process_article, queue):
            stats[res[0]] = stats.get(res[0], 0) + 1
            if res[0] == "err":
                print("  ERR:", res[1], res[2])
    print("Article migration stats:", stats)


def normalize_kegiatan_category(raw_cat, title):
    hay = f"{raw_cat or ''} {title}".lower()
    if "pameran" in hay or "photo" in hay or "biennale" in hay or "art" in hay:
        return "Pameran"
    if "ritual" in hay or "tradisi" in hay or "adat" in hay or "sedekah" in hay or "grebeg" in hay or "nyadran" in hay:
        return "Ritual & Tradisi"
    if "workshop" in hay or "lokakarya" in hay or "pelatihan" in hay:
        return "Lokakarya"
    if "diskusi" in hay or "seminar" in hay or "forum" in hay or "konferensi" in hay:
        return "Diskusi & Forum"
    if "pertunjukan" in hay or "teater" in hay or "tari" in hay or "konser" in hay or "musik" in hay or "wayang" in hay:
        return "Pertunjukan"
    return "Festival"


def process_event(ev):
    slug = ev.get("slug")
    if not slug:
        return ("skip", None)
    out_dir = os.path.join(ROOT, "src", "content", "kegiatan")
    out_path = os.path.join(out_dir, f"{slug}.json")
    if os.path.exists(out_path):
        return ("exists", slug)

    try:
        page_html = fetch_text(f"https://www.spektakel.id/direktori-kegiatan/{slug}")
        m = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', page_html, re.S)
        if not m:
            return ("err", slug)
        detail = json.loads(m.group(1)).get("props", {}).get("pageProps", {}).get("data") or {}
        if not detail:
            return ("err", slug)

        start_d = (detail.get("event_start_date") or "")[:10]
        end_d = (detail.get("event_finish_date") or start_d)[:10]
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", start_d):
            return ("skip_bad_date", slug)
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", end_d) or end_d < start_d:
            end_d = start_d

        # Only migrate recent/relevant events (2024 onwards) to keep directory lean
        if start_d < "2024-01-01":
            return ("skip_old", slug)

        title = clean_plain(detail.get("event_title") or slug)
        desc = clean_plain(detail.get("event_description") or "") or title
        city = clean_plain(detail.get("event_city") or "Indonesia").title()
        prov_code = str(detail.get("event_province") or "")
        province = PROVINCE_MAP.get(prov_code, city if prov_code == "" else f"Indonesia")
        venue = clean_plain(detail.get("event_location") or "")
        eo = clean_plain(((detail.get("organizer") or {}).get("eo_name")) or "Penyelenggara Terkait")
        if eo in ("-", ""):
            eo = "Penyelenggara Terkait"

        st_time = (detail.get("event_start_time") or "")[:5]
        fn_time = (detail.get("event_finish_time") or "")[:5]
        time_disp = f"{st_time} – {fn_time} WIB" if st_time and fn_time else (f"{st_time} WIB" if st_time else "")

        raw_ticket = (detail.get("event_type") or "").lower()
        ticket = "Berbayar" if "bayar" in raw_ticket or "paid" in raw_ticket else ("Pendaftaran" if "daftar" in raw_ticket else "Gratis")

        src_url = detail.get("event_link") or f"https://www.spektakel.id/direktori-kegiatan/{slug}"
        if not str(src_url).startswith(("http://", "https://")):
            src_url = f"https://www.spektakel.id/direktori-kegiatan/{slug}"

        img_name = detail.get("event_image")
        cover_url = f"https://data.spektakel.id/images/event_directory/{img_name}" if img_name else "/images/design-2025/photo-6.jpg"

        obj = {
            "title": title,
            "status": "published",
            "category": normalize_kegiatan_category(detail.get("event_category"), title),
            "start_date": start_d,
            "end_date": end_d,
            "time_display": time_disp,
            "city": city,
            "province": province,
            "venue": venue,
            "organizer": eo,
            "ticket_type": ticket,
            "description": desc,
            "cover_image": cover_url,
            "source_url": src_url,
            "last_verified_at": "2026-12-19",
        }
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(obj, f, indent=2, ensure_ascii=False)
            f.write("\n")
        return ("ok", slug)
    except Exception as e:
        return ("err", f"{slug}: {e}")


def migrate_recent_directory(max_pages=6):
    # Fetch top 6 pages (~72 latest events) from 2024-2026
    queue = []
    for p in range(1, max_pages + 1):
        d = fetch_json(f"https://api.spektakel.id/api/directory?page={p}")
        items = d.get("data", [])
        if not items:
            break
        queue.extend(items)
    print(f"Directory candidates (pages 1..{max_pages}): {len(queue)}")
    stats = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for res in ex.map(process_event, queue):
            stats[res[0]] = stats.get(res[0], 0) + 1
    print("Directory migration stats:", stats)


if __name__ == "__main__":
    migrate_all_articles()
    migrate_recent_directory(max_pages=8)
