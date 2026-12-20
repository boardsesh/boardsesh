import { assert, expect, it, vi } from 'vitest';
import { coverBoardAspect, coverRenderBox } from '../../../components/playlist/playlist-cover-layout';
import { layoutPlaylistPageHeader } from '../../../components/playlist/playlist-page-header-layout';
import { playlistCoverGrade } from '../../../lib/playlists/playlist-cover-grade';
import { cppProjectsPlaylist } from '../cpp-playlist';
import { createCppStoryPresentation } from '../cpp-presentation';
import { CPP_STORY_SCENES } from '../cpp-scenes';

vi.mock('../../../hooks/use-grade-format', () => ({ useGradeFormat: () => ({ gradeFormat: 'v-grade' }) }));
vi.mock('../../../hooks/use-privacy-scoped-state', () => ({ usePrivacyCredentialScope: () => 1 }));

it.each([
  ['kilter', 'V4'],
  ['tension', 'V2'],
  ['moonboard', 'V5–V7'],
] as const)('uses the %s board, climbs and grade range for its projects', (target, range) => {
  expect(CPP_STORY_SCENES[target]).toContain('playlist');
  const presentation = createCppStoryPresentation(target, 'playlist');
  const playlist = cppProjectsPlaylist(presentation, 'Projets');
  expect(playlist.name).toBe('Projets');
  if (target === 'kilter') {
    for (const climb of playlist.board.climbs) {
      expect(climb).toMatchObject({ setter_username: '', ascensionist_count: 0, quality_average: '0', stars: 0 });
    }
  } else {
    expect(playlist.board.climbs).toEqual(presentation.climbs);
  }
  expect(playlist.board.climbs).toHaveLength(3);
  const { boardName, layoutId, sizeId, setIds } = presentation.board;
  expect(playlist.board.cover).toEqual(
    presentation.climbs.map(({ uuid, frames }) => ({ climbUuid: uuid, frames, boardName, layoutId, sizeId, setIds })),
  );
  expect(playlist.coverGrade).toMatchObject({ coverBoardType: target });
  const grade = playlistCoverGrade(playlist.coverGrade, 'v-grade');
  expect(grade?.range.line).toBe(range);
  assert(grade);
  const [cover] = playlist.board.cover;
  // iPhone 16 Pro, Pro Max and the iPad's readable content column.
  for (const width of [402, 440, 672]) {
    const { plate } = layoutPlaylistPageHeader({
      width,
      topInset: width === 672 ? 24 : 62,
      aspect: coverBoardAspect(cover),
      kicker: grade.kicker,
      range: grade.range,
      stamp: 'none',
    });
    assert(plate);
    expect(coverRenderBox(cover, plate.width, plate.height)).not.toBeNull();
  }
});

it('fails instead of showing a blank cover or a made-up grade', () => {
  const presentation = createCppStoryPresentation('kilter', 'playlist');
  const [climb] = presentation.climbs;
  expect(() => cppProjectsPlaylist({ ...presentation, climbs: [{ ...climb, frames: '' }] }, 'Projects')).toThrow(
    'No drawable cover',
  );
  expect(() => cppProjectsPlaylist({ ...presentation, climbs: [{ ...climb, difficulty: '?' }] }, 'Projects')).toThrow(
    'Missing kilter grade',
  );
});

it('shows the spray wall and its own climbs without Homewall cover grades', () => {
  const wall = createCppStoryPresentation('spray', 'playlist');
  const playlist = cppProjectsPlaylist(wall, 'Projects');
  expect(playlist.name).toBe(wall.label);
  expect(playlist.board.presentation.spray?.photoId).toBe('spray-liz');
  expect(playlist.board.climbs.map((climb) => climb.name)).toEqual(['Black Pearl', 'Teal Heel', 'Sunny Side']);
  for (const climb of playlist.board.climbs) {
    expect(climb).toMatchObject({
      boardType: 'spray',
      layoutId: wall.board.layoutId,
      setter_username: '',
      ascensionist_count: 0,
    });
  }
  expect(playlist.coverGrade).toEqual({});
  expect(playlist.board.cover).toEqual([]);
  expect(() => cppProjectsPlaylist({ ...wall, spray: undefined }, 'Projects')).toThrow('Spray projects');
});
