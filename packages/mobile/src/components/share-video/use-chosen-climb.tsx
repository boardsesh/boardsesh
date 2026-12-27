import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportError } from '../../lib/error-reporting';
import { dropSharedVideo, markVideoUsed } from '../../lib/share-video/receive-video';
import { changeSharedVideo, getSharedVideo } from '../../lib/share-video/shared-video-store';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import { keepPair } from '../../lib/video-compare/keep-pair';
import type { PickedVideo } from '../../lib/video-compare/new-comparison';
import { keptVideos } from '../../lib/video-post/kept-videos';
import { useConfirm } from '../../providers/dialog-provider';
import { useToast } from '../../providers/toast-provider';
import { openCompare } from '../video-compare/open-compare';
import { trackOpened } from '../video-compare/track-opened';
import { usePickTry } from '../video-compare/use-pick-try';
import { openPostVideo } from '../video-post/open-post-video';
import { fromTheirLogs } from '../beta-link/link-log';
import { useReelLinkSheet } from '../video-post/use-reel-link-sheet';
import { useVideoRules } from '../video-post/use-video-rules';
import type { VideoPostTarget } from '../video-post/video-post-target';
import type { Purpose } from './share-video-step';

type ToPlace = { id: string; video: PickedVideo; bytes: number; filmedMs: number | null };

/** Puts the video next to another try of this climb, which they pick now. */
function useCompareWith({ id, video, bytes }: ToPlace) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const pickTry = usePickTry();
  const { userId: owner } = useStoredUserId(true);
  const [isBusy, setBusy] = useState(false);

  const compare = useCallback(
    async ({ climb, difficulty }: VideoPostTarget) => {
      if (!owner) {
        return;
      }
      const account = captureAuthCredentialGeneration();
      const { boardName, uuid, name, angle } = climb;
      let again = true;
      while (again) {
        again = false;
        const mine = await pickTry();
        if (!mine) {
          return;
        }
        // Not once they signed out or shared another video, with the picker open or while the two are saved.
        const stillWanted = () => isAuthCredentialGenerationCurrent(account) && getSharedVideo(id) !== null;
        if (!stillWanted()) {
          discardVideo(mine.uri);
          return;
        }
        try {
          const kept = await keepPair({
            owner,
            climb: { boardName, uuid, name, difficulty, angle },
            // With its size, the moves they lined up before on the same two videos are found again.
            picked: [{ ...video, bytes }, mine],
            other: { kind: 'try' },
            stillWanted,
          });
          if (!kept) {
            discardVideo(mine.uri);
            return;
          }
          const { comparison, restored } = kept;
          markVideoUsed(id);
          trackOpened('share', restored ? 'restored' : 'new', comparison);
          openCompare(comparison.id, comparison.moves.length === 0);
        } catch (error) {
          reportError(error);
          discardVideo(mine.uri);
          if (keptVideos.sizeOf(video.uri) === null) {
            // It was moved before this went wrong, and it went together with the pair.
            changeSharedVideo(id, { stage: { kind: 'failed', problem: 'unreadable' } });
            return;
          }
          again = await confirm({
            title: t('offer.failed'),
            message: t('offer.failedBody'),
            confirmLabel: common('actions.retry'),
            cancelLabel: common('actions.cancel'),
          });
        }
      }
    },
    [owner, id, video, bytes, pickTry, confirm, t, common],
  );
  const start = useCallback(
    async (target: VideoPostTarget) => {
      setBusy(true);
      try {
        await compare(target);
      } finally {
        setBusy(false);
      }
    },
    [compare],
  );
  return { start, isBusy };
}

/** What happens to the shared video once its climb is chosen. `sheet` has to be rendered by whoever calls this. */
export function useChosenClimb(toPlace: ToPlace, purpose: Purpose) {
  const { t } = useTranslation('session');
  const { showToast } = useToast();
  const { id, video, bytes, filmedMs } = toPlace;
  const rules = useVideoRules();
  const link = useReelLinkSheet();
  const { start: compare, isBusy } = useCompareWith(toPlace);

  /** Two quick taps open one screen. */
  const isLeaving = useRef(false);
  useFocusEffect(
    useCallback(() => {
      isLeaving.current = false;
    }, []),
  );
  const { rulesAccepted, ask } = rules;
  const post = useCallback(
    (target: VideoPostTarget) => {
      const open = () => {
        if (isLeaving.current) {
          return;
        }
        isLeaving.current = true;
        openPostVideo({ target, video, bytes, filmedMs, lender: { onPosted: () => markVideoUsed(id) } });
      };
      if (rulesAccepted) {
        open();
      } else {
        ask(open);
      }
    },
    [id, video, bytes, filmedMs, rulesAccepted, ask],
  );

  const { open: openLink, isOpen, isAdded } = link;
  const choose = useCallback(
    (target: VideoPostTarget) => {
      switch (purpose) {
        case 'post':
          return post(target);
        case 'compare':
          return void compare(target);
        case 'link': {
          const { boardName, uuid, angle } = target.climb;
          return openLink({ boardName, climbUuid: uuid, angle, ...fromTheirLogs(target.logUuids) });
        }
      }
    },
    [purpose, post, compare, openLink],
  );
  const isDone = isAdded && !isOpen;
  useEffect(() => {
    if (isDone) {
      // That closes the screen, which would cover the message on iOS.
      dropSharedVideo(id);
      showToast(t('mobile.betaVideos.attachSuccess'), 'success');
    }
  }, [isDone, id, showToast, t]);
  return {
    choose,
    isBusy,
    sheet: (
      <>
        {rules.sheet}
        {link.sheet}
      </>
    ),
  };
}
