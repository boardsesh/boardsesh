import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { buildStoryAscents } from './ascents';
import { STORY_BOARDS } from './boards';

// Device-local times keep the same day headers and climbing hours on every capture host.
export const CROSS_BOARD_NOW = new Date(2026, 11, 13, 12).getTime();
export const CROSS_BOARD_SESSIONS = [
  { fixture: STORY_BOARDS['kilter-homewall-10x10'], end: new Date(2026, 11, 13, 10, 52), count: 2 },
  { fixture: STORY_BOARDS['moonboard-2024'], end: new Date(2026, 11, 12, 18, 42), count: 3 },
  { fixture: STORY_BOARDS['tension-2-spray'], end: new Date(2026, 11, 9, 17, 35), count: 3 },
];

/** The standalone Logbook's cross-board story, newest first like the real feed. */
export function buildCrossBoardLogbook() {
  return CROSS_BOARD_SESSIONS.flatMap(({ fixture, end, count }) => {
    const { boardName, layoutId } = fixture.board;
    const wall = getLayoutDisplayName(boardName, layoutId);
    const grades = getBoulderGradesForBoard(boardName);
    return buildStoryAscents({ ...fixture, label: wall })
      .slice(0, count)
      .reverse()
      .map((ascent, index) => ({
        ...ascent,
        // The single-board fixture starts numbering its ticks at zero on every board.
        uuid: `${boardName}-${ascent.uuid}`,
        wall,
        climbedAt: new Date(end.getTime() - index * 16 * 60_000).toISOString(),
        difficulty: grades.find((grade) => grade.difficulty_name === ascent.difficultyName)?.difficulty_id ?? null,
        comment: '',
      }));
  });
}
