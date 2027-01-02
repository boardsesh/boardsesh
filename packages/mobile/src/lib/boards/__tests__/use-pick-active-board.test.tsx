// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';

const calls = vi.hoisted(() => ({ order: [] as unknown[][] }));
vi.mock('../../graphql/use-active-board', () => ({
  useSetActiveBoard:
    () =>
    async (...written: unknown[]) => {
      calls.order.push(['write', ...written]);
      return true;
    },
}));
vi.mock('../../gym-arrival/arrival-store', () => ({
  noteExplicitBoardPick: (board: unknown) => void calls.order.push(['pick', board]),
}));

import { usePickActiveBoard } from '../use-pick-active-board';

const board = { uuid: 'board-1' } as UserBoard;

beforeEach(() => {
  calls.order = [];
});

it('tells gym arrival before the board is written, so nothing can move them off it meanwhile', async () => {
  const { result } = renderHook(() => usePickActiveBoard());
  expect(await result.current(board)).toBe(true);
  expect(calls.order).toEqual([
    ['pick', board],
    ['write', board],
  ]);
});

it('hands on the caller’s own guard', async () => {
  const isCurrent = () => true;
  const { result } = renderHook(() => usePickActiveBoard());
  await result.current(board, isCurrent);
  expect(calls.order[1]).toEqual(['write', board, isCurrent]);
});
