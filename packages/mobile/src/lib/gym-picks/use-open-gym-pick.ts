// A tap on a gym pick, the same on every surface that shows picks (the gym
// page's "New here?" shelf now, Climbs next): bind the pick's board the way a
// tap on a gym board row does (`useActivateBoard`, as in use-gym-board-menu.ts),
// say "Switched to {board}" when that changed boards, then open the list.

import { useCallback, useRef } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { gymPickOpened, type GymPickSurface } from '@boardsesh/analytics';
import { track } from '../analytics';
import { useActivateBoard } from '../boards/use-activate-board';
import { useActiveBoard } from '../graphql/use-active-board';
import { hapticSelection } from '../haptics';
import { useToast } from '../../providers/toast-provider';
import { gymPickPlaylistHref } from './gym-picks-href';
import { gymPickNavigation, gymPickOpenPlan } from './open-gym-pick-plan';

/** What a tap needs from a pick: its board and the list's uuid. */
export type OpenableGymPick = {
  board: UserBoard;
  playlistUuid: string;
};

export type UseOpenGymPickOptions = {
  surface: GymPickSurface;
  /** The stack the calling screen stands in (`useGymRouteStack`). */
  stack: 'root' | 'boards' | 'gym-map';
};

/** Returns `open(pick, position)`, where `position` is the card's 0-based place as drawn. */
export function useOpenGymPick({ surface, stack }: UseOpenGymPickOptions) {
  const router = useRouter();
  const { t } = useTranslation('boards');
  const { showToast } = useToast();
  const { data: activeBoard } = useActiveBoard();
  const navigation = gymPickNavigation(stack);

  const openList = useCallback(
    (playlistUuid: string) => {
      const href = gymPickPlaylistHref(playlistUuid);
      if (navigation === 'dismissTo') {
        router.dismissTo(href);
      } else if (surface === 'home') {
        // A Discover tab never opened this launch would hold only the list, and Back would leave its main page out.
        router.push(href, { withAnchor: true });
      } else {
        router.push(href);
      }
    },
    [router, navigation, surface],
  );

  // The bind leaves through `navigate`, which it calls only once the board is
  // written; this tap's list and toast wait here until then.
  const pendingRef = useRef<{ playlistUuid: string; switchedTo: string | null } | null>(null);
  const afterBind = useCallback(() => {
    const pending = pendingRef.current;
    pendingRef.current = null;
    if (!pending) {
      return;
    }
    if (pending.switchedTo !== null) {
      showToast(t('mobile.gymPicks.switchedTo', { board: pending.switchedTo }), 'success');
    }
    openList(pending.playlistUuid);
  }, [openList, showToast, t]);
  const activateBoard = useActivateBoard({ returnTo: '/(tabs)/climbs', navigate: afterBind });

  const activeUuid = activeBoard?.uuid ?? null;
  return useCallback(
    (pick: OpenableGymPick, position: number) => {
      const plan = gymPickOpenPlan(activeUuid, pick.board.uuid);
      const event = gymPickOpened({ surface, bind: plan.bind, position });
      track(event.name, event.properties);
      if (!plan.needsBind) {
        hapticSelection();
        openList(pick.playlistUuid);
        return;
      }
      pendingRef.current = {
        playlistUuid: pick.playlistUuid,
        switchedTo: plan.announceSwitch ? pick.board.name : null,
      };
      // Haptic, failure toast and following the board are the bind's own.
      void activateBoard(pick.board);
    },
    [activeUuid, surface, openList, activateBoard],
  );
}
