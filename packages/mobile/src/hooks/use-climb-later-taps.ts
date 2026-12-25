import { useMemo } from 'react';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { announceQueued } from '../lib/announce-queued';
import {
  putOnClimbLater,
  takeOffClimbLater,
  toggleClimbLater,
  type ClimbLaterFailure,
  type ClimbLaterTarget,
} from '../lib/climb-later/climb-later-session';
import { hapticError, hapticSelection } from '../lib/haptics';
import { smartPlaylistHref, type SmartPlaylistOpenSource } from '../lib/smart-playlists';
import { useToast } from '../providers/toast-provider';
import type { ClimbLaterSource } from './use-climb-later';

/** Where a save can lead straight to the list: "See list" opens it with the same source. */
export type ClimbLaterTapSource = Extract<ClimbLaterSource, SmartPlaylistOpenSource>;

export type ClimbLaterTaps = {
  /**
   * Save the climb, or take it off when it is saved, and say so. `quiet` is for
   * a tap over the player or a sheet, where iOS draws a toast behind: a tick in
   * the hand and a spoken line instead.
   */
  toggle: (target: ClimbLaterTarget, source: ClimbLaterTapSource, options?: { quiet?: boolean }) => void;
  /** Take the climb off, with Undo. Never saves it. */
  takeOff: (target: ClimbLaterTarget, source: ClimbLaterSource) => void;
};

/**
 * Climb later taps that say what happened in a toast: "See list" after a save,
 * Undo after a removal, and the reason when one is lost. The same object until
 * the language changes. It reads no save, so its owner never renders for one.
 */
export function useClimbLaterTaps(): ClimbLaterTaps {
  const { t } = useTranslation('common');
  const { showToast } = useToast();
  const router = useRouter();

  return useMemo(() => {
    const failureWords = (reason: ClimbLaterFailure) =>
      reason === 'full' ? t('climbLater.errors.full') : t('climbLater.errors.failed');
    const onFailure = (reason: ClimbLaterFailure) => showToast(failureWords(reason), 'error');
    const onQuietFailure = (reason: ClimbLaterFailure) => {
      hapticError();
      announceQueued(failureWords(reason));
    };

    const takeOff: ClimbLaterTaps['takeOff'] = (target, source) => {
      const taken = takeOffClimbLater(target, source, onFailure);
      if (taken) {
        showToast(t('climbLater.removedFrom'), 'success', undefined, {
          label: t('climbLater.undo'),
          onPress: () => putOnClimbLater(taken.removed, source, onFailure),
        });
      }
    };

    const toggle: ClimbLaterTaps['toggle'] = (target, source, { quiet = false } = {}) => {
      if (quiet) {
        const tap = toggleClimbLater(target, source, onQuietFailure);
        if (tap) {
          hapticSelection();
          announceQueued(tap.action === 'added' ? t('climbLater.savedTo') : t('climbLater.removedFrom'));
        }
        return;
      }
      // The store at the moment of the tap, as in `toggleClimbLater`: a quick
      // double tap saves and removes.
      if (climbLaterStore.getSave(target)) {
        takeOff(target, source);
      } else if (toggleClimbLater(target, source, onFailure)) {
        showToast(t('climbLater.savedTo'), 'success', undefined, {
          label: t('climbLater.seeList'),
          onPress: () => router.push(smartPlaylistHref('CLIMB_LATER', source), { withAnchor: true }),
        });
      }
    };
    return { toggle, takeOff };
  }, [t, showToast, router]);
}
