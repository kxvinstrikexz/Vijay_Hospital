import { diagnoseAuthConfig, sendJson, setSecurityHeaders } from './_lib/auth.js';
import { isPersistentStorageConfigured } from './_lib/store.js';

export default async function handler(req, res) {
  setSecurityHeaders(res);
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'Method not allowed.' });
  }
  const auth = diagnoseAuthConfig();
  return sendJson(res, 200, {
    ok: true,
    authConfigured: auth.ok,
    authReason: auth.reason,
    userIdConfigured: auth.userIdConfigured,
    storageMode: isPersistentStorageConfigured() ? 'redis' : 'memory',
  });
}
