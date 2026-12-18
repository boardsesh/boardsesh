import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import { filtersForStatusSegment } from '@boardsesh/logbook';
import type { StoryBoardPresentation } from '../stories/story-board-fixture';
import { buildStoryAscents } from './ascents';
import { STORY_CLIMBS } from './climbs';

// Keep the same local climbing hours and day dividers on every capture host.
export const CPP_LOGBOOK_NOW = new Date(2026, 11, 13, 12).getTime();

export function buildCppLogbook(fixture: StoryBoardPresentation) {
  const { boardName, layoutId } = fixture.board;
  const grades = getBoulderGradesForBoard(boardName);
  const scope = {
    boardType: boardName,
    layoutIds: fixture.spray ? [] : [layoutId],
    ...filtersForStatusSegment(fixture.attemptsOnly ? 'attempts' : 'all'),
  };
  // The Kilter Original scene has one climb. Two more Original problems use
  // the same placement ids on the 12×12 board (checked in the fixture tests).
  const climbs =
    boardName === 'kilter' && layoutId === 1 ? [...fixture.climbs, STORY_CLIMBS[0], STORY_CLIMBS[4]] : fixture.climbs;
  const ticks = buildStoryAscents({ ...fixture, climbs }).map((tick) => ({
    ...tick,
    wall: fixture.label,
    difficulty: grades.find((grade) => grade.difficulty_name === tick.difficultyName)?.difficulty_id ?? null,
    comment: '',
  }));
  // Yesterday's projects come back today. A flash has no earlier attempts.
  const today = ticks
    .slice()
    .reverse()
    .map((tick, index) => ({
      ...tick,
      climbedAt: new Date(2026, 11, 13, 10, 50 - index * 15).toISOString(),
    }));
  const yesterday = ticks.slice(1).map((tick, index) => ({
    ...tick,
    uuid: `previous-${tick.uuid}`,
    status: 'attempt' as const,
    climbedAt: new Date(2026, 11, 12, 18, 45 - index * 17).toISOString(),
  }));
  return { scope, ascents: [...today, ...yesterday] };
}
