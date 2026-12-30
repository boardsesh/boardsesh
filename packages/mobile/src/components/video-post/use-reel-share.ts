import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { useIsFocused } from 'expo-router';
import { SHARED_EVENTS, videoSharedOut } from '@boardsesh/analytics';
import type { VideoEdit } from '@boardsesh/video-edit';
import { isVideoCutAvailable, VideoCutError } from '../../../modules/video-cut/src';
import { canSaveVideo } from '../../../modules/video-cut/src/pair';
import { track } from '../../lib/analytics';
import { isAuthCredentialGenerationCurrent, subscribeAuthCredentialGenerationChanges } from '../../lib/auth-store';
import { reportHandledError } from '../../lib/error-reporting';
import { openReelVideo } from '../../lib/instagram-share';
import { trackVideoImport } from '../../lib/track-video-import';
import { keptVideos } from '../../lib/video-post/kept-videos';
import { reelFileStatus, saveOpenedReel, type OpenedReel, type ReelPhotos } from '../../lib/video-post/reel-photos';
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
  /** Instagram opened. Only Instagram knows whether it was posted. */
  hasOpened: boolean;
  photos?: ReelPhotos;
  share: () => void;
  /** The copy for Instagram, while it is being made. Null too for one that is ready in a moment. */
  making: { percent: number; stop: () => void; isMade?: boolean } | null;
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
  const [lastOpened, setOpened] = useState<OpenedReel | null>(null);
  const opened =
    lastOpened?.generation === generation && lastOpened.sourceUri === uri && lastOpened.edit === edit
      ? lastOpened
      : null;
  const [photoState, setPhotoState] = useState<ReelPhotos['state']>('ready');

  const { clipFor, percent, isMade, clearPercent, markHandedOver, release, verifySource } = useReelClip({
    uri,
    isLent,
    isSame,
    generation,
    draw,
  });
  const flight = useRef<{ controller: AbortController; phase: 'sharing' | 'checking' | 'writing' } | null>(null);
  const isFocused = useIsFocused();
  const end = useCallback(() => {
    flight.current?.controller.abort();
    flight.current = null;
    release();
  }, [release]);
  const stop = useCallback(() => {
    end();
    clearPercent();
    setPhotoState((current) => (current === 'saving' ? 'ready' : current));
    setSharing(false);
  }, [end, clearPercent]);
  useLayoutEffect(() => {
    const forget = subscribeAuthCredentialGenerationChanges(() => {
      stop();
      setOpened(null);
    });
    return () => {
      forget();
      end();
    };
  }, [generation, uri, end, stop]);
  // A notification can open another page over the editor while the app is away.
  useLayoutEffect(() => {
    // A native Photos write can't be cancelled. Keep the file and lock until it resolves.
    if (isFocused || !flight.current || flight.current.phase === 'writing') {
      return;
    }
    if (flight.current.phase === 'checking') {
      flight.current.controller.abort();
      flight.current = null;
      setPhotoState('ready');
    } else {
      stop();
    }
  }, [isFocused, stop]);

  const run = useCallback(
    async (signal: AbortSignal): Promise<ReelFailure | OpenedReel | null> => {
      // Nobody hears about a video that is only on this phone.
      const report = (error: unknown, op: string) => {
        if (isPosted && !signal.aborted && !wasCancelled(error)) {
          reportHandledError(error, { tags: { source: 'integration', op } });
        }
      };
      let opening = false;
      try {
        if (opened) {
          const status = reelFileStatus(opened);
          if (status === 'changed') {
            throw new ReelSourceChanged();
          }
          if (status === 'missing') {
            release();
          }
        }
        const videoUri = await clipFor(clip, edit, signal);
        opening = true;
        await waitForReelHandoff(signal);
        if (signal.aborted) {
          return null;
        }
        const bytes = keptVideos.sizeOf(videoUri);
        const sourceBytes = videoUri === uri ? bytes : keptVideos.sizeOf(uri);
        const outcome = await openReelVideo({ videoUri, caption }, signal, verifySource);
        return outcome === 'opened'
          ? { uri: videoUri, bytes, generation, sourceUri: uri, sourceBytes, edit }
          : 'instagram';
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
    [clipFor, clip, edit, caption, isPosted, release, verifySource, generation, uri, opened],
  );
  const share = useCallback(() => {
    if (
      !isFocused ||
      flight.current ||
      (opened && photoState === 'changed') ||
      obstacle !== null ||
      !isAuthCredentialGenerationCurrent(generation)
    ) {
      return;
    }
    const controller = new AbortController();
    flight.current = { controller, phase: 'sharing' };
    setFailed(null);
    setSharing(true);
    void run(controller.signal).then((result) => {
      if (controller.signal.aborted) {
        return;
      }
      flight.current = null;
      setSharing(false);
      if (!result || typeof result === 'string') {
        setFailed({ edit, failure: result ?? 'instagram' });
        if (opened && result === 'changed') {
          setPhotoState((previous) => (previous === 'saved' ? previous : 'changed'));
        }
        return;
      }
      markHandedOver();
      setOpened(result);
      setPhotoState((previous) => (opened && previous === 'saved' ? 'saved' : 'ready'));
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
  }, [
    isFocused,
    obstacle,
    run,
    edit,
    isPosted,
    boardName,
    climbUuid,
    generation,
    markHandedOver,
    onOpened,
    opened,
    photoState,
  ]);
  const save = useCallback(() => {
    if (
      !opened ||
      !isFocused ||
      flight.current ||
      photoState === 'saved' ||
      photoState === 'missing' ||
      photoState === 'changed' ||
      !isAuthCredentialGenerationCurrent(generation)
    ) {
      return;
    }
    const controller = new AbortController();
    flight.current = { controller, phase: 'checking' };
    setFailed(null);
    setPhotoState('saving');
    void saveOpenedReel(opened, controller.signal, verifySource, () => {
      flight.current = { controller, phase: 'writing' };
    }).then((outcome) => {
      if (controller.signal.aborted) {
        return;
      }
      flight.current = null;
      if (outcome === 'missing' || outcome === 'changed') {
        release();
      }
      setPhotoState(outcome);
    });
  }, [opened, isFocused, generation, verifySource, photoState, release]);
  return {
    obstacle,
    isSharing,
    // It was about the video the way it was then.
    failure: failed?.edit === edit ? failed.failure : null,
    hasOpened: opened !== null,
    photos: opened && canSaveVideo() ? { state: photoState, save } : undefined,
    share,
    making: percent === null ? null : { percent, stop, ...(isMade && { isMade }) },
  };
}
