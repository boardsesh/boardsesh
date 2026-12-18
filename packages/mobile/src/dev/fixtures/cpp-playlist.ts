import { toQueueClimbs } from '../../lib/climb-types';
import type { StoryBoardPresentation } from '../stories/story-board-fixture';

/** The bundled wall is outside the downloaded wall cache. Use the app's
 * colour cover and draw the real wall photo in each climb row. */
export function sprayProjectsPlaylist(presentation: StoryBoardPresentation) {
  if (!presentation.spray || presentation.board.boardName !== 'spray') {
    throw new Error('Spray projects require a wall photo and holds');
  }
  return {
    board: { presentation, climbs: toQueueClimbs(presentation.climbs), cover: [] },
    coverGrade: {},
    coverId: 'story-spray-projects',
    name: presentation.label,
    color: '#7654A3',
    icon: '🚩',
  };
}
