import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { normalizeKegiatanPayload } from './direktori-normalizer.mjs';

const localIngestJob = {
  running: false,
  mode: null,
  startedAt: null,
  finishedAt: null,
  ok: null,
  error: null,
  output: '',
};

const execFileAsync = promisify(execFile);
let _yaml = null;
async function getYaml() {
  if (!_yaml) {
    const mod = await import('js-yaml');
    _yaml = mod.default || mod;
  }
  return _yaml;
}

const COLLECTIONS = {
  jurnal: { ext: 'md', label: 'Jurnal Budaya' },
  gagasan: { ext: 'md', label: 'Gagasan' },
  'jurnal-en': { ext: 'md', label: 'Jurnal Budaya (EN)' },
  'gagasan-en': { ext: 'md', label: 'Gagasan (EN)' },
  publikasi: { ext: 'json', label: 'Publikasi' },
  arsip: { ext: 'json', label: 'Arsip' },
  kegiatan: { ext: 'json', label: 'Direktori Kegiatan' },
  dukungan: { ext: 'json', label: 'Direktori Dukungan' },
  'rekam-jejak': { ext: 'md', label: 'Rekam Jejak' },
};

const SUMBER_CATEGORIES = [
  'Musik & Arsip Suara',
  'Seni Rupa & Memori Visual',
  'Sastra, Manuskrip & Bahasa',
  'Film & Seni Pertunjukan',
  'Warisan Budaya & Data Publik',
  'Riset, Sejarah & Jejaring Kota',
  'Wastra & Tekstil Nusantara',
  'Arsitektur Vernakular',
  'Kuliner & Gastronomi Nusantara',
];

function sanitizeSumberList(items) {
  if (!Array.isArray(items)) {
    return { error: 'Format data Direktori Sumber harus berupa daftar (array).' };
  }
  const today = new Date().toISOString().slice(0, 10);
  const usedIds = new Set();
  const usedSlugs = new Set();
  const cleaned = [];

  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i] || {};
    const name = String(raw.name || '').trim();
    const category = String(raw.category || '').trim();
    const url = String(raw.url || '').trim();
    const focus = String(raw.focus || '').replace(/;\s*/g, ', ').trim();
    const status = raw.status === 'published' ? 'published' : 'draft';
    const accessGroup = raw.access_group === 'catatan_khusus' ? 'catatan_khusus' : 'aktif';
    const verificationStatus = String(raw.verification_status || (accessGroup === 'aktif' ? 'Aktif terverifikasi' : 'Catatan khusus'))
      .replace(/;\s*/g, ', ')
      .trim();
    const accessNote = String(raw.access_note || '').replace(/;\s*/g, ', ').trim();
    const internalNote = String(raw.internal_note || '').trim();
    const lastVerified = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.last_verified || '').trim())
      ? String(raw.last_verified).trim()
      : today;

    if (!name) return { error: `Baris ke-${i + 1}: Nama situs wajib diisi.` };
    if (!SUMBER_CATEGORIES.includes(category)) {
      return { error: `Situs "${name}": Kategori "${category}" tidak sesuai 9 bidang baku.` };
    }
    if (!focus) return { error: `Situs "${name}": Fokus data & pengetahuan wajib diisi.` };
    if (status === 'published' && !/^https?:\/\/\S+$/.test(url)) {
      return {
        error: `Situs "${name}" berstatus Tayang wajib memiliki tautan aktif diawali https:// atau http://. Ubah ke Draft bila tautan belum siap.`,
      };
    }

    let id = String(raw.id || '').trim();
    if (!id || usedIds.has(id)) {
      let n = i + 1;
      while (usedIds.has(`sumber-${String(n).padStart(3, '0')}`)) n += 1;
      id = `sumber-${String(n).padStart(3, '0')}`;
    }
    usedIds.add(id);

    let slug = String(raw.slug || '').trim() || slugify(name);
    if (usedSlugs.has(slug)) {
      let k = 2;
      while (usedSlugs.has(`${slug}-${k}`)) k += 1;
      slug = `${slug}-${k}`;
    }
    usedSlugs.add(slug);

    cleaned.push({
      id,
      slug,
      category,
      name,
      url,
      focus,
      verification_status: verificationStatus,
      access_group: accessGroup,
      access_note: accessNote,
      internal_note: internalNote,
      status,
      last_verified: lastVerified,
    });
  }
  return { data: cleaned };
}

function slugify(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 85) || 'item';
}

function parseMarkdownFile(raw, yaml) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) {
    return { data: {}, body: raw };
  }
  const data = yaml.load(m[1]) || {};
  if (data.published_at instanceof Date) {
    data.published_at = data.published_at.toISOString().slice(0, 10);
  }
  return { data, body: m[2].trimStart() };
}

function serializeMarkdownFile(data, body, yaml) {
  const cleanData = { ...data };
  const dumped = yaml.dump(cleanData, { lineWidth: -1, noRefs: true });
  return `---\n${dumped}---\n\n${(body || '').trim()}\n`;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 40 * 1024 * 1024) {
        reject(new Error('Payload terlalu besar (maks 40MB)'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const str = Buffer.concat(chunks).toString('utf-8');
        resolve(str ? JSON.parse(str) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

function validateItem(col, data) {
  if (!data.title || !String(data.title).trim()) {
    return 'Judul wajib diisi.';
  }
  if (col === 'kegiatan') {
    if (!data.start_date || !data.end_date) return 'Tanggal mulai dan selesai wajib diisi.';
    if (data.end_date < data.start_date) {
      return `Tanggal selesai (${data.end_date}) tidak boleh lebih awal dari tanggal mulai (${data.start_date}).`;
    }
    if (!data.source_url || !/^https?:\/\//.test(data.source_url)) {
      return 'Tautan sumber asli (https://...) wajib diisi.';
    }
  }
  if (col === 'dukungan') {
    if (!data.is_rolling && !data.deadline_date) {
      return 'Tanggal tenggat wajib diisi kecuali program berstatus Sepanjang Tahun (Rolling).';
    }
    if (!data.source_url || !/^https?:\/\//.test(data.source_url)) {
      return 'Tautan pengumuman resmi (https://...) wajib diisi.';
    }
  }
  return null;
}

function listCollection(root, col, yaml) {
  const cfg = COLLECTIONS[col];
  if (!cfg) return [];
  const dir = path.join(root, 'src', 'content', col);
  if (!fs.existsSync(dir)) return [];

  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.' + cfg.ext));
  return files.map((file) => {
    const slug = file.replace(new RegExp(`\\.${cfg.ext}$`), '');
    const raw = fs.readFileSync(path.join(dir, file), 'utf-8');
    if (cfg.ext === 'json') {
      const data = JSON.parse(raw);
      return { slug, collection: col, ...data };
    }
    const { data, body } = parseMarkdownFile(raw, yaml);
    return { slug, collection: col, ...data, body_preview: body.slice(0, 140) };
  });
}

export default function spektakelStudioPlugin() {
  return {
    name: 'spektakel-studio-local-api',
    configureServer(server) {
      const root = server.config.root;
      const nodeBin = path.dirname(process.execPath);
      const envWithNode = { ...process.env, PATH: `${nodeBin}:${process.env.PATH || ''}` };

      server.middlewares.use('/api/studio', async (req, res, next) => {
        try {
          const yaml = await getYaml();
          const reqUrl = new URL(req.url || '/', 'http://localhost');
          const pathname = reqUrl.pathname;

          // 0. Session Check (local laptop mode is always authenticated)
          if (req.method === 'GET' && pathname === '/auth/me') {
            return sendJson(res, 200, {
              mode: 'local',
              configured: true,
              githubReady: true,
              authenticated: true,
              user: 'Studio Lokal',
            });
          }

          // 1. Summary Dashboard + Smart Reminders + Git Status
          if (req.method === 'GET' && pathname === '/summary') {
            const counts = {};
            const drafts = [];
            for (const col of Object.keys(COLLECTIONS)) {
              const items = listCollection(root, col, yaml);
              counts[col] = {
                total: items.length,
                published: items.filter((i) => i.status === 'published').length,
                draft: items.filter((i) => i.status === 'draft').length,
              };
              items
                .filter((i) => i.status === 'draft')
                .forEach((d) => drafts.push({ collection: col, label: COLLECTIONS[col].label, slug: d.slug, title: d.title }));
            }

            // Dukungan reminders (< 21 days or closed)
            const today = new Date().toISOString().slice(0, 10);
            const dukunganItems = listCollection(root, 'dukungan', yaml).filter((i) => i.status === 'published');
            const reminders = dukunganItems.map((d) => {
              if (d.is_rolling) return { slug: d.slug, title: d.title, state: 'rolling', daysLeft: null, deadline: null };
              if (!d.deadline_date) return { slug: d.slug, title: d.title, state: 'unknown', daysLeft: null, deadline: null };
              const diff = Math.ceil((new Date(d.deadline_date).getTime() - new Date(today).getTime()) / 86400000);
              return {
                slug: d.slug,
                title: d.title,
                deadline: d.deadline_date,
                daysLeft: diff,
                state: diff < 0 ? 'closed' : diff <= 21 ? 'urgent' : 'active',
              };
            });

            // Inbox files check
            const inboxBase = path.resolve(root, '../../..', 'KOTAK MASUK KONTEN');
            const inboxCounts = {};
            if (fs.existsSync(inboxBase)) {
              for (const sub of fs.readdirSync(inboxBase)) {
                const sp = path.join(inboxBase, sub);
                if (fs.statSync(sp).isDirectory()) {
                  inboxCounts[sub] = fs.readdirSync(sp).filter((f) => !f.startsWith('.')).length;
                }
              }
            }

            // Git dirty status
            let gitDirtyCount = 0;
            let gitAhead = 0;
            try {
              const { stdout: st } = await execFileAsync('git', ['-C', root, 'status', '--short']);
              gitDirtyCount = st.trim() ? st.trim().split('\n').length : 0;
              const { stdout: ah } = await execFileAsync('git', ['-C', root, 'rev-list', '--count', 'origin/main..HEAD']);
              gitAhead = Number(ah.trim()) || 0;
            } catch {
              // ignore if git not ready
            }

            // Tim Ahli & Kontributor counts
            let timAhliCount = 0;
            const timAhliPath = path.join(root, 'src', 'data', 'tim-ahli.json');
            if (fs.existsSync(timAhliPath)) {
              try {
                const arr = JSON.parse(fs.readFileSync(timAhliPath, 'utf-8'));
                if (Array.isArray(arr)) timAhliCount = arr.length;
              } catch {
                // ignore malformed json
              }
            }

            let kontributorCount = 0;
            const kontribPath = path.join(root, 'src', 'data', 'kontributor.json');
            if (fs.existsSync(kontribPath)) {
              try {
                const arr = JSON.parse(fs.readFileSync(kontribPath, 'utf-8'));
                if (Array.isArray(arr)) {
                  kontributorCount = arr.filter((c) => c.slug !== 'dari-berbagai-sumber').length;
                }
              } catch {
                // ignore
              }
            }

            let watchlistCount = 0;
            const wlPath = path.join(root, 'src', 'data', 'ig-watchlist.json');
            if (fs.existsSync(wlPath)) {
              try {
                const wl = JSON.parse(fs.readFileSync(wlPath, 'utf-8'));
                const wCount = Array.isArray(wl.dukungan_web) ? wl.dukungan_web.filter((a) => a.active !== false).length : 0;
                const kCount = Array.isArray(wl.kegiatan) ? wl.kegiatan.filter((a) => a.active !== false).length : 0;
                const dCount = Array.isArray(wl.dukungan) ? wl.dukungan.filter((a) => a.active !== false).length : 0;
                watchlistCount = wCount + kCount + dCount;
              } catch {
                // ignore
              }
            }

            let sumberStats = { total: 0, published: 0, draft: 0 };
            const sumberPath = path.join(root, 'src', 'data', 'direktori-sumber.json');
            if (fs.existsSync(sumberPath)) {
              try {
                const arr = JSON.parse(fs.readFileSync(sumberPath, 'utf-8'));
                if (Array.isArray(arr)) {
                  sumberStats = {
                    total: arr.length,
                    published: arr.filter((s) => s.status === 'published').length,
                    draft: arr.filter((s) => s.status !== 'published').length,
                  };
                }
              } catch {
                // ignore
              }
            }

            return sendJson(res, 200, { counts, drafts, reminders, inboxCounts, timAhliCount, kontributorCount, watchlistCount, sumberStats, git: { dirty: gitDirtyCount, ahead: gitAhead } });
          }

          // 1b. Get / Save Site Copy (Static Pages Text — ID or EN)
          if (pathname === '/site-copy') {
            const langParam = reqUrl.searchParams.get('lang') === 'en' ? 'en' : 'id';
            const copyFile = langParam === 'en' ? 'site-copy.en.json' : 'site-copy.json';
            const copyPath = path.join(root, 'src', 'data', copyFile);
            if (req.method === 'GET') {
              if (!fs.existsSync(copyPath)) return sendJson(res, 404, { error: `Berkas ${copyFile} tidak ditemukan.` });
              const data = JSON.parse(fs.readFileSync(copyPath, 'utf-8'));
              return sendJson(res, 200, { lang: langParam, data });
            }
            if (req.method === 'POST') {
              const payload = await readJsonBody(req);
              const nextData = payload.data;
              if (!nextData || typeof nextData !== 'object' || !nextData.hero || !nextData.tentang_kami || !nextData.footer) {
                return sendJson(res, 400, { error: 'Struktur data teks website tidak lengkap.' });
              }
              fs.mkdirSync(path.dirname(copyPath), { recursive: true });
              fs.writeFileSync(copyPath, JSON.stringify(nextData, null, 2) + '\n', 'utf-8');
              return sendJson(res, 200, { ok: true, lang: langParam });
            }
          }

          // 1c. Get / Save Tim Ahli (Kerabat Kerja non-Co-founders)
          if (pathname === '/tim-ahli') {
            const timPath = path.join(root, 'src', 'data', 'tim-ahli.json');
            if (req.method === 'GET') {
              const members = fs.existsSync(timPath) ? JSON.parse(fs.readFileSync(timPath, 'utf-8')) : [];
              return sendJson(res, 200, { members: Array.isArray(members) ? members : [] });
            }
            if (req.method === 'POST') {
              const payload = await readJsonBody(req);
              if (!Array.isArray(payload.members)) {
                return sendJson(res, 400, { error: 'Format daftar Tim Ahli harus berupa array.' });
              }
              const cleaned = [];
              for (const m of payload.members) {
                const name = String(m?.name || '').trim();
                const role = String(m?.role || '').trim();
                if (!name || !role) {
                  return sendJson(res, 400, { error: 'Setiap anggota Tim Ahli wajib memiliki Nama dan Peran.' });
                }
                cleaned.push({
                  name,
                  role,
                  expertise: String(m?.expertise || '').trim(),
                  bio: String(m?.bio || '').trim(),
                  bio_en: String(m?.bio_en || '').trim(),
                  photo: String(m?.photo || '').trim(),
                });
              }
              fs.mkdirSync(path.dirname(timPath), { recursive: true });
              fs.writeFileSync(timPath, JSON.stringify(cleaned, null, 2) + '\n', 'utf-8');
              return sendJson(res, 200, { ok: true, count: cleaned.length });
            }
          }

          // 1c-2. Get / Save Direktori Sumber (src/data/direktori-sumber.json)
          if (pathname === '/sumber') {
            const sumberPath = path.join(root, 'src', 'data', 'direktori-sumber.json');
            if (req.method === 'GET') {
              const items = fs.existsSync(sumberPath) ? JSON.parse(fs.readFileSync(sumberPath, 'utf-8')) : [];
              return sendJson(res, 200, {
                items: Array.isArray(items) ? items : [],
                categories: SUMBER_CATEGORIES,
              });
            }
            if (req.method === 'POST') {
              const payload = await readJsonBody(req);
              const result = sanitizeSumberList(payload.items);
              if (result.error) {
                return sendJson(res, 400, { error: result.error });
              }
              fs.mkdirSync(path.dirname(sumberPath), { recursive: true });
              fs.writeFileSync(sumberPath, JSON.stringify(result.data, null, 2) + '\n', 'utf-8');
              return sendJson(res, 200, {
                ok: true,
                count: result.data.length,
                published: result.data.filter((s) => s.status === 'published').length,
                draft: result.data.filter((s) => s.status !== 'published').length,
              });
            }
          }

          // 1d. Get / Update Kontributor Profiles (src/data/kontributor.json)
          if (pathname === '/kontributor') {
            const kontribPath = path.join(root, 'src', 'data', 'kontributor.json');
            const loadList = () => (fs.existsSync(kontribPath) ? JSON.parse(fs.readFileSync(kontribPath, 'utf-8')) : []);
            if (req.method === 'GET') {
              const raw = loadList();
              const list = (Array.isArray(raw) ? raw : [])
                .filter((c) => c.slug !== 'dari-berbagai-sumber')
                .map((c) => ({
                  slug: c.slug,
                  name: c.name || '',
                  bio: c.bio || '',
                  url: c.url || '',
                  avatar: c.avatar || '',
                  roles: Array.isArray(c.roles) ? c.roles : [],
                  articleCount: Array.isArray(c.articles) ? new Set(c.articles.map((a) => a.href)).size : 0,
                }));
              return sendJson(res, 200, { contributors: list });
            }
            if (req.method === 'POST') {
              const payload = await readJsonBody(req);
              const name = String(payload?.name || '').trim();
              if (!name) return sendJson(res, 400, { error: 'Nama kontributor wajib diisi.' });
              const list = Array.isArray(loadList()) ? loadList() : [];
              const targetSlug = payload?.slug ? String(payload.slug).trim() : slugify(name);
              const idx = list.findIndex((c) => c.slug === targetSlug);
              const roles = Array.isArray(payload?.roles)
                ? payload.roles.map((r) => String(r).trim()).filter(Boolean)
                : idx >= 0 && Array.isArray(list[idx].roles)
                ? list[idx].roles
                : ['Penulis'];
              const updated = {
                slug: targetSlug,
                name,
                bio: String(payload?.bio || '').trim(),
                url: String(payload?.url || '').trim(),
                avatar: String(payload?.avatar || '').trim(),
                roles,
                articles: idx >= 0 && Array.isArray(list[idx].articles) ? list[idx].articles : [],
              };
              if (idx >= 0) {
                list[idx] = updated;
              } else {
                list.unshift(updated);
              }
              fs.mkdirSync(path.dirname(kontribPath), { recursive: true });
              fs.writeFileSync(kontribPath, JSON.stringify(list, null, 2) + '\n', 'utf-8');
              return sendJson(res, 200, { ok: true, slug: targetSlug });
            }
          }

          // 1e. Get / Save Rekam Jejak English Translations (src/data/rekam-jejak.en.json)
          if (pathname === '/rekam-jejak-en') {
            const enPath = path.join(root, 'src', 'data', 'rekam-jejak.en.json');
            const loadMap = () => (fs.existsSync(enPath) ? JSON.parse(fs.readFileSync(enPath, 'utf-8')) : {});
            if (req.method === 'GET') {
              const enMap = loadMap();
              const idItems = listCollection(root, 'rekam-jejak', yaml).sort(
                (a, b) => Number(b.sort_year || 0) - Number(a.sort_year || 0)
              );
              const projects = idItems.map((it) => ({
                slug: it.slug,
                idData: {
                  title: it.title || '',
                  year_range: it.year_range || '',
                  partner: it.partner || '',
                  location: it.location || '',
                  role_scope: it.role_scope || [],
                  cover_image: it.cover_image || '',
                  cover_caption: it.cover_caption || '',
                  context_challenge: it.context_challenge || '',
                  governance_approach: it.governance_approach || '',
                  impact_learnings: it.impact_learnings || '',
                  key_outcomes: it.key_outcomes || [],
                },
                enData: enMap[it.slug] || {},
              }));
              return sendJson(res, 200, { projects });
            }
            if (req.method === 'POST') {
              const payload = await readJsonBody(req);
              const slug = path.basename(String(payload?.slug || '').trim());
              const d = payload?.data || {};
              if (!slug || !String(d.title || '').trim()) {
                return sendJson(res, 400, { error: 'Slug proyek dan judul bahasa Inggris (Title) wajib diisi.' });
              }
              const enMap = loadMap();
              enMap[slug] = {
                title: String(d.title || '').trim(),
                year_range: String(d.year_range || '').trim(),
                partner: String(d.partner || '').trim(),
                location: String(d.location || '').trim(),
                role_scope: Array.isArray(d.role_scope) ? d.role_scope.map((s) => String(s).trim()).filter(Boolean) : [],
                cover_caption: String(d.cover_caption || '').trim(),
                context_challenge: String(d.context_challenge || '').trim(),
                governance_approach: String(d.governance_approach || '').trim(),
                impact_learnings: String(d.impact_learnings || '').trim(),
                key_outcomes: Array.isArray(d.key_outcomes) ? d.key_outcomes.map((s) => String(s).trim()).filter(Boolean) : [],
                note: String(d.note || '').trim(),
              };
              fs.mkdirSync(path.dirname(enPath), { recursive: true });
              fs.writeFileSync(enPath, JSON.stringify(enMap, null, 2) + '\n', 'utf-8');
              return sendJson(res, 200, { ok: true, slug });
            }
          }

          // 1f. Get / Save Instagram Watchlist (src/data/ig-watchlist.json)
          if (pathname === '/watchlist') {
            const wlPath = path.join(root, 'src', 'data', 'ig-watchlist.json');
            const defaultWl = {
              settings: {
                schedule_note: 'Setiap Senin 06:00 WIB (1× seminggu untuk menjaga kuota gratis Apify)',
                max_posts_per_account: 6,
                lookback_days: 7,
                require_human_approval: true,
              },
              kegiatan: [],
              dukungan: [],
            };
            if (req.method === 'GET') {
              const data = fs.existsSync(wlPath) ? JSON.parse(fs.readFileSync(wlPath, 'utf-8')) : defaultWl;
              return sendJson(res, 200, { data });
            }
            if (req.method === 'POST') {
              const payload = await readJsonBody(req);
              const raw = payload?.data || {};
              const cleanList = (arr) => {
                const seen = new Set();
                const out = [];
                for (const item of Array.isArray(arr) ? arr : []) {
                  const handle = String(item?.username || '')
                    .trim()
                    .replace(/^https?:\/\/(www\.)?instagram\.com\//i, '')
                    .replace(/^@+/, '')
                    .split(/[/?#]/)[0]
                    .toLowerCase();
                  if (!handle || seen.has(handle)) continue;
                  seen.add(handle);
                  out.push({
                    username: handle,
                    label: String(item?.label || '').trim(),
                    city_hint: String(item?.city_hint || '').trim(),
                    active: item?.active !== false,
                  });
                }
                return out;
              };
              const cleanWebList = (arr) => {
                const seen = new Set();
                const out = [];
                for (const item of Array.isArray(arr) ? arr : []) {
                  const url = String(item?.url || '').trim();
                  if (!/^https?:\/\//i.test(url)) continue;
                  const normKey = url.toLowerCase().replace(/\/+$/, '');
                  if (seen.has(normKey)) continue;
                  seen.add(normKey);
                  out.push({
                    name: String(item?.name || url).trim(),
                    url,
                    scope_hint: ['Nasional', 'Regional', 'Internasional'].includes(item?.scope_hint)
                      ? item.scope_hint
                      : 'Internasional',
                    active: item?.active !== false,
                  });
                }
                return out;
              };
              const s = raw.settings || {};
              const cleaned = {
                settings: {
                  schedule_note: String(s.schedule_note || defaultWl.settings.schedule_note).trim(),
                  max_posts_per_account: Math.min(15, Math.max(1, Number(s.max_posts_per_account) || 6)),
                  lookback_days: Math.min(30, Math.max(1, Number(s.lookback_days) || 7)),
                  require_human_approval: true,
                },
                dukungan_web: cleanWebList(raw.dukungan_web),
                kegiatan: cleanList(raw.kegiatan),
                dukungan: cleanList(raw.dukungan),
              };
              fs.mkdirSync(path.dirname(wlPath), { recursive: true });
              fs.writeFileSync(wlPath, JSON.stringify(cleaned, null, 2) + '\n', 'utf-8');
              return sendJson(res, 200, { ok: true, data: cleaned });
            }
          }

          // 1g. Live Status & Non-blocking Trigger for Hybrid Directory Ingestion
          if (req.method === 'GET' && pathname === '/ingest-status') {
            return sendJson(res, 200, { ...localIngestJob });
          }

          if (req.method === 'POST' && pathname === '/ingest') {
            if (localIngestJob.running) {
              return sendJson(res, 200, { ok: true, running: true, alreadyRunning: true, mode: localIngestJob.mode, output: localIngestJob.output });
            }
            const payload = await readJsonBody(req);
            const mode = ['all', 'web', 'ig', 'kegiatan', 'dukungan'].includes(payload?.mode) ? payload.mode : 'all';
            const envArgs = fs.existsSync(path.join(root, '.env')) ? ['--env-file=.env'] : [];
            localIngestJob.running = true;
            localIngestJob.mode = mode;
            localIngestJob.startedAt = new Date().toISOString();
            localIngestJob.finishedAt = null;
            localIngestJob.ok = null;
            localIngestJob.error = null;
            localIngestJob.output = `Memulai penarikan lokal (mode: ${mode})...\n`;

            const child = spawn(
              process.execPath,
              [...envArgs, path.join(root, 'scripts', 'ingest-direktori.mjs'), `--mode=${mode}`],
              { cwd: root, env: envWithNode, stdio: ['ignore', 'pipe', 'pipe'] }
            );
            const append = (c) => {
              localIngestJob.output += c.toString('utf-8');
              if (localIngestJob.output.length > 60000) localIngestJob.output = localIngestJob.output.slice(-60000);
            };
            child.stdout.on('data', append);
            child.stderr.on('data', append);
            child.on('error', (err) => {
              localIngestJob.running = false;
              localIngestJob.ok = false;
              localIngestJob.error = err.message;
              localIngestJob.finishedAt = new Date().toISOString();
            });
            child.on('close', (code) => {
              localIngestJob.running = false;
              localIngestJob.ok = code === 0;
              localIngestJob.error = code === 0 ? null : `Proses selesai dengan kode ${code}`;
              localIngestJob.finishedAt = new Date().toISOString();
            });
            return sendJson(res, 200, { ok: true, running: true, mode, output: localIngestJob.output });
          }

          // 2. List Collection Items
          const listMatch = pathname.match(/^\/items\/([a-z-]+)$/);
          if (req.method === 'GET' && listMatch) {
            const col = listMatch[1];
            if (!COLLECTIONS[col]) return sendJson(res, 404, { error: 'Koleksi tidak dikenal' });
            const items = listCollection(root, col, yaml);
            return sendJson(res, 200, { items });
          }

          // 3. Get Single Item
          const itemMatch = pathname.match(/^\/item\/([a-z-]+)\/([^/]+)$/);
          if (req.method === 'GET' && itemMatch) {
            const [, col, slug] = itemMatch;
            const cfg = COLLECTIONS[col];
            if (!cfg) return sendJson(res, 404, { error: 'Koleksi tidak dikenal' });
            const safeSlug = path.basename(slug);
            const fpath = path.join(root, 'src', 'content', col, `${safeSlug}.${cfg.ext}`);
            if (!fs.existsSync(fpath)) return sendJson(res, 404, { error: 'Item tidak ditemukan' });
            const raw = fs.readFileSync(fpath, 'utf-8');
            if (cfg.ext === 'json') {
              return sendJson(res, 200, { slug: safeSlug, collection: col, data: JSON.parse(raw) });
            }
            const parsed = parseMarkdownFile(raw, yaml);
            return sendJson(res, 200, { slug: safeSlug, collection: col, data: parsed.data, body: parsed.body });
          }

          // 4. Create or Update Item
          const saveMatch = pathname.match(/^\/item\/([a-z-]+)$/);
          if (req.method === 'POST' && saveMatch) {
            const col = saveMatch[1];
            const cfg = COLLECTIONS[col];
            if (!cfg) return sendJson(res, 404, { error: 'Koleksi tidak dikenal' });
            const payload = await readJsonBody(req);
            const data = col === 'kegiatan' ? normalizeKegiatanPayload(payload.data || {}) : payload.data || {};
            const err = validateItem(col, data);
            if (err) return sendJson(res, 400, { error: err });

            const slug = path.basename(payload.slug ? slugify(payload.slug) : slugify(data.title));
            const dir = path.join(root, 'src', 'content', col);
            fs.mkdirSync(dir, { recursive: true });
            const targetPath = path.join(dir, `${slug}.${cfg.ext}`);

            if (payload.originalSlug && payload.originalSlug !== slug) {
              const oldPath = path.join(dir, `${path.basename(payload.originalSlug)}.${cfg.ext}`);
              if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath);
            }

            if (cfg.ext === 'json') {
              fs.writeFileSync(targetPath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
            } else {
              const words = (payload.body || '').trim().split(/\s+/).filter(Boolean).length;
              if (!data.reading_time && (col === 'jurnal' || col === 'gagasan' || col === 'jurnal-en' || col === 'gagasan-en')) {
                data.reading_time = Math.max(1, Math.round(words / 200));
              }
              fs.writeFileSync(targetPath, serializeMarkdownFile(data, payload.body || '', yaml), 'utf-8');
            }
            return sendJson(res, 200, { ok: true, slug });
          }

          // 5. Quick Approve Draft -> Published
          if (req.method === 'POST' && pathname === '/approve') {
            const { collection: col, slug } = await readJsonBody(req);
            const cfg = COLLECTIONS[col];
            if (!cfg) return sendJson(res, 404, { error: 'Koleksi tidak dikenal' });
            const fpath = path.join(root, 'src', 'content', col, `${path.basename(slug)}.${cfg.ext}`);
            if (!fs.existsSync(fpath)) return sendJson(res, 404, { error: 'Item tidak ditemukan' });
            const raw = fs.readFileSync(fpath, 'utf-8');
            if (cfg.ext === 'json') {
              const d = JSON.parse(raw);
              const err = validateItem(col, d);
              if (err) return sendJson(res, 400, { error: err });
              d.status = 'published';
              if ('last_verified_at' in d) d.last_verified_at = new Date().toISOString().slice(0, 10);
              fs.writeFileSync(fpath, JSON.stringify(d, null, 2) + '\n', 'utf-8');
            } else {
              const parsed = parseMarkdownFile(raw, yaml);
              parsed.data.status = 'published';
              fs.writeFileSync(fpath, serializeMarkdownFile(parsed.data, parsed.body, yaml), 'utf-8');
            }
            return sendJson(res, 200, { ok: true });
          }

          // 6. Delete Item
          if (req.method === 'DELETE' && itemMatch) {
            const [, col, slug] = itemMatch;
            const cfg = COLLECTIONS[col];
            if (!cfg) return sendJson(res, 404, { error: 'Koleksi tidak dikenal' });
            const fpath = path.join(root, 'src', 'content', col, `${path.basename(slug)}.${cfg.ext}`);
            if (fs.existsSync(fpath)) fs.unlinkSync(fpath);
            return sendJson(res, 200, { ok: true });
          }

          // 7. Upload Image (auto-optimized via macOS sips)
          if (req.method === 'POST' && pathname === '/upload-image') {
            const { filename, base64 } = await readJsonBody(req);
            const ext = (path.extname(filename || '.jpg') || '.jpg').toLowerCase();
            const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
            const cleanName = `${slugify(path.basename(filename || 'foto', ext))}-${Date.now().toString().slice(-4)}${safeExt}`;
            const upDir = path.join(root, 'public', 'images', 'uploads');
            fs.mkdirSync(upDir, { recursive: true });
            const outPath = path.join(upDir, cleanName);
            fs.writeFileSync(outPath, Buffer.from(base64, 'base64'));
            try {
              await execFileAsync('sips', ['-Z', '1400', outPath]);
            } catch {
              // keep original if sips fails
            }
            return sendJson(res, 200, { ok: true, path: `/images/uploads/${cleanName}` });
          }

          // 8. Smart PDF Analyzer (extracts pages, size, first-page cover image, clean filename)
          if (req.method === 'POST' && pathname === '/analyze-pdf') {
            const { filename, base64, kind } = await readJsonBody(req);
            const targetKind = kind === 'publikasi' ? 'publikasi' : 'arsip';
            const cleanSlug = slugify(path.basename(filename || 'dokumen', '.pdf'));
            const pdfDir = path.join(root, 'public', 'files', targetKind);
            fs.mkdirSync(pdfDir, { recursive: true });
            const pdfName = `${cleanSlug}.pdf`;
            const pdfPath = path.join(pdfDir, pdfName);
            const buf = Buffer.from(base64, 'base64');
            fs.writeFileSync(pdfPath, buf);

            const sizeMb = Number((buf.length / (1024 * 1024)).toFixed(2));
            let coverPath = '';
            if (targetKind === 'publikasi') {
              const covDir = path.join(root, 'public', 'images', 'publikasi');
              fs.mkdirSync(covDir, { recursive: true });
              const covOut = path.join(covDir, `${cleanSlug}.jpg`);
              try {
                await execFileAsync('sips', ['-s', 'format', 'jpeg', '-Z', '900', pdfPath, '--out', covOut]);
                coverPath = `/images/publikasi/${cleanSlug}.jpg`;
              } catch {
                coverPath = '/images/design-2025/photo-6.jpg';
              }
            }

            let pages = null;
            let title = path.basename(filename || 'Dokumen', '.pdf').replace(/[_-]+/g, ' ').trim();
            let year = new Date().getFullYear();
            try {
              const { stdout } = await execFileAsync('python3', [
                '-c',
                `import json, sys; from pypdf import PdfReader; r=PdfReader(sys.argv[1], strict=False); m=dict(r.metadata or {}); print(json.dumps({"pages": len(r.pages), "title": str(m.get("/Title") or "")}))`,
                pdfPath,
              ]);
              const parsed = JSON.parse(stdout);
              pages = parsed.pages || null;
              if (parsed.title && parsed.title.length > 4 && !parsed.title.toLowerCase().includes('untitled')) {
                title = parsed.title.trim();
              }
            } catch {
              // ignore pypdf optional error
            }

            return sendJson(res, 200, {
              ok: true,
              slug: cleanSlug,
              title,
              year,
              sizeMb,
              fileSizeLabel: `${sizeMb.toFixed(2)} MB`,
              pages,
              pdfUrl: `/files/${targetKind}/${pdfName}`,
              coverImage: coverPath,
            });
          }

          // 9. Verify Build + Commit + Push to GitHub ("Tayangkan Perubahan")
          if (req.method === 'POST' && pathname === '/publish') {
            const { message } = await readJsonBody(req);
            const commitMsg = (message || 'Pembaruan konten melalui Spektakel Studio').trim();

            await execFileAsync('npm', ['run', 'build'], { cwd: root, env: envWithNode });
            const { stdout: st } = await execFileAsync('git', ['-C', root, 'status', '--short']);
            if (st.trim()) {
              await execFileAsync('git', ['-C', root, 'add', '-A']);
              await execFileAsync('git', ['-C', root, 'commit', '-m', commitMsg]);
            }
            const { stdout: pushOut, stderr: pushErr } = await execFileAsync('git', ['-C', root, 'push', 'origin', 'main']);
            return sendJson(res, 200, {
              ok: true,
              message: 'Build lulus (0 error) dan perubahan berhasil dikirim ke GitHub!',
              detail: (pushOut + '\n' + pushErr).trim(),
            });
          }

          return next();
        } catch (err) {
          return sendJson(res, 500, { error: err?.message || String(err) });
        }
      });
    },
  };
}
