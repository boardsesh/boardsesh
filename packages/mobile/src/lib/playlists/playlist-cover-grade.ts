import { useMemo } from 'react';
import { getVGradeColor } from '@boardsesh/board-constants/grade-colors';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import type { PlaylistGradeSummary } from '@boardsesh/graphql/operations/playlists';
import { formatGradeByDifficultyId, type GradeDisplayFormat } from '@boardsesh/play-view';
import { gradeCoverStops } from '@boardsesh/playlist-covers';
import { generatedPlaylistDisplay } from '../discover/discover-hub-model';
import { gradeCoverRange, type GradeCoverRange } from '../../components/playlist/playlist-grade-cover-layout';
import { useGradeFormat } from '../../hooks/use-grade-format';

/**
 * What a grade cover needs beyond its climb, as separate scalar props, so a
 * memoized card can take them and a refetched page with the same numbers
 * leaves the card alone. Any grade missing draws the colour cover.
 */
export type PlaylistCoverGradeProps = {
  /** The playlist's board type ("kilter"): the kicker's brand and the grade scale. */
  coverBoardType?: string;
  /** The low end of the grade band: the 10th percentile's difficulty id. */
  coverGradeLow?: number;
  /** The high end: the 90th percentile's difficulty id. */
  coverGradeHigh?: number;
  /** The angle its climbs were picked at, where the list says one (a Boardsesh list's name). */
  coverAngle?: number;
};

const NO_COVER_GRADE: PlaylistCoverGradeProps = {};

/**
 * The account that owns every list Boardsesh builds (`RECOMMENDATIONS_USER_ID`
 * in `@boardsesh/db`; `refresh-recommendations` is the only writer of a
 * generated list). Both a Discover card (`creatorId`) and the playlist screen
 * (`creator.userId`) carry the owner, so both read the angle by the same rule.
 */
export const BOARDSESH_RECOMMENDATIONS_USER_ID = 'system-recommendations';

/**
 * The angle a cover's kicker prints: the "@ 40°" tail of a list Boardsesh built.
 * A climber's own list says none, whatever its name ends with. One rule for the
 * card and the playlist screen, so the two kickers always agree.
 */
export function playlistCoverAngle(
  name: string | null | undefined,
  creatorId: string | null | undefined,
): number | null {
  if (!name || creatorId !== BOARDSESH_RECOMMENDATIONS_USER_ID) {
    return null;
  }
  return generatedPlaylistDisplay(name).angle;
}

/** Spread into a card: `<PlaylistCard {...playlistCoverGradeProps(playlist.boardType, playlist.gradeSummary)} />`. */
export function playlistCoverGradeProps(
  boardType: string | null | undefined,
  gradeSummary: PlaylistGradeSummary | null | undefined,
  angle?: number | null,
): PlaylistCoverGradeProps {
  if (!boardType || !gradeSummary || gradeSummary.gradedClimbCount <= 0) {
    return NO_COVER_GRADE;
  }
  return {
    coverBoardType: boardType,
    coverGradeLow: gradeSummary.p10Difficulty,
    coverGradeHigh: gradeSummary.p90Difficulty,
    ...(angle != null ? { coverAngle: angle } : {}),
  };
}

export type PlaylistCoverGrade = {
  /** "KILTER 40°", or the brand alone. Brand names are never translated. */
  kicker: string;
  range: GradeCoverRange;
  /** The two ends as the screen reader says them; equal for one grade. */
  low: string;
  high: string;
  /** The ground, top-left to bottom-right, both tamed for white type. */
  stops: readonly [string, string];
};

/**
 * A grade cover's type and colours, from the band's two difficulty ids. The
 * range reads in the climber's grade format, as the grade band under a card does
 * ("Both" draws V grades: two joined labels are too long for a cover). The
 * colours are the V grades' (`@boardsesh/board-constants` grade colours) on the
 * board's own scale, so a MoonBoard 6A is V2's orange. Null when neither end is
 * on the board's scale.
 */
export function playlistCoverGrade(
  { coverBoardType, coverGradeLow, coverGradeHigh, coverAngle }: PlaylistCoverGradeProps,
  gradeFormat: GradeDisplayFormat,
): PlaylistCoverGrade | null {
  if (!coverBoardType || coverGradeLow == null || coverGradeHigh == null) {
    return null;
  }
  const labelFormat: GradeDisplayFormat = gradeFormat === 'both' ? 'v-grade' : gradeFormat;
  const lowLabel = formatGradeByDifficultyId(coverGradeLow, labelFormat, coverBoardType);
  const highLabel = formatGradeByDifficultyId(coverGradeHigh, labelFormat, coverBoardType);
  const range = gradeCoverRange(lowLabel, highLabel);
  if (!range) {
    return null;
  }
  const lowColor = getVGradeColor(formatGradeByDifficultyId(coverGradeLow, 'v-grade', coverBoardType));
  const highColor = getVGradeColor(formatGradeByDifficultyId(coverGradeHigh, 'v-grade', coverBoardType));
  const groundFrom = lowColor ?? highColor;
  if (!groundFrom) {
    return null;
  }
  const brand = formatBoardDisplayName(coverBoardType).toUpperCase();
  const low = lowLabel ?? highLabel ?? range.line;
  return {
    kicker: coverAngle != null ? `${brand} ${coverAngle}°` : brand,
    range,
    low,
    high: highLabel ?? low,
    stops: gradeCoverStops(groundFrom, lowColor && highColor ? highColor : null),
  };
}

/** `playlistCoverGrade` in the climber's grade format, recomputed only when a number changes. */
export function usePlaylistCoverGrade({
  coverBoardType,
  coverGradeLow,
  coverGradeHigh,
  coverAngle,
}: PlaylistCoverGradeProps): PlaylistCoverGrade | null {
  const { gradeFormat } = useGradeFormat();
  return useMemo(
    () => playlistCoverGrade({ coverBoardType, coverGradeLow, coverGradeHigh, coverAngle }, gradeFormat),
    [coverBoardType, coverGradeLow, coverGradeHigh, coverAngle, gradeFormat],
  );
}
