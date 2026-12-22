export const VALID_STATUSES = new Set(['ACTIVE', 'INACTIVE', 'OFF']);

const AVAILABILITY_KEY = 'vijay_hospital:doctor_availability';
const REVOKED_KEY_PREFIX = 'vijay_hospital:revoked_jti:';

function getRedisConfig() {
  const url = (
    process.env.UPSTASH_REDIS_REST_URL ||
    process.env.KV_REST_API_URL ||
    ''
  ).trim().replace(/\/$/, '');
  const token = (
    process.env.UPSTASH_REDIS_REST_TOKEN ||
    process.env.KV_REST_API_TOKEN ||
    ''
  ).trim();
  if (url && token) return { url, token };
  return null;
}

export function isPersistentStorageConfigured() {
  return Boolean(getRedisConfig());
}

async function redisCommand(command) {
  const cfg = getRedisConfig();
  if (!cfg) return null;
  const res = await fetch(cfg.url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
  });
  if (!res.ok) {
    throw new Error(`Redis REST error (${res.status})`);
  }
  const data = await res.json();
  return data?.result ?? null;
}

// In-memory fallback (for quick testing before Upstash/Vercel KV is attached)
const memoryFallback = globalThis.__vhMemoryAvailability || {
  status: 'OFF',
  expectedAvailableAt: null,
  updatedAt: new Date().toISOString(),
  updatedBy: 'System',
};
globalThis.__vhMemoryAvailability = memoryFallback;

const memoryRevoked = globalThis.__vhMemoryRevoked || new Set();
globalThis.__vhMemoryRevoked = memoryRevoked;

export function sanitizeExpectedTime(raw, status) {
  if (status !== 'INACTIVE' || typeof raw !== 'string' || !raw.trim()) {
    return null;
  }
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed) || parsed <= Date.now()) return null;
  return new Date(parsed).toISOString();
}

export async function getAvailabilityState() {
  const cfg = getRedisConfig();
  if (cfg) {
    const raw = await redisCommand(['GET', AVAILABILITY_KEY]);
    if (raw) {
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (parsed && VALID_STATUSES.has(parsed.status)) {
          return {
            status: parsed.status,
            expectedAvailableAt: sanitizeExpectedTime(parsed.expectedAvailableAt, parsed.status),
            updatedAt:
              typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
            updatedBy: typeof parsed.updatedBy === 'string' ? parsed.updatedBy : 'Admin',
          };
        }
      } catch {
        // fall through to default
      }
    }
    return {
      status: 'OFF',
      expectedAvailableAt: null,
      updatedAt: new Date().toISOString(),
      updatedBy: 'System',
    };
  }

  return {
    status: memoryFallback.status,
    expectedAvailableAt: sanitizeExpectedTime(
      memoryFallback.expectedAvailableAt,
      memoryFallback.status
    ),
    updatedAt: memoryFallback.updatedAt,
    updatedBy: memoryFallback.updatedBy,
  };
}

export async function saveAvailabilityState(status, expectedAvailableAt, updatedBy) {
  const next = {
    status,
    expectedAvailableAt:
      status === 'INACTIVE' && expectedAvailableAt ? new Date(expectedAvailableAt).toISOString() : null,
    updatedAt: new Date().toISOString(),
    updatedBy,
  };

  const cfg = getRedisConfig();
  if (cfg) {
    await redisCommand(['SET', AVAILABILITY_KEY, JSON.stringify(next)]);
  } else {
    memoryFallback.status = next.status;
    memoryFallback.expectedAvailableAt = next.expectedAvailableAt;
    memoryFallback.updatedAt = next.updatedAt;
    memoryFallback.updatedBy = next.updatedBy;
  }

  return next;
}

export async function revokeSessionJti(jti, ttlSeconds) {
  if (!jti) return;
  const cfg = getRedisConfig();
  if (cfg) {
    await redisCommand(['SET', `${REVOKED_KEY_PREFIX}${jti}`, '1', 'EX', String(Math.max(1, ttlSeconds))]);
  } else {
    memoryRevoked.add(jti);
  }
}

export async function isSessionJtiRevoked(jti) {
  if (!jti) return false;
  const cfg = getRedisConfig();
  if (cfg) {
    const val = await redisCommand(['GET', `${REVOKED_KEY_PREFIX}${jti}`]);
    return val !== null;
  }
  return memoryRevoked.has(jti);
}
