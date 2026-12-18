import { expect, it } from 'vitest';
import { sprayProjectsPlaylist } from '../cpp-playlist';
import { createCppStoryPresentation } from '../cpp-presentation';

it('shows the spray wall and its own climbs without Homewall cover grades', () => {
  const wall = createCppStoryPresentation('spray', 'playlist');
  const playlist = sprayProjectsPlaylist(wall);
  expect(playlist.name).toBe(wall.label);
  expect(playlist.board.presentation.spray?.photoId).toBe('spray-liz');
  expect(playlist.board.climbs.map((climb) => climb.name)).toEqual(['Black Pearl', 'Teal Heel', 'Sunny Side']);
  for (const climb of playlist.board.climbs) {
    expect(climb).toMatchObject({ boardType: 'spray', layoutId: wall.board.layoutId });
  }
  expect(playlist.coverGrade).toEqual({});
  expect(playlist.board.cover).toEqual([]);
  expect(() => sprayProjectsPlaylist(createCppStoryPresentation('kilter', 'search'))).toThrow('Spray projects');
});
