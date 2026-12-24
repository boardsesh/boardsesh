import { buildInstagramCaption } from '@boardsesh/climb-actions';
import type { Climb } from '@boardsesh/shared-schema';
import { climbShareTarget, type ClimbHighlight } from '../../lib/climb-share-target';
import type { PostedClimb } from '../../lib/video-post/video-post';
import type { BoardConfig } from '../../providers/drawer-host-provider';

/** The climb a video goes on, with everything the Post screen says about it. */
export type VideoPostTarget = {
  climb: PostedClimb;
  difficulty: string | null;
  /** A draft, or taken out of the lists: nobody but the climber gets to see a video on it. */
  isHidden: boolean;
  /** What the server draws a sticker of. Null where it draws none, such as a spray wall: that art is someone's own wall. */
  sticker: ClimbHighlight | null;
  /** The holds, for the sticker that the phone draws itself. Not there when only the climb's name is known. */
  frames?: string;
  /** For the climber to paste in Instagram. */
  caption: string;
};

/** The same for a video opened from a profile, where the climb is only a name: no sticker, and no setter. */
export const targetWithoutClimb = (climb: PostedClimb, difficulty: string | null): VideoPostTarget => ({
  climb,
  difficulty,
  isHidden: false,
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
  const { uuid, name, difficulty, setter_username: setter, is_draft: isDraft, is_hidden: isHidden } = climb;
  return {
    climb: { boardName, uuid, name, angle, isMirror },
    difficulty: difficulty || null,
    isHidden: Boolean(isDraft || isHidden),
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
