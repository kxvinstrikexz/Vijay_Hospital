import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// Load .env file if present (without overriding existing process.env vars)
function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const raw = fs.readFileSync(envPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;
    const key = trimmed.slice(0, eqIndex).trim();
    let value = trimmed.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env'));

const PORT = Number(process.env.PORT || 3001);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const FORCE_SECURE_COOKIE = process.env.COOKIE_SECURE === 'true';
const ALLOWED_ORIGIN = (process.env.ALLOWED_ORIGIN || '').trim();
const DATA_DIR = path.resolve(ROOT_DIR, process.env.DATA_DIR || './data');
const DIST_DIR = path.join(ROOT_DIR, 'dist');

const AVAILABILITY_FILE = path.join(DATA_DIR, 'availability.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

const SESSION_COOKIE_NAME = 'vh_doctor_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const VALID_STATUSES = new Set(['ACTIVE', 'INACTIVE', 'OFF']);

const DOCTOR_USER_ID = (process.env.DOCTOR_USER_ID || 'Admin').trim();

// Prepare password hash in memory — never store plaintext password
function scryptHash(password, saltHex) {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

function buildConfiguredPasswordHash() {
  const configuredHash = (process.env.DOCTOR_PASSWORD_HASH || '').trim();
  if (configuredHash) {
    const parts = configuredHash.split(':');
    if (parts.length !== 3 || parts[0] !== 'scrypt' || !parts[1] || !parts[2]) {
      console.error('[auth] Invalid DOCTOR_PASSWORD_HASH format. Expected scrypt:<salt>:<hash>.');
      return null;
    }
    return configuredHash;
  }

  const plainPassword = process.env.DOCTOR_PASSWORD || '';
  if (plainPassword.length > 0) {
    const salt = crypto.randomBytes(16).toString('hex');
    const derived = scryptHash(plainPassword, salt);
    return `scrypt:${salt}:${derived}`;
  }

  return null;
}

const PASSWORD_HASH = buildConfiguredPasswordHash();
if (!PASSWORD_HASH) {
  console.warn(
    '[auth] WARNING: Neither DOCTOR_PASSWORD_HASH nor DOCTOR_PASSWORD is set. ' +
      'Doctor Portal login will be disabled until configured in environment variables.'
  );
}

// Ensure data directory exists
fs.mkdirSync(DATA_DIR, { recursive: true });

function atomicWriteJson(filePath, data) {
  const tmpPath = `${filePath}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

// Persisted Availability State
function sanitizeExpectedTime(raw, status) {
  if (status !== 'INACTIVE' || typeof raw !== 'string' || !raw.trim()) {
    return null;
  }
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return null;
  if (parsed <= Date.now()) return null;
  return new Date(parsed).toISOString();
}

function loadAvailability() {
  try {
    if (fs.existsSync(AVAILABILITY_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(AVAILABILITY_FILE, 'utf8'));
      if (parsed && VALID_STATUSES.has(parsed.status)) {
        return {
          status: parsed.status,
          expectedAvailableAt: sanitizeExpectedTime(parsed.expectedAvailableAt, parsed.status),
          updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
          updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : DOCTOR_USER_ID,
        };
      }
    }
  } catch (err) {
    console.error('[storage] Failed to read availability file:', err.message);
  }
  const initial = {
    status: 'OFF',
    expectedAvailableAt: null,
    updatedAt: new Date().toISOString(),
    updatedBy: 'System',
  };
  atomicWriteJson(AVAILABILITY_FILE, initial);
  return initial;
}

let availabilityState = loadAvailability();

function saveAvailability(nextStatus, nextExpectedAt, updatedBy) {
  const expectedAvailableAt =
    nextStatus === 'INACTIVE' && nextExpectedAt ? new Date(nextExpectedAt).toISOString() : null;
  availabilityState = {
    status: nextStatus,
    expectedAvailableAt,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };
  atomicWriteJson(AVAILABILITY_FILE, availabilityState);
  broadcastAvailability();
  return availabilityState;
}

// Persisted Server-Side Sessions (stored as SHA-256 hash of cookie token)
function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function loadSessions() {
  const map = new Map();
  try {
    if (fs.existsSync(SESSIONS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(SESSIONS_FILE, 'utf8'));
      const now = Date.now();
      if (parsed && typeof parsed === 'object') {
        for (const [tokenHash, session] of Object.entries(parsed)) {
          if (session && typeof session.expiresAt === 'number' && session.expiresAt > now) {
            map.set(tokenHash, session);
          }
        }
      }
    }
  } catch (err) {
    console.error('[storage] Failed to read sessions file:', err.message);
  }
  return map;
}

const sessions = loadSessions();

function persistSessions() {
  const obj = {};
  const now = Date.now();
  for (const [tokenHash, session] of sessions.entries()) {
    if (session.expiresAt > now) {
      obj[tokenHash] = session;
    } else {
      sessions.delete(tokenHash);
    }
  }
  atomicWriteJson(SESSIONS_FILE, obj);
}

// Periodically prune expired sessions every 30 minutes
setInterval(() => {
  const before = sessions.size;
  persistSessions();
  if (sessions.size !== before) {
    // Silent cleanup
  }
}, 30 * 60 * 1000).unref();

// Rate limiter for login endpoint (IP -> timestamps[])
const loginAttempts = new Map();
const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 12;

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress || 'unknown';
}

function isRateLimited(ip) {
  const now = Date.now();
  const attempts = (loginAttempts.get(ip) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  loginAttempts.set(ip, attempts);
  return attempts.length >= MAX_LOGIN_ATTEMPTS;
}

function recordFailedLogin(ip) {
  const now = Date.now();
  const attempts = (loginAttempts.get(ip) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  attempts.push(now);
  loginAttempts.set(ip, attempts);
}

function clearLoginAttempts(ip) {
  loginAttempts.delete(ip);
}

// Real-time SSE clients
const sseClients = new Set();

function publicAvailabilityPayload() {
  const activeExpected = sanitizeExpectedTime(
    availabilityState.expectedAvailableAt,
    availabilityState.status
  );
  return {
    status: availabilityState.status,
    expectedAvailableAt: activeExpected,
    updatedAt: availabilityState.updatedAt,
  };
}

function broadcastAvailability() {
  const payload = `data: ${JSON.stringify(publicAvailabilityPayload())}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

// SSE keep-alive heartbeat every 25 seconds
setInterval(() => {
  for (const res of sseClients) {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      sseClients.delete(res);
    }
  }
}, 25000).unref();

// HTTP Helpers
function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

function setCorsHeaders(req, res) {
  if (!ALLOWED_ORIGIN) return;
  const origin = req.headers.origin;
  if (origin === ALLOWED_ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', ALLOWED_ORIGIN);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Vary', 'Origin');
  }
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function parseCookies(req) {
  const header = req.headers.cookie;
  const cookies = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function isSecureRequest(req) {
  if (FORCE_SECURE_COOKIE) return true;
  if (IS_PRODUCTION) return true;
  return req.headers['x-forwarded-proto'] === 'https';
}

function buildSessionCookie(req, token, maxAgeSeconds) {
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isSecureRequest(req)) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

function getAuthenticatedSession(req) {
  const cookies = parseCookies(req);
  const rawToken = cookies[SESSION_COOKIE_NAME];
  if (!rawToken) return null;
  const tokenHash = hashToken(rawToken);
  const session = sessions.get(tokenHash);
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(tokenHash);
    persistSessions();
    return null;
  }
  return { tokenHash, session };
}

function readJsonBody(req, maxBytes = 8192) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}

function safeEqualString(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function verifyPassword(password, storedHash) {
  const [, saltHex, hashHex] = storedHash.split(':');
  const derivedHex = scryptHash(password, saltHex);
  const bufDerived = Buffer.from(derivedHex, 'hex');
  const bufStored = Buffer.from(hashHex, 'hex');
  if (bufDerived.length !== bufStored.length) return false;
  return crypto.timingSafeEqual(bufDerived, bufStored);
}

// MIME types for static serving of `dist/`
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req, res, pathname) {
  if (!fs.existsSync(DIST_DIR)) {
    sendJson(res, 404, { error: 'Frontend build not found. Run `npm run build` first.' });
    return;
  }

  let safePath = path.normalize(pathname).replace(/^(\.\.(\/|\\|$))+/, '');
  let filePath = path.join(DIST_DIR, safePath);

  if (!filePath.startsWith(DIST_DIR)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const isHashedAsset = pathname.startsWith('/assets/');
    res.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': isHashedAsset ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    fs.createReadStream(filePath).pipe(res);
    return;
  }

  // SPA fallback to index.html for client-side routes (/doctor-portal, /doctor/dashboard, etc.)
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (fs.existsSync(indexHtml)) {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(indexHtml).pipe(res);
    return;
  }

  sendJson(res, 404, { error: 'Not found' });
}

const server = http.createServer(async (req, res) => {
  setSecurityHeaders(res);
  setCorsHeaders(req, res);

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const pathname = reqUrl.pathname;

  try {
    // --- Health check ---
    if (pathname === '/api/health' && req.method === 'GET') {
      return sendJson(res, 200, { ok: true, authConfigured: Boolean(PASSWORD_HASH) });
    }

    // --- Public: Get current availability ---
    if (pathname === '/api/availability' && req.method === 'GET') {
      return sendJson(res, 200, publicAvailabilityPayload());
    }

    // --- Public: Real-time SSE stream for live availability sync ---
    if (pathname === '/api/availability/stream' && req.method === 'GET') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.flushHeaders?.();
      res.write('retry: 3000\n');
      res.write(`data: ${JSON.stringify(publicAvailabilityPayload())}\n\n`);
      sseClients.add(res);
      req.on('close', () => {
        sseClients.delete(res);
      });
      return;
    }

    // --- Auth: Login ---
    if (pathname === '/api/auth/login' && req.method === 'POST') {
      if (!PASSWORD_HASH) {
        return sendJson(res, 503, {
          error: 'Doctor Portal authentication is not configured on the server.',
        });
      }

      const ip = getClientIp(req);
      if (isRateLimited(ip)) {
        return sendJson(res, 429, {
          error: 'Too many login attempts. Please wait 15 minutes and try again.',
        });
      }

      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return sendJson(res, 400, { error: 'Invalid request payload.' });
      }

      const userId = typeof body.userId === 'string' ? body.userId.trim() : '';
      const password = typeof body.password === 'string' ? body.password : '';

      if (!userId || !password) {
        return sendJson(res, 400, { error: 'Please enter both User ID and Password.' });
      }

      const userMatch = safeEqualString(userId, DOCTOR_USER_ID);
      const passMatch = verifyPassword(password, PASSWORD_HASH);

      if (!userMatch || !passMatch) {
        recordFailedLogin(ip);
        return sendJson(res, 401, { error: 'Invalid User ID or Password.' });
      }

      clearLoginAttempts(ip);

      // Create cryptographically secure 7-day server-side session
      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = hashToken(rawToken);
      const now = Date.now();
      const expiresAt = now + SESSION_TTL_MS;

      sessions.set(tokenHash, {
        userId: DOCTOR_USER_ID,
        createdAt: now,
        expiresAt,
      });
      persistSessions();

      return sendJson(
        res,
        200,
        {
          authenticated: true,
          userId: DOCTOR_USER_ID,
          expiresAt: new Date(expiresAt).toISOString(),
        },
        {
          'Set-Cookie': buildSessionCookie(req, rawToken, SESSION_TTL_SECONDS),
        }
      );
    }

    // --- Auth: Check current session ---
    if (pathname === '/api/auth/me' && req.method === 'GET') {
      const auth = getAuthenticatedSession(req);
      if (!auth) {
        return sendJson(res, 401, { authenticated: false });
      }
      return sendJson(res, 200, {
        authenticated: true,
        userId: auth.session.userId,
        expiresAt: new Date(auth.session.expiresAt).toISOString(),
      });
    }

    // --- Auth: Logout (invalidates server-side session & clears cookie) ---
    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      const auth = getAuthenticatedSession(req);
      if (auth) {
        sessions.delete(auth.tokenHash);
        persistSessions();
      }
      return sendJson(
        res,
        200,
        { ok: true },
        {
          'Set-Cookie': buildSessionCookie(req, '', 0),
        }
      );
    }

    // --- Protected: Get full availability metadata for dashboard ---
    if (pathname === '/api/doctor/availability' && req.method === 'GET') {
      const auth = getAuthenticatedSession(req);
      if (!auth) {
        return sendJson(res, 401, { error: 'Authentication required.' });
      }
      const activeExpected = sanitizeExpectedTime(
        availabilityState.expectedAvailableAt,
        availabilityState.status
      );
      return sendJson(res, 200, {
        ...availabilityState,
        expectedAvailableAt: activeExpected,
      });
    }

    // --- Protected: Update availability status ---
    if (pathname === '/api/availability' && (req.method === 'PUT' || req.method === 'POST')) {
      const auth = getAuthenticatedSession(req);
      if (!auth) {
        return sendJson(res, 401, { error: 'Authentication required. Please sign in again.' });
      }

      let body;
      try {
        body = await readJsonBody(req);
      } catch {
        return sendJson(res, 400, { error: 'Invalid request payload.' });
      }

      const nextStatus = typeof body.status === 'string' ? body.status.toUpperCase() : '';
      if (!VALID_STATUSES.has(nextStatus)) {
        return sendJson(res, 400, {
          error: 'Invalid status. Allowed values are ACTIVE, INACTIVE, or OFF.',
        });
      }

      let nextExpectedAt = null;
      if (nextStatus === 'INACTIVE' && body.expectedAvailableAt != null && body.expectedAvailableAt !== '') {
        if (typeof body.expectedAvailableAt !== 'string') {
          return sendJson(res, 400, {
            error: 'Invalid expected availability time format.',
          });
        }
        const parsedMs = Date.parse(body.expectedAvailableAt);
        if (Number.isNaN(parsedMs)) {
          return sendJson(res, 400, {
            error: 'Invalid expected availability time format.',
          });
        }
        if (parsedMs <= Date.now()) {
          return sendJson(res, 400, {
            error: 'Expected availability time must be in the future.',
          });
        }
        nextExpectedAt = new Date(parsedMs).toISOString();
      }

      const saved = saveAvailability(nextStatus, nextExpectedAt, auth.session.userId);
      return sendJson(res, 200, saved);
    }

    // --- Unknown API route ---
    if (pathname.startsWith('/api/')) {
      return sendJson(res, 404, { error: 'API endpoint not found.' });
    }

    // --- Serve built frontend assets (production) ---
    if (req.method === 'GET' || req.method === 'HEAD') {
      return serveStatic(req, res, pathname);
    }

    return sendJson(res, 405, { error: 'Method not allowed.' });
  } catch (err) {
    console.error('[server] Unexpected error:', err.message);
    if (!res.headersSent) {
      return sendJson(res, 500, { error: 'Internal server error.' });
    }
    res.end();
  }
});

server.listen(PORT, () => {
  console.log(`[server] Vijay Hospital API listening on http://localhost:${PORT}`);
});
