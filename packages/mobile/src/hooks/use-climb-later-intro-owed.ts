import { useEffect } from 'react';
import { isClimbLaterIntroAccount } from '../lib/climb-later/climb-later-intro-rule';
import { markClimbLaterIntroNotOwed } from '../lib/climb-later/climb-later-intro-state';
import { useProfile } from '../lib/graphql/hooks';

/**
 * Whether this account had favorites before they became Climb later. For an
 * account that is not settled on this phone: it reads the profile for the
 * account's date, and says no until that is in.
 */
export function useClimbLaterIntroOwed(userId: string): boolean {
  const { data: profile } = useProfile();
  // The profile of the account before can still be in the cache for a moment.
  const isOwed = isClimbLaterIntroAccount(profile?.id === userId ? profile.createdAt : undefined);
  useEffect(() => {
    if (isOwed === false) {
      markClimbLaterIntroNotOwed(userId);
    }
  }, [isOwed, userId]);
  return isOwed === true;
}
