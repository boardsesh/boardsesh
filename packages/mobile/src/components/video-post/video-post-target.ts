import { buildInstagramCaption } from '@boardsesh/climb-actions';
import type { Climb } from '@boardsesh/shared-schema';
import { climbShareTarget, type ClimbHighlight } from '../../lib/climb-share-target';
import type { PostedClimb } from '../../lib/video-post/video-post';
import type { BoardConfig } from '../../providers/drawer-host-provider';

/** The climb a video goes on, with everything the Post screen says about it. */
export type VideoPostTarget = {
  climb: PostedClimb;
  /** Which boards can be named on the video. Not there when only the climb's name is known. */
  layoutId?: number;
  /** It started at a log of the climb, so the video is most likely of that. */
  isFromLog?: boolean;
  difficulty: string | null;
  /** Where to look the climb up. Not there when only its name is known. */
  board?: BoardConfig;
  /** A draft, or taken out of the lists: nobody but the climber gets to see a video on it. Null when unknown. */
  isHidden: boolean | null;
  /** What the server draws a sticker of. Null where it draws none, such as a spray wall: that art is someone's own wall. */
  sticker: ClimbHighlight | null;
  /** The holds, for the sticker that the phone draws itself. Not there when only the climb's name is known. */
  frames?: string;
  /** For the climber to paste in Instagram. */
  caption: string;
};

/** Null for a climb that came with neither, such as one from a log. */
export const isOutOfTheLists = ({ is_draft: isDraft, is_hidden: isHidden }: Climb): boolean | null =>
  isDraft == null && isHidden == null ? null : Boolean(isDraft || isHidden);

/** The same for a video opened from a profile, where the climb is only a name: no sticker, and no setter. */
export const targetWithoutClimb = (climb: PostedClimb, difficulty: string | null): VideoPostTarget => ({
  climb,
  difficulty,
  isHidden: null,
  sticker: null,
  caption: buildInstagramCaption({
    climbName: climb.name,
    angle: climb.angle,
    boardType: climb.boardName,
    grade: difficulty,
  }),
});

export function videoPostTarget(climb: Climb, board: BoardConfig, isMirror: boolean): VideoPostTarget {
  const { boardName, angle, layoutId } = board;
  const { uuid, name, difficulty, setter_username: setter } = climb;
  return {
    climb: { boardName, uuid, name, angle, isMirror },
    layoutId,
    difficulty: difficulty || null,
    board,
    isHidden: isOutOfTheLists(climb),
    sticker: climbShareTarget(climb, board, isMirror)?.highlight ?? null,
    frames: climb.frames,
    caption: buildInstagramCaption({
      climbName: name,
      angle,
      boardType: boardName,
      grade: difficulty,
      setter,
      layoutId,
    }),
  };
}
