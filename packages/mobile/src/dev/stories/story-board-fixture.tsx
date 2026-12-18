import type { BoardPresenceClimb } from '@boardsesh/shared-schema';
import { createContext, useContext, useMemo } from 'react';
import { STORY_BOARD, STORY_CLIMBS } from '../fixtures/climbs';
import type { StoryBoardFixture } from '../fixtures/boards';

export type StoryBoardPresentation = StoryBoardFixture & {
  label: string;
  attemptsOnly?: boolean;
  gradeRange?: { minGrade: number; maxGrade: number; label: string };
};
const DEFAULT_PRESENTATION: StoryBoardPresentation = {
  board: STORY_BOARD,
  climbs: STORY_CLIMBS,
  label: STORY_BOARD.name,
};
export const StoryBoardFixtureContext = createContext<StoryBoardPresentation>(DEFAULT_PRESENTATION);
export function useStoryBoardFixture() {
  return useContext(StoryBoardFixtureContext);
}

/** The Climbs header and the wall sheet depict the same live climb. */
export function useStoryWallPresence() {
  const { board: STORY_BOARD, climbs } = useStoryBoardFixture();
  return useMemo(
    () =>
      climbs.map((climb, index): BoardPresenceClimb => ({
        climbUuid: climb.uuid,
        name: climb.name,
        frames: climb.frames,
        grade: climb.difficulty,
        angle: STORY_BOARD.angle,
        seq: index,
        sentAt: '2026-11-15T10:00:00Z',
        sentByDisplayName: index ? 'Alex' : 'Sam',
        setter: climb.setter_username,
      })),
    [climbs, STORY_BOARD],
  );
}
