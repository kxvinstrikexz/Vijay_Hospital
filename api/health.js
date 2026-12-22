import { getConfiguredPasswordHash, sendJson, setSecurityHeaders } from './_lib/auth.js';
import { isPersistentStorageConfigured } from './_lib/store.js';

export default async function handler(req, res) {
  setSecurityHeaders(res);
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }
  return sendJson(res, 200, {
    ok: true,
    authConfigured: Boolean(getConfiguredPasswordHash()),
    storageMode: isPersistentStorageConfigured() ? 'redis' : 'memory',
  });
}
