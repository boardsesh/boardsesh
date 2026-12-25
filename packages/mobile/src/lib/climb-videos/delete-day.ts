import { getCachedDateTimeFormat } from '../intl-formatter-cache';

const DAY: Intl.DateTimeFormatOptions = { month: 'long', day: 'numeric' };

/**
 * The day the files of a taken-down video go, such as "23 January". It is a month away at most, so the
 * year goes without saying. Null once that moment has passed: they go any minute then.
 */
export function deleteDay(until: string, locale: string, now: number): string | null {
  const at = Date.parse(until);
  return at > now ? getCachedDateTimeFormat(locale, DAY).format(at) : null;
}
