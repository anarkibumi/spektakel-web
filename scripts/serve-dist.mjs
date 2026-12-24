import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DIST_DIR = path.resolve(process.cwd(), 'dist');
const PORT = Number(process.env.PORT || 4321);
const HOST = process.env.HOST || '0.0.0.0';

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

function sendFile(req, res, filePath, statusCode = 200) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const urlPath = new URL(req.url || '/', 'http://localhost').pathname;

  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', statusCode === 404 ? 'no-store' : cacheControlFor(urlPath, ext));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (req.method === 'HEAD') {
    res.statusCode = statusCode;
    res.end();
    return;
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

const server = http.createServer((req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405;
    res.end('Method Not Allowed');
    return;
  }

  const reqUrl = new URL(req.url || '/', 'http://localhost');
  const pathname = reqUrl.pathname;

  if (pathname === '/healthz') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: true, service: 'spektakel-web' }));
    return;
  }

  const found = resolveFile(pathname);
  if (found) {
    return sendFile(req, res, found.filePath, 200);
  }

  const notFoundPage = path.join(DIST_DIR, '404.html');
  if (fs.existsSync(notFoundPage)) {
    return sendFile(req, res, notFoundPage, 404);
  }

  res.statusCode = 404;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end('404 — Halaman tidak ditemukan');
});

server.listen(PORT, HOST, () => {
  console.log(`[spektakel-web] Serving dist/ on http://${HOST}:${PORT}`);
});
