import { parseReferralName } from '@boardsesh/shared-schema/referrals';

export const REFERRAL_COOKIE = 'bse_ref';

// The invitation only preselects a choice. It grants no credit or account access.
// Production www and Expo web share it across sign-in. Previews stay host-only.
export function referralCookieDomain(hostname: string, protocol: string) {
  return protocol === 'https:' && ['boardsesh.com', 'www.boardsesh.com', 'app.boardsesh.com'].includes(hostname)
    ? 'boardsesh.com'
    : undefined;
}

export function readInvitation(): string | null {
  try {
    const entry = document.cookie.split(/;\s*/).find((cookie) => cookie.startsWith(REFERRAL_COOKIE + '='));
    return entry ? parseReferralName(entry.slice(REFERRAL_COOKIE.length + 1)) : null;
  } catch {
    return null;
  }
}

export function clearInvitation(name: string | null): void {
  if (!name || readInvitation() !== name) {
    return;
  }
  try {
    const { hostname, protocol } = window.location;
    const domain = referralCookieDomain(hostname, protocol);
    document.cookie =
      REFERRAL_COOKIE +
      '=; Path=/; SameSite=Lax; Max-Age=0' +
      (domain ? '; Domain=' + domain : '') +
      (protocol === 'https:' ? '; Secure' : '');
  } catch {
    // The backend still enforces the one-credit rule if cookies are disabled.
  }
}
