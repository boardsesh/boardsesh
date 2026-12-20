import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useProfile } from '../../lib/graphql/hooks';
import { useAuth } from '../../providers/auth-provider';

export type ProfileViewer = {
  /** False while the session restores or the signed-in account is still being read. */
  known: boolean;
  /** The signed-in climber, once `known`; undefined when signed out. */
  id: string | undefined;
};

export type ProfileOwnership = {
  /** False while the session restores or the signed-in account is still being read. */
  known: boolean;
  /** The profile at `userId` is the signed-in climber's own. False until `known`. */
  own: boolean;
  /** The signed-in climber, once `known`. */
  viewerId: string | undefined;
};

/**
 * Who is looking. The profile query is the fresher answer but needs the network; the id on the device
 * answers offline, so your own Profile, Logbook and detail screens still open as yours with no signal.
 * Never decided while the session is restoring (a cold deep link): signed out until then would open your
 * own numbers as a stranger's. Display only: the server decides what each reader may see.
 */
export function useProfileViewer(): ProfileViewer {
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const { data: profile } = useProfile({ enabled: isAuthenticated });
  const stored = useStoredUserId(isAuthenticated && !profile?.id);
  const known = !authLoading && (!isAuthenticated || !!profile?.id || !stored.isLoading);
  const id = known && isAuthenticated ? (profile?.id ?? stored.userId) : undefined;
  return { known, id };
}

/** Whether the viewer owns the profile at `userId` (`useProfileViewer`). */
export function useProfileOwnership(userId: string | undefined): ProfileOwnership {
  const { known, id } = useProfileViewer();
  return { known, own: known && !!userId && id === userId, viewerId: id };
}
