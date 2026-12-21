import { describe, expect, it } from 'vitest';
import { SEARCH_CLIMBS } from '../operations';
import { GET_PLAYLIST_CLIMBS, GET_SMART_PLAYLIST } from '@boardsesh/graphql/operations/playlists';
import { normalizeClimbListGrades } from '../climb-list-grades';

const board = { boardName: 'kilter', layoutId: 1, angle: 0 };
const activeBoard = { activeBoardName: 'kilter', activeLayoutId: 1, activeAngle: 40 };
const view = { useMyGrades: true, sortBy: 'difficulty' };

describe.each([
  [SEARCH_CLIMBS, 'searchClimbs', { ...board, useMyGrades: true, minGrade: 20 }],
  [GET_PLAYLIST_CLIMBS, 'playlistClimbs', { ...board, view }],
  [GET_PLAYLIST_CLIMBS, 'playlistClimbs', { ...activeBoard, view }],
  [GET_SMART_PLAYLIST, 'smartPlaylist', { ...activeBoard, view }],
] as const)('personal grade projection %#', (document, root, input) => {
  const response = {
    [root]: {
      climbs: [
        { uuid: 'a', myDifficulty: null },
        { uuid: 'b', myDifficulty: 22 },
      ],
      hasMore: true,
    },
  };

  it('keeps a projected null authoritative', () => {
    expect(normalizeClimbListGrades(document, { input }, response)).toBe(response);
  });

  it('removes the unprojected null without modifying the source row', () => {
    const result = normalizeClimbListGrades(document, { input: board }, response);
    expect(result[root].climbs[0]).not.toHaveProperty('myDifficulty');
    expect(result[root].climbs[1].myDifficulty).toBe(22);
    expect(response[root].climbs[0].myDifficulty).toBeNull();
    expect(result[root].hasMore).toBe(true);
  });
});
