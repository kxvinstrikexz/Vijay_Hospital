import crypto from 'node:crypto';

export const SESSION_COOKIE_NAME = 'vh_doctor_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
export const SESSION_TTL_MS = SESSION_TTL_SECONDS * 1000;

export function getDoctorUserId() {
  return (process.env.DOCTOR_USER_ID || 'Admin').trim();
}

function scryptHash(password, saltHex) {
  return crypto.scryptSync(password, saltHex, 64).toString('hex');
}

export function getConfiguredPasswordHash() {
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
    return `scrypt:${salt}:${scryptHash(plainPassword, salt)}`;
  }

  return null;
}

export function safeEqualString(a, b) {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyPassword(password, storedHash) {
  const [, saltHex, hashHex] = storedHash.split(':');
  const derivedHex = scryptHash(password, saltHex);
  const bufDerived = Buffer.from(derivedHex, 'hex');
  const bufStored = Buffer.from(hashHex, 'hex');
  if (bufDerived.length !== bufStored.length) return false;
  return crypto.timingSafeEqual(bufDerived, bufStored);
}

function getSigningSecret() {
  if (process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16) {
    return process.env.SESSION_SECRET.trim();
  }
  const basis =
    (process.env.DOCTOR_PASSWORD_HASH || '').trim() ||
    (process.env.DOCTOR_PASSWORD || '').trim();
  if (!basis) return null;
  return crypto.createHash('sha256').update(`vh-session-v1:${basis}`).digest('hex');
}

function signPayload(payloadB64, secret) {
  return crypto.createHmac('sha256', secret).update(payloadB64).digest('base64url');
}

export function createSessionToken(userId) {
  const secret = getSigningSecret();
  if (!secret) {
    throw new Error('AUTH_NOT_CONFIGURED');
  }
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  const payload = {
    uid: userId,
    iat: now,
    exp: expiresAt,
    jti: crypto.randomBytes(12).toString('base64url'),
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(payloadB64, secret);
  return {
    token: `${payloadB64}.${sig}`,
    payload,
  };
}

export function verifySessionToken(token) {
  if (!token || typeof token !== 'string') return null;
  const secret = getSigningSecret();
  if (!secret) return null;

  const dotIdx = token.indexOf('.');
  if (dotIdx <= 0) return null;
  const payloadB64 = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);
  if (!payloadB64 || !sig) return null;

  const expectedSig = signPayload(payloadB64, secret);
  if (!safeEqualString(sig, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    if (!payload || typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
      return null;
    }
    if (typeof payload.uid !== 'string' || !payload.uid) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

export function parseCookies(req) {
  const header = req.headers?.cookie;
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

export function isSecureRequest(req) {
  if (process.env.COOKIE_SECURE === 'true') return true;
  if (process.env.NODE_ENV === 'production') return true;
  if (process.env.VERCEL === '1') return true;
  return req.headers?.['x-forwarded-proto'] === 'https';
}

export function buildSessionCookie(req, token, maxAgeSeconds) {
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

export function getAuthenticatedPayload(req) {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE_NAME];
  return verifySessionToken(token);
}

export function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

export function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(JSON.stringify(payload));
}

export async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') {
    return req.body;
  }
  if (typeof req.body === 'string' && req.body.length > 0) {
    return JSON.parse(req.body);
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('INVALID_JSON'));
      }
    });
    req.on('error', reject);
  });
}
