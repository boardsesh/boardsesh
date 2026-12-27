import { stickersOf, type NewSticker, type VideoEdit } from '@boardsesh/video-edit';

export const LAST_STICKERS = ['board', 'nameGrade', 'attempts', 'flash', 'send', 'none'] as const;
/** What the climber had on their last video for Instagram. `none` is a video without a single sticker. */
export type LastSticker = (typeof LAST_STICKERS)[number];

/** The board for anything a later version stored. */
export const sanitiseLastSticker = (stored: unknown): LastSticker =>
  LAST_STICKERS.find((known) => known === stored) ?? 'board';

type AboutTheClip = {
  /** There is no board where the art is someone's own wall. */
  hasBoard: boolean;
  /** How the clip went, by the logbook. Null for an attempt, and where nobody knows. */
  send: { tries: number } | null;
};

/** What is on a video when it opens. A result has to be true for this one, or the climb is named instead. */
export function openingSticker(last: LastSticker, { hasBoard, send }: AboutTheClip): NewSticker | null {
  switch (last) {
    case 'none':
      return null;
    case 'board':
      return { kind: hasBoard ? 'board' : 'nameGrade' };
    case 'attempts':
      return send && send.tries > 1 ? { kind: 'attempts', tries: send.tries } : { kind: 'nameGrade' };
    case 'flash':
      return { kind: send?.tries === 1 ? 'flash' : 'nameGrade' };
    case 'send':
      return { kind: send ? 'send' : 'nameGrade' };
    case 'nameGrade':
      return { kind: 'nameGrade' };
  }
}

/**
 * The one to open with next time: with several on it, the board first and how it went last, because that is about one
 * clip. Null when there are only words of their own or emoji.
 */
export function lastStickerOf(edit: Pick<VideoEdit, 'layers'>): LastSticker | null {
  const stickers = stickersOf(edit);
  if (stickers.length === 0) {
    return 'none';
  }
  return LAST_STICKERS.find((known) => stickers.some(({ kind }) => kind === known)) ?? null;
}
