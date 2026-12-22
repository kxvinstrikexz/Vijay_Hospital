import {
  buildSessionCookie,
  createSessionToken,
  diagnoseAuthConfig,
  getConfiguredPasswordHash,
  getDoctorUserId,
  readJsonBody,
  safeEqualString,
  sendJson,
  SESSION_TTL_SECONDS,
  setSecurityHeaders,
  verifyPassword,
} from '../_lib/auth.js';

export default async function handler(req, res) {
  setSecurityHeaders(res);
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  const passwordHash = getConfiguredPasswordHash();
  if (!passwordHash) {
    const diag = diagnoseAuthConfig();
    return sendJson(res, 503, {
      error:
        diag.reason === 'invalid_hash_format'
          ? 'Doctor Portal authentication configuration has an invalid DOCTOR_PASSWORD_HASH format. Expected scrypt:<hex-salt>:<hex-hash>.'
          : 'Doctor Portal authentication is not configured on the server. Set DOCTOR_PASSWORD_HASH in your Vercel Production Environment Variables and redeploy.',
    });
  }

  let body;
  try {
    body = await readJsonBody(req);
  } catch {
    return sendJson(res, 400, { error: 'Invalid request payload.' });
  }

  const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';

  if (!userId || !password) {
    return sendJson(res, 400, { error: 'Please enter both User ID and Password.' });
  }

  const expectedUserId = getDoctorUserId();
  const userMatch = safeEqualString(userId, expectedUserId);
  const passMatch = verifyPassword(password, passwordHash);

  if (!userMatch || !passMatch) {
    return sendJson(res, 401, { error: 'Invalid User ID or Password.' });
  }

  const { token, payload } = createSessionToken(expectedUserId);

  return sendJson(
    res,
    200,
    {
      authenticated: true,
      userId: expectedUserId,
      expiresAt: new Date(payload.exp).toISOString(),
    },
    {
      'Set-Cookie': buildSessionCookie(req, token, SESSION_TTL_SECONDS),
    }
  );
}
