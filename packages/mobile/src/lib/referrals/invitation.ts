import { parseReferralUrl } from '@boardsesh/shared-schema/referrals';
import { recordInvitation } from './pending-invitation';

export { clearInvitation, invitationFor, subscribeToInvitation } from './pending-invitation';

export function recordReferralUrl(url: string): boolean {
  const name = parseReferralUrl(url);
  if (!name) {
    return false;
  }
  recordInvitation(name);
  return true;
}
