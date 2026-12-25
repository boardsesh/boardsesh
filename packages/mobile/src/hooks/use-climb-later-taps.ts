import { useMemo } from 'react';
import { useNavigationContainerRef } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { announceQueued } from '../lib/announce-queued';
import { takeBookmarkToast } from '../lib/climb-later/bookmark-toasts';
import {
  putOnClimbLater,
  takeOffClimbLater,
  toggleClimbLater,
  type ClimbLaterFailure,
  type ClimbLaterTarget,
} from '../lib/climb-later/climb-later-session';
import { hapticSelection } from '../lib/haptics';
import type { SmartPlaylistOpenSource } from '../lib/smart-playlists';
import { isSessionSummaryOpen, isToastInSight } from '../lib/toast-in-sight';
import { isWallDisplayOpen } from '../lib/wall-display-presence';
import { useToast } from '../providers/toast-provider';
import type { ClimbLaterSource } from './use-climb-later';
import { useGoToClimbLaterList } from './use-go-to-climb-later-list';
import { useTell } from './use-tell';

/** Where a save can lead straight to the list: "See list" opens it with the same source. */
export type ClimbLaterTapSource = Extract<ClimbLaterSource, SmartPlaylistOpenSource>;

export type ClimbLaterTaps = {
  /**
   * Save the climb, or take it off when it is saved, and say so. `quiet` is for
   * a tap over the player or a sheet, where iOS draws a toast behind: a tick in
   * the hand and a spoken line instead. The Wall display and the summary after a
   * session are known here, so the pages opened from them do not have to say
   * so. `climbName` is for a loss that is told later.
   */
  toggle: (
    target: ClimbLaterTarget,
    source: ClimbLaterTapSource,
    options?: { quiet?: boolean; climbName?: string },
  ) => void;
  /**
   * The small bookmark on someone's climb. Only the first saves on a phone get
   * a toast; after that the filled bookmark says it. A removal says nothing
   * more either, unless the toast of its save is still up. Quiet where
   * `toggle` is, and no toast is used up there.
   */
  tapBookmark: (target: ClimbLaterTarget, source: ClimbLaterTapSource, climbName?: string) => void;
  /** Take the climb off, with Undo. Never saves it. */
  takeOff: (target: ClimbLaterTarget, source: ClimbLaterSource, climbName?: string) => void;
};

/** As long as the app shows a toast with a button. */
const SAVED_TOAST_MS = 5000;
let savedToast: { target: ClimbLaterTarget; until: number } | null = null;

/** Whether the screen still says this climb was saved, so taking it off must be said too. */
function isSavedToastUp({ boardType, climbUuid }: ClimbLaterTarget): boolean {
  return (
    savedToast !== null &&
    Date.now() < savedToast.until &&
    savedToast.target.boardType === boardType &&
    savedToast.target.climbUuid === climbUuid
  );
}

/**
 * Climb later taps that say what happened in a toast: "See list" after a save,
 * Undo after a removal, and the reason when one is lost. A full list is known
 * once the save is sent, which can be hours later: that reason is a toast where
 * one can be seen by then, and a dialog where it cannot. The same object until
 * the language changes. It reads no save, so its owner never renders for one.
 */
export function useClimbLaterTaps(): ClimbLaterTaps {
  const { t } = useTranslation('common');
  const { showToast } = useToast();
  const tell = useTell();
  const goToList = useGoToClimbLaterList();
  const navigationRef = useNavigationContainerRef();

  return useMemo(() => {
    const isUnderCover = () =>
      isWallDisplayOpen() || (navigationRef.isReady() && isSessionSummaryOpen(navigationRef.getRootState()));

    // What covers a toast is asked when the reason arrives, not at the tap.
    const sayWhy = (lost: 'save' | 'removal', climbName: string | undefined) => (reason: ClimbLaterFailure) => {
      const notDone = lost === 'removal' ? t('climbLater.errors.notRemoved') : t('climbLater.errors.failed');
      const words = reason === 'full' ? t('climbLater.errors.full') : notDone;
      if (navigationRef.isReady() && isToastInSight(navigationRef.getRootState())) {
        showToast(words, 'error');
      } else {
        void tell(words, climbName);
      }
    };

    const showSaved = (target: ClimbLaterTarget, source: ClimbLaterTapSource) => {
      savedToast = { target, until: Date.now() + SAVED_TOAST_MS };
      showToast(t('climbLater.savedTo'), 'success', undefined, {
        label: t('climbLater.seeList'),
        onPress: () => goToList(source),
      });
    };
    const saySoftly = (action: 'added' | 'removed') => {
      hapticSelection();
      announceQueued(action === 'added' ? t('climbLater.savedTo') : t('climbLater.removedFrom'));
    };

    const takeOff: ClimbLaterTaps['takeOff'] = (target, source, climbName) => {
      const taken = takeOffClimbLater(target, source, sayWhy('removal', climbName));
      if (taken) {
        showToast(t('climbLater.removedFrom'), 'success', undefined, {
          label: t('climbLater.undo'),
          onPress: () => putOnClimbLater(taken.removed, source, sayWhy('save', climbName)),
        });
      }
    };

    const toggle: ClimbLaterTaps['toggle'] = (target, source, { quiet = false, climbName } = {}) => {
      // The store at the moment of the tap, as in `toggleClimbLater`: a quick
      // double tap saves and removes.
      const isSaved = !!climbLaterStore.getSave(target);
      const onFailure = sayWhy(isSaved ? 'removal' : 'save', climbName);
      if (quiet || isUnderCover()) {
        const tap = toggleClimbLater(target, source, onFailure);
        if (tap) {
          saySoftly(tap.action);
        }
        return;
      }
      if (isSaved) {
        takeOff(target, source, climbName);
      } else if (toggleClimbLater(target, source, onFailure)) {
        showSaved(target, source);
      }
    };

    const tapBookmark: ClimbLaterTaps['tapBookmark'] = (target, source, climbName) => {
      const isSaved = !!climbLaterStore.getSave(target);
      if (isUnderCover() || (isSaved && !isSavedToastUp(target))) {
        toggle(target, source, { quiet: true, climbName });
        return;
      }
      if (isSaved) {
        takeOff(target, source, climbName);
        return;
      }
      const toast = takeBookmarkToast();
      const onFailure = sayWhy('save', climbName);
      const tap = toggleClimbLater(target, source, (reason) => {
        // Also hours later, when a full list refuses a save that was queued.
        toast?.giveBack();
        onFailure(reason);
      });
      if (!tap) {
        toast?.giveBack();
        return;
      }
      if (toast) {
        void tap.saved.then((isHeld) => (isHeld ? toast.count() : toast.giveBack()));
        showSaved(target, source);
      } else {
        saySoftly(tap.action);
      }
    };
    return { toggle, tapBookmark, takeOff };
  }, [t, showToast, tell, goToList, navigationRef]);
}
