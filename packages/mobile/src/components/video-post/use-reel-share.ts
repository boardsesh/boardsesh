import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useIsFocused } from 'expo-router';
import { SHARED_EVENTS, videoSharedOut } from '@boardsesh/analytics';
import type { VideoEdit } from '@boardsesh/video-edit';
import { isVideoCutAvailable, VideoCutError } from '../../../modules/video-cut/src';
import { track } from '../../lib/analytics';
import { isAuthCredentialGenerationCurrent, subscribeAuthCredentialGenerationChanges } from '../../lib/auth-store';
import { reportHandledError } from '../../lib/error-reporting';
import { openReelVideo } from '../../lib/instagram-share';
import { trackVideoImport } from '../../lib/track-video-import';
import { reelObstacle, reelPlan, type ReelObstacle } from '../../lib/video-post/reel-plan';
import type { InstagramSource } from '../video-editor/instagram-source';
import { ReelSourceChanged, useReelClip, type DrawClip, type ReelClipKind } from './use-reel-clip';
import { useReelHandoff, waitForReelHandoff } from './use-reel-handoff';

/** `drawing` is a copy that didn't get its stickers. It never goes to Instagram as if it had. */
export type ReelFailure = 'clip' | 'drawing' | 'phone-full' | 'instagram' | 'changed';

export type ReelShare = {
  /** Why it can't go from here, or null when it can. */
  obstacle: ReelObstacle | null;
  isSharing: boolean;
  failure: ReelFailure | null;
  /** Instagram opened with the video. Only Instagram knows whether it was posted. */
  hasOpened: boolean;
  share: () => void;
  /** The copy for Instagram, while it is being made. Null too for one that is ready in a moment. */
  making: { percent: number; stop: () => void } | null;
};

type ReelShareSource = Pick<
  InstagramSource,
  'target' | 'uri' | 'clipMs' | 'bytes' | 'isLent' | 'isSame' | 'isPosted'
> & {
  /** The way it is now. */
  edit: VideoEdit;
  /** The account that shares. Whatever is made here never outlives its sign-out. */
  generation: number;
  draw: DrawClip;
  onOpened: () => void;
};

/** A clip that was laid out, or has anything on it, is drawn. Any other goes as it is, or as a cut of it. */
const isDrawn = ({ layers, layout }: VideoEdit) => layers.length > 0 || layout !== undefined;
const wasCancelled = (error: unknown) => error instanceof VideoCutError && error.code === 'ERR_CANCELLED';

function failureOf(error: unknown, clip: ReelClipKind): ReelFailure {
  if (error instanceof VideoCutError && error.code === 'ERR_NO_SPACE') {
    return 'phone-full';
  }
  return clip === 'drawn' ? 'drawing' : 'clip';
}

/** From a video on this phone to Instagram's own Reels editor, with everything drawn into it. */
export function useReelShare(source: ReelShareSource): ReelShare {
  const { target, uri, edit, clipMs, bytes, isLent, isSame, isPosted, generation, draw, onOpened } = source;
  const { caption } = target;
  const { boardName, uuid: climbUuid } = target.climb;
  const state = useReelHandoff();
  const plan = useMemo(
    () =>
      reelPlan(
        { edit, clipMs, bytes, isDrawn: isDrawn(edit) },
        { canCut: isVideoCutAvailable(), isIphone: Platform.OS === 'ios' },
      ),
    [edit, clipMs, bytes],
  );
  const obstacle = reelObstacle(state, plan);
  const cutOrWhole = plan.cut ? 'cut' : 'whole';
  const clip = isDrawn(edit) ? 'drawn' : cutOrWhole;

  const [isSharing, setSharing] = useState(false);
  const [failed, setFailed] = useState<{ edit: VideoEdit; failure: ReelFailure } | null>(null);
  const [hasOpened, setOpened] = useState(false);
  const { clipFor, percent, clearPercent, markHandedOver, release, verifySource } = useReelClip({
    uri,
    isLent,
    isSame,
    generation,
    draw,
  });
  const flight = useRef<AbortController | null>(null);
  const isFocused = useIsFocused();
  const end = useCallback(() => {
    flight.current?.abort();
    flight.current = null;
    release();
  }, [release]);
  const stop = useCallback(() => {
    end();
    clearPercent();
    setSharing(false);
  }, [end, clearPercent]);
  useLayoutEffect(() => {
    const forget = subscribeAuthCredentialGenerationChanges(stop);
    return () => {
      forget();
      end();
    };
  }, [generation, end, stop]);
  // A notification can open another page over the editor while the app is away.
  useLayoutEffect(() => {
    if (!isFocused && flight.current) {
      stop();
    }
  }, [isFocused, stop]);

  const run = useCallback(
    async (signal: AbortSignal): Promise<ReelFailure | null> => {
      // Nobody hears about a video that is only on this phone.
      const report = (error: unknown, op: string) => {
        if (isPosted && !signal.aborted && !wasCancelled(error)) {
          reportHandledError(error, { tags: { source: 'integration', op } });
        }
      };
      let opening = false;
      try {
        const videoUri = await clipFor(clip, edit, signal);
        opening = true;
        await waitForReelHandoff(signal);
        if (signal.aborted) {
          return null;
        }
        const outcome = await openReelVideo({ videoUri, caption }, signal, verifySource);
        return outcome === 'opened' ? null : 'instagram';
      } catch (error) {
        if (error instanceof ReelSourceChanged) {
          if (!signal.aborted) {
            release();
          }
          return 'changed';
        }
        report(error, opening ? 'reel-open' : 'reel-clip');
        return opening ? 'instagram' : failureOf(error, clip);
      }
    },
    [clipFor, clip, edit, caption, isPosted, release, verifySource],
  );
  const share = useCallback(() => {
    if (!isFocused || flight.current || obstacle !== null || !isAuthCredentialGenerationCurrent(generation)) {
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setFailed(null);
    setSharing(true);
    void run(controller.signal).then((failure) => {
      if (controller.signal.aborted) {
        return;
      }
      flight.current = null;
      setSharing(false);
      if (failure !== null) {
        setFailed({ edit, failure });
        return;
      }
      markHandedOver();
      setOpened(true);
      trackVideoImport(videoSharedOut('reels'));
      if (isPosted) {
        track(SHARED_EVENTS.BetaInstagramOpened, {
          boardType: boardName,
          climbUuid,
          opened: true,
          usedFallback: false,
        });
      }
      onOpened();
    });
  }, [isFocused, obstacle, run, edit, isPosted, boardName, climbUuid, generation, markHandedOver, onOpened]);
  return {
    obstacle,
    isSharing,
    // It was about the video the way it was then.
    failure: failed?.edit === edit ? failed.failure : null,
    hasOpened,
    share,
    making: percent === null ? null : { percent, stop },
  };
}
