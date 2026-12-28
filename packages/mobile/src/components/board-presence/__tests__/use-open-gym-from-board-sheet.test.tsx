// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import type { DismissAndWaitResult } from '../../../providers/sheet-presentation-provider';

const routerMock = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock('expo-router', () => ({ router: routerMock }));

const { useOpenGymFromBoardSheet } = await import('../use-open-gym-from-board-sheet');

function deferred() {
  let resolve!: (value: DismissAndWaitResult) => void;
  const promise = new Promise<DismissAndWaitResult>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('useOpenGymFromBoardSheet', () => {
  it("pushes the root gym page once the sheet's close has settled", async () => {
    const close = deferred();
    const beforeDismiss = vi.fn();
    const { result } = renderHook(() => useOpenGymFromBoardSheet(() => close.promise, beforeDismiss));

    act(() => result.current('gym-1'));
    expect(beforeDismiss).toHaveBeenCalledTimes(1);
    expect(routerMock.push).not.toHaveBeenCalled();

    await act(async () => close.resolve({ status: 'dismissed' }));
    expect(routerMock.push).toHaveBeenCalledWith({ pathname: '/gyms/[gym]', params: { gym: 'gym-1' } });
  });

  it('stays put when the close is aborted', async () => {
    const { result } = renderHook(() =>
      useOpenGymFromBoardSheet(() => Promise.resolve({ status: 'aborted' }), vi.fn()),
    );

    await act(async () => result.current('gym-1'));
    expect(routerMock.push).not.toHaveBeenCalled();
  });

  it('pushes once on a double tap during the close, and again on a later tap', async () => {
    const close = deferred();
    const dismissAndWait = vi.fn(() => close.promise);
    const { result } = renderHook(() => useOpenGymFromBoardSheet(dismissAndWait, vi.fn()));

    act(() => {
      result.current('gym-1');
      result.current('gym-1');
    });
    await act(async () => close.resolve({ status: 'dismissed' }));
    expect(dismissAndWait).toHaveBeenCalledTimes(1);
    expect(routerMock.push).toHaveBeenCalledTimes(1);

    dismissAndWait.mockImplementation(() => Promise.resolve({ status: 'dismissed' }));
    await act(async () => result.current('gym-1'));
    expect(routerMock.push).toHaveBeenCalledTimes(2);
  });
});
