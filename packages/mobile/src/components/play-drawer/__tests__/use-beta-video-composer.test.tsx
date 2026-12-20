// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { Climb } from '@boardsesh/shared-schema';
import { describe, expect, it } from 'vitest';
import { invalidateCredentialSnapshots } from '../../../lib/privacy/privacy-cache';
import { useBetaVideoComposer } from '../use-beta-video-composer';

const board = { boardName: 'tension', layoutId: 10, sizeId: 10, setIds: '12,13,14,15', angle: 40 };
const climb = { uuid: 'same-climb', mirrored: false } as Climb;

describe('beta sticker target', () => {
  it('keeps the selected queue occurrence independent of a mirrored player preview', () => {
    const { result } = renderHook(() => useBetaVideoComposer(climb, board, true));
    act(() => result.current.openDisplayed());
    expect(result.current.target?.climb.mirrored).toBe(true);
    act(() => result.current.openPinned(climb, { ...board, angle: 25 }));
    expect(result.current.target).toEqual({ climb, boardConfig: { ...board, angle: 25 } });
    act(() => result.current.openFromPlayer(climb, board));
    expect(result.current.target?.climb.mirrored).toBe(true);
  });

  it('pins the original angle through a queue change and clears the selection on logout', () => {
    const { result, rerender } = renderHook(
      (angle: number) => useBetaVideoComposer(climb, { ...board, angle }, undefined),
      { initialProps: 40 },
    );
    act(() => result.current.openDisplayed());
    rerender(30);
    expect(result.current.target?.boardConfig.angle).toBe(40);
    act(() => invalidateCredentialSnapshots());
    expect(result.current.visible).toBe(false);
    expect(result.current.target).toBeNull();
  });
});
