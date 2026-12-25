import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { comparePickFailed, type ComparePickFailure, type CompareSurface } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportError } from '../../lib/error-reporting';
import type { ComparedClimb, Comparison } from '../../lib/video-compare/comparison';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import { keepPair } from '../../lib/video-compare/keep-pair';
import { usableVideo } from '../../lib/video-compare/new-comparison';
import { useConfirm } from '../../providers/dialog-provider';
import { openCompare } from './open-compare';
import { pickVideos } from './pick-videos';
import { trackOpened } from './track-opened';

type CompareTries = {
  climb: ComparedClimb;
  owner: string | undefined;
  surface: CompareSurface;
  /** Opens the comparison, on lining up its first move unless it already has some. */
  onReady: (id: string, lineUp: boolean) => void;
};

/** From "Compare tries" to a saved comparison: pick two videos, keep them, open them. */
export function useCompareTries({ climb, owner, surface, onReady }: CompareTries) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const [picking, setPicking] = useState(false);
  const busy = useRef(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const pickTwo = useCallback(
    async (left: string[]) => {
      const visit = async (most: 1 | 2) => {
        // A climb that is gone from the start asked in a dialog, and whoever says yes there wants the picker.
        const wasHere = here.current;
        const assets = await pickVideos(most, { isWanted: () => here.current || !wasHere });
        // Right away, so the first video goes too when the second visit fails.
        left.push(...assets.map(({ uri }) => uri));
        return assets;
      };
      const assets = await visit(2);
      if (assets.length === 1) {
        const onward = await confirm({
          title: t('offer.oneMoreTitle'),
          message: t('offer.oneMoreBody', { climb: climb.name }),
          confirmLabel: t('offer.oneMore'),
          cancelLabel: common('actions.cancel'),
        });
        assets.push(...(onward ? await visit(1) : []));
      }
      return assets;
    },
    [climb, confirm, t, common],
  );

  const open = useCallback(
    async (comparison: Comparison, restored: boolean, account: number) => {
      // Someone in the crew can put up another climb while the videos are on their way.
      const stayed = here.current;
      const wanted =
        stayed ||
        (await confirm({
          title: t('offer.readyTitle', { climb: climb.name }),
          message: t('offer.readyBody'),
          confirmLabel: t('offer.compare'),
          cancelLabel: t('offer.notNow'),
        }));
      if (!wanted || !isAuthCredentialGenerationCurrent(account)) {
        return;
      }
      trackOpened(surface, restored ? 'restored' : 'new', comparison);
      (stayed ? onReady : openCompare)(comparison.id, comparison.moves.length === 0);
    },
    [climb, confirm, surface, onReady, t],
  );

  /** Once through the picker. Resolves what went wrong, or null. */
  const pickOnce = useCallback(
    async (forOwner: string, account: number): Promise<ComparePickFailure | null> => {
      const left: string[] = [];
      try {
        const assets = await pickTwo(left);
        const [first, second] = assets.map(usableVideo);
        if (assets.length < 2 || !isAuthCredentialGenerationCurrent(account)) {
          return null;
        }
        if (!first || !second) {
          return 'unreadable';
        }
        const kept = await keepPair({
          owner: forOwner,
          climb,
          picked: [first, second],
          other: { kind: 'try' },
          stillWanted: () => isAuthCredentialGenerationCurrent(account),
        });
        if (!kept) {
          return null;
        }
        left.length = 0;
        await open(kept.comparison, kept.restored, account);
        return null;
      } catch (error) {
        reportError(error);
        return 'error';
      } finally {
        left.forEach(discardVideo);
      }
    },
    [climb, pickTwo, open],
  );

  const pick = useCallback(async () => {
    if (busy.current || !owner) {
      return;
    }
    busy.current = true;
    // Once, so trying again never saves for somebody who has signed out since.
    const account = captureAuthCredentialGeneration();
    const same = () => isAuthCredentialGenerationCurrent(account);
    let again = true;
    while (again) {
      setPicking(true);
      const failure = await pickOnce(owner, account);
      setPicking(false);
      if (failure) {
        const failed = comparePickFailed(failure);
        track(failed.name, failed.properties);
      }
      // A dialog, because the player and Compare cover the app's own messages on iOS.
      again =
        failure !== null &&
        same() &&
        (await confirm({
          ...(failure === 'unreadable'
            ? { title: t('offer.unreadable'), confirmLabel: t('compare.pickOthers') }
            : { title: t('offer.failed'), message: t('offer.failedBody'), confirmLabel: common('actions.retry') }),
          cancelLabel: common('actions.cancel'),
        })) &&
        same();
    }
    busy.current = false;
  }, [owner, pickOnce, confirm, t, common]);

  return { picking, pick };
}
