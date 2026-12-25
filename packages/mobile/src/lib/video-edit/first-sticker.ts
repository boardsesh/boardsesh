import { newSticker, type OnTop, type Sticker } from '@boardsesh/video-edit';
import { useSetting } from '../../settings';

export const FIRST_STICKERS = ['board', 'nameGrade', 'none'] as const;
export type FirstSticker = (typeof FIRST_STICKERS)[number];

/** What the climber picked in Settings, or the board for anything a later version stored. */
export const sanitiseFirstSticker = (stored: unknown): FirstSticker =>
  FIRST_STICKERS.find((known) => known === stored) ?? 'board';

export function useFirstSticker(): FirstSticker {
  const [stored] = useSetting('videoFirstSticker');
  return sanitiseFirstSticker(stored);
}

/**
 * What is on a video when the editor opens. There is no board where the art is someone's own wall, and
 * nothing at all in a build that can't draw: a sticker nobody can see or take off must not go along.
 */
export function firstStickers(
  first: FirstSticker,
  { canDraw, hasBoard }: { canDraw: boolean; hasBoard: boolean },
): Sticker[] {
  if (!canDraw || first === 'none' || (first === 'board' && !hasBoard)) {
    return [];
  }
  return [newSticker('first', { kind: first })];
}

/** The same sticker by the name it has where Instagram puts it on top, for a video without the editor's. */
export const stickerChoiceOf = (onTop: FirstSticker | OnTop): 'beta' | 'text' | 'none' => {
  if (onTop === 'board') {
    return 'beta';
  }
  return onTop === 'nameGrade' ? 'text' : 'none';
};
