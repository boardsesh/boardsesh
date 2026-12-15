// The grade a logbook entry shows, worked out from that one ascent. Shared by
// the flat Logbook row (LogbookRowView) and the session-card tick row
// (LogbookSessionTickRow), so a tick reads the same grade in both layouts and
// neither reaches for the viewer's own grade or today's live stats.

import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import { consensusDeltaDirection, deriveLogbookGradeDisplay } from '@boardsesh/logbook';
import { clampDifficultyId, getBoulderGradeById, resolveCrowdDifficultyId } from '../../lib/boardsesh-grade-display';

export type LogbookTickGradeAscent = Pick<
  AscentFeedItem,
  | 'boardType'
  | 'difficulty'
  | 'difficultyName'
  | 'consensusDifficulty'
  | 'consensusDifficultyName'
  | 'boardseshDifficulty'
  | 'boardseshConfidence'
>;

export type LogbookTickGradeFormatters = {
  formatGrade: (grade: string | null | undefined, board?: string | null) => string | null;
  formatGradeByDifficultyId: (difficulty: number | null | undefined, board?: string | null) => string | null;
};

export type LogbookTickGrade = {
  /** The big grade: the climber's own logged grade, else the crowd's. Null when neither exists. */
  gradeLabel: string | null;
  /** Ramp colour of the value shown. */
  gradeColor: string;
  /** The big grade is the crowd's, because the climber logged none. */
  gradeIsConsensus: boolean;
  /** The crowd's grade, only when the climber logged one and the two disagree. */
  consensusGradeLabel: string | null;
  /** 'up' = the climber found it harder than the crowd. Null without a secondary. */
  deltaDirection: ReturnType<typeof consensusDeltaDirection> | null;
};

/**
 * A climber's OWN logged grade (`ascent.difficulty`) always wins; the crowd
 * side is the only thing the app-wide "Show Boardsesh grades" toggle swaps —
 * the Boardsesh grade replaces the legacy community consensus as the crowd
 * grade when it's active, present and trusted (see resolveCrowdDifficultyId).
 * Each entry formats on its own ascent's board: the logbook mixes boards, and
 * MoonBoard converts Font to V differently.
 */
export function resolveLogbookTickGrade(
  ascent: LogbookTickGradeAscent,
  boardseshActive: boolean,
  { formatGrade, formatGradeByDifficultyId }: LogbookTickGradeFormatters,
): LogbookTickGrade {
  const crowdDifficulty = resolveCrowdDifficultyId(ascent, boardseshActive);
  const { showConsensusSecondary, gradeIsConsensus } = deriveLogbookGradeDisplay(ascent.difficulty, crowdDifficulty);
  const rawGradeLabel = ascent.difficultyName ?? ascent.consensusDifficultyName;
  const bigGradeDifficulty = ascent.difficulty ?? crowdDifficulty;
  const gradeLabel =
    formatGradeByDifficultyId(bigGradeDifficulty, ascent.boardType) ??
    formatGrade(rawGradeLabel, ascent.boardType) ??
    rawGradeLabel ??
    null;
  // Colour the big grade to match the value actually shown: when the row is
  // showing a crowd grade (Boardsesh grade when active), colour it from that
  // grade's own difficulty bucket rather than the legacy consensus name; the
  // climber's own logged-grade colour path is untouched.
  const gradeColorName =
    gradeIsConsensus && crowdDifficulty != null
      ? (getBoulderGradeById(clampDifficultyId(crowdDifficulty), ascent.boardType)?.difficulty_name ?? rawGradeLabel)
      : rawGradeLabel;
  const gradeColor = gradeColorName ? (getGradeColor(gradeColorName) ?? DEFAULT_GRADE_COLOR) : DEFAULT_GRADE_COLOR;
  const consensusGradeLabel = showConsensusSecondary
    ? (formatGradeByDifficultyId(crowdDifficulty, ascent.boardType) ??
      formatGrade(ascent.consensusDifficultyName, ascent.boardType) ??
      ascent.consensusDifficultyName ??
      null)
    : null;
  // Informational, not a warning: the sub-line renders in secondaryLabel.
  const deltaDirection = showConsensusSecondary ? consensusDeltaDirection(ascent.difficulty, crowdDifficulty) : null;

  return { gradeLabel, gradeColor, gradeIsConsensus, consensusGradeLabel, deltaDirection };
}
