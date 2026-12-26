import { useEffect } from 'react';
import { clearHeaderProfile, rememberHeaderProfile } from '../lib/header-profile-store';

type KeepHeaderProfileOptions = {
  isAuthLoading: boolean;
  isAuthenticated: boolean;
  profile: { id: string; displayName?: string | null; avatarUrl?: string | null } | null | undefined;
};

/**
 * Keep what the header avatar draws, so the next cold open has it before the
 * profile request answers. Sign-out already clears it (`clearAccountScopedCaches`),
 * but the caller still holds the leaving account's profile until
 * `isAuthenticated` flips, so a refetch landing in between could put it back.
 * The clear here, once signed out, closes that gap.
 */
export function useKeepHeaderProfile({ isAuthLoading, isAuthenticated, profile }: KeepHeaderProfileOptions): void {
  const userId = profile?.id ?? null;
  const displayName = profile?.displayName ?? null;
  const avatarUrl = profile?.avatarUrl ?? null;

  useEffect(() => {
    if (isAuthLoading) {
      return;
    }
    if (!isAuthenticated) {
      clearHeaderProfile();
      return;
    }
    if (userId) {
      rememberHeaderProfile(userId, { displayName, avatarUrl });
    }
  }, [isAuthLoading, isAuthenticated, userId, displayName, avatarUrl]);
}
