import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useProfile } from '../../lib/graphql/hooks';
import { useAuth } from '../../providers/auth-provider';

export type ProfileOwnership = {
  /** False while the session restores or the signed-in account is still being read. */
  known: boolean;
  /** The profile at `userId` is the signed-in climber's own. False until `known`. */
  own: boolean;
};

/**
 * Whether the viewer owns the profile at `userId`. The profile query is the fresher answer but needs the
 * network; the id on the device answers offline, so your own screens still open as yours with no signal.
 * Never decided while the session is restoring (a cold deep link): signed out until then would open your
 * own numbers as a stranger's. The same rule as the logbook screen's on #8706. Display only: the server
 * decides what each reader may see.
 */
export function useProfileOwnership(userId: string | undefined): ProfileOwnership {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { data: profile } = useProfile({ enabled: isAuthenticated });
  const stored = useStoredUserId(isAuthenticated && !profile?.id);
  const viewerId = profile?.id ?? stored.userId;
  const known = !authLoading && (!isAuthenticated || !!profile?.id || !stored.isLoading);
  return { known, own: known && !!userId && viewerId === userId };
}
