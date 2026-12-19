import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleApi, HttpError, expireLayaways } from './src/api.js';
import { handlePlatform, PlatformError } from './src/platform.js';
import { db, DATA_DIR } from './src/db.js';
import { ensureDailyBackup } from './src/backup.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3001);
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 5 * 1024 * 1024) {
        reject(new HttpError(413, 'The request is too large.'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function serveStatic(res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.join(PUBLIC, rel);
  if (!file.startsWith(PUBLIC)) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file)] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://' + (req.headers.host || 'localhost'));
  const cookies = parseCookies(req.headers.cookie || '');
  const token = cookies.sid || '';
  const platformToken = cookies.psid || '';

  let user = null;
  if (token) {
    const row = db
      .prepare('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND u.active = 1')
      .get(token);
    if (row) {
      user = {
        id: row.id,
        name: row.name,
        username: row.username,
        role: row.role,
        must_change_pin: row.must_change_pin,
        scope: 'tenant',
      };
      req.sessionToken = token;
    }
  }

  let platformUser = null;
  if (platformToken) {
    const row = db
      .prepare('SELECT p.* FROM platform_sessions s JOIN platform_users p ON p.id = s.user_id WHERE s.token = ? AND p.active = 1')
      .get(platformToken);
    if (row) {
      platformUser = {
        id: row.id,
        name: row.name,
        username: row.username,
        role: 'super',
        must_change_pin: row.must_change_pin,
        scope: 'platform',
      };
      req.platformToken = platformToken;
    }
  }

  if (url.pathname.startsWith('/api/')) {
    try {
      const bodyText = req.method === 'GET' || req.method === 'HEAD' ? '' : await readBody(req);
      let body = {};
      if (bodyText) {
        try {
          body = JSON.parse(bodyText);
        } catch {
          throw new HttpError(400, 'The request body is not valid JSON.');
        }
      }

      if (url.pathname.startsWith('/api/platform/')) {
        try {
          const result = await handlePlatform(req, res, url, body, platformUser);
          if (url.pathname === '/api/platform/login') {
            res.setHeader(
              'set-cookie',
              `psid=${encodeURIComponent(result.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 8}`
            );
            return sendJson(res, 200, { user: result.user });
          }
          if (url.pathname === '/api/platform/logout') {
            res.setHeader('set-cookie', 'psid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
            return sendJson(res, 200, { ok: true });
          }
          return sendJson(res, 200, result === undefined ? { ok: true } : result);
        } catch (err) {
          const status = err instanceof PlatformError || err instanceof HttpError ? err.status : 500;
          if (status === 500) console.error(err);
          return sendJson(res, status, { error: err.message || 'Server error', ...(err.extra || {}) });
        }
      }

      const result = await handleApi(req, res, url, body, user);

      if (url.pathname === '/api/login') {
        res.setHeader(
          'set-cookie',
          `sid=${encodeURIComponent(result.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 12}`
        );
        return sendJson(res, 200, { user: result.user });
      }
      if (url.pathname === '/api/logout') {
        res.setHeader('set-cookie', 'sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0');
        return sendJson(res, 200, { ok: true });
      }
      if (url.pathname === '/api/labels.csv' && result && result.csv) {
        res.writeHead(200, {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': 'attachment; filename="' + (result.filename || 'labels.csv') + '"',
        });
        return res.end(result.csv);
      }
      return sendJson(res, 200, result === undefined ? { ok: true } : result);
    } catch (err) {
      const status = err instanceof HttpError ? err.status : 500;
      if (status === 500) console.error(err);
      return sendJson(res, status, { error: err.message || 'Server error', ...(err.extra || {}) });
    }
  }

  serveStatic(res, url.pathname);
});

// One backup a day (or one an hour in hourly mode). The check runs every 5 minutes.
function dailyBackup() {
  try {
    const made = ensureDailyBackup();
    if (made) console.log('  Backup saved: ' + made.file);
  } catch (err) {
    console.error('  The backup did not run: ' + err.message);
  }
}

// Release reserved stock when a layaway passes its expiry date.
function housekeeping() {
  try {
    const n = expireLayaways();
    if (n) console.log('  ' + n + ' layaway(s) expired; pieces went back to stock.');
  } catch (err) {
    console.error('  Layaway check failed: ' + err.message);
  }
}

server.listen(PORT, HOST, () => {
  dailyBackup();
  housekeeping();
  setInterval(dailyBackup, 5 * 60 * 1000).unref();
  setInterval(housekeeping, 60 * 1000).unref();
  console.log('');
  console.log('  Shop POS is running.');
  console.log('  Open this address in a browser:  http://localhost:' + PORT);
  console.log('  Data folder: ' + DATA_DIR);
  console.log('  Stop the server: press Ctrl+C in this window.');
  console.log('');
});
