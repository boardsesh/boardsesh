import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useProfile } from '../../lib/graphql/hooks';

/**
 * Whose smart list is read: the signed-in climber's id, or '' while nobody knows
 * it. The profile is a network read. Climb later is on the phone, and with no
 * signal the phone has to say whose it is too.
 */
export function useSmartListReader(
  smartType: SmartPlaylistType,
  isAuthenticated: boolean,
): { userId: string; isReaderUnknown: boolean } {
  const { data: profile } = useProfile();
  const isClimbLater = smartType === 'CLIMB_LATER';
  const { userId: storedUserId } = useStoredUserId(isClimbLater && isAuthenticated);
  const userId = profile?.id ?? (isClimbLater ? storedUserId : undefined) ?? '';
  // Only Climb later waits for it: it says "nothing saved" once it knows whose list it read.
  return { userId, isReaderUnknown: isClimbLater && !userId };
}
