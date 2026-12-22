import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, render } from '@testing-library/react';
import React from 'react';
import { NEXT_SNAP, snapAt, useFinderSheet, type FinderSheet, type SheetSnap } from '../finder-sheet';

const OFFSETS: Record<SheetSnap, number> = { peek: 0, half: 380, full: 700 };

describe('snapAt', () => {
  it('names the snap a scroll rests on, within a couple of pixels', () => {
    expect(snapAt(0, OFFSETS)).toBe('peek');
    expect(snapAt(381.5, OFFSETS)).toBe('half');
    expect(snapAt(698, OFFSETS)).toBe('full');
  });

  it('is null between two snaps, mid-drag', () => {
    expect(snapAt(200, OFFSETS)).toBeNull();
  });
});

describe('the handle', () => {
  it('steps peek → half → full → peek', () => {
    expect(NEXT_SNAP.peek).toBe('half');
    expect(NEXT_SNAP.half).toBe('full');
    expect(NEXT_SNAP.full).toBe('peek');
  });
});

/**
 * The hook on a scroller jsdom can't lay out: snap points report the offsets
 * above, the computed style says "mandatory" (the phone layout), and scrollTo
 * just records where the sheet was sent and moves scrollTop there.
 */
describe('useFinderSheet on a phone', () => {
  let resize: () => void = () => {};
  let sheet: FinderSheet;
  let scroller: HTMLDivElement;
  const scrollTo = vi.fn<(options: ScrollToOptions) => void>();

  function Harness() {
    sheet = useFinderSheet();
    return (
      <div ref={sheet.scrollerRef} data-testid="scroller">
        {(['peek', 'half', 'full'] as const).map((snap) => (
          <div key={snap} data-snap-point={snap} ref={(node) => setOffset(node, OFFSETS[snap])} />
        ))}
      </div>
    );
  }

  function setOffset(node: HTMLElement | null, offset: number) {
    if (node) {
      Object.defineProperty(node, 'offsetTop', { configurable: true, value: offset });
    }
  }

  /** The climber drags the sheet to `snap` and lets go. */
  function dragTo(snap: SheetSnap) {
    scroller.scrollTop = OFFSETS[snap];
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(1000);
    });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({ scrollSnapType: 'y mandatory' } as CSSStyleDeclaration);
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      callback(0);
      return 0;
    });
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          resize = callback;
        }
        observe() {}
        disconnect() {}
      },
    );
    render(<Harness />);
    scroller = document.querySelector('[data-testid="scroller"]') as HTMLDivElement;
    scroller.scrollTo = scrollTo as unknown as HTMLElement['scrollTo'];
    scrollTo.mockImplementation((options) => {
      scroller.scrollTop = options.top ?? 0;
    });
    // Past the mount's quiet period, so the first drag counts as the climber's.
    vi.advanceTimersByTime(1000);
  });

  afterEach(() => {
    scrollTo.mockReset();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('raises a sheet at peek to half', () => {
    act(() => sheet.raiseToHalf());
    expect(scrollTo).toHaveBeenLastCalledWith({ top: OFFSETS.half, behavior: 'smooth' });
  });

  it('never pulls the sheet down: a tap at half or full keeps the height', () => {
    dragTo('full');
    act(() => sheet.raiseToHalf());
    expect(scrollTo).not.toHaveBeenCalled();

    dragTo('half');
    act(() => sheet.raiseToHalf());
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('jumps to full at once when the search field takes focus', () => {
    act(() => sheet.jumpToFull());
    expect(scrollTo).toHaveBeenLastCalledWith({ top: OFFSETS.full, behavior: 'instant' });
  });

  it('puts the sheet back on the climber’s snap after a resize', () => {
    dragTo('half');
    scroller.scrollTop = 512; // WebKit left it between two snaps when the keyboard closed.

    act(() => resize());
    expect(scrollTo).toHaveBeenLastCalledWith({ top: OFFSETS.half, behavior: 'instant' });
    expect(scroller.dataset.snap).toBe('half');
  });

  it('does not take a resize’s own scroll as the climber’s choice', () => {
    dragTo('half');
    act(() => resize());
    // The resize scrolls to full on its own within the quiet period...
    scroller.scrollTop = OFFSETS.full;
    act(() => {
      scroller.dispatchEvent(new Event('scroll'));
      vi.advanceTimersByTime(200);
    });
    // ...and the next resize still restores half.
    act(() => resize());
    expect(scrollTo).toHaveBeenLastCalledWith({ top: OFFSETS.half, behavior: 'instant' });
  });
});
