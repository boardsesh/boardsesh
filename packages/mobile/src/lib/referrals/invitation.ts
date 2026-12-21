import { recordInvitation } from './pending-invitation';

export { clearInvitation, invitationFor, subscribeToInvitation } from './pending-invitation';

export function recordReferralUrl(url: string): boolean {
  const rawName = /^https:\/\/bse\.sh\/r\/([a-z0-9]{1,32})(?:[?#].*)?$/i.exec(url)?.[1];
  if (!rawName) {
    return false;
  }
  recordInvitation(rawName.toLowerCase());
  return true;
}
