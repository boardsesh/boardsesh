import { CPP_STORY_TARGETS, type CppStoryTarget } from './cpp-scenes';
import { STORY_BOARDS } from './boards';
import { STORY_CLIMBS } from './climbs';
import type { StoryBoardPresentation } from '../stories/story-board-fixture';
import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';

// On the 402pt iPhone 16 Pro, Start covers the selected grade in the unscrolled view.
export function cppWorkoutView(width: number) {
  return width <= 402 ? 'compact' : 'volume';
}

/** Exact board fixtures plus intentionally selected local view state. No replay provenance. */
export function createCppStoryPresentation(target: CppStoryTarget, scene: string): StoryBoardPresentation {
  const { boardId, label } = CPP_STORY_TARGETS[target];
  const fixture = STORY_BOARDS[boardId];
  // Keep the lit climb first. These two Original problems also fit the 12×12
  // placements, so search, the queue, wall history and logbook can share them.
  const samples =
    boardId === 'kilter-original-12x12' ? [...fixture.climbs, STORY_CLIMBS[0], STORY_CLIMBS[4]] : fixture.climbs;
  const grades = getBoulderGradesForBoard(fixture.board.boardName);
  const minimum = grades.find((grade) => grade.v_grade === 'V4')!;
  const maximum = grades.findLast((grade) => grade.v_grade === 'V7')!;
  const gradeRange =
    target === 'moonboard' && scene === 'search'
      ? {
          minGrade: minimum.difficulty_id,
          maxGrade: maximum.difficulty_id,
          label: `${minimum.v_grade}–${maximum.v_grade}`,
        }
      : undefined;
  const climbs = gradeRange
    ? samples.filter((climb) => {
        const grade = /V(\d+)/.exec(climb.difficulty ?? '')?.[1];
        return grade !== undefined && Number(grade) >= 4 && Number(grade) <= 7;
      })
    : samples;
  if (!climbs.length) {
    throw new Error(`No ${target} story climbs for ${scene}`);
  }
  return { ...fixture, climbs, label, gradeRange, attemptsOnly: target === 'moonboard' && scene === 'logbook' };
}
