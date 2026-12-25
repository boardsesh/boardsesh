import { useEffect, useMemo, useState } from 'react';
import { AppState, Platform } from 'react-native';
import type { VideoEdit } from '@boardsesh/video-edit';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import {
  hasInstagramShareModule,
  isBetaReelAvailable,
  isInstagramAvailable,
  isReelVideoAvailable,
} from '../../lib/instagram-share';
import { reelPlan, type ReelPlan, type ReelState } from '../../lib/video-post/reel-plan';
import type { VideoPostTarget } from './video-post-target';

/** `beta` is the board, `text` the name and grade. The server knows them by these names. */
export type StickerChoice = 'beta' | 'text' | 'none';

/** What this phone can hand to Instagram, whatever the climb. */
type Handoff = 'checking' | 'no-instagram' | 'old-app' | { alone: boolean };

export type ReelHandoff = {
  state: ReelState;
  /** Empty or one long when there is nothing to choose. */
  choices: readonly StickerChoice[];
  /** This version of the app can send a video without a sticker. */
  alone: boolean;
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

/**
 * Whether a video on this climb can go to Reels from this phone. Post and On its way both ask here. One
 * with its stickers drawn into it goes without a sticker of Instagram's own.
 */
export function useReelHandoff({ sticker }: Pick<VideoPostTarget, 'sticker'>, isDrawn = false): ReelHandoff {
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

  const hasSticker = sticker !== null && !isDrawn;
  return useMemo(() => {
    if (typeof handoff === 'string') {
      return { state: handoff, choices: [], alone: false };
    }
    const { alone } = handoff;
    const choices: StickerChoice[] = [
      ...(hasSticker ? (['beta', 'text'] as const) : []),
      ...(alone ? (['none'] as const) : []),
    ];
    return { state: choices.length > 0 ? 'ready' : 'old-app', choices, alone };
  }, [handoff, hasSticker]);
}

type Picked = { edit: VideoEdit; clipMs: number; bytes: number; isDrawn?: boolean };

/** What Instagram gets for this video on this phone. */
export function useReelPlan({ edit, clipMs, bytes, isDrawn = false }: Picked): ReelPlan {
  const canCut = isVideoCutAvailable();
  return useMemo(
    () => reelPlan({ edit, clipMs, bytes, isDrawn }, { canCut, isIphone: Platform.OS === 'ios' }),
    [edit, clipMs, bytes, isDrawn, canCut],
  );
}
