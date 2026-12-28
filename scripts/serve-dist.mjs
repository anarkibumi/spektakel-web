import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { handleOnlineStudioApi } from './studio-online-api.mjs';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const PORT = Number(process.env.PORT || 4321);
const HOST = process.env.HOST || '0.0.0.0';

const STAGING_PASSWORD = (process.env.STAGING_PASSWORD || '').trim();
const STAGING_USER = (process.env.STAGING_USER || 'spektakel').trim();
const IS_STAGING =
  Boolean(STAGING_PASSWORD) ||
  ['1', 'true', 'yes'].includes(String(process.env.STAGING_MODE || '').trim().toLowerCase());

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.pdf': 'application/pdf',
  '.yml': 'text/yaml; charset=utf-8',
  '.yaml': 'text/yaml; charset=utf-8',
};

const COMPRESSIBLE = new Set([
  '.html',
  '.css',
  '.js',
  '.mjs',
  '.json',
  '.xml',
  '.txt',
  '.svg',
  '.yml',
  '.yaml',
]);

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function checkBasicAuth(req) {
  if (!STAGING_PASSWORD) return true;
  const auth = String(req.headers['authorization'] || '');
  if (!auth.startsWith('Basic ')) return false;
  let decoded = '';
  try {
    decoded = Buffer.from(auth.slice(6), 'base64').toString('utf-8');
  } catch {
    return false;
  }
  const colonIdx = decoded.indexOf(':');
  if (colonIdx < 0) return false;
  const user = decoded.slice(0, colonIdx);
  const pass = decoded.slice(colonIdx + 1);
  return safeEqual(user, STAGING_USER) && safeEqual(pass, STAGING_PASSWORD);
}

function resolveFile(urlPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }

  const normalized = path.posix.normalize(decoded);
  if (normalized.includes('..')) return null;

  const rel = normalized.replace(/^\/+/, '');
  const candidates = [];

  if (!rel) {
    candidates.push(path.join(DIST_DIR, 'index.html'));
  } else {
    const exact = path.join(DIST_DIR, rel);
    candidates.push(exact);
    candidates.push(path.join(exact, 'index.html'));
    candidates.push(`${exact}.html`);
  }

  for (const cand of candidates) {
    if (!cand.startsWith(DIST_DIR)) continue;
    try {
      const st = fs.statSync(cand);
      if (st.isFile()) return { filePath: cand, stat: st };
    } catch {
      // continue
    }
  }
  return null;
}

function cacheControlFor(urlPath, ext) {
  if (IS_STAGING) {
    if (['.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg', '.ico'].includes(ext)) {
      return 'public, max-age=300';
    }
    return 'private, no-store';
  }
  if (urlPath.startsWith('/_astro/')) {
    return 'public, max-age=31536000, immutable';
  }
  if (['.jpg', '.jpeg', '.png', '.webp', '.svg', '.woff', '.woff2', '.ico'].includes(ext)) {
    return 'public, max-age=2592000';
  }
  if (ext === '.html') {
    return 'public, max-age=0, must-revalidate';
  }
  return 'public, max-age=3600';
}

function getRequestOrigin(req) {
  const rawHost = String(req.headers['x-forwarded-host'] || req.headers['host'] || '')
    .split(',')[0]
    .trim();
  if (!rawHost) return null;
  const isLocal = rawHost.startsWith('localhost') || rawHost.startsWith('127.0.0.1');
  const rawProto = String(req.headers['x-forwarded-proto'] || (isLocal ? 'http' : 'https'))
    .split(',')[0]
    .trim()
    .toLowerCase();
  const proto = rawProto === 'http' ? 'http' : 'https';
  return `${proto}://${rawHost}`;
}

function sendBuffer(req, res, buf, ext, statusCode) {
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (COMPRESSIBLE.has(ext) && acceptEnc.includes('br')) {
    res.setHeader('Content-Encoding', 'br');
    res.setHeader('Vary', 'Accept-Encoding');
    res.statusCode = statusCode;
    zlib.brotliCompress(buf, (err, compressed) => {
      if (err) {
        res.statusCode = 500;
        res.end('Internal Server Error');
        return;
      }
      res.end(compressed);
    });
  } else if (COMPRESSIBLE.has(ext) && acceptEnc.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.statusCode = statusCode;
    zlib.gzip(buf, (err, compressed) => {
      if (err) {
        res.statusCode = 500;
        res.end('Internal Server Error');
        return;
      }
      res.end(compressed);
    });
  } else {
    res.statusCode = statusCode;
    res.end(buf);
  }
}

function sendFile(req, res, filePath, statusCode = 200) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const urlPath = new URL(req.url || '/', 'http://localhost').pathname;

  const isPrivateRoute = urlPath === '/studio' || urlPath.startsWith('/studio/') || urlPath === '/admin' || urlPath.startsWith('/admin/');
  res.setHeader('Content-Type', contentType);
  res.setHeader(
    'Cache-Control',
    statusCode === 404 || isPrivateRoute ? 'private, no-store' : cacheControlFor(urlPath, ext)
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  if (IS_STAGING || isPrivateRoute) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }

  if (req.method === 'HEAD') {
    res.statusCode = statusCode;
    res.end();
    return;
  }

  // In staging mode (e.g. preview.spektakel.id), rewrite canonical production origin
  // in HTML meta tags (og:image, twitter:image, og:url) to the active staging origin
  // so social link previews (WhatsApp, Telegram, LinkedIn, X) fetch live staging images.
  if (IS_STAGING && ext === '.html') {
    const reqOrigin = getRequestOrigin(req);
    if (reqOrigin && reqOrigin !== 'https://www.spektakel.id') {
      fs.readFile(filePath, 'utf-8', (err, html) => {
        if (err) {
          if (!res.headersSent) {
            res.statusCode = 500;
            res.end('Internal Server Error');
          }
          return;
        }
        const rewritten = html.replaceAll('https://www.spektakel.id', reqOrigin);
        sendBuffer(req, res, Buffer.from(rewritten, 'utf-8'), ext, statusCode);
      });
      return;
    }
  }

  const acceptEnc = String(req.headers['accept-encoding'] || '');
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) {
      res.statusCode = 500;
      res.end('Internal Server Error');
    }
  });

  if (COMPRESSIBLE.has(ext) && acceptEnc.includes('br')) {
    res.setHeader('Content-Encoding', 'br');
    res.setHeader('Vary', 'Accept-Encoding');
    res.statusCode = statusCode;
    stream.pipe(zlib.createBrotliCompress()).pipe(res);
  } else if (COMPRESSIBLE.has(ext) && acceptEnc.includes('gzip')) {
    res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Vary', 'Accept-Encoding');
    res.statusCode = statusCode;
    stream.pipe(zlib.createGzip()).pipe(res);
  } else {
    res.statusCode = statusCode;
    stream.pipe(res);
  }
}

const LEGACY_STATIC_REDIRECTS = new Map([
  ['/terbaru', '/jurnal-budaya'],
  ['/page/tentang-kami', '/tentang-kami'],
  ['/page/bekerja-sama-dengan-kami', '/tentang-kami'],
  ['/page/menulis-untuk-kami', '/tentang-kami'],
  ['/page/faq', '/tentang-kami'],
  ['/page/kebijakan-privasi', '/tentang-kami'],
  ['/page/kontributor', '/kontributor'],
  ['/rubrik/sorotan', '/jurnal-budaya?rubrik=sorotan'],
  ['/rubrik/ini-indonesia', '/jurnal-budaya?rubrik=ini-indonesia'],
  ['/rubrik/eksplorasi', '/jurnal-budaya?rubrik=eksplorasi'],
  ['/rubrik/opini', '/gagasan'],
  ['/sorotan', '/jurnal-budaya?rubrik=sorotan'],
  ['/ini-indonesia', '/jurnal-budaya?rubrik=ini-indonesia'],
  ['/eksplorasi', '/jurnal-budaya?rubrik=eksplorasi'],
  ['/opini', '/gagasan'],
]);

function hasDistPage(routePrefix, slug) {
  const target = path.join(DIST_DIR, routePrefix, slug, 'index.html');
  if (!target.startsWith(DIST_DIR)) return false;
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

function resolveLegacyRedirect(urlPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  const trimmed = decoded.length > 1 ? decoded.replace(/\/+$/, '') : decoded;
  const lower = trimmed.toLowerCase();

  if (LEGACY_STATIC_REDIRECTS.has(lower)) {
    return LEGACY_STATIC_REDIRECTS.get(lower);
  }

  // Legacy Jurnal Budaya article paths: /sorotan/<slug>, /ini-indonesia/<slug>, /eksplorasi/<slug>, /budaya-teknologi/<slug>
  const jurnalMatch = trimmed.match(/^\/(?:sorotan|ini-indonesia|eksplorasi|budaya-teknologi)\/([a-z0-9-]+)$/i);
  if (jurnalMatch) {
    const slug = jurnalMatch[1].toLowerCase();
    if (hasDistPage('jurnal-budaya', slug)) return `/jurnal-budaya/${slug}`;
    if (hasDistPage('gagasan', slug)) return `/gagasan/${slug}`;
    return null;
  }

  // Legacy Gagasan / Opini article paths: /opini/<slug>
  const opiniMatch = trimmed.match(/^\/opini\/([a-z0-9-]+)$/i);
  if (opiniMatch) {
    const slug = opiniMatch[1].toLowerCase();
    if (hasDistPage('gagasan', slug)) return `/gagasan/${slug}`;
    if (hasDistPage('jurnal-budaya', slug)) return `/jurnal-budaya/${slug}`;
    return null;
  }

  // Legacy contributor profile paths: /author/<slug>
  const authorMatch = trimmed.match(/^\/author\/([a-z0-9-]+)$/i);
  if (authorMatch) {
    const slug = authorMatch[1].toLowerCase();
    return `/kontributor#${slug}`;
  }

  return null;
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || '/', 'http://localhost');
  const pathname = reqUrl.pathname;

  // Online Spektakel Studio API (authenticated via HttpOnly signed cookie)
  if (pathname.startsWith('/api/studio/') || pathname === '/api/studio') {
    if (!['GET', 'POST', 'DELETE'].includes(req.method || '')) {
      res.statusCode = 405;
      res.end('Method Not Allowed');
      return;
    }
    handleOnlineStudioApi(req, res, { root: ROOT_DIR, distDir: DIST_DIR });
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end('Method Not Allowed');
    return;
  }

  // Always allow Railway health checks without Basic Auth
  if (pathname === '/healthz') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (IS_STAGING) res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.end(JSON.stringify({ ok: true, service: 'spektakel-web', mode: IS_STAGING ? 'staging-private' : 'production' }));
    return;
  }

  // Single dashboard door: redirect legacy /admin to /studio
  if (pathname === '/admin' || pathname === '/admin/') {
    res.statusCode = 302;
    res.setHeader('Location', '/studio');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.end();
    return;
  }

  // Block search engine crawlers strictly while in Staging mode
  if (IS_STAGING && pathname === '/robots.txt') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.end('User-agent: *\nDisallow: /\n');
    return;
  }

  // Enforce Basic Auth when STAGING_PASSWORD is set
  if (!checkBasicAuth(req)) {
    res.statusCode = 401;
    res.setHeader('WWW-Authenticate', 'Basic realm="Spektakel Staging (Privat)", charset="UTF-8"');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.end('Akses dibatasi — Situs pratinjau privat Spektakel.');
    return;
  }

  const found = resolveFile(pathname);
  if (found) {
    return sendFile(req, res, found.filePath, 200);
  }

  // 301 Permanent Redirects for legacy pre-v1.0.0 Spektakel URLs
  const legacyTarget = resolveLegacyRedirect(pathname);
  if (legacyTarget) {
    res.statusCode = 301;
    res.setHeader('Location', legacyTarget);
    res.setHeader('Cache-Control', IS_STAGING ? 'private, no-store' : 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (IS_STAGING) res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    res.end();
    return;
  }

  const notFoundPage = path.join(DIST_DIR, '404.html');
  if (fs.existsSync(notFoundPage)) {
    return sendFile(req, res, notFoundPage, 404);
  }

  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  if (IS_STAGING) res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.end('404 — Halaman tidak ditemukan');
});

server.listen(PORT, HOST, () => {
  console.log(`[spektakel-web] Serving dist/ on http://${HOST}:${PORT} (mode: ${IS_STAGING ? 'STAGING-PRIVATE' : 'PRODUCTION'})`);
});
