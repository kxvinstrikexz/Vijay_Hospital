import { useEffect, useState, useCallback } from 'react';
import {
  apiUrl,
  AvailabilityStatus,
  fetchPublicAvailability,
  PublicAvailability,
} from '../lib/availabilityApi';
import { isFutureTimestamp } from '../lib/istTime';

const SSE_BACKUP_POLL_INTERVAL_MS = 15000;
const FALLBACK_POLL_INTERVAL_MS = 5000;

interface UseDoctorAvailabilityResult {
  status: AvailabilityStatus | null;
  expectedAvailableAt: string | null;
  updatedAt: string | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<void>;
}

/**
 * Subscribes to live doctor availability updates via Server-Sent Events (SSE)
 * with a lightweight polling fallback and automatic expiry of expectedAvailableAt
 * so stale times never stay visible once they pass.
 */
export function useDoctorAvailability(): UseDoctorAvailabilityResult {
  const [data, setData] = useState<PublicAvailability | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  const applyUpdate = useCallback((next: PublicAvailability) => {
    if (next && (next.status === 'ACTIVE' || next.status === 'INACTIVE' || next.status === 'OFF')) {
      const normalized: PublicAvailability = {
        status: next.status,
        expectedAvailableAt:
          next.status === 'INACTIVE' && isFutureTimestamp(next.expectedAvailableAt)
            ? next.expectedAvailableAt
            : null,
        updatedAt: next.updatedAt,
      };
      setNowMs(Date.now());
      setData((prev) => {
        if (
          prev &&
          prev.status === normalized.status &&
          prev.expectedAvailableAt === normalized.expectedAvailableAt &&
          prev.updatedAt === normalized.updatedAt
        ) {
          return prev;
        }
        return normalized;
      });
      setError(null);
      setLoading(false);
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchPublicAvailability();
      applyUpdate(next);
    } catch {
      setError('Unable to reach availability service.');
      setLoading(false);
    }
  }, [applyUpdate]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();

    fetchPublicAvailability(controller.signal)
      .then((next) => {
        if (active) applyUpdate(next);
      })
      .catch(() => {
        if (active && !controller.signal.aborted) {
          setError('Unable to reach availability service.');
          setLoading(false);
        }
      });

    let eventSource: EventSource | null = null;
    let pollTimer: number | null = null;

    const startPolling = (intervalMs: number) => {
      if (pollTimer !== null) window.clearInterval(pollTimer);
      pollTimer = window.setInterval(() => {
        if (active && document.visibilityState === 'visible') {
          void refresh();
        }
      }, intervalMs);
    };

    // Start with fast polling; if SSE connects (Node server), relax to backup poll.
    startPolling(FALLBACK_POLL_INTERVAL_MS);

    if (typeof EventSource !== 'undefined') {
      try {
        eventSource = new EventSource(apiUrl('/api/availability/stream'));
        eventSource.onopen = () => {
          if (active) startPolling(SSE_BACKUP_POLL_INTERVAL_MS);
        };
        eventSource.onmessage = (event) => {
          if (!active) return;
          try {
            const parsed = JSON.parse(event.data) as PublicAvailability;
            applyUpdate(parsed);
          } catch {
            // ignore malformed frames
          }
        };
        eventSource.onerror = () => {
          // On serverless hosts (e.g. Vercel) SSE endpoint is unavailable;
          // close cleanly to avoid 404 reconnect loops and rely on 5s polling.
          if (eventSource && eventSource.readyState === EventSource.CLOSED) {
            eventSource = null;
          } else if (eventSource) {
            eventSource.close();
            eventSource = null;
          }
          if (active) startPolling(FALLBACK_POLL_INTERVAL_MS);
        };
      } catch {
        eventSource = null;
      }
    }

    const handleVisibility = () => {
      if (active && document.visibilityState === 'visible') {
        setNowMs(Date.now());
        void refresh();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      controller.abort();
      if (eventSource) eventSource.close();
      if (pollTimer !== null) window.clearInterval(pollTimer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [applyUpdate, refresh]);

  // Schedule an exact expiry timer so "Doctor available at ..." transitions to
  // "Doctor Unavailable" automatically the moment the expected time passes.
  useEffect(() => {
    if (!data || data.status !== 'INACTIVE' || !data.expectedAvailableAt) return;
    const targetMs = Date.parse(data.expectedAvailableAt);
    if (Number.isNaN(targetMs)) return;

    const remaining = targetMs - Date.now();
    if (remaining <= 0) {
      setNowMs(Date.now());
      return;
    }

    const delay = Math.min(remaining + 50, 2147483647);
    const timer = window.setTimeout(() => {
      setNowMs(Date.now());
    }, delay);

    return () => window.clearTimeout(timer);
  }, [data]);

  const activeExpectedAvailableAt =
    data?.status === 'INACTIVE' && isFutureTimestamp(data.expectedAvailableAt, nowMs)
      ? data.expectedAvailableAt
      : null;

  return {
    status: data?.status ?? null,
    expectedAvailableAt: activeExpectedAvailableAt,
    updatedAt: data?.updatedAt ?? null,
    loading,
    error,
    refresh,
  };
}
