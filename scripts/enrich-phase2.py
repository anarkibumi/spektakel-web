#!/usr/bin/env python3
"""
Fase 2 Enrichment Script:
1. Removes 3 verified duplicate Fase-3 sample stubs.
2. Fetches full __NEXT_DATA__ from www.spektakel.id for all migrated articles (sorotan, ini-indonesia, eksplorasi, opini).
3. Preserves inline <img> + captions from old articles, downloads them locally to public/images/migrated/inline/.
4. Backfills photographers (photo credits) on BOTH Jurnal Budaya and Gagasan.
5. Extracts all contributor profiles (authors, photographers, editors), downloads avatars to public/images/migrated/contributors/,
   and writes src/data/kontributor.json.
6. Preserves any user-edited articles that contain /images/uploads/ (e.g., sekaratnya-ruang-solidaritas-budaya.md).
"""
import concurrent.futures
import hashlib
import html as html_lib
import json
import os
import re
import subprocess
import urllib.parse
from pathlib import Path

ROOT = Path("/Volumes/AnarkiBumi/02. SPEKTAKEL/SPTKL 2027/SPEKTAKEL WEB NEW/Documents/GitHub/spektakel-web")
PUB = ROOT / "public"
INLINE_DIR = PUB / "images/migrated/inline"
COVER_DIR = PUB / "images/migrated/articles"
AVATAR_DIR = PUB / "images/migrated/contributors"
for d in (INLINE_DIR, COVER_DIR, AVATAR_DIR):
    d.mkdir(parents=True, exist_ok=True)

WEB3_KEYWORDS = ("futuloka", "web3", "nft", "blockchain")
DUPLICATE_STUBS = [
    ROOT / "src/content/jurnal/heru-hikayat-dan-platform-indonesiana.md",
    ROOT / "src/content/jurnal/koripan-desa-yang-dibangun-nyala-api.md",
    ROOT / "src/content/gagasan/tanam-akar-di-atas-panggung.md",
]


def curl_text(url: str) -> str:
    return subprocess.check_output(
        ["curl", "-sSL", "--max-time", "25", url],
        stderr=subprocess.DEVNULL,
    ).decode("utf-8", errors="replace")


def download_image(url: str, dest: Path) -> bool:
    if dest.exists() and dest.stat().st_size > 1000:
        return True
    if url.startswith("//"):
        url = "https:" + url
    # Encode spaces or special chars in path cleanly
    parts = urllib.parse.urlsplit(url)
    safe_path = urllib.parse.quote(urllib.parse.unquote(parts.path), safe="/:@!$&'()*+,;=-._~")
    clean_url = urllib.parse.urlunsplit((parts.scheme, parts.netloc, safe_path, parts.query, ""))
    tmp = dest.with_suffix(dest.suffix + ".tmp")
    proc = subprocess.run(
        ["curl", "-sSL", "--max-time", "25", "-w", "%{http_code}", "-o", str(tmp), clean_url],
        capture_output=True,
        text=True,
    )
    code = proc.stdout.strip()
    if proc.returncode == 0 and code == "200" and tmp.exists() and tmp.stat().st_size > 800:
        # Verify it's not an HTML error page
        head = tmp.read_bytes()[:64].lower()
        if b"<html" not in head and b"<!doctype" not in head:
            tmp.replace(dest)
            return True
    if tmp.exists():
        tmp.unlink()
    return False


def safe_img_filename(url: str) -> str:
    if url.startswith("//"):
        url = "https:" + url
    p = urllib.parse.urlsplit(url).path
    base = os.path.basename(urllib.parse.unquote(p)) or "image.jpg"
    stem, ext = os.path.splitext(base)
    ext = ext.lower() if ext.lower() in {".jpg", ".jpeg", ".png", ".webp", ".gif"} else ".jpg"
    clean_stem = re.sub(r"[^a-z0-9_-]+", "-", stem.lower()).strip("-")[:60] or "img"
    h = hashlib.md5(url.encode("utf-8")).hexdigest()[:6]
    return f"{clean_stem}-{h}{ext}"


def clean_plain(s: str) -> str:
    if not s:
        return ""
    s = re.sub(r"<[^>]+>", " ", s)
    s = html_lib.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def slugify(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def html_to_markdown_with_images(raw_html: str, stats: dict) -> str:
    if not raw_html:
        return ""

    placeholders = {}
    counter = [0]

    def make_figure(src: str, alt: str, caption: str = "") -> str:
        src = html_lib.unescape(src).strip()
        if not src or src.startswith("data:"):
            return ""
        fname = safe_img_filename(src)
        dest = INLINE_DIR / fname
        ok = download_image(src, dest)
        if not ok:
            stats["failed_inline_imgs"].append(src)
            return ""
        stats["inline_imgs_ok"] += 1
        local_src = f"/images/migrated/inline/{fname}"
        alt_c = html_lib.escape(clean_plain(alt) or "Dokumentasi Spektakel", quote=True)
        cap_c = clean_plain(caption)
        if cap_c:
            fig = f'<figure>\n  <img src="{local_src}" alt="{alt_c}" loading="lazy" />\n  <figcaption>{html_lib.escape(cap_c)}</figcaption>\n</figure>'
        else:
            fig = f'<figure>\n  <img src="{local_src}" alt="{alt_c}" loading="lazy" />\n</figure>'
        token = f"__FIG_TOKEN_{counter[0]}__"
        counter[0] += 1
        placeholders[token] = f"\n\n{fig}\n\n"
        return token

    s = raw_html

    # 1. Handle <figure>...</figure> containing <img> and optional <figcaption>
    def repl_figure(m):
        blk = m.group(0)
        im = re.search(r'<img[^>]+src=["\']([^"\']+)["\'][^>]*>', blk, re.I)
        if not im:
            return ""
        src = im.group(1)
        alt_m = re.search(r'alt=["\']([^"\']*)["\']', im.group(0), re.I)
        cap_m = re.search(r'<figcaption[^>]*>(.*?)</figcaption>', blk, re.I | re.S)
        return make_figure(src, alt_m.group(1) if alt_m else "", cap_m.group(1) if cap_m else "")

    s = re.sub(r"<figure\b[^>]*>.*?</figure>", repl_figure, s, flags=re.I | re.S)

    # 2. Handle standalone <img ...> tags (with optional immediate italic/small caption inside same or next <p>?)
    def repl_img(m):
        tag = m.group(0)
        src_m = re.search(r'src=["\']([^"\']+)["\']', tag, re.I)
        if not src_m:
            return ""
        alt_m = re.search(r'alt=["\']([^"\']*)["\']', tag, re.I)
        title_m = re.search(r'title=["\']([^"\']*)["\']', tag, re.I)
        alt = alt_m.group(1) if alt_m else ""
        cap = title_m.group(1) if title_m else ""
        return make_figure(src_m.group(1), alt, cap)

    s = re.sub(r"<img\b[^>]*>", repl_img, s, flags=re.I)

    # 3. Preserve links <a href="...">text</a> cleanly in Markdown
    def repl_link(m):
        href = html_lib.unescape(m.group(1)).strip()
        txt = clean_plain(m.group(2))
        if not txt or not href or href.startswith("javascript:"):
            return txt
        return f"[{txt}]({href})"

    s = re.sub(r'<a\b[^>]+href=["\']([^"\']+)["\'][^>]*>(.*?)</a>', repl_link, s, flags=re.I | re.S)

    # 4. Headings, blockquotes, emphasis, paragraphs
    s = re.sub(r"<h2[^>]*>(.*?)</h2>", lambda m: f"\n\n## {clean_plain(m.group(1))}\n\n", s, flags=re.I | re.S)
    s = re.sub(r"<h3[^>]*>(.*?)</h3>", lambda m: f"\n\n### {clean_plain(m.group(1))}\n\n", s, flags=re.I | re.S)
    s = re.sub(r"<blockquote[^>]*>(.*?)</blockquote>", lambda m: "\n\n> " + clean_plain(m.group(1)) + "\n\n", s, flags=re.I | re.S)
    s = re.sub(r"<(em|i)\b[^>]*>(.*?)</\1>", lambda m: f"*{clean_plain(m.group(2))}*" if clean_plain(m.group(2)) else "", s, flags=re.I | re.S)
    s = re.sub(r"<(strong|b)\b[^>]*>(.*?)</\1>", lambda m: f"**{clean_plain(m.group(2))}**" if clean_plain(m.group(2)) else "", s, flags=re.I | re.S)
    s = re.sub(r"<li[^>]*>(.*?)</li>", lambda m: f"\n- {clean_plain(m.group(1))}", s, flags=re.I | re.S)
    s = re.sub(r"</p\s*>", "\n\n", s, flags=re.I)
    s = re.sub(r"<br\s*/?>", "\n", s, flags=re.I)
    s = re.sub(r"<[^>]+>", "", s)
    s = html_lib.unescape(s)
    s = s.replace("\r\n", "\n").replace("\r", "\n")
    s = re.sub(r"[ \t]+\n", "\n", s)
    s = re.sub(r"\n{3,}", "\n\n", s)

    for tok, fig_block in placeholders.items():
        s = s.replace(tok, fig_block)

    s = re.sub(r"\n{3,}", "\n\n", s)
    return s.strip()


def update_frontmatter_photographers_only(md_path: Path, photographers: list[str]):
    """Safely add photographers to a user-edited file without touching body or custom edits."""
    if not photographers:
        return
    txt = md_path.read_text(encoding="utf-8")
    if re.search(r"^photographers:", txt, re.M):
        return
    m = re.match(r"^---\n(.*?)\n---\n(.*)$", txt, re.S)
    if not m:
        return
    fm, body = m.group(1), m.group(2)
    ph_line = f"photographers: {json.dumps(photographers, ensure_ascii=False)}"
    new_txt = f"---\n{fm}\n{ph_line}\n---\n{body}"
    md_path.write_text(new_txt, encoding="utf-8")


def main():
    # 1. Clean 3 duplicate stubs
    removed_stubs = []
    for stub in DUPLICATE_STUBS:
        if stub.exists():
            stub.unlink()
            removed_stubs.append(stub.name)
    print("Removed duplicate stubs:", removed_stubs, flush=True)

    # 2. Collect all article slugs from live API across 4 rubriks
    queue = []
    for rubrik in ["sorotan", "ini-indonesia", "eksplorasi", "opini"]:
        page = 1
        while True:
            d = json.loads(curl_text(f"https://api.spektakel.id/api/rubrik/{rubrik}?per_page=12&page={page}"))
            items = d.get("data", [])
            if not items:
                break
            for it in items:
                it["_rubrik"] = rubrik
                queue.append(it)
            if page >= d.get("last_page", 1):
                break
            page += 1
    print(f"Collected {len(queue)} articles from api.spektakel.id", flush=True)

    contributors = {}  # slug -> dict
    stats = {"updated": 0, "preserved_user_edit": 0, "skipped_web3": 0, "errors": 0, "inline_imgs_ok": 0, "failed_inline_imgs": []}

    def record_contributor(obj: dict, role: str, article_ref: dict):
        name = clean_plain(obj.get("name") or "")
        if not name:
            return
        cslug = obj.get("slug") or slugify(name)
        if cslug not in contributors:
            contributors[cslug] = {
                "slug": cslug,
                "name": name,
                "bio": clean_plain(obj.get("bio") or ""),
                "url": (obj.get("url") or "").strip(),
                "avatar_raw": (obj.get("avatar") or "").strip(),
                "avatar": "",
                "roles": [],
                "articles": [],
            }
        rec = contributors[cslug]
        if not rec["bio"] and obj.get("bio"):
            rec["bio"] = clean_plain(obj.get("bio"))
        if not rec["url"] and obj.get("url"):
            rec["url"] = obj.get("url").strip()
        if not rec["avatar_raw"] and obj.get("avatar"):
            rec["avatar_raw"] = obj.get("avatar").strip()
        if role not in rec["roles"]:
            rec["roles"].append(role)
        if not any(a["href"] == article_ref["href"] and a["role"] == role for a in rec["articles"]):
            rec["articles"].append({**article_ref, "role": role})

    def fetch_detail(it):
        rubrik = it["_rubrik"]
        slug = it.get("slug")
        if not slug:
            return None
        try:
            html = curl_text(f"https://www.spektakel.id/{rubrik}/{slug}")
            m = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', html, re.S)
            if not m:
                return ("err", rubrik, slug, "no __NEXT_DATA__")
            detail = json.loads(m.group(1)).get("props", {}).get("pageProps", {}).get("data") or {}
            return ("ok", rubrik, slug, detail)
        except Exception as e:
            return ("err", rubrik, slug, str(e))

    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        results = list(ex.map(fetch_detail, queue))

    print(f"Fetched details for {len(results)} articles; processing inline images & contributors...", flush=True)

    for res in results:
        if not res:
            continue
        status, rubrik, slug, detail = res
        if status != "ok" or not detail:
            stats["errors"] += 1
            continue

        title = clean_plain(detail.get("title") or slug)
        tags = [clean_plain(t.get("title")) for t in (detail.get("tags") or []) if t.get("title")]
        subcat = clean_plain((detail.get("subcategory") or {}).get("title"))
        if subcat and subcat not in tags:
            tags.insert(0, subcat)
        tags = [t for t in tags if t]

        hay = f"{title} {slug} {' '.join(tags)}".lower()
        if any(k in hay for k in WEB3_KEYWORDS):
            stats["skipped_web3"] += 1
            continue

        target_col = "gagasan" if rubrik == "opini" else "jurnal"
        href = f"/gagasan/{slug}" if target_col == "gagasan" else f"/jurnal-budaya/{slug}"
        created = (detail.get("created_at") or "2020-01-01")[:10]
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", created):
            created = "2020-01-01"

        art_ref = {"title": title, "href": href, "collection": target_col, "published_at": created}
        for a in (detail.get("authors") or []):
            record_contributor(a, "Penulis", art_ref)
        for p in (detail.get("photographers") or []):
            record_contributor(p, "Fotografer", art_ref)
        for e in (detail.get("editors") or []):
            record_contributor(e, "Editor", art_ref)

        authors = [clean_plain(a.get("name")) for a in (detail.get("authors") or []) if a.get("name")] or ["Redaksi"]
        photographers = [clean_plain(p.get("name")) for p in (detail.get("photographers") or []) if p.get("name")]

        out_path = ROOT / "src/content" / target_col / f"{slug}.md"

        # Preserve user-edited file if it already uses /images/uploads/
        if out_path.exists() and "/images/uploads/" in out_path.read_text(encoding="utf-8", errors="ignore"):
            update_frontmatter_photographers_only(out_path, photographers)
            stats["preserved_user_edit"] += 1
            continue

        # Ensure cover image is localized
        img_name = detail.get("image")
        cover_local = "/images/design-2025/photo-6.jpg"
        if img_name:
            dest_cov = COVER_DIR / img_name
            if download_image(f"https://data.spektakel.id/images/{img_name}", dest_cov):
                cover_local = f"/images/migrated/articles/{img_name}"

        # Preserve featured flag & cover_caption & related_slugs if existing
        existing_featured = False
        existing_related = []
        if out_path.exists():
            old_txt = out_path.read_text(encoding="utf-8", errors="ignore")
            if re.search(r"^featured:\s*true", old_txt, re.M):
                existing_featured = True

        body = html_to_markdown_with_images(detail.get("content", ""), stats)
        lead = clean_plain(detail.get("lead", "")) or (body[:200] + "..." if len(body) > 200 else body) or title
        words = max(1, len(re.sub(r"<[^>]+>", " ", body).split()))
        read_min = max(1, round(words / 200))

        fm = {
            "title": title,
            "published_at": created,
            "authors": authors,
            "photographers": photographers,
            "lead": lead,
            "cover_image": cover_local,
            "tags": tags,
            "reading_time": read_min,
            "featured": existing_featured,
            "status": "published",
        }
        if target_col == "jurnal":
            fm["rubrik"] = rubrik
        else:
            fm["references"] = []

        lines = ["---"]
        for k, v in fm.items():
            lines.append(f"{k}: {json.dumps(v, ensure_ascii=False)}")
        lines.append("---\n")
        lines.append((body or lead) + "\n")

        out_path.write_text("\n".join(lines), encoding="utf-8")
        stats["updated"] += 1

    # Download contributor avatars locally
    avatars_ok = 0
    for cslug, rec in contributors.items():
        av = rec.pop("avatar_raw", "")
        if av:
            dest_av = AVATAR_DIR / av
            if download_image(f"https://data.spektakel.id/avatar/{av}", dest_av):
                rec["avatar"] = f"/images/migrated/contributors/{av}"
                avatars_ok += 1
        # Sort contributor's articles newest first
        rec["articles"].sort(key=lambda a: a["published_at"], reverse=True)

    # Sort contributors: named real individuals/collectives first (most articles), generic entries at bottom
    GENERIC = {"redaksi", "dari-berbagai-sumber"}
    sorted_contribs = sorted(
        contributors.values(),
        key=lambda c: (1 if c["slug"] in GENERIC else 0, -len(c["articles"]), c["name"].lower()),
    )

    out_json = ROOT / "src/data/kontributor.json"
    out_json.write_text(json.dumps(sorted_contribs, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print("=== PHASE 2 ENRICHMENT COMPLETE ===")
    print(f"Articles updated: {stats['updated']}, preserved user edits: {stats['preserved_user_edit']}, skipped web3: {stats['skipped_web3']}, errors: {stats['errors']}")
    print(f"Inline images downloaded & restored: {stats['inline_imgs_ok']}, failed: {len(stats['failed_inline_imgs'])}")
    if stats["failed_inline_imgs"]:
        print("  Sample failed inline imgs:", stats["failed_inline_imgs"][:10])
    print(f"Contributors saved: {len(sorted_contribs)} (avatars downloaded: {avatars_ok})")


if __name__ == "__main__":
    main()
