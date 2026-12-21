import { describe, expect, it } from 'vitest';
import { isBoardLockedForViewer, isCompStaff, type BoardLockComp, type BoardLockViewer } from '../board-lock';
import type { CategoryStatus } from '../types';

function comp(categoryStatuses: CategoryStatus[], overrides: Partial<BoardLockComp> = {}): BoardLockComp {
  return {
    gymId: 'gym-1',
    boardId: 'board-1',
    staff: [{ userId: 'judge-1' }],
    categories: categoryStatuses.map((status) => ({ status })),
    ...overrides,
  };
}

const climber: BoardLockViewer = { userId: 'climber-1', hostGymIds: [] };
const judge: BoardLockViewer = { userId: 'judge-1', hostGymIds: [] };
const gymEditor: BoardLockViewer = { userId: 'editor-1', hostGymIds: ['gym-1'] };
const otherGymEditor: BoardLockViewer = { userId: 'editor-2', hostGymIds: ['gym-2'] };

describe('isBoardLockedForViewer', () => {
  const cases: Array<{ name: string; comps: BoardLockComp[]; viewer: BoardLockViewer | null; locked: boolean }> = [
    {
      name: 'a live category holds the board for a climber',
      comps: [comp(['finished', 'live'])],
      viewer: climber,
      locked: true,
    },
    { name: 'signed out counts as a climber', comps: [comp(['live'])], viewer: null, locked: true },
    { name: 'a judge of the comp is not held', comps: [comp(['live'])], viewer: judge, locked: false },
    {
      name: 'gym owner, admin or editor is a host without a row',
      comps: [comp(['live'])],
      viewer: gymEditor,
      locked: false,
    },
    {
      name: 'an editor of another gym is a climber here',
      comps: [comp(['live'])],
      viewer: otherGymEditor,
      locked: true,
    },
    { name: 'paused frees the board', comps: [comp(['paused', 'ready'])], viewer: climber, locked: false },
    {
      name: 'no live category, no hold',
      comps: [comp(['draft', 'ready', 'finished', 'published'])],
      viewer: climber,
      locked: false,
    },
    {
      name: 'a comp on another board does not count',
      comps: [comp(['live'], { boardId: 'board-2' })],
      viewer: climber,
      locked: false,
    },
    {
      name: 'staff of one comp is held by another live comp on the board',
      comps: [comp(['paused']), comp(['live'], { staff: [] })],
      viewer: judge,
      locked: true,
    },
    { name: 'no comps at all', comps: [], viewer: climber, locked: false },
  ];

  it.each(cases)('$name', ({ comps, viewer, locked }) => {
    expect(isBoardLockedForViewer('board-1', comps, viewer)).toBe(locked);
  });
});

describe('isCompStaff', () => {
  it('is true for a staff row or a gym role, false otherwise', () => {
    expect(isCompStaff(comp([]), judge)).toBe(true);
    expect(isCompStaff(comp([]), gymEditor)).toBe(true);
    expect(isCompStaff(comp([]), climber)).toBe(false);
    expect(isCompStaff(comp([]), null)).toBe(false);
  });
});
