export type AvailabilityStatus = 'ACTIVE' | 'INACTIVE' | 'OFF';

export interface PublicAvailability {
  status: AvailabilityStatus;
  expectedAvailableAt: string | null;
  updatedAt: string;
}

export interface DoctorAvailability extends PublicAvailability {
  updatedBy: string;
}

export interface AuthSession {
  authenticated: true;
  userId: string;
  expiresAt: string;
}

const API_BASE = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/$/, '');

export function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function parseErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    if (data && typeof data.error === 'string') return data.error;
  } catch {
    // ignore invalid JSON
  }
  return fallback;
}

export async function fetchPublicAvailability(signal?: AbortSignal): Promise<PublicAvailability> {
  const res = await fetch(apiUrl(`/api/availability?_t=${Date.now()}`), {
    method: 'GET',
    cache: 'no-store',
    signal,
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Unable to load doctor availability.'));
  }
  return res.json();
}

export async function fetchDoctorAvailability(): Promise<DoctorAvailability> {
  const res = await fetch(apiUrl(`/api/doctor/availability?_t=${Date.now()}`), {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Unable to fetch availability status.'));
  }
  return res.json();
}

export async function updateDoctorAvailability(
  status: AvailabilityStatus,
  expectedAvailableAt?: string | null
): Promise<DoctorAvailability> {
  const payload: { status: AvailabilityStatus; expectedAvailableAt?: string | null } = { status };
  if (status === 'INACTIVE') {
    payload.expectedAvailableAt = expectedAvailableAt ?? null;
  } else {
    payload.expectedAvailableAt = null;
  }
  const res = await fetch(apiUrl('/api/availability'), {
    method: 'PUT',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const message = await parseErrorMessage(res, 'Failed to update availability status.');
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return res.json();
}

export async function checkAuthSession(): Promise<AuthSession | null> {
  const res = await fetch(apiUrl('/api/auth/me'), {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  if (res.status === 401) return null;
  if (!res.ok) {
    throw new Error(await parseErrorMessage(res, 'Unable to verify session.'));
  }
  return res.json();
}

export async function loginDoctor(userId: string, password: string): Promise<AuthSession> {
  let res: Response;
  try {
    res = await fetch(apiUrl('/api/auth/login'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, password }),
    });
  } catch {
    throw new Error('Unable to reach the authentication server. Please check your connection or server deployment.');
  }

  if (!res.ok) {
    if (res.status === 404 || res.status === 405) {
      throw new Error(
        'Doctor Portal API endpoint is unavailable on this deployment (HTTP ' +
          res.status +
          '). Ensure the Node backend (`server/index.mjs`) is deployed and `VITE_API_BASE_URL` is configured.'
      );
    }
    const fallback =
      res.status === 401
        ? 'Invalid User ID or Password.'
        : res.status === 503
        ? 'Doctor Portal authentication is not configured on the server.'
        : `Authentication service error (HTTP ${res.status}).`;
    throw new Error(await parseErrorMessage(res, fallback));
  }

  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(
      'Doctor Portal API returned an unexpected response instead of JSON. Ensure `/api/*` routes to the Node backend.'
    );
  }
  return res.json();
}

export async function logoutDoctor(): Promise<void> {
  await fetch(apiUrl('/api/auth/logout'), {
    method: 'POST',
    credentials: 'include',
  });
}
