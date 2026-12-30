// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  board: null as object | null,
  boards: [] as object[],
  isResolving: false,
  areBoardsLoading: false,
  hasActiveBoardFailed: false,
}));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: true }) }));
vi.mock('../../../lib/graphql/hooks', () => ({ useMyBoards: () => ({ isLoading: phone.areBoardsLoading }) }));
vi.mock('../../../lib/graphql/hooks/use-home-board', () => ({ useHomeBoard: () => phone }));
vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: null, isError: phone.hasActiveBoardFailed }),
}));

import { useHomeListBoard } from '../use-home-list-board';

const BOARD = { uuid: 'board-1', boardType: 'kilter', sizeId: 10, angle: 40 };
const LIST_BOARD = { boardUuid: 'board-1', sizeId: 10, angle: 40 };
const read = () => renderHook(() => useHomeListBoard()).result.current;

beforeEach(() => {
  Object.assign(phone, {
    board: BOARD,
    boards: [BOARD],
    isResolving: false,
    areBoardsLoading: false,
    hasActiveBoardFailed: false,
  });
});

describe('the board of the recommended lists on Home', () => {
  it('is the one on the board card, for every list', () => {
    const { isResolved, board, boardFor } = read();
    expect(isResolved).toBe(true);
    expect(board).toEqual(LIST_BOARD);
    expect(boardFor('RECOMMENDED_AT_LEVEL')).toEqual(LIST_BOARD);
    expect(boardFor('RECOMMENDED_FRESH')).toEqual(LIST_BOARD);
  });

  it('is only for New on a board the other lists do not know', () => {
    Object.assign(phone, { board: { ...BOARD, boardType: 'decoy' }, boards: [BOARD] });
    const { boardFor } = read();
    expect(boardFor('RECOMMENDED_AT_LEVEL')).toBeUndefined();
    expect(boardFor('RECOMMENDED_FRESH')).toEqual(LIST_BOARD);
  });

  it.each([
    ['there is no board', { board: null }],
    ['it is a spray wall', { board: { ...BOARD, boardType: 'spray' } }],
    ['it is not one of theirs', { boards: [] }],
    ['the stored board cannot be read', { hasActiveBoardFailed: true }],
  ])('is left to the server when %s', (_case, change) => {
    Object.assign(phone, change);
    expect(read()).toMatchObject({ isResolved: true, board: undefined });
  });

  it.each([{ isResolving: true }, { areBoardsLoading: true }])('is not known yet with %o', (change) => {
    Object.assign(phone, change);
    expect(read().isResolved).toBe(false);
  });
});
