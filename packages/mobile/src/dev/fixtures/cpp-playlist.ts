import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import { toQueueClimbs } from '../../lib/climb-types';
import { playlistCoverGradeProps } from '../../lib/playlists/playlist-cover-grade';
import { playlistDetailCoverCandidates } from '../../lib/playlists/playlist-detail-cover';
import type { StoryBoardPresentation } from '../stories/story-board-fixture';

export function cppProjectsPlaylist(presentation: StoryBoardPresentation, title: string) {
  const { board } = presentation;
  // The Original and spray fixtures use placeholder setters, ratings and send
  // counts. Let the real climb row show its localized Project subtitle instead.
  const climbs = toQueueClimbs(presentation.climbs).map((climb) =>
    climb.setter_username === 'Story climber' || climb.setter_username === 'Test User'
      ? { ...climb, setter_username: '', ascensionist_count: 0, quality_average: '0', stars: 0 }
      : climb,
  );
  const artwork = { coverId: `story-${board.boardName}-projects`, color: '#7654A3', icon: '🚩' };
  if (board.boardName === 'spray') {
    // The bundled wall is outside the downloaded wall cache. Keep its real
    // photo in the rows and use the app's colour cover.
    if (!presentation.spray) {
      throw new Error('Spray projects require a wall photo and holds');
    }
    return { ...artwork, name: presentation.label, board: { presentation, climbs, cover: [] }, coverGrade: {} };
  }

  const cover = playlistDetailCoverCandidates(climbs, board.boardName, board);
  if (!cover.length) {
    throw new Error(`No drawable cover for ${presentation.label} projects`);
  }
  const grades = getBoulderGradesForBoard(board.boardName);
  const difficulties = presentation.climbs.map((climb) => {
    const grade = grades.find((entry) => entry.difficulty_name === climb.difficulty);
    if (!grade) {
      throw new Error(`Missing ${board.boardName} grade for ${climb.name}`);
    }
    return grade.difficulty_id;
  });
  // For these three-climb lists the 10th and 90th percentiles are the endpoints.
  return {
    ...artwork,
    name: title,
    board: { presentation, climbs, cover },
    coverGrade: playlistCoverGradeProps(board.boardName, {
      p10Difficulty: Math.min(...difficulties),
      p90Difficulty: Math.max(...difficulties),
      gradedClimbCount: difficulties.length,
    }),
  };
}
