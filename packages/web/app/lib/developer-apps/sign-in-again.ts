import type { Locale } from '@/app/lib/i18n/config';
import { localeHref } from '@/app/lib/i18n/locale-href';

/** The developer console, where a fresh sign-in comes back to. */
export const DEVELOPER_CONSOLE_PATH = '/developers/apps';

/**
 * Where the console's "Sign in again" goes, unprefixed for `LocaleLink`: sign
 * out first, because the sign-in page sends someone already signed in straight
 * on, then the ordinary sign-in page, which returns to `returnPath` (the
 * console, or the admin partner apps page). Both hops keep only a same-origin
 * path (`safeCallbackUrl`), and every caller passes a constant, so nothing a
 * request carries can choose where the browser lands.
 */
export function signInAgainPath(locale: Locale, returnPath: string = DEVELOPER_CONSOLE_PATH): string {
  const signIn = `${localeHref('/auth/login', locale)}?${new URLSearchParams({
    callbackUrl: localeHref(returnPath, locale),
  }).toString()}`;
  return `/auth/signout?${new URLSearchParams({ callbackUrl: signIn }).toString()}`;
}
