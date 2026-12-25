// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutEffect, useState, type ComponentProps, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GHOST_AT_REST, mirrorGhosts, type LinedUpMove } from '@boardsesh/video-compare';

type OnLayout = (event: { nativeEvent: { layout: { height: number } } }) => void;

const { said, phone } = vi.hoisted(() => ({
  said: [] as string[],
  phone: { fontScale: 1, os: 'android', actionsHeight: 20 },
}));

vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: (words: string) => said.push(words) },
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
vi.mock('../../BottomActionBar', () => ({
  BottomActionBar: ({ actions }: { actions: { title: string; disabled?: boolean; onPress: () => void }[] }) =>
    actions.map(({ title, disabled, onPress }) => (
      <button key={title} disabled={disabled} onClick={onPress}>
        {title}
      </button>
    )),
}));

import { CompareStatus } from '../CompareStatus';
import { LineUpActions } from '../LineUpActions';
import { LineUpHint } from '../LineUpHint';

const move = (id: string, a: number, b: number): LinedUpMove => ({ id, at: { a, b }, ghost: GHOST_AT_REST });
const MOVES = [move('hold', 5, 6), move('top', 14, 20)];

afterEach(() => {
  cleanup();
  said.length = 0;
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
  const undo = vi.fn();
  const hint = (props: Partial<ComponentProps<typeof LineUpHint>>) => (
    <LineUpHint mode="ghost" isFirst={false} clashes={[]} done={null} undo={undo} {...props} />
  );
  const last = () => said.at(-1);

  it('says what to do, what it would replace, and what just happened', () => {
    const { rerender } = render(hint({}));
    expect(last()).toBe('lineUp.hintGhost');
    rerender(hint({ clashes: [3] }));
    expect(last()).toBe('lineUp.clash 3');
    rerender(hint({ clashes: [2, 3] }));
    expect(last()).toBe('lineUp.clashMany 2');
    rerender(hint({ done: { did: 'replaced', numbers: [3] } }));
    expect(last()).toBe('lineUp.didReplace 3');
    rerender(hint({ done: { did: 'replaced', numbers: [2, 3] } }));
    expect(last()).toBe('lineUp.didReplaceMany 2');
    rerender(hint({ done: { did: 'changed', number: 1 } }));
    expect(last()).toBe('lineUp.didChange 1');
    // The hint stays laid out under all of them, so nothing below it moves.
    expect(screen.getByText('lineUp.hintGhost')).toBeTruthy();
  });

  it('says how to zoom until the first move is lined up, where there is room', () => {
    const { rerender } = render(hint({ mode: 'split', isFirst: true }));
    expect(last()).toBe('lineUp.hintZoom');
    rerender(hint({ mode: 'split' }));
    expect(screen.queryByText('lineUp.hintZoom')).toBeNull();
    cleanup();
    phone.fontScale = 1.3;
    render(hint({ mode: 'split', isFirst: true }));
    expect(last()).toBe('lineUp.hint');
    phone.fontScale = 1;
  });

  it('says what happened once, not again when a clash comes and goes', () => {
    const done = { did: 'linedUp', number: 2 } as const;
    const { rerender } = render(hint({ done }));
    rerender(hint({ done, clashes: [3] }));
    rerender(hint({ done }));
    rerender(hint({ done, clashes: [3] }));
    expect(said).toEqual(['lineUp.didLineUp 2', 'lineUp.clash 3', 'lineUp.clash 3']);
  });

  it('shows the way to the next move after the first one', () => {
    render(hint({ done: { did: 'linedUp', number: 1, isOnly: true } }));
    expect(last()).toBe('lineUp.didLineUpFirst');
    cleanup();
    phone.fontScale = 1.6;
    render(hint({ done: { did: 'linedUp', number: 1, isOnly: true } }));
    expect(last()).toBe('lineUp.didLineUp 1');
    phone.fontScale = 1;
  });

  it('says the same words again when it happened again', () => {
    const { rerender } = render(hint({ done: { did: 'removed' } }));
    rerender(hint({ done: { did: 'removed' } }));
    expect(said).toEqual(['lineUp.removed', 'lineUp.removed']);
  });

  it('offers Undo after something happened, and not while a move is in the way', () => {
    const { rerender } = render(hint({}));
    expect(screen.queryByText('lineUp.undo')).toBeNull();
    rerender(hint({ done: { did: 'linedUp', number: 2 }, clashes: [1] }));
    expect(screen.queryByText('lineUp.undo')).toBeNull();
    rerender(hint({ done: { did: 'linedUp', number: 2 } }));
    fireEvent.click(screen.getByText('lineUp.undo'));
    expect(undo).toHaveBeenCalledOnce();
    // Undo goes, and with it whatever a screen reader was on.
    rerender(hint({}));
    expect(last()).toBe('lineUp.hintGhost');
  });
});

describe('LineUpActions', () => {
  it.each([
    ['a new spot', { number: null, changed: true, clashes: [] }, 'lineUp.here', true, false],
    ['a lined-up move', { number: 2, changed: false, clashes: [] }, 'lineUp.linedUp', false, true],
    ['a lined-up move that moved', { number: 2, changed: true, clashes: [] }, 'lineUp.changeMove 2', true, true],
    ['a spot with a move in the way', { number: null, changed: true, clashes: [3] }, 'lineUp.replace 3', true, false],
    ['a spot with two', { number: null, changed: true, clashes: [2, 3] }, 'lineUp.replaceMany 2', true, false],
  ])('says what it does on %s', (_name, spot, label, canSave, canRemove) => {
    render(<LineUpActions {...spot} save={() => {}} remove={() => {}} />);
    const [remove, save] = screen.getAllByRole<HTMLButtonElement>('button');
    // Always both, so neither moves under a thumb.
    expect([save.textContent, !save.disabled]).toEqual([label, canSave]);
    expect([remove.textContent, !remove.disabled]).toEqual(['lineUp.remove', canRemove]);
  });
});
