// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { expect, it } from 'vitest';
import { useVirtualWallHold } from '../use-virtual-wall-hold';

it('ignores a late report from a previous take of the very same wall', async () => {
  const { result } = renderHook(useVirtualWallHold);
  const wall = { boardId: 7, boardUuid: 'board-a', connectionSeqAtTake: 1 };
  act(() => result.current.beginHold(wall));
  const first = result.current.virtualWallHoldRef.current;
  const stillCurrent = () => true;
  await act(async () => {
    const previous = result.current.trackWallReport(async () => true, stillCurrent);
    result.current.endHold();
    result.current.beginHold(wall);
    await previous;
  });
  expect(first?.controller.signal.aborted).toBe(true);
  expect(result.current.virtualWallHeld).toBe(true);
  expect(result.current.reportedVirtualBoardUuid).toBeNull();

  await act(async () => {
    await result.current.trackWallReport(
      async () => true,
      () => false,
    );
  });
  expect(result.current.reportedVirtualBoardUuid).toBeNull();

  await act(async () => {
    await result.current.trackWallReport(async () => true, stillCurrent);
  });
  expect(result.current.reportedVirtualBoardUuid).toBe(wall.boardUuid);
  act(() => {
    result.current.endHold();
  });
  expect(result.current.virtualWallHeld).toBe(false);
  expect(result.current.reportedVirtualBoardUuid).toBeNull();
});
