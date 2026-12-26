import { useProfile } from '../../lib/graphql/hooks';
import { readHeaderProfile } from '../../lib/header-profile-store';
import { useAuth } from '../../providers/auth-provider';

/**
 * The name and photo for the header avatar. Until the profile request answers
 * (or when it can't, with no signal) this is the copy kept from the last launch.
 * A signed-out reader never gets the kept copy: the tabs mount behind login.
 */
export function useHeaderProfile(): { name: string | null; avatarUrl: string | null } {
  const { isAuthenticated } = useAuth();
  const { data: profile } = useProfile();
  if (profile === undefined && isAuthenticated) {
    const kept = readHeaderProfile();
    return { name: kept?.displayName ?? null, avatarUrl: kept?.avatarUrl ?? null };
  }
  return { name: profile?.displayName ?? profile?.email ?? null, avatarUrl: profile?.avatarUrl ?? null };
}
