// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { createElement } from 'react';

const recordMock = vi.hoisted(() => vi.fn());
const state = vi.hoisted(() => ({
  activeBoard: undefined as { uuid: string; angle?: number } | undefined,
  isPending: false,
  isAuthenticated: true,
  userId: 'user-1' as string | undefined,
  boundBoardUuid: null as string | null,
}));

vi.mock('../../../lib/graphql/use-active-board', () => ({
  useActiveBoard: () => ({ data: state.activeBoard, isPending: state.isPending }),
}));

vi.mock('../../../lib/graphql/hooks', () => ({
  useRecordBoardOpened: () => ({ mutate: recordMock }),
}));

vi.mock('../../../providers/auth-provider', () => ({
  useAuth: () => ({ isAuthenticated: state.isAuthenticated }),
}));

vi.mock('../../../hooks/use-current-user-id', () => ({
  useStoredUserId: () => ({ userId: state.userId }),
}));

vi.mock('../../../lib/gym-arrival/arrival-store', () => ({
  isBoundByArrival: (userId: string, boardUuid: string) => userId === 'user-1' && boardUuid === state.boundBoardUuid,
}));

const { BoardOpenRecorder, resetBoardOpenRecorderForTests } = await import('../BoardOpenRecorder');

beforeEach(() => {
  vi.clearAllMocks();
  resetBoardOpenRecorderForTests();
  state.activeBoard = { uuid: 'board-a' };
  state.isPending = false;
  state.isAuthenticated = true;
  state.userId = 'user-1';
  state.boundBoardUuid = null;
});

afterEach(cleanup);

describe('BoardOpenRecorder', () => {
  it('records the board that is already active on a cold start', () => {
    render(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledWith('board-a', expect.anything());
  });

  it('records again when the climber switches board', () => {
    const { rerender } = render(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(1);

    state.activeBoard = { uuid: 'board-b' };
    rerender(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(2);
    expect(recordMock).toHaveBeenLastCalledWith('board-b', expect.anything());
  });

  // The reason this watches the uuid rather than living in useSetActiveBoard:
  // the angle controls rewrite the active board for an angle change, handing
  // back a NEW object with the SAME uuid. That is not a board open.
  it('stays silent when only the angle changed', () => {
    const { rerender } = render(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(1);

    state.activeBoard = { uuid: 'board-a', angle: 45 };
    rerender(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(1);
  });

  it('waits for the stored board to resolve', () => {
    state.isPending = true;
    state.activeBoard = undefined;
    const { rerender } = render(createElement(BoardOpenRecorder));
    expect(recordMock).not.toHaveBeenCalled();

    state.isPending = false;
    state.activeBoard = { uuid: 'board-a' };
    rerender(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(1);
  });

  it('records nothing when signed out', () => {
    state.isAuthenticated = false;
    render(createElement(BoardOpenRecorder));
    expect(recordMock).not.toHaveBeenCalled();
  });

  // #6392: a hidden board kept through sign-in is geometry with uuid ''. The
  // backend rejects '' as a UUID, so there is nothing to send.
  it('records nothing for a hidden board kept as geometry', () => {
    state.activeBoard = { uuid: '' };
    render(createElement(BoardOpenRecorder));
    expect(recordMock).not.toHaveBeenCalled();
  });

  // A blank board is still a selection. Returning to the board recorded last
  // is a new open, so the dedupe key must not survive the blank one.
  it('records the last board again after a hidden board was selected in between', () => {
    const { rerender } = render(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(1);

    // Signed out, the climber picks a hidden board from a scan, then signs in.
    state.isAuthenticated = false;
    state.activeBoard = { uuid: '' };
    rerender(createElement(BoardOpenRecorder));
    state.isAuthenticated = true;
    rerender(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(1);

    state.activeBoard = { uuid: 'board-a' };
    rerender(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(2);
    expect(recordMock).toHaveBeenLastCalledWith('board-a', expect.anything());
  });

  it('records neither a switch the app made by itself nor the Undo of it', () => {
    const { rerender } = render(createElement(BoardOpenRecorder));
    state.activeBoard = { uuid: 'board-b' };
    state.boundBoardUuid = 'board-b';
    rerender(createElement(BoardOpenRecorder));
    state.activeBoard = { uuid: 'board-a' };
    state.boundBoardUuid = null;
    rerender(createElement(BoardOpenRecorder));
    expect(recordMock.mock.calls.map(([boardUuid]) => boardUuid)).toEqual(['board-a']);
  });

  it('records a board they pick after the app had put them on it, from the next launch', () => {
    state.activeBoard = { uuid: 'board-b' };
    state.boundBoardUuid = 'board-b';
    render(createElement(BoardOpenRecorder)).unmount();
    expect(recordMock).not.toHaveBeenCalled();
    state.boundBoardUuid = null;
    render(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledWith('board-b', expect.anything());
  });

  it('records nothing with no board', () => {
    state.activeBoard = undefined;
    render(createElement(BoardOpenRecorder));
    expect(recordMock).not.toHaveBeenCalled();
  });

  // Fast Refresh and an OTA reload both remount this. A useRef would forget and
  // re-record; the dedupe is at module scope precisely so it does not.
  it('does not re-record the same board across a remount', () => {
    const first = render(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(1);
    first.unmount();

    render(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(1);
  });

  // Two accounts on one device must not dedupe against each other.
  it('records the same board again for a different user', () => {
    const { rerender } = render(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(1);

    state.userId = 'user-2';
    rerender(createElement(BoardOpenRecorder));
    expect(recordMock).toHaveBeenCalledTimes(2);
  });
});
