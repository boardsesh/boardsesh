import { parsePartnerOAuthMode } from '@boardsesh/auth-protocol/partner-oauth-mode';

/**
 * What www can truthfully say about partner apps where it links to the
 * developer docs (the site footer, `/about`, the health page), read from this
 * web service's own `PARTNER_OAUTH_MODE` (the backend reads its own copy, and a
 * mode change is set on both). The docs themselves live on the Docs site.
 *
 * - `unavailable`: `off` and `hold`. Apps cannot connect (`hold` answers 503 on
 *   every partner route), so www links the API overview, not the developer guide.
 * - `invitation`: `allowlist`. Apps work, but only developer accounts the
 *   Boardsesh team added can register one.
 * - `open`: `open`. Any signed-in account can register once it completes the
 *   independent developer email proof; the historical users.emailVerified stamp
 *   alone never opens developer access.
 */
export type DeveloperDocsState = 'unavailable' | 'invitation' | 'open';

export function getDeveloperDocsState(
  rawMode: string | undefined = process.env.PARTNER_OAUTH_MODE,
): DeveloperDocsState {
  const mode = parsePartnerOAuthMode(rawMode);
  if (mode === 'allowlist') {
    return 'invitation';
  }
  if (mode === 'open') {
    return 'open';
  }
  return 'unavailable';
}
