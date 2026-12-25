# Spektakel.id — Developer Handover & Architecture Guide (v1.0.0)

> **Live Production URL:** https://www.spektakel.id  
> **Admin CMS (Spektakel Studio):** https://www.spektakel.id/studio (`/admin` redirects 302 → `/studio`)  
> **GitHub Repository:** `https://github.com/anarkibumi/spektakel-web` (branch `main`)  
> **Hosting / Runtime:** Railway (`spektakel-web-new` → service `spektakel-web`)  
> **Release Date:** 25 Desember 2026 (`v1.0.0`)

---

## 1. Tech Stack & Architecture

- **Framework:** Astro `^5.7.0` (Static Site Generation via `output: 'static'` in `astro.config.mjs`)
- **Styling:** Tailwind CSS `^4.1.0` (`@tailwindcss/vite`) with self-hosted `@fontsource` fonts (`Plus Jakarta Sans`, `Lora`, `IBM Plex Mono`) defined in `src/styles/global.css`.
- **Node Runtime:** Node.js `>=20.0.0` (tested on `v22.14.0`, zero database required — all content is Git-backed Markdown/JSON).
- **Custom Production HTTP Server:** `scripts/serve-dist.mjs`
  - Serves static `dist/` with Brotli/Gzip compression, long-lived cache headers for immutable assets, security headers (`X-Content-Type-Options: nosniff`, `Referrer-Policy`), and `X-Robots-Tag: noindex, nofollow, noarchive` strictly on `/studio` and `/admin`.
  - Exposes `/healthz` for Railway health checks (`{"ok":true,"service":"spektakel-web","mode":"production"}`).
  - Mounts **Spektakel Studio Online API** (`/api/studio/*`) via `scripts/studio-online-api.mjs`.
  - Supports staging mode (`STAGING_MODE=true` or `STAGING_PASSWORD`) with crawler blocking and origin rewriting for social share previews.

---

## 2. Project Directory Map

```text
spektakel-web/
├── astro.config.mjs                 # Astro static config + dev Studio API Vite plugin
├── package.json                     # Scripts: dev, build, start, ingest
├── public/
│   ├── robots.txt                   # Production robots.txt (allows /, disallows /studio & /admin)
│   ├── favicon.png / favicon.svg
│   └── images/
│       ├── brand/                   # Official Spektakel logos
│       ├── design-2025/             # Hero & editorial visual assets
│       ├── direktori/               # Permanently downloaded event/grant posters
│       ├── migrated/                # Archived article, event & contributor photos
│       ├── publikasi/               # Real page-1 PDF cover renders
│       ├── rekam-jejak/             # Track record case study covers
│       ├── tim-ahli/                # 500x500 portrait avatars
│       └── uploads/                 # Images uploaded via Spektakel Studio
├── scripts/
│   ├── serve-dist.mjs               # Production Node HTTP server (start entrypoint)
│   ├── studio-online-api.mjs        # Fail-closed auth + GitHub Git Trees atomic commits + async ingest
│   ├── studio-api-plugin.mjs        # Local dev Vite middleware mirroring Studio API
│   ├── ingest-direktori.mjs         # Hybrid directory ingestion (Free web scrapers + Apify IG + Gemini Flash)
│   └── direktori-normalizer.mjs     # Canonical 10-category & Indonesian city/province normalizer
└── src/
    ├── content.config.ts            # Zod schemas for all 9 Astro Content Collections
    ├── content/
    │   ├── jurnal/                  # 179 Indonesian cultural journal articles (.md)
    │   ├── jurnal-en/               # 20 curated English journal articles (.md)
    │   ├── gagasan/                 # 25 Indonesian long-form essays (.md)
    │   ├── gagasan-en/              # 25 English essays (.md)
    │   ├── publikasi/               # 8 Spektakel PDF publications (.json, Drive-hosted PDFs)
    │   ├── arsip/                   # 226 public reference PDFs (.json, Drive-hosted PDFs)
    │   ├── kegiatan/                # 81 cultural events (.json, multi-label categories)
    │   ├── dukungan/                # 17 grants/residencies/open calls (.json)
    │   └── rekam-jejak/             # 7 track record case studies (.md)
    ├── data/
    │   ├── site-copy.json           # Editable Indonesian UI & About copy
    │   ├── site-copy.en.json        # Editable English UI & About copy
    │   ├── tim-ahli.json            # 4 Expert Team profiles (ID + EN)
    │   ├── rekam-jejak.en.json      # English translations for all 7 track records
    │   ├── kontributor.json         # Contributor profiles & article links
    │   └── ig-watchlist.json        # 81 Instagram cultural accounts + 9 official donor sites
    ├── components/                  # Header, Footer, ContributorBox
    ├── layouts/BaseLayout.astro     # Full Open Graph, Twitter Card, hreflang & canonical tags
    ├── pages/                       # All ID & EN routes, /studio, /sitemap.xml, /search-index.json
    ├── styles/global.css            # Tailwind v4 @theme tokens & .prose-spektakel typography
    └── utils/                       # format.ts, i18n.ts, pagination.ts, related.ts, direktori.ts
```

---

## 3. Environment Variables (Railway & Local `.env`)

> **SECURITY NOTE:** Raw secret values are intentionally excluded from this repository and backup package. Obtain or rotate them in Railway (**`spektakel-web-new` → `spektakel-web` → Variables**) or from the project owner.

| Variable Name | Required? | Purpose |
|---|---|---|
| `PORT` | Auto (Railway) | HTTP listen port (Railway injects automatically; local default `4321`, configured to `8080` in Railway Networking). |
| `STAGING_MODE` | Production = `false` | Set `false` (or unset) for production. When `true`, blocks crawlers via `robots.txt` and `X-Robots-Tag: noindex`. |
| `STUDIO_USER` | Required for `/studio` | Username for Spektakel Studio Online login. |
| `STUDIO_PASSWORD` | Required for `/studio` | Password for Spektakel Studio Online login (fail-closed: `/api/studio/*` returns `503` if unset). |
| `GITHUB_TOKEN` | Required for `/studio` | Fine-grained GitHub PAT with `Contents: Read and write` on `anarkibumi/spektakel-web`. Used to commit edits atomically to `main`, triggering Railway auto-deploy. |
| `GITHUB_REPO` | Optional | Defaults to `anarkibumi/spektakel-web`. |
| `GITHUB_BRANCH` | Optional | Defaults to `main`. |
| `GEMINI_API_KEY` | Required for Ingest | Google AI Studio API key used by `scripts/ingest-direktori.mjs` (batching + Free-Tier 15 RPM pacer + fallback across `gemini-3.5-flash-lite` / `gemini-flash-lite-latest` / `gemini-3.5-flash`). |
| `APIFY_TOKEN` | Required for IG Ingest | Apify API token for `apify/instagram-post-scraper` used by `scripts/ingest-direktori.mjs` when pulling from Instagram Watchlist. |

---

## 4. Local Development & Deployment Commands

```bash
# 1. Install dependencies (Node >= 20 required)
npm install

# 2. Run local dev server (includes local filesystem Studio API at /studio)
npm run dev

# 3. Build static site (validates all 9 Zod content schemas + generates 387+ pages in dist/)
npm run build

# 4. Run production server locally on http://localhost:4321
npm start

# 5. Optional: Run directory ingestion manually from CLI
#    Requires GEMINI_API_KEY (and APIFY_TOKEN for IG) in .env
node scripts/ingest-direktori.mjs --source=web
node scripts/ingest-direktori.mjs --source=ig
node scripts/ingest-direktori.mjs --source=all
```

### Continuous Deployment Flow
1. Any push to `main` on `anarkibumi/spektakel-web` (via local Git or via **Spektakel Studio Online**) triggers an automatic Railway build (`npm run build`) and zero-downtime start (`npm start`).
2. Edits saved inside `/studio` are committed atomically to GitHub using the Git Trees API (`scripts/studio-online-api.mjs`), so local Git and online CMS always share a single source of truth. **Always run `git pull --ff-only origin main` before starting local edits.**

---

## 5. Domain, DNS & External Assets

- **Registrar & DNS Authoritative Server:** DomaiNesia (`ns1.domainesia.net`, `ns2.domainesia.net`), managed via **cPanel → Zone Editor** on the Spektakel DomaiNesia hosting account.
- **Active Web DNS:**
  - `spektakel.id` (`A` → `192.53.172.9`): DomaiNesia HTTPS 301 redirector → `https://www.spektakel.id/`.
  - `www.spektakel.id` (`CNAME` → `io2clgs9.up.railway.app`) + `_railway-verify.www` (`TXT`).
- **Email DNS (DO NOT MODIFY):** `MX` records point to Google Workspace (`aspmx.l.google.com`, `alt1..alt4`) serving `kontak@spektakel.id` & `dimas@spektakel.id`.
- **PDF Hosting:** All 226 Arsip PDFs and 8 Publikasi PDFs are hosted on Spektakel's Google Drive (`kontak@spektakel.id`) using direct `uc?export=download&id=...` URLs (and `/preview` embeds on Publikasi detail pages) to keep Git and Railway lightweight.

---

## 6. Known Future Optimizations (Non-Blocking)

1. **Legacy Image Compression:** `public/images/migrated/` is ~352 MB (several legacy PNGs are 1.5–2.2 MB). Batch-converting large migrated PNGs to WebP/JPEG and updating their references will shrink repo/backup size by ~80% and speed up slow mobile connections.
2. **Scheduled Weekly Ingestion:** A ready-to-use GitHub Actions workflow template exists at `scripts/weekly-directory-ingest.workflow.yml` (move to `.github/workflows/` if automated weekly cron ingestion is desired alongside the 1-click button in `/studio`).
3. **English Editorial Expansion:** `/en` currently covers 100% of Home, About, Expert Team, Track Record (7/7), Ideas (25/25), and 20 curated Cultural Journal articles; additional journal articles can be translated anytime via `/studio`.
