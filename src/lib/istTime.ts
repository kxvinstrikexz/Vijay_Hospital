const IST_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60 * 1000; // UTC+05:30 (no DST)

export interface IstDateParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
}

/**
 * Extracts calendar date and wall-clock time parts in Asia/Kolkata (IST).
 */
export function getIstDateParts(date: Date = new Date()): IstDateParts {
  const formatter = new Intl.DateTimeFormat('en-GB', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = formatter.formatToParts(date);
  const pick = (type: string) => Number(parts.find((p) => p.type === type)?.value || '0');
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: pick('hour'),
    minute: pick('minute'),
  };
}

/**
 * Converts a chosen IST wall-clock time ("HH:mm") and day offset (0 = Today, 1 = Tomorrow)
 * into an unambiguous UTC ISO-8601 timestamp string.
 */
export function buildIstIso(dayOffset: 0 | 1, hhmm: string): string | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;

  const today = getIstDateParts();
  const utcMs = Date.UTC(today.year, today.month - 1, today.day + dayOffset, hour, minute) - IST_OFFSET_MS;
  return new Date(utcMs).toISOString();
}

/**
 * Formats an ISO timestamp into 12-hour IST format (e.g. "6:30 PM").
 */
export function formatIstTime12h(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date
    .toLocaleTimeString('en-IN', {
      timeZone: IST_TIMEZONE,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    })
    .replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
}

/**
 * Returns whether an ISO timestamp falls on Today (0), Tomorrow (1), or another day in IST.
 */
export function getIstDayOffset(iso: string | null | undefined): 0 | 1 | null {
  if (!iso) return null;
  const targetDate = new Date(iso);
  if (Number.isNaN(targetDate.getTime())) return null;
  const nowParts = getIstDateParts(new Date());
  const targetParts = getIstDateParts(targetDate);

  const nowDayKey = Date.UTC(nowParts.year, nowParts.month - 1, nowParts.day);
  const targetDayKey = Date.UTC(targetParts.year, targetParts.month - 1, targetParts.day);
  const diffDays = Math.round((targetDayKey - nowDayKey) / (24 * 60 * 60 * 1000));
  if (diffDays === 0) return 0;
  if (diffDays === 1) return 1;
  return null;
}

/**
 * Returns an ISO timestamp formatted as "HH:mm" in IST for `<input type="time">`.
 */
export function toIstTimeInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const parts = getIstDateParts(date);
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

/**
 * True only when the timestamp parses cleanly and is strictly in the future.
 */
export function isFutureTimestamp(iso: string | null | undefined, nowMs: number = Date.now()): boolean {
  if (!iso) return false;
  const parsed = Date.parse(iso);
  return !Number.isNaN(parsed) && parsed > nowMs;
}

export interface Time12Parts {
  hour12: number; // 1-12
  minute: number; // 0-59
  period: 'AM' | 'PM';
}

export function hhmmTo12Parts(hhmm: string): Time12Parts | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h24 = Number(match[1]);
  const minute = Number(match[2]);
  if (h24 < 0 || h24 > 23 || minute < 0 || minute > 59) return null;
  const period: 'AM' | 'PM' = h24 >= 12 ? 'PM' : 'AM';
  const hour12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return { hour12, minute, period };
}

export function parts12ToHhmm(parts: Time12Parts): string {
  let h24 = parts.hour12 % 12;
  if (parts.period === 'PM') h24 += 12;
  return `${String(h24).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

/**
 * Computes the next rounded 30-minute future slot in IST (e.g. if 1:02 AM, returns 1:30 AM Today).
 */
export function getNextDefaultIstSlot(): { dayOffset: 0 | 1; hhmm: string } {
  const now = getIstDateParts(new Date());
  let totalMinutes = now.hour * 60 + now.minute;
  // Round up to next 30-minute boundary (at least 10 minutes in the future)
  totalMinutes = Math.ceil((totalMinutes + 10) / 30) * 30;
  let dayOffset: 0 | 1 = 0;
  if (totalMinutes >= 24 * 60) {
    dayOffset = 1;
    totalMinutes -= 24 * 60;
  }
  const hour = Math.floor(totalMinutes / 60);
  const minute = totalMinutes % 60;
  return {
    dayOffset,
    hhmm: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}
