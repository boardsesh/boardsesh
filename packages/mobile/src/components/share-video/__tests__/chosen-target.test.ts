import { describe, expect, it, vi } from 'vitest';
import type { AscentFeedItem } from '@boardsesh/graphql/operations';
import type { Climb } from '@boardsesh/shared-schema';
import type { SearchedBoard } from '../../../lib/which-climb/searched-boards';
import { STORY_ASCENTS } from '../../../dev/fixtures/ascents';
import { STORY_CLIMBS } from '../../../dev/fixtures/climbs';

vi.mock('react-native', () => ({ Image: {}, Platform: { OS: 'ios' } }));

import { projectOf } from '../../../lib/which-climb/which-climb-list';
import { targetOf } from '../chosen-target';

const [ascent] = STORY_ASCENTS;
const [climb] = STORY_CLIMBS;
const logged = (changes: Partial<AscentFeedItem>) => {
  const log = { ...ascent, ...changes };
  return targetOf({ project: projectOf({ kind: 'log', key: 'log', log }), log });
};
const pickOf = (config: Partial<SearchedBoard['config']> = {}, changes: Partial<Climb> = {}) => {
  const board = { boardName: 'kilter', layoutId: 1, sizeId: 7, setIds: '1,20', angle: 40, ...config } as const;
  const of = { ...climb, ...changes };
  const project = projectOf({
    kind: 'climb',
    key: 'climb',
    climb: of,
    board: { key: 'board', name: 'Garage', config: board },
  });
  return { project, found: { climb: of, board: { ...board, angle: project.angle } } };
};
const found = (...asked: Parameters<typeof pickOf>) => targetOf(pickOf(...asked));

describe('targetOf', () => {
  it.each(['send', 'attempt'] as const)('is the climb of a log, at the angle and the way round: %s', (status) => {
    expect(logged({ status, angle: 25, isMirror: true }).climb).toMatchObject({
      uuid: ascent.climbUuid,
      boardName: ascent.boardType,
      name: ascent.climbName,
      angle: 25,
      isMirror: true,
    });
  });

  it('still is that climb when the log came without its holds', () => {
    const { climb: posted } = logged({ frames: null, isMirror: false });
    expect(posted).toMatchObject({ uuid: ascent.climbUuid, angle: ascent.angle, isMirror: false });
  });

  it.each([
    ['with its holds', {}],
    ['without them', { frames: null }],
  ])('has the grade that the row shows, their own or else the crowd’s: %s', (_which, changes) => {
    const gradeOf = (difficultyName: string | null, consensusDifficultyName: string | null) =>
      logged({ ...changes, difficultyName, consensusDifficultyName }).difficulty;
    expect(gradeOf(null, '6c/V5')).toBe('6c/V5');
    expect(gradeOf('7a/V6', '6c/V5')).toBe('7a/V6');
    expect(gradeOf(null, null)).toBeNull();
  });

  it('says that it is from a log, with its holds or without, and not for a climb they searched for', () => {
    expect([logged({}), logged({ frames: null }), found({})].map(({ isFromLog }) => isFromLog)).toEqual([
      true,
      true,
      undefined,
    ]);
  });

  it('is a climb they searched for at the angle of their board', () => {
    expect(found({ angle: 25 }, { statsAngle: 40 }).climb).toMatchObject({ uuid: climb.uuid, angle: 25 });
  });

  it('is at its own angle on a board where each climb has one', () => {
    const woods = { boardName: 'woods', layoutId: 1, sizeId: 2, setIds: '1', angle: 40 } as const;
    expect(found(woods, { statsAngle: 30 }).climb).toMatchObject({ boardName: 'woods', angle: 30 });
  });

  it('goes at the angle and the way round that they said, without the grade of another angle', () => {
    const pick = pickOf({ boardName: 'tension', layoutId: 9 }, { difficulty: '6c/V5' });
    expect(targetOf(pick).difficulty).toBe('6c/V5');
    const moved = targetOf({ ...pick, project: { ...pick.project, angle: 20, isMirror: true } });
    expect(moved.climb).toMatchObject({ angle: 20, isMirror: true });
    expect([moved.difficulty, moved.board?.angle, moved.sticker?.mirrored]).toEqual([null, 20, true]);
  });

  it('is on its log when the phone only knows which climb that was', () => {
    const { project, found: holds } = pickOf();
    const onLog = { ...project, tickUuid: 'log-1' };
    expect(targetOf({ project: onLog, found: holds })).toMatchObject({ isFromLog: true, logUuids: ['log-1'] });
    // Tapped before its holds had come.
    expect(targetOf({ project: onLog })).toMatchObject({
      climb: { uuid: climb.uuid, name: climb.name, angle: 40 },
      logUuids: ['log-1'],
      difficulty: null,
    });
  });
});
