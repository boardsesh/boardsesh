// "New here?" on Climbs (epic #8915): the bound board's gym's picks, the read,
// the dismissal shared with the gym page, and every tap.

import { useCallback, useMemo } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { GymPickRow } from '@boardsesh/graphql/operations';
import { useGymPicks } from '../../lib/graphql/hooks/use-gym-picks';
import {
  climbsGymPicks,
  isClimbsGymPicksPending,
  shouldShowClimbsGymPicks,
} from '../../lib/gym-picks/climbs-gym-picks';
import { useGymPicksDismissed } from '../../lib/gym-picks/gym-picks-dismissed';
import { useGymPicksEnabled } from '../../lib/gym-picks/gym-picks-flags';
import { useOpenGymPick } from '../../lib/gym-picks/use-open-gym-pick';
import { hapticSelection } from '../../lib/haptics';
import { useAuth } from '../../providers/auth-provider';
import { isGymViewerResolved } from '../../components/gym-page/gym-page-view-model';
import { boardGymLink } from '../../components/gym-page/board-gym-link';
import { gymPageHref } from '../../components/gym-page/gym-page-route';
import { useToast } from '../../providers/toast-provider';
import { useIsOffline } from '../use-is-offline';
import { useViewerUserId } from '../use-viewer-user-id';

export type ClimbsGymPicks = {
  /** The shelf heads the list; the first-connect card and the tips wait. */
  visible: boolean;
  /** The picks have not answered yet: nothing draws in the shelf's slot, and the card and tips wait. */
  pending: boolean;
  /** This board's picks first, then the gym's other boards'. */
  picks: readonly GymPickRow[];
  gymName: string | null;
  /** The caption's link to the gym page, or null when the board's gym can't be opened (`boardGymLink`). */
  onOpenGym: (() => void) | null;
  onOpenPick: (pick: GymPickRow, position: number) => void;
  onDismiss: () => void;
};

export function useClimbsGymPicks(board: UserBoard | null | undefined): ClimbsGymPicks {
  const { t } = useTranslation('boards');
  const router = useRouter();
  const { showToast } = useToast();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const viewerUserId = useViewerUserId();
  const enabled = useGymPicksEnabled();
  const gymUuid = board?.gymUuid ?? null;
  const boardUuid = board?.uuid ?? null;
  // The gym page's key and rule (`isGymViewerResolved`): one read serves both,
  // and a signed-in climber is not read once as a stranger and again as them.
  const viewerId = isAuthenticated ? (viewerUserId ?? undefined) : undefined;
  const identityResolved = isGymViewerResolved(authLoading, isAuthenticated, viewerId);
  const isOffline = useIsOffline();
  const { dismissed, dismiss } = useGymPicksDismissed(gymUuid);
  // A hidden shelf draws nothing here, so Climbs does not read for it.
  const {
    picks: gymPicks,
    loaded,
    isFirstReadInFlight,
  } = useGymPicks(gymUuid, {
    enabled: enabled && identityResolved && !dismissed,
    viewerId: viewerId ?? null,
  });

  const picks = useMemo(() => climbsGymPicks(gymPicks, boardUuid), [gymPicks, boardUuid]);
  const visible = shouldShowClimbsGymPicks({ enabled, gymUuid, loaded, dismissed, pickCount: picks.length });
  const pending = isClimbsGymPicksPending({
    enabled,
    gymUuid,
    loaded,
    dismissed,
    // An unknown viewer only holds the slot while the app is online. Offline, the
    // read would pause anyway, and an id that nothing stored may never arrive:
    // that releases the hold like a failed read, so the card and tips can show.
    reading: (!identityResolved && !isOffline) || isFirstReadInFlight,
  });

  const openPick = useOpenGymPick({ surface: 'climbs', stack: 'root' });
  const onOpenPick = useCallback(
    (pick: GymPickRow, position: number) => openPick({ board: pick.board, playlistUuid: pick.playlist.uuid }, position),
    [openPick],
  );
  const onDismiss = useCallback(() => {
    hapticSelection();
    dismiss();
    showToast(t('mobile.gymPicks.hiddenToast'));
  }, [dismiss, showToast, t]);

  const gymName = board?.gymName?.trim() || null;
  // Climbs is a tab on the root stack; a board picked on the gym page comes back here.
  const linkedGymUuid = boardGymLink(board)?.gymUuid ?? null;
  const openGym = useCallback(() => {
    if (linkedGymUuid) {
      hapticSelection();
      router.push(gymPageHref(linkedGymUuid, 'root', '/(tabs)/climbs'));
    }
  }, [linkedGymUuid, router]);
  const onOpenGym = linkedGymUuid ? openGym : null;
  return useMemo(
    () => ({ visible, pending, picks, gymName, onOpenGym, onOpenPick, onDismiss }),
    [visible, pending, picks, gymName, onOpenGym, onOpenPick, onDismiss],
  );
}
