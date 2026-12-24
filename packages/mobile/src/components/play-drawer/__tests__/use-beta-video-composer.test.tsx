// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { Climb } from '@boardsesh/shared-schema';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { invalidateCredentialSnapshots } from '../../../lib/privacy/privacy-cache';

const posting = vi.hoisted(() => ({ now: null as { pick: (target: unknown) => void; picking: boolean } | null }));
vi.mock('../../video-post/video-posting', () => ({ useVideoPosting: () => posting.now }));

import { useBetaVideoComposer } from '../use-beta-video-composer';

const board = { boardName: 'tension', layoutId: 10, sizeId: 10, setIds: '12,13,14,15', angle: 40 };
const climb = { uuid: 'same-climb', mirrored: false } as Climb;

afterEach(() => {
  posting.now = null;
});

describe('beta sticker target', () => {
  it('is never pinned for whoever can post here: they go to the picker with the climb as it is shown', () => {
    const pick = vi.fn();
    posting.now = { pick, picking: false };
    const { result } = renderHook(() => useBetaVideoComposer(climb, board, true));
    act(() => result.current.openDisplayed());
    act(() => result.current.openPinned(climb, { ...board, angle: 25 }));
    expect(pick.mock.calls.map(([target]) => target.climb)).toMatchObject([
      { uuid: 'same-climb', angle: 40, isMirror: true },
      { uuid: 'same-climb', angle: 25, isMirror: false },
    ]);
    expect([result.current.visible, result.current.target]).toEqual([false, null]);
  });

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
