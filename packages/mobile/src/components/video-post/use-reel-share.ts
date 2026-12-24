import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { VideoEdit } from '@boardsesh/video-edit';
import { cutVideo, isVideoCutAvailable, VideoCutError } from '../../../modules/video-cut/src';
import { track } from '../../lib/analytics';
import { reportHandledError } from '../../lib/error-reporting';
import {
  hasInstagramShareModule,
  isBetaReelAvailable,
  isInstagramAvailable,
  isReelVideoAvailable,
  openReelVideo,
  shareInstagramArtwork,
} from '../../lib/instagram-share';
import { copyClipForSharing, releaseClip, withTemporaryShareImage } from '../../lib/temporary-share-image';
import { keptVideos } from '../../lib/video-post/kept-videos';
import { reelPlan, type ReelPlan } from '../../lib/video-post/reel-plan';
import { useStickerArtwork } from './use-sticker-artwork';
import type { VideoPostTarget } from './video-post-target';

/** `beta` is the board, `text` the name and grade. The server knows them by these names. */
export type StickerChoice = 'beta' | 'text' | 'none';
export type ReelFailure = 'sticker' | 'clip' | 'phone-full' | 'instagram';

/** What this phone can hand to Instagram. */
type Handoff = 'checking' | 'no-instagram' | 'old-app' | { alone: boolean };

export type ReelShare = {
  state: 'checking' | 'no-instagram' | 'old-app' | 'ready';
  /** Empty or one long when there is nothing to choose. */
  choices: readonly StickerChoice[];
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
};

type ReelSource = {
  target: VideoPostTarget;
  /** The picker's file, in the cache. It stays for as long as the screen does. */
  pickedUri: string;
  /** The queue's own copy, for when the phone has cleared the cache. */
  keptUri: string | null;
  edit: VideoEdit;
  clipMs: number;
  bytes: number;
  /** The account that posts. Whatever is made here never outlives its sign-out. */
  generation: number;
  onOpened: () => void;
};

async function readHandoff(): Promise<Handoff> {
  if (!hasInstagramShareModule()) {
    return 'old-app';
  }
  if (!(await isInstagramAvailable('reel'))) {
    return 'no-instagram';
  }
  const alone = await isReelVideoAvailable();
  return alone || (await isBetaReelAvailable()) ? { alone } : 'old-app';
}

const failureOf = (error: unknown): ReelFailure =>
  error instanceof VideoCutError && error.code === 'ERR_NO_SPACE' ? 'phone-full' : 'clip';

/** From a posted video to Instagram's own Reels editor, with the sticker on top. */
export function useReelShare(source: ReelSource): ReelShare {
  const { target, pickedUri, keptUri, edit, clipMs, bytes, generation, onOpened } = source;
  const [handoff, setHandoff] = useState<Handoff>('checking');
  useEffect(() => {
    let here = true;
    const look = () => void readHandoff().then((found) => here && setHandoff(found));
    look();
    // Instagram can be installed, or gone, by the time they are back.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        look();
      }
    });
    return () => {
      here = false;
      subscription.remove();
    };
  }, []);

  const alone = typeof handoff === 'object' && handoff.alone;
  const canStick = typeof handoff === 'object' && target.sticker !== null;
  const choices = useMemo<StickerChoice[]>(
    () => [...(canStick ? (['beta', 'text'] as const) : []), ...(alone ? (['none'] as const) : [])],
    [canStick, alone],
  );
  const [wanted, setWanted] = useState<StickerChoice>('beta');
  const choice = choices.includes(wanted) ? wanted : (choices[0] ?? 'none');
  const { image: stickerImage, load: loadSticker } = useStickerArtwork(
    canStick ? target.sticker : null,
    choice === 'none' ? null : choice,
    generation,
  );
  const canCut = isVideoCutAvailable();
  const plan = useMemo(
    () => reelPlan({ edit, clipMs, bytes }, { canCut, isIphone: Platform.OS === 'ios' }),
    [edit, clipMs, bytes, canCut],
  );

  const [isSharing, setSharing] = useState(false);
  const [failure, setFailure] = useState<ReelFailure | null>(null);
  const [hasOpened, setOpened] = useState(false);
  const opened = useRef(false);
  const flight = useRef<AbortController | null>(null);
  // Made once and used again for "Open Instagram again".
  const made = useRef<{ uri: string; release: (handedOver: boolean) => void } | null>(null);
  useEffect(
    () => () => {
      flight.current?.abort();
      flight.current = null;
      made.current?.release(opened.current);
      made.current = null;
    },
    [],
  );

  const clipForInstagram = useCallback(
    async (signal: AbortSignal): Promise<string> => {
      if (made.current) {
        return made.current.uri;
      }
      const isPickedHere = keptVideos.sizeOf(pickedUri) !== null;
      const from = isPickedHere || keptUri === null ? pickedUri : keptUri;
      if (!plan.cut && isPickedHere) {
        return pickedUri;
      }
      const copy = plan.cut
        ? await cutClip(from, edit, generation, signal)
        : await copyClipForSharing(from, generation);
      if (signal.aborted) {
        copy.release(false);
        throw new Error('The screen is gone');
      }
      made.current = copy;
      return copy.uri;
    },
    [pickedUri, keptUri, plan.cut, edit, generation],
  );

  const run = useCallback(
    async (signal: AbortSignal): Promise<ReelFailure | null> => {
      const sticker = choice === 'none' ? null : await loadSticker().catch(() => undefined);
      if (sticker === undefined) {
        return 'sticker';
      }
      let videoUri: string;
      try {
        videoUri = await clipForInstagram(signal);
      } catch (error) {
        if (!signal.aborted) {
          reportHandledError(error, { tags: { source: 'integration', op: 'reel-clip' } });
        }
        return failureOf(error);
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
        if (!signal.aborted) {
          reportHandledError(error, { tags: { source: 'integration', op: 'reel-open' } });
        }
        return 'instagram';
      }
    },
    [choice, loadSticker, clipForInstagram, target, alone, generation],
  );

  const isReady = choices.length > 0;
  const canShare = isReady && plan.fit === 'ok';
  const share = useCallback(() => {
    if (flight.current || !canShare) {
      return;
    }
    const controller = new AbortController();
    flight.current = controller;
    setFailure(null);
    setSharing(true);
    void run(controller.signal).then((failed) => {
      if (controller.signal.aborted) {
        return;
      }
      flight.current = null;
      setSharing(false);
      setFailure(failed);
      if (failed === null) {
        opened.current = true;
        setOpened(true);
        const { boardName: boardType, uuid: climbUuid } = target.climb;
        track(SHARED_EVENTS.BetaInstagramOpened, { boardType, climbUuid, opened: true, usedFallback: false });
        onOpened();
      }
    });
  }, [canShare, run, target, onOpened]);

  const choose = useCallback((next: StickerChoice) => {
    // The one on its way to Instagram stays the one that is chosen.
    if (!flight.current) {
      setFailure(null);
      setWanted(next);
    }
  }, []);
  const state = () => {
    if (typeof handoff === 'string') {
      return handoff;
    }
    return isReady ? 'ready' : 'old-app';
  };
  return { state: state(), choices, choice, choose, stickerImage, plan, isSharing, failure, hasOpened, share };
}

async function cutClip(sourceUri: string, { trim, muted }: VideoEdit, generation: number, signal: AbortSignal) {
  const { uri } = await cutVideo(
    { sourceUri, startSeconds: trim.startMs / 1000, endSeconds: trim.endMs / 1000, muted },
    { signal },
  );
  return { uri, release: (handedOver: boolean) => releaseClip(uri, generation, handedOver) };
}
