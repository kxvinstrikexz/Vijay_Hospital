import { getAuthenticatedPayload, sendJson, setSecurityHeaders } from '../_lib/auth.js';
import { getAvailabilityState, isSessionJtiRevoked } from '../_lib/store.js';

export default async function handler(req, res) {
  setSecurityHeaders(res);
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }

  const payload = getAuthenticatedPayload(req);
  if (!payload || (await isSessionJtiRevoked(payload.jti))) {
    return sendJson(res, 401, { error: 'Authentication required.' });
  }

  const state = await getAvailabilityState();
  return sendJson(res, 200, state);
}
