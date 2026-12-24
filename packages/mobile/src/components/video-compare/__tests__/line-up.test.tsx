// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useLayoutEffect, useState, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildTimeline,
  GHOST_AT_REST,
  mirrorGhosts,
  playheadFor,
  timesAt,
  type LinedUpMove,
} from '@boardsesh/video-compare';
import type { SyncedPlayers } from '../use-synced-players';

type OnLayout = (event: { nativeEvent: { layout: { height: number } } }) => void;

const { back, said, phone } = vi.hoisted(() => ({
  back: new Set<() => boolean>(),
  said: [] as string[],
  phone: { fontScale: 1, os: 'android', actionsHeight: 20 },
}));

vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: (words: string) => said.push(words) },
  BackHandler: {
    addEventListener: (_event: string, listener: () => boolean) => {
      back.add(listener);
      return { remove: () => back.delete(listener) };
    },
  },
  Platform: {
    get OS() {
      return phone.os;
    },
    select: (choices: { default?: unknown }) => choices.default,
  },
  StyleSheet: { create: (styles: Record<string, unknown>) => styles, absoluteFill: {} },
  useWindowDimensions: () => ({ fontScale: phone.fontScale }),
  View: ({ children, style, onLayout }: { children?: ReactNode; style?: object | object[]; onLayout?: OnLayout }) => {
    useLayoutEffect(() => onLayout?.({ nativeEvent: { layout: { height: phone.actionsHeight } } }));
    return <div style={Object.assign({}, ...[style].flat())}>{children}</div>;
  },
}));
vi.mock('expo-crypto', () => ({ randomUUID: () => 'new' }));
vi.mock('../../../lib/haptics', () => ({ hapticSuccess: () => {} }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => (values ? `${key} ${Object.values(values).join(' ')}` : key),
  }),
}));
vi.mock('../../Text', () => ({ Text: ({ children }: { children?: ReactNode }) => <span>{children}</span> }));
vi.mock('../../TextAction', () => ({
  TextAction: ({ label, onPress, reach }: { label: string; onPress: () => void; reach?: string }) => (
    <button onClick={onPress} data-reach={reach}>
      {label}
    </button>
  ),
}));

import { CompareDeck, FROM_THE_START, viewAt } from '../compare-deck';
import { CompareStatus } from '../CompareStatus';
import { LineUpHint } from '../LineUpHint';
import { useLineUp } from '../use-line-up';

const seconds = { a: 16, b: 23 };
const move = (id: string, a: number, b: number): LinedUpMove => ({ id, at: { a, b }, ghost: GHOST_AT_REST });
const MOVES = [move('hold', 5, 6), move('top', 14, 20)];

function setUp({ at, dot = null }: { at: number; dot?: number | null }) {
  const player = () => ({ currentTime: 0, playbackRate: 1, play: vi.fn(), pause: vi.fn() });
  const players = { a: player(), b: player() };
  const timeline = buildTimeline({ seconds, moves: MOVES });
  const deck = new CompareDeck(players, { onView: () => {}, onClock: () => {} });
  deck.load(timeline, { at, rate: 1 });
  let placed = GHOST_AT_REST;
  const ghost = {
    get: () => placed,
    set value(next: typeof placed) {
      placed = next;
    },
  };
  const resume = vi.fn<SyncedPlayers['resume']>();
  const saved = vi.fn<(moves: LinedUpMove[]) => void>();
  const synced = {
    deck,
    timeline,
    players,
    seconds,
    ghost,
    resume,
    moves: MOVES,
    view: {
      ...viewAt(FROM_THE_START),
      dot,
    },
    standBy: () => deck.standBy(),
  } as unknown as SyncedPlayers;
  const { result } = renderHook(() => useLineUp(synced, saved));
  act(() => result.current.open());
  const step = () => {
    const { lineUp } = result.current;
    if (!lineUp) {
      throw new Error('not lining up');
    }
    return lineUp;
  };
  return { result, step, players, timeline, ghost, resume, saved };
}

afterEach(() => {
  cleanup();
  back.clear();
  said.length = 0;
});

describe('useLineUp', () => {
  it('starts from the moment on screen and saves where each video was stopped', () => {
    const { result, step, players, timeline, ghost, resume, saved } = setUp({ at: 12 });
    const start = timesAt(timeline, 12);
    expect(step().draft.at).toEqual(start);
    expect([players.a.currentTime, players.b.currentTime]).toEqual([start.a, start.b]);

    act(() => step().seek.a(9));
    act(() => step().seek.b(13));
    expect([players.a.currentTime, players.b.currentTime]).toEqual([9, 13]);
    const over = { x: 0.1, y: 0, scale: 1.2, turn: 3 };
    act(() => step().onPlace());
    ghost.value = over;
    act(() => step().save());

    const added = { id: 'new', at: { a: 9, b: 13 }, ghost: over };
    expect(saved).toHaveBeenCalledWith([MOVES[0], added, MOVES[1]]);
    expect(result.current.lineUp).toBeNull();
    // On from the move that was just saved, playing.
    const [place, play] = resume.mock.calls[0];
    const next = buildTimeline({ seconds, moves: [MOVES[0], added, MOVES[1]] });
    expect(place(next)).toBeCloseTo(playheadFor(next, 'a', 9));
    expect(play).toBe(true);
  });

  it('changes the move it is stopped on', () => {
    const { step, saved } = setUp({ at: 20, dot: 1 });
    expect(step().changing).toBe(2);
    expect(step().draft.at).toEqual({ a: 14, b: 20 });
    act(() => step().seek.b(21));
    act(() => step().save());
    expect(saved).toHaveBeenCalledWith([MOVES[0], { ...MOVES[1], at: { a: 14, b: 21 } }]);
  });

  it('says which move is in the way, and saves nothing until it is not', () => {
    const { step, saved } = setUp({ at: 12 });
    act(() => step().seek.a(5));
    act(() => step().seek.b(6));
    expect(step().clash).toEqual({ number: 1, reason: 'close' });
    // Before the top in one video, after it in the other.
    act(() => step().seek.a(10));
    act(() => step().seek.b(22));
    expect(step().clash).toEqual({ number: 2, reason: 'order' });
    act(() => step().save());
    expect(saved).not.toHaveBeenCalled();
    act(() => step().seek.b(13));
    expect(step().clash).toBeNull();
  });

  it('leaves everything as it was on Cancel, which is what Back does first', () => {
    const { result, step, timeline, resume, saved } = setUp({ at: 12 });
    act(() => step().seek.a(1));
    const [goBack] = back;
    let handled = false;
    act(() => {
      handled = goBack();
    });
    expect(handled).toBe(true);
    expect(result.current.lineUp).toBeNull();
    expect(saved).not.toHaveBeenCalled();
    const [place, play] = resume.mock.calls[0];
    expect([place(timeline), play]).toEqual([12, false]);
    // The next Back closes the screen.
    expect(back.size).toBe(0);
  });
});

describe('CompareStatus', () => {
  it('removes the move it is stopped on, and takes that back', () => {
    const lineUp = vi.fn();
    function Row({ dot }: { dot: number | null }) {
      const [moves, setMoves] = useState(MOVES);
      return (
        <CompareStatus
          mode="split"
          moves={moves}
          mirrored={false}
          dot={dot}
          ready
          onLineUp={lineUp}
          onMoves={setMoves}
        />
      );
    }
    const { rerender } = render(<Row dot={null} />);
    expect(screen.getByText('lineUp.onMoves 2')).toBeTruthy();
    fireEvent.click(screen.getByText('lineUp.start'));
    expect(lineUp).toHaveBeenCalledOnce();

    rerender(<Row dot={0} />);
    expect(screen.getByText('lineUp.onMove 1 2')).toBeTruthy();
    fireEvent.click(screen.getByText('lineUp.remove'));
    rerender(<Row dot={null} />);
    expect(screen.getByText('lineUp.removed')).toBeTruthy();
    fireEvent.click(screen.getByText('lineUp.undo'));
    expect(screen.getByText('lineUp.onMoves 2')).toBeTruthy();
    expect(screen.queryByText('lineUp.undo')).toBeNull();
  });

  it.each([
    ['one of the moves', MOVES],
    ['the only move', MOVES.slice(0, 1)],
  ])('stops offering Undo when %s was removed and a video is flipped', (_name, first) => {
    function Row({ dot }: { dot: number | null }) {
      const [moves, setMoves] = useState(first);
      const [mirrored, setMirrored] = useState(false);
      const flip = () => {
        setMoves(mirrorGhosts);
        setMirrored(!mirrored);
      };
      return (
        <>
          <button onClick={flip}>flip</button>
          <CompareStatus
            mode="split"
            moves={moves}
            mirrored={mirrored}
            dot={dot}
            ready
            onLineUp={() => {}}
            onMoves={setMoves}
          />
        </>
      );
    }
    const { rerender } = render(<Row dot={0} />);
    fireEvent.click(screen.getByText('lineUp.remove'));
    rerender(<Row dot={null} />);
    expect(screen.getByText('lineUp.undo')).toBeTruthy();
    // The ghost of the removed move would come back the wrong way round.
    fireEvent.click(screen.getByText('flip'));
    expect(screen.queryByText('lineUp.undo')).toBeNull();
    expect(screen.queryByText('lineUp.removed')).toBeNull();
  });
});

describe('the room CompareStatus takes', () => {
  const row = (dot: number | null, moves = MOVES) => (
    <CompareStatus mode="ghost" moves={moves} mirrored={false} dot={dot} ready onLineUp={() => {}} onMoves={() => {}} />
  );
  const height = (words: string) => screen.getByText(words).parentElement?.parentElement?.style.minHeight;
  const reach = (label: string) => screen.getByText(label).getAttribute('data-reach');
  afterEach(() => {
    Object.assign(phone, { fontScale: 1, os: 'android', actionsHeight: 20 });
  });

  it('keeps two lines free at the larger text sizes, so the videos never change size with the words', () => {
    // Two lines of 20 with 8 between them.
    render(row(null));
    expect(height('lineUp.onMoves 2')).toBe('48px');
    cleanup();
    phone.fontScale = 2;
    // Android stops the letters at 1.6 times their size, and lets the lines grow on.
    const { rerender } = render(row(null));
    expect(height('lineUp.onMoves 2')).toBe('88px');
    rerender(row(0));
    expect(height('lineUp.onMove 1 2')).toBe('88px');
    cleanup();
    phone.os = 'ios';
    phone.fontScale = 3;
    render(row(null));
    expect(height('lineUp.onMoves 2')).toBe('72px');
  });

  it('keeps the touches of two buttons apart when one stands on the other', () => {
    const { rerender } = render(row(0));
    expect(reach('lineUp.remove')).toBe('even');
    expect(reach('lineUp.change')).toBe('even');
    phone.actionsHeight = 48;
    rerender(row(1));
    expect(reach('lineUp.remove')).toBe('up');
    expect(reach('lineUp.change')).toBe('down');
  });

  it('gives a button on its own the same reach on both sides', () => {
    phone.actionsHeight = 48;
    render(row(null));
    expect(reach('lineUp.start')).toBe('even');
  });

  it('lets touches on the buttons through the note about the camera', () => {
    const drifted = [MOVES[0], { ...MOVES[1], ghost: { ...GHOST_AT_REST, x: 0.3 } }];
    render(row(null, drifted));
    expect(screen.getByText('lineUp.cameraMoved').parentElement?.style.pointerEvents).toBe('none');
  });
});

describe('LineUpHint', () => {
  it('says what to do, and then what is in the way', () => {
    const { rerender } = render(<LineUpHint mode="ghost" problem={null} />);
    rerender(<LineUpHint mode="ghost" problem="too close" />);
    rerender(<LineUpHint mode="ghost" problem={null} />);
    expect(said).toEqual(['lineUp.hintGhost', 'too close', 'lineUp.hintGhost']);
    // The hint stays laid out under a problem, so nothing below it moves.
    rerender(<LineUpHint mode="ghost" problem="too close" />);
    expect(screen.getByText('lineUp.hintGhost')).toBeTruthy();
  });
});
