import {
  buildSessionCookie,
  getAuthenticatedPayload,
  sendJson,
  setSecurityHeaders,
} from '../_lib/auth.js';
import { revokeSessionJti } from '../_lib/store.js';

export default async function handler(req, res) {
  setSecurityHeaders(res);
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  const payload = getAuthenticatedPayload(req);
  if (payload?.jti) {
    const remainingSec = Math.ceil((payload.exp - Date.now()) / 1000);
    if (remainingSec > 0) {
      await revokeSessionJti(payload.jti, remainingSec);
    }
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
