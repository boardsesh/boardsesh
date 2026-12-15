import { useCallback } from 'react';
import type { ProfileScopeMode, ProfileScopeRequest } from '../../lib/profile-scope-store';
import {
  PROFILE_DETAIL_SECTION,
  profileDetailHref,
  type ProfileDetailKind,
  type ProfileDetailSetup,
} from '../../lib/profile-summary/detail-route';
import { trackProfileSectionTapped } from '../../lib/profile-summary/profile-summary-analytics';
import { useScopedRouter } from '../../lib/routing/scoped-navigation';

/**
 * Opens a card's detail screen with the scope the Profile is showing, and reports the tap once. The
 * scope in the route is the one asked for (not the one resolved), so the screen reads the Profile's own
 * cache entry. Own and other profiles both get it: the screens are read-only views of numbers already shown.
 * Benchmarks passes the setup its card showed, so its screen opens on the same one.
 */
export function useOpenProfileDetail(input: {
  userId: string | undefined;
  scope: ProfileScopeRequest;
  mode: ProfileScopeMode;
}): (kind: ProfileDetailKind, setup?: ProfileDetailSetup) => void {
  const router = useScopedRouter();
  const { userId, scope, mode } = input;
  return useCallback(
    (kind: ProfileDetailKind, setup?: ProfileDetailSetup) => {
      if (!userId) {
        return;
      }
      trackProfileSectionTapped(PROFILE_DETAIL_SECTION[kind], mode);
      router.push(profileDetailHref(userId, kind, scope, setup));
    },
    [userId, scope, mode, router],
  );
}
