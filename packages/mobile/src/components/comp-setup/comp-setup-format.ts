import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';

const START_OPTIONS: Intl.DateTimeFormatOptions = {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
};

/**
 * A comp or category start in the phone's time zone ("Sat 16 Jan, 19:00"), or
 * null when there is none. The API has no gym time zone yet, so setup screens
 * say which zone they show (`deviceTimeZone`). `timeZone` pins another zone
 * (the comp stories, through `useCompTimeZone`).
 */
export function formatCompStart(iso: string | null | undefined, locale: string, timeZone?: string): string | null {
  if (!iso) {
    return null;
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  return getCachedDateTimeFormat(locale, timeZone ? { ...START_OPTIONS, timeZone } : START_OPTIONS).format(parsed);
}

/** The phone's IANA zone ("Europe/Amsterdam"), or null when the runtime doesn't say. */
export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? null;
  } catch {
    return null;
  }
}

/** The next whole hour from `now`, a start time worth offering for a new comp. */
export function nextWholeHour(now: Date = new Date()): Date {
  const next = new Date(now.getTime());
  next.setMinutes(0, 0, 0);
  next.setHours(next.getHours() + 1);
  return next;
}

const HTTPS_LINK = /^https:\/\/[^\s/$.?#][^\s]*\.[^\s]+$/i;

/** The server takes only https sign-up links. */
export function isRegistrationLink(link: string): boolean {
  return HTTPS_LINK.test(link.trim());
}
