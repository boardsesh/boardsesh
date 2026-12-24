import { useCallback, useEffect, useRef, useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode } from 'expo-image-picker';
import { useTranslation } from 'react-i18next';
import { compareOpened, comparePickFailed, type ComparePickFailure, type CompareSurface } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { nowMs } from '../../lib/clock';
import { reportError } from '../../lib/error-reporting';
import type { ComparedClimb, Comparison } from '../../lib/video-compare/comparison';
import { addComparison, discardVideo, dropOldVideos, listComparisons } from '../../lib/video-compare/comparison-store';
import { comparisonFor, usableVideo, type PickedVideo } from '../../lib/video-compare/new-comparison';
import { useConfirm } from '../../providers/dialog-provider';
import { openCompare } from './open-compare';

type CompareTries = {
  climb: ComparedClimb;
  owner: string | undefined;
  surface: CompareSurface;
  /** Opens the comparison, on lining up its first move unless it already has some. */
  onReady: (id: string, lineUp: boolean) => void;
};

/** The phone's own picker, for one or two videos. The files come back as copies in the app's cache. */
async function pickVideos(most: 1 | 2) {
  const { assets } = await launchImageLibraryAsync({
    mediaTypes: ['videos'],
    allowsMultipleSelection: most > 1,
    selectionLimit: most,
    orderedSelection: true,
    // As it was filmed. The default makes a compatible copy first, which takes about as long as the video.
    preferredAssetRepresentationMode: UIImagePickerPreferredAssetRepresentationMode.Current,
  });
  return (assets ?? []).slice(0, most);
}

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
        const assets = await pickVideos(most);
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

  const keep = useCallback(
    async (picked: readonly [PickedVideo, PickedVideo], forOwner: string, account: number) => {
      const known = await listComparisons(forOwner);
      const found = comparisonFor({ id: randomUUID(), owner: forOwner, climb, picked, known, now: nowMs() });
      const { comparison, pair, restored } = found;
      const same = () => isAuthCredentialGenerationCurrent(account);
      if (!(await addComparison(comparison, { a: pair.a.uri, b: pair.b.uri }, same))) {
        return null;
      }
      // Only frees up room, so it may fail without anybody missing anything.
      dropOldVideos().catch(() => {});
      return { comparison, restored };
    },
    [climb],
  );

  const open = useCallback(
    async ({ id, mode, moves }: Comparison, restored: boolean, account: number) => {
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
      const opened = compareOpened({ surface, source: restored ? 'restored' : 'new', mode, moves: moves.length });
      track(opened.name, opened.properties);
      (stayed ? onReady : openCompare)(id, moves.length === 0);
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
        const kept = await keep([first, second], forOwner, account);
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
    [pickTwo, keep, open],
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
