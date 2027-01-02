import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { normalizeKegiatanPayload } from './direktori-normalizer.mjs';

const ingestJob = {
  running: false,
  mode: null,
  startedAt: null,
  finishedAt: null,
  ok: null,
  error: null,
  newFilesCount: 0,
  output: '',
};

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

const COOKIE_NAME = 'spektakel_studio_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days
const RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const RATE_MAX_FAILS = 5;

const loginAttempts = new Map();
// Map<repoRelPath, { action: 'upsert' | 'delete', encoding?: 'utf-8' | 'base64', content?: string }>
const pendingChanges = new Map();

function getStudioConfig() {
  const user = (process.env.STUDIO_USER || 'spektakel').trim();
  const password = (process.env.STUDIO_PASSWORD || '').trim();
  const githubToken = (process.env.GITHUB_TOKEN || '').trim();
  const githubRepo = (process.env.GITHUB_REPO || 'anarkibumi/spektakel-web').trim();
  const githubBranch = (process.env.GITHUB_BRANCH || 'main').trim();
  const rawSecret = (process.env.STUDIO_SESSION_SECRET || '').trim();
  const sessionSecret = rawSecret
    ? rawSecret
    : crypto
        .createHash('sha256')
        .update(`spektakel-studio::${user}::${password}::${githubRepo}`)
        .digest('hex');

  return {
    user,
    password,
    configured: Boolean(password),
    githubToken,
    githubReady: Boolean(githubToken),
    githubRepo,
    githubBranch,
    sessionSecret,
  };
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf-8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlDecode(str) {
  const padded = String(str).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(str).length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf-8');
}

function signSession(username, secret) {
  const now = Math.floor(Date.now() / 1000);
  const payload = { u: username, iat: now, exp: now + SESSION_TTL_SECONDS };
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(crypto.createHmac('sha256', secret).update(body).digest());
  return `${body}.${sig}`;
}

function verifySession(token, secret) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  const expected = base64UrlEncode(crypto.createHmac('sha256', secret).update(body).digest());
  if (!safeEqual(sig, expected)) return null;
  try {
    const payload = JSON.parse(base64UrlDecode(body));
    const now = Math.floor(Date.now() / 1000);
    if (!payload?.u || !payload?.exp || payload.exp < now) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(req) {
  const header = String(req.headers.cookie || '');
  const out = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function isSecureRequest(req) {
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  const host = String(req.headers.host || '');
  return !host.startsWith('localhost') && !host.startsWith('127.0.0.1');
}

function getClientIp(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || req.socket?.remoteAddress || 'unknown';
}

function checkRateLimit(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec) return { blocked: false };
  if (now - rec.firstAt > RATE_WINDOW_MS) {
    loginAttempts.delete(ip);
    return { blocked: false };
  }
  if (rec.count >= RATE_MAX_FAILS) {
    const mins = Math.max(1, Math.ceil((RATE_WINDOW_MS - (now - rec.firstAt)) / 60000));
    return { blocked: true, waitMinutes: mins };
  }
  return { blocked: false };
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (!rec || now - rec.firstAt > RATE_WINDOW_MS) {
    loginAttempts.set(ip, { count: 1, firstAt: now });
  } else {
    rec.count += 1;
  }
}

function clearFailedLogin(ip) {
  loginAttempts.delete(ip);
}

function slugify(text) {
  return (
    String(text || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 85) || 'item'
  );
}

function parseMarkdownFile(raw, yaml) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: raw };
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
      if (size > 25 * 1024 * 1024) {
        reject(new Error('Ukuran berkas terlalu besar (maksimal 25 MB).'));
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const str = Buffer.concat(chunks).toString('utf-8');
        resolve(str ? JSON.parse(str) : {});
      } catch (e) {
        reject(new Error('Format permintaan tidak valid.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, payload, extraHeaders = {}) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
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

function stageTextChange(root, repoRelPath, text) {
  const absPath = path.join(root, repoRelPath);
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, text, 'utf-8');
  pendingChanges.set(repoRelPath, { action: 'upsert', encoding: 'utf-8', content: text });
}

function stageBinaryChange(root, distDir, repoRelPath, publicRelPath, buffer) {
  const absPublic = path.join(root, repoRelPath);
  fs.mkdirSync(path.dirname(absPublic), { recursive: true });
  fs.writeFileSync(absPublic, buffer);

  // Also mirror to dist/ so the newly uploaded image/file previews immediately before rebuild
  if (publicRelPath) {
    const absDist = path.join(distDir, publicRelPath.replace(/^\/+/, ''));
    try {
      fs.mkdirSync(path.dirname(absDist), { recursive: true });
      fs.writeFileSync(absDist, buffer);
    } catch {
      // non-fatal if dist isn't writable
    }
  }

  pendingChanges.set(repoRelPath, {
    action: 'upsert',
    encoding: 'base64',
    content: buffer.toString('base64'),
  });
}

function stageDelete(root, repoRelPath) {
  const absPath = path.join(root, repoRelPath);
  if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
  pendingChanges.set(repoRelPath, { action: 'delete' });
}

async function githubFetch(cfg, apiPath, options = {}) {
  const url = `https://api.github.com/repos/${cfg.githubRepo}${apiPath}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${cfg.githubToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Spektakel-Studio-Online/1.0',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { message: text };
  }
  if (!res.ok) {
    const msg = json?.message || `GitHub HTTP ${res.status}`;
    throw new Error(`GitHub API gagal (${res.status}): ${msg}`);
  }
  return json;
}

async function commitPendingToGitHub(cfg, commitMessage) {
  if (!cfg.githubToken) {
    throw new Error(
      'GITHUB_TOKEN belum dipasang di Railway Variables. Tambahkan token GitHub terlebih dahulu agar Studio Online dapat menayangkan perubahan.'
    );
  }
  if (pendingChanges.size === 0) {
    return {
      ok: true,
      changedCount: 0,
      message: 'Tidak ada perubahan baru yang perlu ditayangkan.',
    };
  }

  const branchRef = `heads/${cfg.githubBranch}`;
  // 1. Get latest commit on target branch
  const refData = await githubFetch(cfg, `/git/ref/${branchRef}`);
  const latestCommitSha = refData.object.sha;

  // 2. Get base tree SHA
  const commitData = await githubFetch(cfg, `/git/commits/${latestCommitSha}`);
  const baseTreeSha = commitData.tree.sha;

  // 3. Build tree entries (create blobs for upserts, null sha for deletes)
  const treeEntries = [];
  for (const [repoRelPath, change] of pendingChanges.entries()) {
    if (change.action === 'delete') {
      treeEntries.push({
        path: repoRelPath,
        mode: '100644',
        type: 'blob',
        sha: null,
      });
    } else {
      const blob = await githubFetch(cfg, '/git/blobs', {
        method: 'POST',
        body: JSON.stringify({
          content: change.content,
          encoding: change.encoding,
        }),
      });
      treeEntries.push({
        path: repoRelPath,
        mode: '100644',
        type: 'blob',
        sha: blob.sha,
      });
    }
  }

  // 4. Create new tree
  const newTree = await githubFetch(cfg, '/git/trees', {
    method: 'POST',
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeEntries,
    }),
  });

  // 5. Create commit
  const newCommit = await githubFetch(cfg, '/git/commits', {
    method: 'POST',
    body: JSON.stringify({
      message: commitMessage,
      tree: newTree.sha,
      parents: [latestCommitSha],
    }),
  });

  // 6. Update branch ref
  await githubFetch(cfg, `/git/refs/${branchRef}`, {
    method: 'PATCH',
    body: JSON.stringify({
      sha: newCommit.sha,
      force: false,
    }),
  });

  const changedCount = pendingChanges.size;
  pendingChanges.clear();

  return {
    ok: true,
    changedCount,
    commitSha: newCommit.sha.slice(0, 7),
    message: `${changedCount} berkas berhasil dikirim ke GitHub (${newCommit.sha.slice(0, 7)})! Railway sedang membangun ulang website (±1,5–2 menit).`,
  };
}

export async function handleOnlineStudioApi(req, res, { root, distDir }) {
  try {
    const cfg = getStudioConfig();
    const reqUrl = new URL(req.url || '/', 'http://localhost');
    const pathname = reqUrl.pathname.replace(/^\/api\/studio/, '') || '/';
    const cookies = parseCookies(req);
    const session = cfg.configured ? verifySession(cookies[COOKIE_NAME], cfg.sessionSecret) : null;

    // 0a. Check session status (public endpoint)
    if (req.method === 'GET' && pathname === '/auth/me') {
      return sendJson(res, 200, {
        mode: 'online',
        configured: cfg.configured,
        githubReady: cfg.githubReady,
        authenticated: Boolean(session),
        user: session?.u || null,
      });
    }

    // 0b. Login endpoint
    if (req.method === 'POST' && pathname === '/auth/login') {
      if (!cfg.configured) {
        return sendJson(res, 503, {
          error: 'Password Studio belum diatur di Railway. Tambahkan STUDIO_PASSWORD di menu Variables Railway terlebih dahulu.',
        });
      }
      const ip = getClientIp(req);
      const limit = checkRateLimit(ip);
      if (limit.blocked) {
        return sendJson(res, 429, {
          error: `Terlalu banyak percobaan login gagal. Coba lagi dalam ${limit.waitMinutes} menit.`,
        });
      }

      const payload = await readJsonBody(req);
      const inputUser = String(payload?.username || '').trim();
      const inputPass = String(payload?.password || '');

      if (!safeEqual(inputUser, cfg.user) || !safeEqual(inputPass, cfg.password)) {
        recordFailedLogin(ip);
        return sendJson(res, 401, { error: 'Username atau password salah.' });
      }

      clearFailedLogin(ip);
      const token = signSession(cfg.user, cfg.sessionSecret);
      const secureFlag = isSecureRequest(req) ? '; Secure' : '';
      const cookie = `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secureFlag}`;
      return sendJson(
        res,
        200,
        { ok: true, user: cfg.user, githubReady: cfg.githubReady },
        { 'Set-Cookie': cookie }
      );
    }

    // 0c. Logout endpoint
    if (req.method === 'POST' && pathname === '/auth/logout') {
      const secureFlag = isSecureRequest(req) ? '; Secure' : '';
      const cookie = `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secureFlag}`;
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie });
    }

    // Auth gate for all data/write endpoints
    if (!cfg.configured) {
      return sendJson(res, 503, {
        error: 'Spektakel Studio Online belum dikonfigurasi (STUDIO_PASSWORD belum diatur di Railway).',
        code: 'NOT_CONFIGURED',
      });
    }
    if (!session) {
      return sendJson(res, 401, {
        error: 'Sesi login tidak ditemukan atau telah berakhir. Silakan masuk kembali.',
        code: 'AUTH_REQUIRED',
      });
    }

    const yaml = await getYaml();

    // 1. Summary Dashboard + Reminders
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
          .forEach((d) =>
            drafts.push({ collection: col, label: COLLECTIONS[col].label, slug: d.slug, title: d.title })
          );
      }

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

      let timAhliCount = 0;
      const timAhliPath = path.join(root, 'src', 'data', 'tim-ahli.json');
      if (fs.existsSync(timAhliPath)) {
        try {
          const arr = JSON.parse(fs.readFileSync(timAhliPath, 'utf-8'));
          if (Array.isArray(arr)) timAhliCount = arr.length;
        } catch {
          // ignore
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

      return sendJson(res, 200, {
        counts,
        drafts,
        reminders,
        inboxCounts: {},
        timAhliCount,
        kontributorCount,
        watchlistCount,
        sumberStats,
        git: {
          dirty: pendingChanges.size,
          ahead: 0,
          mode: 'online',
          githubReady: cfg.githubReady,
        },
      });
    }

    // 1b. Site Copy (ID / EN)
    if (pathname === '/site-copy') {
      const langParam = reqUrl.searchParams.get('lang') === 'en' ? 'en' : 'id';
      const copyFile = langParam === 'en' ? 'site-copy.en.json' : 'site-copy.json';
      const relPath = `src/data/${copyFile}`;
      const absPath = path.join(root, relPath);
      if (req.method === 'GET') {
        if (!fs.existsSync(absPath)) return sendJson(res, 404, { error: `Berkas ${copyFile} tidak ditemukan.` });
        const data = JSON.parse(fs.readFileSync(absPath, 'utf-8'));
        return sendJson(res, 200, { lang: langParam, data });
      }
      if (req.method === 'POST') {
        const payload = await readJsonBody(req);
        const nextData = payload.data;
        if (!nextData || typeof nextData !== 'object' || !nextData.hero || !nextData.tentang_kami || !nextData.footer) {
          return sendJson(res, 400, { error: 'Struktur data teks website tidak lengkap.' });
        }
        stageTextChange(root, relPath, JSON.stringify(nextData, null, 2) + '\n');
        return sendJson(res, 200, { ok: true, lang: langParam, pendingCount: pendingChanges.size });
      }
    }

    // 1c. Tim Ahli
    if (pathname === '/tim-ahli') {
      const relPath = 'src/data/tim-ahli.json';
      const absPath = path.join(root, relPath);
      if (req.method === 'GET') {
        const members = fs.existsSync(absPath) ? JSON.parse(fs.readFileSync(absPath, 'utf-8')) : [];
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
        stageTextChange(root, relPath, JSON.stringify(cleaned, null, 2) + '\n');
        return sendJson(res, 200, { ok: true, count: cleaned.length, pendingCount: pendingChanges.size });
      }
    }

    // 1c-2. Direktori Sumber (src/data/direktori-sumber.json)
    if (pathname === '/sumber') {
      const relPath = 'src/data/direktori-sumber.json';
      const absPath = path.join(root, relPath);
      if (req.method === 'GET') {
        const items = fs.existsSync(absPath) ? JSON.parse(fs.readFileSync(absPath, 'utf-8')) : [];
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
        stageTextChange(root, relPath, JSON.stringify(result.data, null, 2) + '\n');
        return sendJson(res, 200, {
          ok: true,
          count: result.data.length,
          published: result.data.filter((s) => s.status === 'published').length,
          draft: result.data.filter((s) => s.status !== 'published').length,
          pendingCount: pendingChanges.size,
        });
      }
    }

    // 1d. Kontributor Profiles (src/data/kontributor.json)
    if (pathname === '/kontributor') {
      const relPath = 'src/data/kontributor.json';
      const absPath = path.join(root, relPath);
      const loadList = () => (fs.existsSync(absPath) ? JSON.parse(fs.readFileSync(absPath, 'utf-8')) : []);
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
        stageTextChange(root, relPath, JSON.stringify(list, null, 2) + '\n');
        return sendJson(res, 200, { ok: true, slug: targetSlug, pendingCount: pendingChanges.size });
      }
    }

    // 1e. Rekam Jejak English Translations (src/data/rekam-jejak.en.json)
    if (pathname === '/rekam-jejak-en') {
      const relPath = 'src/data/rekam-jejak.en.json';
      const absPath = path.join(root, relPath);
      const loadMap = () => (fs.existsSync(absPath) ? JSON.parse(fs.readFileSync(absPath, 'utf-8')) : {});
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
        stageTextChange(root, relPath, JSON.stringify(enMap, null, 2) + '\n');
        return sendJson(res, 200, { ok: true, slug, pendingCount: pendingChanges.size });
      }
    }

    // 1f. Instagram Watchlist (src/data/ig-watchlist.json)
    if (pathname === '/watchlist') {
      const relPath = 'src/data/ig-watchlist.json';
      const absPath = path.join(root, relPath);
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
        const data = fs.existsSync(absPath) ? JSON.parse(fs.readFileSync(absPath, 'utf-8')) : defaultWl;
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
        stageTextChange(root, relPath, JSON.stringify(cleaned, null, 2) + '\n');
        return sendJson(res, 200, { ok: true, data: cleaned, pendingCount: pendingChanges.size });
      }
    }

    // 1g. Live Status of Background Ingestion Job
    if (req.method === 'GET' && pathname === '/ingest-status') {
      return sendJson(res, 200, {
        ...ingestJob,
        pendingCount: pendingChanges.size,
      });
    }

    // 1h. Trigger Hybrid Directory Ingestion (Non-blocking background job — immune to Railway proxy timeouts)
    if (req.method === 'POST' && pathname === '/ingest') {
      if (!(process.env.GEMINI_API_KEY || '').trim()) {
        return sendJson(res, 400, {
          error: 'GEMINI_API_KEY belum dipasang di Railway Variables. Tambahkan GEMINI_API_KEY di Railway terlebih dahulu.',
        });
      }
      if (ingestJob.running) {
        return sendJson(res, 200, {
          ok: true,
          alreadyRunning: true,
          running: true,
          mode: ingestJob.mode,
          output: ingestJob.output,
        });
      }

      const payload = await readJsonBody(req);
      const mode = ['all', 'web', 'ig', 'kegiatan', 'dukungan'].includes(payload?.mode) ? payload.mode : 'all';

      const snapDir = (dir) => (fs.existsSync(dir) ? new Set(fs.readdirSync(dir)) : new Set());
      const kegDir = path.join(root, 'src', 'content', 'kegiatan');
      const dukDir = path.join(root, 'src', 'content', 'dukungan');
      const imgDir = path.join(root, 'public', 'images', 'direktori');

      const beforeKeg = snapDir(kegDir);
      const beforeDuk = snapDir(dukDir);
      const beforeImg = snapDir(imgDir);

      ingestJob.running = true;
      ingestJob.mode = mode;
      ingestJob.startedAt = new Date().toISOString();
      ingestJob.finishedAt = null;
      ingestJob.ok = null;
      ingestJob.error = null;
      ingestJob.newFilesCount = 0;
      ingestJob.output = `Memulai penarikan (mode: ${mode})...\n`;

      const child = spawn(
        process.execPath,
        [path.join(root, 'scripts', 'ingest-direktori.mjs'), `--mode=${mode}`],
        { cwd: root, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] }
      );

      const appendOut = (chunk) => {
        ingestJob.output += chunk.toString('utf-8');
        if (ingestJob.output.length > 60000) {
          ingestJob.output = ingestJob.output.slice(-60000);
        }
      };
      child.stdout.on('data', appendOut);
      child.stderr.on('data', appendOut);

      child.on('error', (err) => {
        ingestJob.running = false;
        ingestJob.finishedAt = new Date().toISOString();
        ingestJob.ok = false;
        ingestJob.error = err.message;
        appendOut(`\nERROR: ${err.message}\n`);
      });

      child.on('close', (code) => {
        let newFilesCount = 0;
        for (const f of snapDir(kegDir)) {
          if (!beforeKeg.has(f) && f.endsWith('.json')) {
            const txt = fs.readFileSync(path.join(kegDir, f), 'utf-8');
            pendingChanges.set(`src/content/kegiatan/${f}`, { action: 'upsert', encoding: 'utf-8', content: txt });
            newFilesCount++;
          }
        }
        for (const f of snapDir(dukDir)) {
          if (!beforeDuk.has(f) && f.endsWith('.json')) {
            const txt = fs.readFileSync(path.join(dukDir, f), 'utf-8');
            pendingChanges.set(`src/content/dukungan/${f}`, { action: 'upsert', encoding: 'utf-8', content: txt });
            newFilesCount++;
          }
        }
        for (const f of snapDir(imgDir)) {
          if (!beforeImg.has(f)) {
            const buf = fs.readFileSync(path.join(imgDir, f));
            const distImg = path.join(distDir, 'images', 'direktori', f);
            try {
              fs.mkdirSync(path.dirname(distImg), { recursive: true });
              fs.writeFileSync(distImg, buf);
            } catch {
              // non-fatal
            }
            pendingChanges.set(`public/images/direktori/${f}`, {
              action: 'upsert',
              encoding: 'base64',
              content: buf.toString('base64'),
            });
          }
        }

        ingestJob.newFilesCount = newFilesCount;
        ingestJob.running = false;
        ingestJob.finishedAt = new Date().toISOString();
        ingestJob.ok = code === 0;
        ingestJob.error = code === 0 ? null : `Proses selesai dengan kode ${code}`;
      });

      return sendJson(res, 200, {
        ok: true,
        running: true,
        mode,
        output: ingestJob.output,
      });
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
      const cfgCol = COLLECTIONS[col];
      if (!cfgCol) return sendJson(res, 404, { error: 'Koleksi tidak dikenal' });
      const safeSlug = path.basename(slug);
      const fpath = path.join(root, 'src', 'content', col, `${safeSlug}.${cfgCol.ext}`);
      if (!fs.existsSync(fpath)) return sendJson(res, 404, { error: 'Item tidak ditemukan' });
      const raw = fs.readFileSync(fpath, 'utf-8');
      if (cfgCol.ext === 'json') {
        return sendJson(res, 200, { slug: safeSlug, collection: col, data: JSON.parse(raw) });
      }
      const parsed = parseMarkdownFile(raw, yaml);
      return sendJson(res, 200, { slug: safeSlug, collection: col, data: parsed.data, body: parsed.body });
    }

    // 4. Create / Update Item
    const saveMatch = pathname.match(/^\/item\/([a-z-]+)$/);
    if (req.method === 'POST' && saveMatch) {
      const col = saveMatch[1];
      const cfgCol = COLLECTIONS[col];
      if (!cfgCol) return sendJson(res, 404, { error: 'Koleksi tidak dikenal' });
      const payload = await readJsonBody(req);
      const data = col === 'kegiatan' ? normalizeKegiatanPayload(payload.data || {}) : payload.data || {};
      const err = validateItem(col, data);
      if (err) return sendJson(res, 400, { error: err });

      const slug = path.basename(payload.slug ? slugify(payload.slug) : slugify(data.title));
      const relPath = `src/content/${col}/${slug}.${cfgCol.ext}`;

      if (payload.originalSlug && payload.originalSlug !== slug) {
        const oldRel = `src/content/${col}/${path.basename(payload.originalSlug)}.${cfgCol.ext}`;
        stageDelete(root, oldRel);
      }

      if (cfgCol.ext === 'json') {
        stageTextChange(root, relPath, JSON.stringify(data, null, 2) + '\n');
      } else {
        const words = (payload.body || '').trim().split(/\s+/).filter(Boolean).length;
        if (!data.reading_time && (col === 'jurnal' || col === 'gagasan' || col === 'jurnal-en' || col === 'gagasan-en')) {
          data.reading_time = Math.max(1, Math.round(words / 200));
        }
        stageTextChange(root, relPath, serializeMarkdownFile(data, payload.body || '', yaml));
      }
      return sendJson(res, 200, { ok: true, slug, pendingCount: pendingChanges.size });
    }

    // 5. Quick Approve Draft -> Published
    if (req.method === 'POST' && pathname === '/approve') {
      const { collection: col, slug } = await readJsonBody(req);
      const cfgCol = COLLECTIONS[col];
      if (!cfgCol) return sendJson(res, 404, { error: 'Koleksi tidak dikenal' });
      const safeSlug = path.basename(slug);
      const relPath = `src/content/${col}/${safeSlug}.${cfgCol.ext}`;
      const fpath = path.join(root, relPath);
      if (!fs.existsSync(fpath)) return sendJson(res, 404, { error: 'Item tidak ditemukan' });
      const raw = fs.readFileSync(fpath, 'utf-8');
      if (cfgCol.ext === 'json') {
        const d = JSON.parse(raw);
        const err = validateItem(col, d);
        if (err) return sendJson(res, 400, { error: err });
        d.status = 'published';
        if ('last_verified_at' in d) d.last_verified_at = new Date().toISOString().slice(0, 10);
        stageTextChange(root, relPath, JSON.stringify(d, null, 2) + '\n');
      } else {
        const parsed = parseMarkdownFile(raw, yaml);
        parsed.data.status = 'published';
        stageTextChange(root, relPath, serializeMarkdownFile(parsed.data, parsed.body, yaml));
      }
      return sendJson(res, 200, { ok: true, pendingCount: pendingChanges.size });
    }

    // 6. Delete Item
    if (req.method === 'DELETE' && itemMatch) {
      const [, col, slug] = itemMatch;
      const cfgCol = COLLECTIONS[col];
      if (!cfgCol) return sendJson(res, 404, { error: 'Koleksi tidak dikenal' });
      const relPath = `src/content/${col}/${path.basename(slug)}.${cfgCol.ext}`;
      stageDelete(root, relPath);
      return sendJson(res, 200, { ok: true, pendingCount: pendingChanges.size });
    }

    // 7. Upload Image
    if (req.method === 'POST' && pathname === '/upload-image') {
      const { filename, base64 } = await readJsonBody(req);
      if (!base64) return sendJson(res, 400, { error: 'Data gambar kosong.' });
      const ext = (path.extname(filename || '.jpg') || '.jpg').toLowerCase();
      const safeExt = ['.jpg', '.jpeg', '.png', '.webp'].includes(ext) ? ext : '.jpg';
      const cleanName = `${slugify(path.basename(filename || 'foto', ext))}-${Date.now().toString().slice(-4)}${safeExt}`;
      const buf = Buffer.from(base64, 'base64');
      if (buf.length > 8 * 1024 * 1024) {
        return sendJson(res, 400, { error: 'Ukuran gambar melebihi batas 8 MB.' });
      }
      const publicPath = `/images/uploads/${cleanName}`;
      stageBinaryChange(root, distDir, `public/images/uploads/${cleanName}`, publicPath, buf);
      return sendJson(res, 200, { ok: true, path: publicPath, pendingCount: pendingChanges.size });
    }

    // 8. Analyze PDF (pure JS — works cleanly on Linux Railway)
    if (req.method === 'POST' && pathname === '/analyze-pdf') {
      const { filename, base64, kind } = await readJsonBody(req);
      if (!base64) return sendJson(res, 400, { error: 'Data PDF kosong.' });
      const targetKind = kind === 'publikasi' ? 'publikasi' : 'arsip';
      const cleanSlug = slugify(path.basename(filename || 'dokumen', '.pdf'));
      const pdfName = `${cleanSlug}.pdf`;
      const buf = Buffer.from(base64, 'base64');
      const sizeMb = Number((buf.length / (1024 * 1024)).toFixed(2));
      const publicPath = `/files/${targetKind}/${pdfName}`;
      stageBinaryChange(root, distDir, `public/files/${targetKind}/${pdfName}`, publicPath, buf);

      const title = path.basename(filename || 'Dokumen', '.pdf').replace(/[_-]+/g, ' ').trim();
      const year = new Date().getFullYear();

      return sendJson(res, 200, {
        ok: true,
        slug: cleanSlug,
        title,
        year,
        sizeMb,
        fileSizeLabel: `${sizeMb.toFixed(2)} MB`,
        pages: null,
        pdfUrl: publicPath,
        coverImage: targetKind === 'publikasi' ? '/images/design-2025/photo-6.jpg' : '',
        pendingCount: pendingChanges.size,
      });
    }

    // 9. Publish all pending changes to GitHub in 1 atomic commit
    if (req.method === 'POST' && pathname === '/publish') {
      const payload = await readJsonBody(req);
      const commitMsg = (payload?.message || 'Pembaruan konten melalui Spektakel Studio Online').trim();
      const result = await commitPendingToGitHub(cfg, commitMsg);
      return sendJson(res, 200, result);
    }

    return sendJson(res, 404, { error: 'Endpoint Studio tidak ditemukan.' });
  } catch (err) {
    return sendJson(res, 500, { error: err?.message || String(err) });
  }
}
