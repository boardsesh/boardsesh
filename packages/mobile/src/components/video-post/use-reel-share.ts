import { useCallback, useEffect, useRef, useState } from 'react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { VideoEdit } from '@boardsesh/video-edit';
import { VideoCutError, type VideoFrame } from '../../../modules/video-cut/src';
import { track } from '../../lib/analytics';
import { reportHandledError } from '../../lib/error-reporting';
import { openReelVideo, shareInstagramArtwork } from '../../lib/instagram-share';
import { withTemporaryShareImage } from '../../lib/temporary-share-image';
import { reelObstacle, type ReelPlan } from '../../lib/video-post/reel-plan';
import { useReelClip, type DrawClip, type KeptClip, type ReelClipKind } from './use-reel-clip';
import { useReelHandoff, useReelPlan, type ReelHandoff, type StickerChoice } from './use-reel-handoff';
import { useStickerArtwork } from './use-sticker-artwork';
import type { VideoPostTarget } from './video-post-target';

/** `drawing` is a copy that didn't get its stickers. It never goes to Instagram as if it had. */
export type ReelFailure = 'sticker' | 'clip' | 'drawing' | 'phone-full' | 'instagram';

export type ReelShare = Pick<ReelHandoff, 'state' | 'choices'> & {
  choice: StickerChoice;
  choose: (choice: StickerChoice) => void;
  /** Undefined while it is being drawn, null when that failed. */
  stickerImage: string | null | undefined;
  plan: ReelPlan;
  isSharing: boolean;
  failure: ReelFailure | null;
  /** Instagram opened with the video. Only Instagram knows whether it was posted. */
  hasOpened: boolean;
  share: () => void;
  /** The copy for Instagram, while it is being made. Null too for one that is ready in a moment. */
  making: { percent: number; stop: () => void } | null;
  /** Only for a video with something from the editor on it. */
  drawn?: {
    /** The same video without any of it, for when it can't be put on. Null when Reels won't take that one. */
    sharePlain: (() => void) | null;
  };
};

export type ReelSource = {
  target: VideoPostTarget;
  /** The picker's file, in the cache. It stays for as long as the screen does. */
  pickedUri: string;
  privateSource?: boolean;
  isSame?: () => Promise<boolean>;
  /** The cut that went up, when this phone made one. Any other is for when the phone has cleared the cache. */
  kept: KeptClip | null;
  /** The part that was posted. Null for a video that was posted in its own shape. */
  frame?: VideoFrame | null;
  /** For the picked file. */
  edit: VideoEdit;
  clipMs: number;
  bytes: number;
  /** The account that posts. Whatever is made here never outlives its sign-out. */
  generation: number;
  /** The sticker that is chosen until the climber picks another. */
  startsWith?: StickerChoice;
  /** Null or left out when nothing has to be drawn into the video. */
  draw?: DrawClip | null;
  onOpened: () => void;
};

/** What goes to Instagram this time. */
type Load = { clip: ReelClipKind; hasSticker: boolean };
/** One go at it. `takeBack` is for a choice that only counts once Instagram has opened. */
type Flight = { controller: AbortController; takeBack?: () => void };

function failureOf(error: unknown, { clip }: Load): ReelFailure {
  if (error instanceof VideoCutError && error.code === 'ERR_NO_SPACE') {
    return 'phone-full';
  }
  return clip === 'drawn' ? 'drawing' : 'clip';
}
const wasCancelled = (error: unknown) => error instanceof VideoCutError && error.code === 'ERR_CANCELLED';

/** From a posted video to Instagram's own Reels editor, with the sticker on top or everything drawn into it. */
export function useReelShare(source: ReelSource): ReelShare {
  const { target, pickedUri, kept, edit, clipMs, bytes, generation, onOpened, privateSource } = source;
  const { startsWith = 'beta', draw = null } = source;
  // Once Instagram opened with it, without their stickers, it is a video like any other.
  const [isPlain, setPlain] = useState(false);
  const isDrawn = draw !== null && !isPlain;
  const { state, choices, alone } = useReelHandoff(target, isDrawn);
  const [wanted, setWanted] = useState(startsWith);
  const choice = choices.includes(wanted) ? wanted : (choices[0] ?? 'none');
  const { image: stickerImage, load: loadSticker } = useStickerArtwork(
    state === 'ready' ? target.sticker : null,
    choice === 'none' ? null : choice,
    generation,
  );
  const picked = { edit, clipMs, bytes };
  const plan = useReelPlan({ ...picked, isDrawn });
  const plainPlan = useReelPlan(picked);

  const [isSharing, setSharing] = useState(false);
  const [failure, setFailure] = useState<ReelFailure | null>(null);
  const [hasOpened, setOpened] = useState(false);
  const { clipFor, percent, clearPercent, markHandedOver } = useReelClip({
    pickedUri,
    isSame: source.isSame,
    kept,
    frame: source.frame,
    edit,
    generation,
    draw,
  });
  const flight = useRef<Flight | null>(null);
  useEffect(
    () => () => {
      flight.current?.controller.abort();
      flight.current = null;
    },
    [],
  );

  const run = useCallback(
    async (load: Load, signal: AbortSignal): Promise<ReelFailure | null> => {
      const sticker = load.hasSticker ? await loadSticker().catch(() => undefined) : null;
      if (sticker === undefined) {
        return 'sticker';
      }
      let videoUri: string;
      try {
        videoUri = await clipFor(privateSource && load.clip === 'whole' ? 'cut' : load.clip, signal);
      } catch (error) {
        if (!privateSource && !signal.aborted && !wasCancelled(error)) {
          reportHandledError(error, { tags: { source: 'integration', op: 'reel-clip' } });
        }
        return failureOf(error, load);
      }
      const { caption } = target;
      try {
        let outcome: 'opened' | 'unavailable' = 'opened';
        const open = async (stickerUri?: string) => {
          if (signal.aborted) {
            throw new Error('The screen is gone');
          }
          if (alone) {
            outcome = await openReelVideo({ videoUri, stickerUri, caption });
          } else if (stickerUri) {
            await shareInstagramArtwork({ action: 'reel', imageUri: stickerUri, sticker: true, videoUri, caption });
          }
        };
        await (sticker === null ? open() : withTemporaryShareImage(sticker, generation, open));
        return outcome === 'opened' ? null : 'instagram';
      } catch (error) {
        if (!privateSource && !signal.aborted) {
          reportHandledError(error, { tags: { source: 'integration', op: 'reel-open' } });
        }
        return 'instagram';
      }
    },
    [loadSticker, clipFor, target, alone, generation, privateSource],
  );

  const start = useCallback(
    (load: Load, takeBack?: () => void) => {
      // The plain video can still go when the one with the board before it is too long.
      if (flight.current || reelObstacle(state, load.clip === 'drawn' ? plan : plainPlan) !== null) {
        return;
      }
      const controller = new AbortController();
      flight.current = { controller, takeBack };
      setFailure(null);
      setSharing(true);
      void run(load, controller.signal).then((failed) => {
        if (controller.signal.aborted) {
          return;
        }
        flight.current = null;
        setSharing(false);
        if (failed !== null) {
          takeBack?.();
        }
        setFailure(failed);
        if (failed === null) {
          markHandedOver();
          setOpened(true);
          const { boardName: boardType, uuid: climbUuid } = target.climb;
          track(SHARED_EVENTS.BetaInstagramOpened, { boardType, climbUuid, opened: true, usedFallback: false });
          onOpened();
        }
      });
    },
    [state, plan, plainPlan, run, target, markHandedOver, onOpened],
  );
  const plainClip = plainPlan.cut ? 'cut' : 'whole';
  const share = useCallback(
    () => start({ clip: isDrawn ? 'drawn' : plainClip, hasSticker: choice !== 'none' }),
    [start, isDrawn, plainClip, choice],
  );
  const canSharePlain = reelObstacle(state, plainPlan) === null;
  const sharePlain = useCallback(() => {
    // The board before it can be what makes a short video long enough. Nothing may change when it can't go without.
    if (flight.current || !canSharePlain) {
      return;
    }
    setPlain(true);
    setWanted('none');
    // The video is posted, so nobody can put the stickers on again. They are only off once it went without them.
    start({ clip: plainClip, hasSticker: false }, () => {
      setPlain(false);
      setFailure(failure);
    });
  }, [start, canSharePlain, plainClip, failure]);
  const stop = useCallback(() => {
    const stopped = flight.current;
    flight.current = null;
    stopped?.controller.abort();
    stopped?.takeBack?.();
    clearPercent();
    setSharing(false);
  }, [clearPercent]);

  const choose = useCallback((next: StickerChoice) => {
    // The one on its way to Instagram stays the one that is chosen.
    if (!flight.current) {
      setFailure(null);
      setWanted(next);
    }
  }, []);
  return {
    state,
    choices,
    choice,
    choose,
    stickerImage,
    plan,
    isSharing,
    failure,
    hasOpened,
    share,
    making: percent === null ? null : { percent, stop },
    drawn: isDrawn ? { sharePlain: canSharePlain ? sharePlain : null } : undefined,
  };
}
