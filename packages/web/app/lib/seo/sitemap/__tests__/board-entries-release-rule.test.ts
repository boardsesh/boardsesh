import { describe, expect, it, vi } from 'vite-plus/test';
import type { PopularBoardConfig } from '@boardsesh/shared-schema';
import { boardConfigsToItems } from '../board-entries';

// Quantum ships no fixed angle ladder (`ANGLES.quantum` is empty), so the boards
// shard emits nothing for it today whatever the release rule says. One angle
// here lets the release rule be the only thing that decides, so this file still
// catches an unreleased setup the day Quantum gains a ladder.
vi.mock('@boardsesh/board-config', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@boardsesh/board-config')>();
  return { ...actual, ANGLES: { ...actual.ANGLES, quantum: [40] } };
});

const quantumXlConfig: PopularBoardConfig = {
  boardType: 'quantum',
  layoutId: 9101,
  layoutName: 'Quantum',
  sizeId: 9201,
  sizeName: 'XL',
  sizeDescription: null,
  setIds: [1],
  setNames: ['Quantum'],
  climbCount: 120,
  totalAscents: 40,
  boardCount: 3,
  displayName: 'Quantum XL',
};

describe('boardConfigsToItems and the board release rule', () => {
  it('lists a released Quantum setup (XL)', () => {
    expect(boardConfigsToItems([quantumXlConfig])).toHaveLength(1);
  });

  it('lists nothing for the unreleased Belay Board, whose page answers notFound()', () => {
    const belayConfig: PopularBoardConfig = {
      ...quantumXlConfig,
      layoutId: 9105,
      layoutName: 'Belay Board',
      sizeId: 9205,
      sizeName: 'Belay Board',
      displayName: 'Quantum Belay Board',
    };

    expect(boardConfigsToItems([belayConfig])).toEqual([]);
    expect(boardConfigsToItems([belayConfig, quantumXlConfig])).toHaveLength(1);
  });
});
