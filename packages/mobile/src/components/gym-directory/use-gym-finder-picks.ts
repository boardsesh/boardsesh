// What a pick in the gym finder does, for `useGymFinderSelection`.
//
// A board picked becomes active and leaves through the same bind as every
// other picker (`useActivateBoard`). "See gym" and the gym editor push in this
// screen's own stack; the board editor opens the picker's `/boards/edit`. A
// claim stashes its gym and presents the claim sheet once it has mounted.
// Closing goes back, or to the tab the climber came from.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import { gymClaimCtaClicked } from '@boardsesh/analytics';
import { useActiveBoard } from '../../lib/graphql/use-active-board';
import type { ManagedSheetHandle } from '../../providers/sheet-presentation-provider';
import { hapticSelection } from '../../lib/haptics';
import { track } from '../../lib/analytics';
import { resolveBoardReturnTo } from '../../lib/boards/board-return-to';
import { useActivateBoard, type BoardPickSection } from '../../lib/boards/use-activate-board';
import { useBoardPickerAnalytics } from '../../lib/boards/use-board-picker-analytics';
import { isNoBoardEntry } from '../../lib/boards/first-board-mode';
import { gymEditHref, gymPageHref } from '../gym-page/gym-page-route';
import { useGymRouteStack } from '../gym-page/use-gym-route-stack';
import type { FinderGym } from './gym-list-rows';

/** The route params a pick depends on. */
export type GymFinderRoute = {
  returnTo?: string;
  /** `onboarding` (first-run picker) or `no_board` (Climbs' "Pick your board"). */
  source?: string;
  /** `picker`: the picker pushed this screen and already counted the opening. */
  from?: string;
};

export function useGymFinderPicks({ returnTo, source, from }: GymFinderRoute) {
  const router = useRouter();
  const stack = useGymRouteStack();
  const boardReturnTo = resolveBoardReturnTo(returnTo);
  // Pushed from the onboarding picker, which forwards its `source`: a gym pick
  // there is the activation bind, same as a pick on `/boards` itself.
  const fromOnboarding = source === 'onboarding';
  const { data: activeBoard, isError: boardRestoreFailed } = useActiveBoard();
  // `from=picker` means the picker pushed this screen and already counted the
  // opening. Home and My gyms push it bare, so those entries count their own
  // opening under `source: 'gym_finder'`.
  const trackBoardSelection = useBoardPickerAnalytics({
    activeBoard,
    restoreFailed: boardRestoreFailed,
    returnTo: boardReturnTo,
    fromOnboarding,
    surface: from === 'picker' ? 'gym_finder_from_picker' : 'gym_finder',
    // Climbs' "Pick your board" picker forwards `source=no_board`; its gym picks
    // count under that source, as the picker's own picks do.
    fromNoBoard: isNoBoardEntry({ source }),
  });
  // The same bind as every other picker: write first, then the pick event, then
  // leave, then follow the board so it lands in Your boards (and offer it
  // offline). Its own copy used to skip the event and the first-run close-out.
  const activateBoard = useActivateBoard({
    source: fromOnboarding ? 'onboarding' : undefined,
    returnTo: boardReturnTo,
    onBound: trackBoardSelection,
  });
  const activate = useCallback(
    (board: UserBoard, section: Extract<BoardPickSection, 'map' | 'place_card'> = 'map') => {
      // The old map's expanded row, or the full-screen map's place card; a
      // wall there has no place in a list to report.
      void activateBoard(board, { pickSource: 'gym_finder', section });
    },
    [activateBoard],
  );

  // Edit a board the viewer can edit (the row only renders the pencil when
  // `canEdit`). The board editor already loads any board by uuid and unlocks
  // its config for moderators. `/boards/edit` is the picker's own screen: from
  // the root map it opens the picker on it, from the picker's copy it pushes there.
  const onEditBoard = useCallback(
    (board: UserBoard) => {
      hapticSelection();
      router.push({ pathname: '/boards/edit', params: { boardUuid: board.uuid } });
    },
    [router],
  );
  // The gym editor in this screen's own stack, never a sheet on the picker.
  const onEditGym = useCallback(
    (gym: FinderGym) => {
      hapticSelection();
      router.push(gymEditHref(gym.uuid, stack));
    },
    [router, stack],
  );
  // The gym's own page, in this screen's stack. It carries the return tab, so
  // a board picked there lands where a pick on the map would.
  const openGymPage = useCallback(
    (gymUuid: string) => {
      hapticSelection();
      router.push(gymPageHref(gymUuid, stack, returnTo));
    },
    [router, stack, returnTo],
  );
  // "See gym" on an expanded row.
  const onOpenGym = useCallback((gym: FinderGym) => openGymPage(gym.uuid), [openGymPage]);

  // The gym an ownership claim is being started for, from an expanded row's
  // "Claim this gym" (it reaches the non-editor owner the edit screen can't).
  // The ClaimGymSheet is mounted per target so its form starts clean each open;
  // the effect presents it once mounted, and a full dismiss clears the target.
  const [claimTargetGym, setClaimTargetGym] = useState<Gym | null>(null);
  const claimSheetRef = useRef<ManagedSheetHandle>(null);
  const onClaimGym = useCallback((gym: Gym) => {
    hapticSelection();
    // The row only offers it on `canClaim`, which needs an account.
    const event = gymClaimCtaClicked({ placement: 'app-gym-list', viewerState: 'signed-in', gymUuid: gym.uuid });
    track(event.name, event.properties);
    setClaimTargetGym(gym);
  }, []);
  useEffect(() => {
    if (claimTargetGym) {
      claimSheetRef.current?.present();
    }
  }, [claimTargetGym]);
  const onClaimSheetClosed = useCallback(() => setClaimTargetGym(null), []);

  const closeScreen = useCallback(() => {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.dismissTo(boardReturnTo);
    }
  }, [router, boardReturnTo]);

  return useMemo(
    () => ({
      activate,
      onEditBoard,
      onEditGym,
      openGymPage,
      onOpenGym,
      onClaimGym,
      claimTargetGym,
      claimSheetRef,
      onClaimSheetClosed,
      closeScreen,
    }),
    [
      activate,
      onEditBoard,
      onEditGym,
      openGymPage,
      onOpenGym,
      onClaimGym,
      claimTargetGym,
      onClaimSheetClosed,
      closeScreen,
    ],
  );
}
