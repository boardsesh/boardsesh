import { parseReferralName } from '@boardsesh/shared-schema/referrals';
import {
  invitationFor as pendingFor,
  recordInvitation,
  subscribeToInvitation as subscribePending,
} from './pending-invitation';

export { clearInvitation } from './pending-invitation';

export function recordReferralUrl(_url: string): boolean {
  return false;
}

// www hands the app a single-use anonymous cookie. Move it into account-bound
// storage on the first eligible read so another sign-in cannot inherit it.
function takeCookie(): string | null {
  const { hostname, protocol } = document.location;
  const scope =
    protocol === 'https:' && /^(?:(?:www|app)\.)?boardsesh\.com$/.test(hostname)
      ? '; Domain=boardsesh.com; Secure'
      : '';
  const key = /(?:^|;\s*)bse_ref=([a-z0-9]{1,32})(?:;|$)/i;
  try {
    const name = key.exec(document.cookie)?.[1];
    if (!name) {
      return null;
    }
    document.cookie = 'bse_ref=; Max-Age=0; Path=/; SameSite=Lax' + scope;
    return key.test(document.cookie) ? null : parseReferralName(name);
  } catch {
    return null;
  }
}

export async function invitationFor(userId: string): Promise<string | null> {
  if (typeof document === 'undefined') {
    return null;
  }
  const name = takeCookie();
  if (name) {
    recordInvitation(name, userId);
  }
  return pendingFor(userId);
}

export function subscribeToInvitation(listener: () => void): () => void {
  if (typeof window === 'undefined') {
    return () => {};
  }
  const remove = subscribePending(listener);
  window.addEventListener('focus', listener);
  return () => {
    remove();
    window.removeEventListener('focus', listener);
  };
}
