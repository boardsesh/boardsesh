import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { climbLaterStore, type ClimbLaterSave } from '@boardsesh/climb-actions';
import type { Climb } from '@boardsesh/shared-schema';
import {
  createClimbLaterNews,
  type ClimbLaterNews,
  type ClimbLaterNewsStore,
} from '../../components/play-drawer/climb-later-news';
import { resolveClimbLaterOffer } from '../../components/play-drawer/climb-later-on-player';
import type { PlayerClimbLater } from '../../components/play-drawer/use-player-climb-later';
import type { WallControlState } from '../../components/play-drawer/wall-control';
import { climbLaterTargetOf } from '../../lib/climb-later/climb-later-target';

export type StoryClimbLater = {
  /** The first climb is on the list when the story opens. */
  isSaved?: boolean;
  /** What the last tap came to, on the top bar from the start. A tap says its own. */
  news?: ClimbLaterNews;
  /** The list never loads, as signed out or on an older server. */
  isNotReady?: boolean;
};

type StoryTarget = NonNullable<PlayerClimbLater['target']>;

/** The whole list: this climb, or nothing. */
function fillList(target: StoryTarget, isSaved: boolean) {
  const { boardType, climbUuid, angle = null, isMirror } = target;
  const save: ClimbLaterSave = {
    boardType,
    climbUuid,
    angle,
    isMirror: isMirror === true,
    savedAt: '2026-01-01T12:00:00.000Z',
  };
  climbLaterStore.replaceAll(isSaved ? [save] : [], climbLaterStore.getWriteStamp());
}

/**
 * Climb later for `PlayerScene`: the player's own rule and the app's own store,
 * filled by the story and written by its taps. Nothing goes to a server. The
 * top bar's line stays up, so it can be photographed.
 */
export function useStoryClimbLater(
  story: StoryClimbLater | undefined,
  {
    climb,
    boardConfig: { boardName, angle },
    isMirrored,
    isBoardConnected,
    wallState,
    hasBoard,
    boardHasLights,
  }: {
    climb: Climb;
    boardConfig: { boardName: string; angle: number };
    isMirrored: boolean;
    isBoardConnected: boolean;
    wallState: WallControlState;
    hasBoard: boolean;
    boardHasLights: boolean;
  },
): { climbLater: PlayerClimbLater | null; climbLaterNews: ClimbLaterNewsStore; climbKey: string } {
  const [news] = useState(createClimbLaterNews);
  // Without the timer: `clear` is what takes the line down after five seconds.
  const lastingNews = useMemo<ClimbLaterNewsStore>(() => ({ ...news, clear: () => {} }), [news]);
  const target = useMemo(
    () => climbLaterTargetOf(climb, { boardName, angle }, isMirrored),
    [climb, boardName, angle, isMirrored],
  );
  const climbKey = `${target.boardType}:${target.climbUuid}`;
  const [opening] = useState({ story, target, climbKey });
  useLayoutEffect(() => {
    if (!opening.story || opening.story.isNotReady) {
      return undefined;
    }
    const { isSaved = false, news: openingNews } = opening.story;
    fillList(opening.target, isSaved);
    if (openingNews) {
      news.show(opening.climbKey, openingNews);
    }
    return () => climbLaterStore.reset();
  }, [opening, news]);
  // As in the player: the words of one climb do not come back with it.
  const [firstKey, setFirstKey] = useState(climbKey);
  useEffect(() => {
    if (firstKey !== climbKey) {
      setFirstKey(climbKey);
      news.clear();
    }
  }, [firstKey, climbKey, news]);
  const toggle = useCallback(() => {
    const isSaved = climbLaterStore.getSave(target) !== undefined;
    fillList(target, !isSaved);
    news.show(climbKey, isSaved ? 'removed' : 'saved');
  }, [target, climbKey, news]);
  const isReady = story !== undefined && !story.isNotReady;
  const climbLater = useMemo<PlayerClimbLater>(
    () => ({
      target,
      toggle,
      offer: resolveClimbLaterOffer({
        isReady,
        isBoardConnected,
        isConnecting: false,
        wallState,
        hasBoard,
        hasBluetooth: true,
        boardHasLights,
      }),
    }),
    [target, toggle, isReady, isBoardConnected, wallState, hasBoard, boardHasLights],
  );
  return { climbLater: story ? climbLater : null, climbLaterNews: lastingNews, climbKey };
}
