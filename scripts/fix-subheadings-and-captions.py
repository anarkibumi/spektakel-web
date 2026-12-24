#!/usr/bin/env python3
"""
Precision Subheading & Photo Caption Normalizer across all 249 Spektakel articles (ID + EN).
Uses the authoritative original HTML from www.spektakel.id to identify:
1. True photo captions (<h5/h6>, <p style="...text-align:center...">, <figcaption>, <p><em>...</em></p>,
   or explicit photo credit lines immediately following <img>) -> wraps them cleanly inside <figure><figcaption>...</figcaption></figure>.
2. True <h4> subheadings from original HTML that lost heading markup -> restores as ### heading.
3. Mirrors the exact figure-index caption wrapping onto matching English editions (gagasan-en & jurnal-en).
"""
import concurrent.futures
import html as html_lib
import json
import re
import subprocess
from pathlib import Path

ROOT = Path("/Volumes/AnarkiBumi/02. SPEKTAKEL/SPTKL 2027/SPEKTAKEL WEB NEW/Documents/GitHub/spektakel-web")

RUBRIK_MAP = {
    "sorotan": ("jurnal", "sorotan"),
    "ini-indonesia": ("jurnal", "ini-indonesia"),
    "eksplorasi": ("jurnal", "eksplorasi"),
    "opini": ("gagasan", "opini"),
}

EXPLICIT_CREDIT_RE = re.compile(
    r"(\((?:Foto|Photo|Dok\.?|Dokumentasi|Doc\.?|Sumber|Source|Ilustrasi|Illustration|Kredit|Credit|Arsip|Archive|Gambar|Image|Courtesy|Via|Pic)[^)]{0,120}\)"
    r"|^(?:Foto|Photo|Dok\.?|Dokumentasi|Doc\.?|Sumber|Source|Ilustrasi|Caption|Keterangan)\s*:"
    r"|\b(?:Foto|Photo|Dok\.?|Dokumentasi|Sumber|Source|Ilustrasi)\s*:\s*\S)",
    re.I,
)


def curl_text(url: str) -> str:
    return subprocess.check_output(
        ["curl", "-sSL", "--max-time", "20", url],
        stderr=subprocess.DEVNULL,
    ).decode("utf-8", errors="replace")


def clean_plain(s: str) -> str:
    if not s:
        return ""
    s = re.sub(r"<[^>]+>", " ", s)
    s = html_lib.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def norm_cmp(s: str) -> str:
    s = clean_plain(s)
    s = re.sub(r"[*_`\[\]]", "", s)
    s = re.sub(r"\(https?://[^)]+\)", "", s)
    return re.sub(r"[^a-z0-9]+", "", s.lower())


def parse_original_html_signals(raw_html: str):
    """
    Returns:
      - caption_texts: list of normalized caption texts that appeared right after an <img>
      - h4_headings: list of plain text strings that were <h4> in original HTML
    """
    if not raw_html:
        return [], []

    h4_headings = []
    for m in re.finditer(r"<h4\b[^>]*>(.*?)</h4>", raw_html, re.I | re.S):
        txt = clean_plain(m.group(1))
        if 3 <= len(txt) <= 140:
            h4_headings.append(txt)

    caption_texts = []
    # Find every <img> and inspect the very next HTML element
    img_matches = list(re.finditer(r"<img\b[^>]*>", raw_html, re.I))
    for m in img_matches:
        after = raw_html[m.end() : m.end() + 1800]
        # Skip closing </p>, </figure>, </a>, <br>, whitespace, &nbsp;
        after_trimmed = re.sub(r"^(?:\s|</?(?:p|a|span|div|strong|em|i|b|br|figure)\b[^>]*>|&nbsp;)*", "", after, flags=re.I)

        # Case 1: Immediate <h5> or <h6> (Spektakel's classic CKEditor caption style!)
        m_h = re.match(r"<h[56]\b[^>]*>(.*?)</h[56]>", after_trimmed, re.I | re.S)
        if m_h:
            txt = clean_plain(m_h.group(1))
            if txt and len(txt) <= 450:
                caption_texts.append(txt)
                continue

        # Case 2: Immediate <p> with text-align:center
        m_pc = re.match(r"<p\b[^>]*style=[\"'][^\"']*text-align\s*:\s*center[^\"']*[\"'][^>]*>(.*?)</p>", after_trimmed, re.I | re.S)
        if m_pc:
            txt = clean_plain(m_pc.group(1))
            if txt and len(txt) <= 450:
                caption_texts.append(txt)
                continue

        # Case 3: Immediate <figcaption>
        m_fc = re.match(r"<figcaption\b[^>]*>(.*?)</figcaption>", after_trimmed, re.I | re.S)
        if m_fc:
            txt = clean_plain(m_fc.group(1))
            if txt and len(txt) <= 450:
                caption_texts.append(txt)
                continue

        # Case 4: Immediate <p> whose ENTIRE content is wrapped in <em> or <i> or <small>
        m_pe = re.match(r"<p\b[^>]*>\s*<(em|i|small)\b[^>]*>(.*?)</\1>\s*</p>", after_trimmed, re.I | re.S)
        if m_pe:
            txt = clean_plain(m_pe.group(2))
            if txt and len(txt) <= 320:
                caption_texts.append(txt)
                continue

        # Case 5: Immediate <p> containing an explicit photo credit (Foto: / Dok: / Sumber:)
        m_p = re.match(r"<p\b[^>]*>(.*?)</p>", after_trimmed, re.I | re.S)
        if m_p:
            txt = clean_plain(m_p.group(1))
            if txt and len(txt) <= 360 and EXPLICIT_CREDIT_RE.search(txt):
                caption_texts.append(txt)
                continue

    return caption_texts, h4_headings


def md_caption_to_html(md_line: str) -> str:
    """Convert minimal inline markdown inside a caption into safe HTML for <figcaption>."""
    s = md_line.strip()
    # Unwrap outer *...* if entire caption was italicized
    if len(s) > 4 and s.startswith("*") and s.endswith("*") and not s.startswith("**") and s.count("*") == 2:
        s = s[1:-1].strip()
    # Protect markdown links [label](url)
    links = []
    def repl_link(m):
        idx = len(links)
        links.append((m.group(1), m.group(2)))
        return f"__CAP_LINK_{idx}__"
    s = re.sub(r"\[([^\]]+)\]\((https?://[^)\s]+)\)", repl_link, s)
    s = html_lib.escape(s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<strong>\1</strong>", s)
    s = re.sub(r"(?<!\*)\*([^*\n]+)\*(?!\*)", r"<em>\1</em>", s)
    for idx, (lbl, url) in enumerate(links):
        safe_a = f'<a href="{html_lib.escape(url, quote=True)}" target="_blank" rel="noopener noreferrer">{html_lib.escape(lbl)}</a>'
        s = s.replace(f"__CAP_LINK_{idx}__", safe_a)
    return s


def apply_fixes_to_md(md_path: Path, caption_norms: set[str], h4_norms: set[str], forced_fig_indices: set[int] | None = None):
    """
    Returns (changed: bool, captions_wrapped: int, headings_fixed: int, wrapped_fig_indices: set[int])
    """
    raw = md_path.read_text(encoding="utf-8")
    m = re.match(r"^(---\r?\n[\s\S]*?\r?\n---\r?\n?)([\s\S]*)$", raw)
    if not m:
        return False, 0, 0, set()

    fm, body = m.group(1), m.group(2).replace("\r\n", "\n")
    blocks = [b.strip() for b in re.split(r"\n{2,}", body) if b.strip()]

    new_blocks = []
    i = 0
    fig_idx = -1
    captions_wrapped = 0
    headings_fixed = 0
    wrapped_indices = set()

    while i < len(blocks):
        b = blocks[i]

        # Track <figure> blocks
        if b.startswith("<figure") and b.endswith("</figure>"):
            fig_idx += 1
            if "<figcaption" not in b.lower() and i + 1 < len(blocks):
                nxt = blocks[i + 1]
                is_plain_para = not nxt.startswith("<") and not nxt.startswith("#") and not nxt.startswith(">") and not nxt.startswith("-") and not re.match(r"^\*\*[^*]+\*\*$", nxt)
                if is_plain_para:
                    should_wrap = False
                    if forced_fig_indices is not None:
                        if fig_idx in forced_fig_indices and len(nxt) <= 520:
                            should_wrap = True
                    else:
                        nxt_norm = norm_cmp(nxt)
                        # Match against authoritative HTML caption set (prefix match handles minor whitespace/link differences)
                        for cn in caption_norms:
                            if cn and nxt_norm and (cn == nxt_norm or (len(cn) >= 20 and (nxt_norm.startswith(cn[:35]) or cn.startswith(nxt_norm[:35])))):
                                should_wrap = True
                                break
                        # Fallback: explicit photo credit line immediately after <figure>
                        if not should_wrap and len(nxt) <= 360 and EXPLICIT_CREDIT_RE.search(nxt):
                            should_wrap = True
                        # Fallback: very short descriptive caption (<115 chars) not starting with quote or dialogue
                        if not should_wrap and len(nxt) <= 115 and not nxt.startswith(('"', "“", "'", "‘", "—", "-")) and "\n" not in nxt:
                            # Ensure it doesn't end with ? (rhetorical body question)
                            if not nxt.endswith("?"):
                                should_wrap = True

                    if should_wrap:
                        cap_html = md_caption_to_html(nxt)
                        updated_fig = re.sub(
                            r"</figure>\s*$",
                            f"  <figcaption>{cap_html}</figcaption>\n</figure>",
                            b,
                            flags=re.I,
                        )
                        new_blocks.append(updated_fig)
                        wrapped_indices.add(fig_idx)
                        captions_wrapped += 1
                        i += 2
                        continue

            new_blocks.append(b)
            i += 1
            continue

        # Fix standalone <h4> subheadings restored from original HTML
        if h4_norms and not b.startswith(("#", "<", ">", "-", "*")) and "\n" not in b and len(b) <= 140:
            if norm_cmp(b) in h4_norms:
                new_blocks.append(f"### {b}")
                headings_fixed += 1
                i += 1
                continue

        new_blocks.append(b)
        i += 1

    if captions_wrapped == 0 and headings_fixed == 0:
        return False, 0, 0, wrapped_indices

    new_raw = fm.rstrip("\n") + "\n\n" + "\n\n".join(new_blocks) + "\n"
    md_path.write_text(new_raw, encoding="utf-8")
    return True, captions_wrapped, headings_fixed, wrapped_indices


def main():
    # 1. Discover all local articles and map to original www.spektakel.id URLs
    tasks = []
    for col in ("gagasan", "jurnal"):
        col_dir = ROOT / "src/content" / col
        for md_path in sorted(col_dir.glob("*.md")):
            raw = md_path.read_text(encoding="utf-8")
            slug = md_path.stem
            if col == "gagasan":
                url_rubrik = "opini"
            else:
                rm = re.search(r'^rubrik:\s*["\']?([a-z-]+)["\']?', raw, re.M)
                url_rubrik = rm.group(1) if rm else "sorotan"
            tasks.append((col, slug, url_rubrik, md_path))

    print(f"Fetching original HTML signals for {len(tasks)} Indonesian articles...", flush=True)

    def fetch_one(item):
        col, slug, url_rubrik, md_path = item
        url = f"https://www.spektakel.id/{url_rubrik}/{slug}"
        try:
            html = curl_text(url)
            m = re.search(r'<script id="__NEXT_DATA__"[^>]*>(.*?)</script>', html, re.S)
            if not m:
                return (col, slug, md_path, [], [], False)
            d = json.loads(m.group(1))
            pp = d.get("props", {}).get("pageProps", {})
            art = pp.get("article") or pp.get("data") or {}
            body = art.get("content") or art.get("body") or ""
            caps, h4s = parse_original_html_signals(body)
            return (col, slug, md_path, caps, h4s, True)
        except Exception:
            return (col, slug, md_path, [], [], False)

    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as ex:
        for res in ex.map(fetch_one, tasks):
            results.append(res)

    fetched_ok = sum(1 for r in results if r[5])
    print(f"Fetched original HTML for {fetched_ok}/{len(tasks)} articles.", flush=True)
    if fetched_ok < 50:
        raise SystemExit("Network unavailable for www.spektakel.id; aborting without modifying files.")

    total_id_files = 0
    total_id_caps = 0
    total_id_h4 = 0
    total_en_files = 0
    total_en_caps = 0

    for col, slug, md_path, caps, h4s, _ok in results:
        cap_norms = {norm_cmp(c) for c in caps if norm_cmp(c)}
        h4_norms = {norm_cmp(h) for h in h4s if norm_cmp(h)}
        changed, c_cnt, h_cnt, wrapped_indices = apply_fixes_to_md(md_path, cap_norms, h4_norms, None)
        if changed:
            total_id_files += 1
            total_id_caps += c_cnt
            total_id_h4 += h_cnt

        # Mirror exact wrapped figure indices onto matching English article if present!
        en_col = f"{col}-en"
        en_path = ROOT / "src/content" / en_col / f"{slug}.md"
        if en_path.exists() and wrapped_indices:
            en_changed, en_c, _en_h, _ = apply_fixes_to_md(en_path, set(), set(), wrapped_indices)
            if en_changed:
                total_en_files += 1
                total_en_caps += en_c

    print(
        json.dumps(
            {
                "id_files_updated": total_id_files,
                "id_captions_wrapped": total_id_caps,
                "id_h4_restored": total_id_h4,
                "en_files_updated": total_en_files,
                "en_captions_wrapped": total_en_caps,
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
