import {
  getAuthenticatedPayload,
  readJsonBody,
  sendJson,
  setSecurityHeaders,
} from '../_lib/auth.js';
import {
  getAvailabilityState,
  isSessionJtiRevoked,
  saveAvailabilityState,
  VALID_STATUSES,
} from '../_lib/store.js';

export default async function handler(req, res) {
  setSecurityHeaders(res);

  if (req.method === 'GET') {
    const state = await getAvailabilityState();
    return sendJson(res, 200, {
      status: state.status,
      expectedAvailableAt: state.expectedAvailableAt,
      updatedAt: state.updatedAt,
    });
  }

  if (req.method === 'PUT' || req.method === 'POST') {
    const payload = getAuthenticatedPayload(req);
    if (!payload || (await isSessionJtiRevoked(payload.jti))) {
      return sendJson(res, 401, { error: 'Authentication required. Please sign in again.' });
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch {
      return sendJson(res, 400, { error: 'Invalid request payload.' });
    }

    const nextStatus = typeof body?.status === 'string' ? body.status.toUpperCase() : '';
    if (!VALID_STATUSES.has(nextStatus)) {
      return sendJson(res, 400, {
        error: 'Invalid status. Allowed values are ACTIVE, INACTIVE, or OFF.',
      });
    }

    let nextExpectedAt = null;
    if (
      nextStatus === 'INACTIVE' &&
      body?.expectedAvailableAt != null &&
      body?.expectedAvailableAt !== ''
    ) {
      if (typeof body.expectedAvailableAt !== 'string') {
        return sendJson(res, 400, { error: 'Invalid expected availability time format.' });
      }
      const parsedMs = Date.parse(body.expectedAvailableAt);
      if (Number.isNaN(parsedMs)) {
        return sendJson(res, 400, { error: 'Invalid expected availability time format.' });
      }
      if (parsedMs <= Date.now()) {
        return sendJson(res, 400, {
          error: 'Expected availability time must be in the future.',
        });
      }
      nextExpectedAt = new Date(parsedMs).toISOString();
    }

    const saved = await saveAvailabilityState(nextStatus, nextExpectedAt, payload.uid);
    return sendJson(res, 200, saved);
  }

  return sendJson(res, 405, { error: 'Method not allowed.' });
}
