import { getSetting, setSetting, useSetting } from '../../settings';
import type { ProfileScopeMode } from '../profile-scope-store';

// The Profile's "bring your logbook over" hint (#8682): only on your own
// profile, only once the server says nothing in the whole logbook was imported
// (an account-wide answer, whatever the scope) and the linked accounts are
// known to be none, and never again on this phone once closed for that
// account. Anything unknown hides it: a hint that appears and then vanishes as
// data lands is worse than one that waits.

/** How many accounts the closed record remembers. A shared phone rarely has more than two. */
export const PROFILE_IMPORT_HINT_DISMISSED_LIMIT = 20;

export type ImportHintInput = {
  mode: ProfileScopeMode;
  /** The account's answer, from any scope's summary. Null while nothing has loaded, or on someone else's profile. */
  hasImportedTicks: boolean | null;
  /** Any Aurora or MoonBoard account linked. Undefined while that is loading or could not be read. */
  hasLinkedBoardAccount: boolean | undefined;
  /** This account closed the hint on this phone. */
  dismissed: boolean;
};

export function shouldShowImportHint({
  mode,
  hasImportedTicks,
  hasLinkedBoardAccount,
  dismissed,
}: ImportHintInput): boolean {
  return mode === 'self' && hasImportedTicks === false && hasLinkedBoardAccount === false && !dismissed;
}

/** `dismissedBy` with `userId` added last, without duplicates, keeping the newest entries. */
export function withImportHintDismissed(dismissedBy: readonly string[], userId: string): string[] {
  return [...dismissedBy.filter((dismissedUserId) => dismissedUserId !== userId), userId].slice(
    -PROFILE_IMPORT_HINT_DISMISSED_LIMIT,
  );
}

function storedDismissals(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

/** Record that this account closed the hint. Kept through sign-out, like the MoonBoard invite's record. */
export function dismissProfileImportHint(userId: string): void {
  const stored = storedDismissals(getSetting('profileImportHintDismissedBy'));
  setSetting('profileImportHintDismissedBy', withImportHintDismissed(stored, userId));
}

/** Whether this account closed the hint on this phone. False while the account is unknown. */
export function useProfileImportHintDismissed(userId: string | undefined): boolean {
  const [dismissedBy] = useSetting('profileImportHintDismissedBy');
  return userId !== undefined && storedDismissals(dismissedBy).includes(userId);
}
