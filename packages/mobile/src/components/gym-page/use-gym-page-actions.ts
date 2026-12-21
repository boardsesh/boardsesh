import { useMemo } from 'react';
import type { useRouter } from 'expo-router';
import type { Gym } from '@boardsesh/shared-schema';
import { hapticSelection } from '../../lib/haptics';
import { addBoardRoute } from '../board-discovery/add-board-route';
import { trackBoardKindChosen, trackBoardPickerAddSelected } from '../../lib/boards/board-picker-add-analytics';
import { wizardGymBoardsHref } from '../../lib/boards/add-board-wizard';
import { gymAnalyticsHref } from './gym-page-route';
import {
  gymEmailUrl,
  gymPhoneUrl,
  gymWebsiteUrl,
  isGymPageExternalUrl,
  type GymInfoRow,
  type GymStaffTool,
  type GymStartRow,
} from './gym-page-view-model';
import type { GymPageActions } from './GymPageSections';
import type { useGymReportAction } from './use-gym-report-action';
import type { useGymRouteStack } from './use-gym-route-stack';

interface GymPageActionInputs {
  gym: Gym;
  router: ReturnType<typeof useRouter>;
  stack: ReturnType<typeof useGymRouteStack>;
  boardReturnTo: string | undefined;
  wizardEnabled: boolean;
  mapsUrl: string | null;
  openExternal: (url: string | null, isValid: (candidate: string) => boolean) => Promise<void>;
  openManage: (tab: 'boards' | 'kiosks') => void;
  claim: () => void;
  claimSignIn: () => void;
  scrollToBoards: () => void;
  editGym: () => void;
  refetchBoards: () => Promise<unknown>;
  reportAction: ReturnType<typeof useGymReportAction>;
}

/** Every tap the gym page's sections can raise, memoised as one object. */
export function useGymPageActions({
  gym,
  router,
  stack,
  boardReturnTo,
  wizardEnabled,
  mapsUrl,
  openExternal,
  openManage,
  claim,
  claimSignIn,
  scrollToBoards,
  editGym,
  refetchBoards,
  reportAction,
}: GymPageActionInputs): GymPageActions {
  return useMemo<GymPageActions>(
    () => ({
      onOpenAddress: () => void openExternal(mapsUrl, isGymPageExternalUrl),
      onClaim: claim,
      onSignIn: claimSignIn,
      onStartRow: (row: GymStartRow) => {
        if (row === 'boards') {
          scrollToBoards();
        } else if (row === 'hours') {
          editGym();
        } else {
          openManage('kiosks');
        }
      },
      onStaffTool: (tool: GymStaffTool) => {
        if (tool === 'editDetails') {
          editGym();
        } else if (tool === 'insights') {
          hapticSelection();
          router.push(gymAnalyticsHref(gym.uuid, stack));
        } else if (tool === 'nearbyBoards') {
          openManage('boards');
        } else {
          openManage(tool);
        }
      },
      onInfoRow: (row: GymInfoRow) => {
        if (row === 'website') {
          void openExternal(gymWebsiteUrl(gym.website), isGymPageExternalUrl);
        } else if (row === 'phone') {
          void openExternal(gymPhoneUrl(gym.contactPhone), isGymPageExternalUrl);
        } else if (row === 'email') {
          void openExternal(gymEmailUrl(gym.contactEmail), isGymPageExternalUrl);
        }
      },
      onSetUpBoard: () => {
        hapticSelection();
        // With the add-a-board wizard on the gym is already known: open the
        // wizard on its boards ("Boards at {gym}"), where an existing one can
        // be taken before a copy is added. Off, the builder as before.
        if (wizardEnabled) {
          trackBoardPickerAddSelected({ kind: 'board', surface: 'gym_page', boardKind: 'gym' });
          trackBoardKindChosen({ kind: 'gym', surface: 'gym_page', preAnswered: true });
          router.push(wizardGymBoardsHref({ returnTo: boardReturnTo, entry: 'gym_page', trail: [] }, gym.uuid));
          return;
        }
        router.push(addBoardRoute('board', { returnTo: boardReturnTo }));
      },
      onRetryBoards: () => void refetchBoards(),
      onReport: () => reportAction?.open(),
    }),
    [
      openExternal,
      mapsUrl,
      claim,
      claimSignIn,
      scrollToBoards,
      editGym,
      openManage,
      gym.website,
      gym.uuid,
      gym.contactPhone,
      gym.contactEmail,
      router,
      stack,
      boardReturnTo,
      wizardEnabled,
      refetchBoards,
      reportAction,
    ],
  );
}
