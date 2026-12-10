// @vitest-environment jsdom
//
// The preview-first line (2.7, brief B1): spoken once, when the preview-first
// card makes its first show. It replaces the browse sentence for that moment
// and never adds a second sentence. Queued on iOS; a polite live region on
// Android, where announceForAccessibility is deprecated from API 36.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';

const platform = vi.hoisted(() => ({ OS: 'ios' as 'ios' | 'android' }));
const a11y = vi.hoisted(() => ({
  announceForAccessibility: vi.fn(),
  announceForAccessibilityWithOptions: vi.fn(),
}));
const tip = vi.hoisted(() => ({ consumePreviewFirstAnnouncement: vi.fn() }));

vi.mock('react-native', () => ({
  AccessibilityInfo: a11y,
  Platform: {
    get OS() {
      return platform.OS;
    },
  },
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    // "You're on {board}" carries its board, so a test can tell which one was said.
    t: (key: string, values?: { board?: string }) =>
      key === 'playView.wallControl.youAreOn' ? `You're on ${values?.board}` : key,
  }),
}));
vi.mock('../../../lib/onboarding/preview-first-tip', () => tip);

const { useWallStateAnnouncer, LIVE_REGION_CLEAR_MS } = await import('../use-wall-state-announcer');
type Props = Parameters<typeof useWallStateAnnouncer>[0];

const PREVIEW_FIRST = 'playView.wallState.a11y.previewFirstAnnounce';
const BROWSE = 'playView.wallState.a11y.browseAnnounce';

/** Every sentence that reached a screen reader, by either iOS path. */
function spoken(): string[] {
  return [
    ...a11y.announceForAccessibility.mock.calls.map(([sentence]) => sentence as string),
    ...a11y.announceForAccessibilityWithOptions.mock.calls.map(([sentence]) => sentence as string),
  ];
}

function renderAnnouncer(initialProps: Props) {
  return renderHook((props: Props) => useWallStateAnnouncer(props), { initialProps });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  platform.OS = 'ios';
});
afterEach(() => {
  vi.useRealTimers();
});

describe('useWallStateAnnouncer — the preview-first line', () => {
  it('queues it on iOS once the card shows, so it waits for VoiceOver to finish', () => {
    renderAnnouncer({ pillState: 'browsing', climbName: 'Crimp Ladder', previewFirstDue: true });
    act(() => {
      vi.advanceTimersByTime(600);
    });

    expect(a11y.announceForAccessibilityWithOptions).toHaveBeenCalledWith(PREVIEW_FIRST, { queue: true });
    expect(a11y.announceForAccessibility).not.toHaveBeenCalled();
    expect(tip.consumePreviewFirstAnnouncement).toHaveBeenCalledTimes(1);
  });

  it('replaces the browse sentence of the same moment', () => {
    const { rerender } = renderAnnouncer({ pillState: null, climbName: 'Crimp Ladder' });
    rerender({ pillState: 'browsing', climbName: 'Crimp Ladder', previewFirstDue: true });
    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(spoken()).toEqual([PREVIEW_FIRST]);
  });

  it('never adds a second sentence after the browse sentence already spoke', () => {
    const { rerender } = renderAnnouncer({ pillState: null, climbName: 'Crimp Ladder' });
    rerender({ pillState: 'browsing', climbName: 'Crimp Ladder' });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender({ pillState: 'browsing', climbName: 'Crimp Ladder', previewFirstDue: true });
    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(spoken()).toEqual([BROWSE]);
    // Spent all the same: the next open doesn't bring it back.
    expect(tip.consumePreviewFirstAnnouncement).toHaveBeenCalledTimes(1);
  });

  it('stands down when the one-shot browse notice spoke for the moment', () => {
    const { result, rerender } = renderAnnouncer({ pillState: 'browsing', climbName: 'Crimp Ladder' });
    act(() => result.current.noteBrowseNoticeSpoken());
    rerender({ pillState: 'browsing', climbName: 'Crimp Ladder', previewFirstDue: true });
    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(spoken()).toEqual([]);
    expect(tip.consumePreviewFirstAnnouncement).toHaveBeenCalledTimes(1);
  });

  it('gives the moment back to the browse sentence when the card stands down first', () => {
    const { rerender } = renderAnnouncer({ pillState: null, climbName: 'Crimp Ladder' });
    rerender({ pillState: 'browsing', climbName: 'Crimp Ladder', previewFirstDue: true });
    act(() => {
      vi.advanceTimersByTime(300);
    });
    rerender({ pillState: 'browsing', climbName: 'Crimp Ladder', previewFirstDue: false });
    act(() => {
      vi.advanceTimersByTime(2000);
    });

    expect(spoken()).toEqual([BROWSE]);
    expect(tip.consumePreviewFirstAnnouncement).not.toHaveBeenCalled();
  });

  it('puts it in the polite live region on Android, then empties the region', () => {
    platform.OS = 'android';
    const { result } = renderAnnouncer({ pillState: 'browsing', climbName: 'Crimp Ladder', previewFirstDue: true });
    expect(result.current.liveRegionText).toBeNull();

    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(result.current.liveRegionText).toBe(PREVIEW_FIRST);
    expect(spoken()).toEqual([]);

    act(() => {
      vi.advanceTimersByTime(LIVE_REGION_CLEAR_MS);
    });
    expect(result.current.liveRegionText).toBeNull();
  });

  it('says nothing when the card has no line due', () => {
    renderAnnouncer({ pillState: 'browsing', climbName: 'Crimp Ladder', previewFirstDue: false });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual([]);
  });
});

// #8510: a climb drawn on a board the climber isn't at is said once per climb
// it lands on, and once Switch to {board} lands, "You're on {board}", once.
describe('useWallStateAnnouncer — another board', () => {
  const LINE = "Spray wall climb, you're on Kilter";
  const onSpray = (climbUuid: string, extra: Partial<Props> = {}): Props => ({
    pillState: null,
    climbName: 'Crimp Ladder',
    climbUuid,
    otherBoardLine: LINE,
    activeBoardName: 'Kilter',
    ...extra,
  });

  it('says the board once on landing, however often the player re-renders', () => {
    const { rerender } = renderAnnouncer(onSpray('climb-1'));
    rerender(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(a11y.announceForAccessibilityWithOptions.mock.calls).toEqual([[LINE, { queue: true }]]);
  });

  it('says it again for the next such climb, and nothing for a climb swiped past', () => {
    const { rerender } = renderAnnouncer(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender(onSpray('climb-2'));
    act(() => {
      vi.advanceTimersByTime(200);
    });
    rerender(onSpray('climb-3'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(spoken()).toEqual([LINE, LINE]);
  });

  it("says You're on {board} once the switch lands on the same climb", () => {
    const { rerender } = renderAnnouncer(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender(onSpray('climb-1', { otherBoardLine: null, activeBoardName: 'Spray wall' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    rerender(onSpray('climb-1', { otherBoardLine: null, activeBoardName: 'Spray wall' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual([LINE, "You're on Spray wall"]);
  });

  // The two halves of a switch can land in separate commits, in either order.
  it("says You're on {board} when the board changes before the climb stops being elsewhere", () => {
    const { rerender } = renderAnnouncer(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    // The new board first, the climb still reading as elsewhere for a commit.
    rerender(onSpray('climb-1', { activeBoardName: 'Spray wall' }));
    rerender(onSpray('climb-1', { otherBoardLine: null, activeBoardName: 'Spray wall' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual([LINE, "You're on Spray wall"]);
  });

  it("says You're on {board} when the climb stops being elsewhere before the board's name changes", () => {
    const { rerender } = renderAnnouncer(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender(onSpray('climb-1', { otherBoardLine: null }));
    // Later than the announcement's own 600 ms wait.
    act(() => {
      vi.advanceTimersByTime(900);
    });
    rerender(onSpray('climb-1', { otherBoardLine: null, activeBoardName: 'Spray wall' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual([LINE, "You're on Spray wall"]);
  });

  it('takes a change of board well after the climb came here as something else, not the switch', () => {
    // The gym's boards loaded (the climb is here), then much later the climber
    // moved boards some other way.
    const { rerender } = renderAnnouncer(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender(onSpray('climb-1', { otherBoardLine: null }));
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    rerender(onSpray('climb-1', { otherBoardLine: null, activeBoardName: 'MoonBoard' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual([LINE]);
  });

  it('takes the climb coming here well after a change of board as something else, not the switch', () => {
    // The climber hopped boards from the board sheet with the climb still
    // elsewhere; much later the new gym's boards loaded and the climb is here.
    const { rerender } = renderAnnouncer(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender(onSpray('climb-1', { activeBoardName: 'MoonBoard' }));
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    rerender(onSpray('climb-1', { otherBoardLine: null, activeBoardName: 'MoonBoard' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual([LINE]);
  });

  it("still says You're on {board} when the climb comes here just inside the window after the board", () => {
    const { rerender } = renderAnnouncer(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender(onSpray('climb-1', { activeBoardName: 'Spray wall' }));
    act(() => {
      vi.advanceTimersByTime(1500);
    });
    rerender(onSpray('climb-1', { otherBoardLine: null, activeBoardName: 'Spray wall' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual([LINE, "You're on Spray wall"]);
  });

  it('says nothing more when the climb turns out to be on a board here, with no switch', () => {
    // The gym's boards loaded: the climb is reachable, and the board the
    // climber is on never changed.
    const { rerender } = renderAnnouncer(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender(onSpray('climb-1', { otherBoardLine: null }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual([LINE]);
  });

  it('takes a board name that loads while the climber looks as where they were, not a switch', () => {
    const { rerender } = renderAnnouncer(onSpray('climb-1', { activeBoardName: null }));
    rerender(onSpray('climb-1', { activeBoardName: 'Kilter' }));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender(onSpray('climb-1', { otherBoardLine: null, activeBoardName: 'Kilter' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual([LINE]);
  });

  it('says nothing about a switch once the climber has moved to another climb', () => {
    const { rerender } = renderAnnouncer(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    rerender(onSpray('climb-2', { otherBoardLine: null, activeBoardName: 'Spray wall' }));
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(spoken()).toEqual([LINE]);
  });

  it('puts both in the polite live region on Android', () => {
    platform.OS = 'android';
    const { result, rerender } = renderAnnouncer(onSpray('climb-1'));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(result.current.liveRegionText).toBe(LINE);
    rerender(onSpray('climb-1', { otherBoardLine: null, activeBoardName: 'Spray wall' }));
    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(result.current.liveRegionText).toBe("You're on Spray wall");
    expect(spoken()).toEqual([]);
  });
});
