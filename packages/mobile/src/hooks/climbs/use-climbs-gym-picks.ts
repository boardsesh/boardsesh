// The picks of a board's gym (epic #8915): "New here?" on Climbs and the picks in
// Home's gym section. The read, the dismissal shared with the gym page, and every tap.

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
import { useListedBoardGym } from '../../components/gym-page/use-listed-board-gym';
import { gymPageHref } from '../../components/gym-page/gym-page-route';
import { useToast } from '../../providers/toast-provider';
import { useSetting } from '../../settings/hooks';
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
  /**
   * The caption's link to the gym page. Null when the board's gym can't be opened
   * (`boardGymLink`), and while the place row above the shelf already links to it.
   */
  onOpenGym: (() => void) | null;
  onOpenPick: (pick: GymPickRow, position: number) => void;
  onDismiss: () => void;
};

export type GymPicksPlace = {
  surface: 'climbs' | 'home';
  /** Where a board picked on the gym page comes back to. */
  returnTo: '/(tabs)/climbs' | '/(tabs)/home';
  /** False asks for nothing. */
  enabled?: boolean;
};

const ON_CLIMBS: GymPicksPlace = { surface: 'climbs', returnTo: '/(tabs)/climbs' };

/**
 * On Climbs the picks are for climbers new to the gym, until they hide them. On Home they are for everyone and the
 * ✕ of "New here?" doesn't count: a climber hid that as "I'm not new here", and a regular has no way to undo it.
 */
export function useClimbsGymPicks(
  board: UserBoard | null | undefined,
  { surface, returnTo, enabled: isAsked = true }: GymPicksPlace = ON_CLIMBS,
): ClimbsGymPicks {
  const forHome = surface === 'home';
  const { t } = useTranslation('boards');
  const router = useRouter();
  const { showToast } = useToast();
  const { isAuthenticated, isLoading: authLoading } = useAuth();
  const viewerUserId = useViewerUserId();
  const isSwitchedOn = useGymPicksEnabled();
  const enabled = isSwitchedOn && isAsked;
  const gymUuid = board?.gymUuid ?? null;
  const boardUuid = board?.uuid ?? null;
  // The gym page's key and rule (`isGymViewerResolved`): one read serves both,
  // and a signed-in climber is not read once as a stranger and again as them.
  const viewerId = isAuthenticated ? (viewerUserId ?? undefined) : undefined;
  const identityResolved = isGymViewerResolved(authLoading, isAuthenticated, viewerId);
  const isOffline = useIsOffline();
  const { dismissed: isNewHereHidden, dismiss } = useGymPicksDismissed(gymUuid);
  const dismissed = isNewHereHidden && !forHome;
  // A hidden shelf draws nothing here, so Climbs does not read for it.
  const {
    picks: gymPicks,
    loaded,
    isFirstReadInFlight,
  } = useGymPicks(gymUuid, {
    enabled: enabled && identityResolved && !dismissed,
    viewerId: viewerId ?? null,
    forHome,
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

  const openPick = useOpenGymPick({ surface, stack: 'root' });
  const onOpenPick = useCallback(
    (pick: GymPickRow, position: number) => openPick({ board: pick.board, playlistUuid: pick.playlist.uuid }, position),
    [openPick],
  );
  const onDismiss = useCallback(() => {
    hapticSelection();
    dismiss();
    showToast(t('mobile.gymPicks.hiddenToast'));
  }, [dismiss, showToast, t]);

  // HomeGymSection already verified the gym before mounting the picks. Subscribing
  // again on mount would refetch GetGym after Home's initial request settled.
  const climbsGym = useListedBoardGym(visible && !forHome ? board : null);
  const gym = forHome && visible ? boardGymLink(board) : climbsGym;
  const gymName = gym?.gymName ?? null;
  // Both are tabs on the root stack; a board picked on the gym page comes back here.
  const linkedGymUuid = gym?.gymUuid ?? null;
  const openGym = useCallback(() => {
    if (linkedGymUuid) {
      hapticSelection();
      router.push(gymPageHref(linkedGymUuid, 'root', returnTo));
    }
  }, [linkedGymUuid, returnTo, router]);
  // Only Climbs has a place row that can replace the shelf's link.
  const [placeRowShown] = useSetting('climbsPlaceRowShown');
  const onOpenGym = linkedGymUuid && (forHome || !placeRowShown) ? openGym : null;
  return useMemo(
    () => ({ visible, pending, picks, gymName, onOpenGym, onOpenPick, onDismiss }),
    [visible, pending, picks, gymName, onOpenGym, onOpenPick, onDismiss],
  );
}
