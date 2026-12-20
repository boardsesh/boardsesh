import { useCallback, useMemo } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useMyDraftClimbCount } from '@boardsesh/playlists-react';
import { useAuth } from '../../providers/auth-provider';
import { useAuthToken } from '../../lib/graphql/use-auth-token';
import { myClimbsHref } from '../../lib/smart-playlists';

export type MyDraftsMenuRow = { label: string; count: number; onPress: () => void };

/**
 * "My drafts (3)" in the Climbs list's ⋯ menu, right under "Create a climb":
 * opens My climbs › Drafts. The count is every draft the climber has on every
 * board (the list it opens).
 * Null when signed out or with no drafts, so the menu shows no dead row.
 */
export function useMyDraftsMenuRow(): MyDraftsMenuRow | null {
  const { t } = useTranslation('climbs');
  const router = useRouter();
  const { isAuthenticated } = useAuth();
  const { data: token = null, isLoading: tokenLoading } = useAuthToken();
  const { data: draftCount = 0 } = useMyDraftClimbCount({ token, tokenLoading, isAuthenticated });
  const openDrafts = useCallback(
    () => router.push(myClimbsHref('drafts', 'climbs_menu'), { withAnchor: true }),
    [router],
  );
  return useMemo(
    () =>
      isAuthenticated && draftCount > 0
        ? { label: t('mobile.listOptions.myDrafts', { count: draftCount }), count: draftCount, onPress: openDrafts }
        : null,
    [isAuthenticated, draftCount, t, openDrafts],
  );
}
