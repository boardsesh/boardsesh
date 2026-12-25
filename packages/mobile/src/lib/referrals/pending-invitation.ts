import { parseReferralName } from '@boardsesh/shared-schema/referrals';

// Only a dedicated invite can survive the login redirect. Never replay a URL,
// its tracking query, or a route that came from persistent storage.
type Invitation = { name: string; receivedAt: number; owner?: string };
const PENDING_INVITE = 'pendingReferralLink';
const DAY = 86_400_000;
let latest: Invitation | null = null;
let writes = Promise.resolve();
const listeners = new Set<() => void>();

function save(invitation: Invitation | null) {
  latest = invitation;
  // +native-intent runs before the app providers. Import storage only when
  // opening a referral, and serialize writes so the latest tap always wins.
  writes = writes
    .then(async () => {
      const { setPreference, removePreference } = await import('../preference-store');
      if (invitation) {
        await setPreference(PENDING_INVITE, invitation);
      } else {
        await removePreference(PENDING_INVITE);
      }
    })
    .catch(() => {
      // The in-memory invitation still works until this process exits.
    });
}

export function recordInvitation(name: string, owner?: string) {
  save({ name, receivedAt: Date.now(), owner });
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeToInvitation(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function invitationFor(userId: string): Promise<string | null> {
  const currentWrites = writes;
  await currentWrites;
  const { getPreference } = await import('../preference-store');
  const stored = latest ?? (await getPreference<Invitation>(PENDING_INVITE).catch(() => null));
  const invitation = latest ?? (currentWrites === writes ? stored : null);
  if (!invitation || (invitation.owner && invitation.owner !== userId)) {
    return null;
  }
  const age = Date.now() - invitation.receivedAt;
  if (!Number.isFinite(age) || age < 0 || age >= DAY || typeof invitation.name !== 'string') {
    return null;
  }
  // The same phone can sign in to another account before this one decides.
  if (!invitation.owner) {
    save({ ...invitation, owner: userId });
    await writes;
  } else {
    latest = invitation;
  }
  return parseReferralName(invitation.name);
}

export function clearInvitation(userId: string) {
  // A delayed claim response must not erase a link opened by a different account.
  if (latest?.owner !== userId) {
    return;
  }
  save(null);
  for (const listener of listeners) {
    listener();
  }
}
