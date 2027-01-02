import { V_GRADE_COLORS } from '@boardsesh/board-constants/grade-colors';
import { PLAYLIST_MIX_IDENTITIES, coverFallbackGradient, tameForWhite } from '@boardsesh/playlist-covers';
import { smartPlaylistByType } from '../../../lib/smart-playlists';
import { heavyTextWidth, type GradeCoverPlate } from '../../playlist/playlist-grade-cover-layout';

/** A cover's ground, top left to bottom right. */
export type CoverStops = readonly [string, string];

/** Deeper than a playlist cover's 4.6: here the climb is the picture, and its lit holds need a darker ground. */
const GROUND_CONTRAST = 5.3;
const GRADE_SCALE = Object.values(V_GRADE_COLORS);

const TRENDING_COLOR = smartPlaylistByType('RECOMMENDED_TRENDING')?.color;
/** A Trending climb nobody graded: the list's own colour, as on its cover in Discover. */
export const TRENDING_STOPS: CoverStops = coverFallbackGradient(TRENDING_COLOR, 'smart:RECOMMENDED_TRENDING');
/** New Verified climbs: the gold of Discover's New benchmarks lists. */
export const VERIFIED_STOPS: CoverStops = coverFallbackGradient(
  PLAYLIST_MIX_IDENTITIES['new-benchmarks'].color,
  'new-benchmarks',
);

/**
 * A climb's grade colour as a ground: from the grade under it to the one above, so its own colour
 * sits in the middle and a V5, a V6 and a V7 beside each other are three covers, not one red.
 */
export function gradeStops(gradeColor: string | null | undefined): CoverStops {
  const place = gradeColor ? GRADE_SCALE.indexOf(gradeColor) : -1;
  if (place < 0) {
    return TRENDING_STOPS;
  }
  const under = GRADE_SCALE[Math.max(0, place - 1)];
  const above = GRADE_SCALE[Math.min(GRADE_SCALE.length - 1, place + 1)];
  return [tameForWhite(under, GROUND_CONTRAST), tameForWhite(above, GROUND_CONTRAST)];
}

/** The grade's type on a cover. It is part of the artwork, as on Discover's covers, so it has one size. */
export const COVER_GRADE = { fontSize: 28, lineHeight: 30, letterSpacing: -0.84, left: 12, top: 7 } as const;
/** From the cover's top to a board that stands under the grade. */
const HEAD = 38;
const GRADE_GAP = 5;

export type ClimbCoverLayout = {
  plate: GradeCoverPlate;
  /** The grade's box. Its type shrinks to fit, so it never reaches the board. Null without a grade. */
  grade: { width: number; isAcross: boolean } | null;
};

function contain(width: number, height: number, aspect: number) {
  const boardWidth = Math.max(0, Math.min(width, height * aspect));
  return { width: boardWidth, height: boardWidth / aspect };
}

/**
 * Where a whole board stands on a square cover. Without a grade it is centred. With one it stands
 * beside the grade or under it, whichever draws it larger: a tall board beside, a wide one under.
 * Nothing is ever drawn over the climb.
 */
export function climbCoverLayout({
  size,
  aspect,
  grade,
  inset = 8,
}: {
  size: number;
  /** The board's width over its height. */
  aspect: number;
  grade: string | null;
  inset?: number;
}): ClimbCoverLayout {
  const room = size - inset * 2;
  if (!grade) {
    const board = contain(room, room, aspect);
    return {
      plate: { left: (size - board.width) / 2, top: (size - board.height) / 2, ...board },
      grade: null,
    };
  }
  const { left, fontSize, letterSpacing } = COVER_GRADE;
  const gradeEnd = left + heavyTextWidth(grade, fontSize, letterSpacing) + GRADE_GAP;
  const beside = contain(size - inset - gradeEnd, room, aspect);
  const under = contain(room, size - HEAD - inset, aspect);
  const isBeside = beside.width >= under.width;
  const board = isBeside ? beside : under;
  const plateLeft = isBeside ? size - inset - board.width : (size - board.width) / 2;
  return {
    plate: { left: plateLeft, top: size - inset - board.height, ...board },
    grade: isBeside
      ? { width: plateLeft - left - GRADE_GAP, isAcross: false }
      : { width: size - left * 2, isAcross: true },
  };
}
