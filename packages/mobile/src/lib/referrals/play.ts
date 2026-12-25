import { parseReferralName } from '@boardsesh/shared-schema/referrals';
import type { NativeInstallReferrerResult } from '../../../modules/install-referrer/src/index';
import { isAttributionAuthorityGranted } from '../consent-state';
import { getPreference, setPreference } from '../preference-store';

export const INSTALL_REFERRER_RESULT_KEY = 'installReferrerResult';
const listeners = new Set<() => void>();

export function subscribeToPlayInvite(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function playResultStored() {
  for (const listener of listeners) {
    listener();
  }
}

// A Play result is per installation. Keep ownership separate from the cached
// result and its analytics publication flags so a late SDK can still publish.
const PLAY_INVITATION = 'playReferralInvitation';
type Ownership = { userId: string } | { consumed: true };
let pending = Promise.resolve();

// The launch prompt and dashboard may mount together or a user may sign out
// mid-read. Only one reader may assign an unclaimed install.
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const result = pending.then(work);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}

async function ownsInstallation(userId: string): Promise<boolean> {
  const owner = await getPreference<Ownership>(PLAY_INVITATION, { strictParsing: true });
  if (owner === null) {
    // Reserve for the first eligible user even if the Play response is still in flight.
    await setPreference(PLAY_INVITATION, { userId });
    return true;
  }
  return 'userId' in owner && owner.userId === userId;
}

export function consumePlayInvite(userId: string) {
  return exclusive(async () => {
    if (await ownsInstallation(userId)) {
      await setPreference(PLAY_INVITATION, { consumed: true });
      playResultStored();
    }
  });
}

export function installInvite(userId: string): Promise<string | null> {
  return exclusive(async () => {
    if (!isAttributionAuthorityGranted() || !(await ownsInstallation(userId)) || !isAttributionAuthorityGranted()) {
      return null;
    }
    const stored = await getPreference<NativeInstallReferrerResult>(INSTALL_REFERRER_RESULT_KEY);
    if (!stored || !isAttributionAuthorityGranted()) {
      return null;
    }
    const installAge = Date.now() - stored.installBeginTimestampSeconds * 1000;
    if (!Number.isFinite(installAge) || installAge < 0 || installAge >= 86_400_000) {
      return null;
    }
    const matches = new URLSearchParams(stored.installReferrer).getAll('bse_ref');
    return matches.length === 1 ? parseReferralName(matches[0]) : null;
  });
}

// Keep product referral data out of the raw install analytics field.
export function stripReferralName(raw: string): string {
  const params = new URLSearchParams(raw);
  if (!params.has('bse_ref')) {
    return raw;
  }
  params.delete('bse_ref');
  return params.toString();
}
