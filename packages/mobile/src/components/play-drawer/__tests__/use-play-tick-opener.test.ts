// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import type { Climb } from '@boardsesh/shared-schema';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const analytics = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../../lib/analytics', () => ({ track: analytics.track }));
vi.mock('../../../lib/queue-mirror-orientation', () => ({ resolveTickMirror: () => false }));

import { usePlayTickOpener } from '../use-play-tick-opener';

const climb = { uuid: 'climb-1' } as unknown as Climb;
const boardConfig = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 } as const;
const setTickTarget = vi.fn();
const setIsTickBarActive = vi.fn();

function renderOpener(displayedClimb: Climb | null) {
  return renderHook(
    (props: { displayedClimb: Climb | null }) =>
      usePlayTickOpener({
        displayedClimb: props.displayedClimb,
        displayedQueueItemUuid: null,
        boardConfig,
        activeBoard: null,
        isPreview: true,
        isMirrored: true,
        getQueueSnapshot: () => ({}) as never,
        analytics: { boardName: 'kilter' },
        resetZoomRef: { current: null },
        setTickTarget,
        setIsTickBarActive,
      }),
    { initialProps: { displayedClimb } },
  );
}

beforeEach(() => {
  analytics.track.mockClear();
  setTickTarget.mockClear();
  setIsTickBarActive.mockClear();
});

describe('usePlayTickOpener', () => {
  it.each([
    ['openFromFab', 'play_fab'],
    ['openFromLogbookCard', 'logbook_card'],
  ] as const)('%s opens the one tick sheet on the displayed climb', (opener, source) => {
    const { result } = renderOpener(climb);
    act(() => result.current[opener]());
    expect(setTickTarget).toHaveBeenCalledWith({ climb, boardConfig, isMirror: true });
    expect(setIsTickBarActive).toHaveBeenCalledWith(true);
    expect(analytics.track.mock.calls).toEqual([
      ['Quick Tick Opened', { boardName: 'kilter', climbUuid: 'climb-1', layoutId: 1, source }],
    ]);
  });

  it('opens and counts nothing with no climb on show', () => {
    const { result } = renderOpener(null);
    act(() => result.current.openFromLogbookCard());
    expect(setIsTickBarActive).not.toHaveBeenCalled();
    expect(analytics.track).not.toHaveBeenCalled();
  });

  it('keeps its callbacks across climbs, and acts on the newest', () => {
    const { result, rerender } = renderOpener(climb);
    const first = result.current.openFromLogbookCard;
    const next = { uuid: 'climb-2' } as unknown as Climb;
    rerender({ displayedClimb: next });
    expect(result.current.openFromLogbookCard).toBe(first);
    act(() => first());
    expect(setTickTarget).toHaveBeenCalledWith(expect.objectContaining({ climb: next }));
  });
});
