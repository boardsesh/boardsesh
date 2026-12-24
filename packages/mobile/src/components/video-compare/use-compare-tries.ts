import { useCallback, useEffect, useRef, useState } from 'react';
import { randomUUID } from 'expo-crypto';
import { launchImageLibraryAsync, UIImagePickerPreferredAssetRepresentationMode } from 'expo-image-picker';
import { useTranslation } from 'react-i18next';
import { compareOpened, comparePickFailed, type CompareSurface } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { nowMs } from '../../lib/clock';
import { reportError } from '../../lib/error-reporting';
import type { ComparedClimb } from '../../lib/video-compare/comparison';
import {
  discardVideo,
  dropOldVideos,
  keepVideo,
  listComparisons,
  saveComparison,
} from '../../lib/video-compare/comparison-store';
import { comparisonFor, usableVideo, type PickedVideo } from '../../lib/video-compare/new-comparison';
import { useConfirm } from '../../providers/dialog-provider';
import { useToast } from '../../providers/toast-provider';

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
  const { showToast } = useToast();
  const [picking, setPicking] = useState(false);
  const busy = useRef(false);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);

  const pickTwo = useCallback(async () => {
    const assets = await pickVideos(2);
    if (assets.length === 1) {
      const onward = await confirm({
        title: t('offer.oneMoreTitle'),
        message: t('offer.oneMoreBody'),
        confirmLabel: t('offer.oneMore'),
        cancelLabel: common('actions.cancel'),
      });
      assets.push(...(onward ? await pickVideos(1) : []));
    }
    return assets;
  }, [confirm, t, common]);

  const keep = useCallback(
    async (picked: readonly [PickedVideo, PickedVideo], account: string) => {
      const known = await listComparisons(account);
      const found = comparisonFor({ id: randomUUID(), owner: account, climb, picked, known, now: nowMs() });
      const { comparison, pair, restored } = found;
      const videos = {
        a: { ...comparison.videos.a, file: keepVideo(pair.a.uri) },
        b: { ...comparison.videos.b, file: keepVideo(pair.b.uri) },
      };
      await saveComparison({ ...comparison, videos });
      // Only frees up room, so it may fail without anybody missing anything.
      dropOldVideos().catch(() => {});
      return { comparison, restored };
    },
    [climb],
  );

  const pick = useCallback(async () => {
    if (busy.current || !owner) {
      return;
    }
    busy.current = true;
    setPicking(true);
    const account = captureAuthCredentialGeneration();
    let left: string[] = [];
    try {
      const assets = await pickTwo();
      left = assets.map(({ uri }) => uri);
      const [first, second] = assets.map(usableVideo);
      if (assets.length < 2 || !isAuthCredentialGenerationCurrent(account)) {
        return;
      }
      if (!first || !second) {
        const failure = comparePickFailed('unreadable');
        track(failure.name, failure.properties);
        showToast(t('offer.unreadable'), 'error');
        return;
      }
      const { comparison, restored } = await keep([first, second], owner);
      left = [];
      if (here.current) {
        const { mode, moves } = comparison;
        const opened = compareOpened({ surface, source: restored ? 'restored' : 'new', mode, moves: moves.length });
        track(opened.name, opened.properties);
        onReady(comparison.id, moves.length === 0);
      }
    } catch (error) {
      reportError(error);
      const failure = comparePickFailed('error');
      track(failure.name, failure.properties);
      showToast(t('offer.failed'), 'error');
    } finally {
      left.forEach(discardVideo);
      busy.current = false;
      if (here.current) {
        setPicking(false);
      }
    }
  }, [owner, pickTwo, keep, surface, onReady, showToast, t]);

  return { picking, pick };
}
