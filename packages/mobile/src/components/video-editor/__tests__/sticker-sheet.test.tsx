// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react';
import { useEffect, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { board } = vi.hoisted(() => ({
  board: {
    /** What the pictures of the board do, in the order they are asked for. */
    shown: [] as (() => void)[],
    failed: [] as (() => void)[],
    /** The words on the stickers, with what they were told about their size. */
    words: [] as Record<string, unknown>[],
  },
}));
vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../Icon', async () => (await import('../../video-post/__tests__/fake-native')).controls.Icon);
vi.mock('../../Text', () => ({
  Text: ({ children, ...given }: { children: ReactNode }) => {
    board.words.push({ children, ...given });
    return <span>{children}</span>;
  },
}));
vi.mock('../../highlight-share/HighlightBoardThumbnail', () => ({
  HighlightBoardThumbnail: ({ onArtDisplayed, onArtError }: Record<'onArtDisplayed' | 'onArtError', () => void>) => {
    useEffect(() => {
      board.shown.push(onArtDisplayed);
      board.failed.push(onArtError);
    }, [onArtDisplayed, onArtError]);
    return <i data-testid="board-art" />;
  },
}));

import { newSticker, type Sticker } from '@boardsesh/video-edit';
import type { StandingSticker } from '../../../lib/video-edit/draw-clip';
import type { StickerClimb } from '../sticker-climb';
import { appGoes } from '../../video-post/__tests__/fake-native';
import { useStickerSheet } from '../use-sticker-sheet';

const LONG_NAME = 'The one by the door that everybody falls off';
const CLIMB: StickerClimb = {
  name: LONG_NAME,
  line: 'V13 · 40°',
  board: { highlight: {} as never, frames: 'p1r12' },
};
const TWO = [newSticker('sent', { kind: 'flash' }), newSticker('board', { kind: 'board' })];

/** The stickers that were ready last, to take pictures of. */
let ready: Readonly<Record<string, StandingSticker>>;
let wait: (signal: AbortSignal) => Promise<Readonly<Record<string, StandingSticker>>>;
function Sheet({ layers }: { layers: readonly Sticker[] }) {
  const { sheet, waitForStickers } = useStickerSheet({ layers: [...layers] }, CLIMB);
  wait = waitForStickers;
  return sheet;
}
/** Waits, and says how it ended once it has. */
async function follow(signal = new AbortController().signal) {
  const told = { ids: null as string[] | null, error: null as string | null };
  await act(async () => {
    wait(signal).then(
      (standing) => {
        ready = standing;
        told.ids = Object.keys(standing);
      },
      (error: Error) => void (told.error = error.message),
    );
  });
  return told;
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(board, { shown: [], failed: [], words: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('waiting for the stickers', () => {
  it('goes on until the board has its pictures', async () => {
    render(<Sheet layers={TWO} />);
    const told = await follow();
    expect(told).toEqual({ ids: null, error: null });
    await act(async () => board.shown[0]());
    expect(told.ids).toEqual(['sent', 'board']);
  });

  it('is over at once when all of them were there already', async () => {
    render(<Sheet layers={TWO} />);
    act(() => board.shown[0]());
    const told = await follow();
    expect(told.ids).toEqual(['sent', 'board']);
  });

  it('says so when a picture is not coming, and starts over the next time', async () => {
    render(<Sheet layers={TWO} />);
    const told = await follow();
    await act(async () => board.failed[0]());
    expect(told.error).toBe('A sticker did not get ready');
    const again = await follow();
    // Another picture was asked for, and this one arrives.
    expect(board.shown).toHaveLength(2);
    await act(async () => board.shown[1]());
    expect(again).toEqual({ ids: ['sent', 'board'], error: null });
  });

  it('starts over when the app goes away, because the board lets go of its pictures then', async () => {
    render(<Sheet layers={TWO} />);
    act(() => board.shown[0]());
    const before = await follow();
    expect(before.ids).toEqual(['sent', 'board']);
    const { view } = ready.board;
    expect(view.current).not.toBeNull();
    appGoes('background');
    // Someone who still has the old ones can't take a picture of an empty board.
    expect(view.current).toBeNull();
    appGoes('active');
    const after = await follow();
    expect(after.ids).toBeNull();
    expect(board.shown).toHaveLength(2);
    await act(async () => board.shown[1]());
    expect(after).toEqual({ ids: ['sent', 'board'], error: null });
  });

  it('goes on waiting for a board that was on its way when the app went away', async () => {
    render(<Sheet layers={TWO} />);
    const told = await follow();
    appGoes('background');
    appGoes('active');
    expect(told).toEqual({ ids: null, error: null });
    await act(async () => board.shown[1]());
    expect(told.ids).toEqual(['sent', 'board']);
  });

  it('gives up on a board that says nothing at all', async () => {
    render(<Sheet layers={TWO} />);
    const told = await follow();
    await act(async () => void vi.advanceTimersByTime(9_999));
    expect(told.error).toBeNull();
    await act(async () => void vi.advanceTimersByTime(1));
    expect(told.error).toBe('A sticker did not get ready');
  });

  it('stops with Cancel, and can be asked again', async () => {
    render(<Sheet layers={TWO} />);
    const controller = new AbortController();
    const told = await follow(controller.signal);
    await act(async () => controller.abort());
    expect(told.error).toBe('The video is not wanted any more');
    const again = await follow();
    await act(async () => board.shown[0]());
    expect(again.ids).toEqual(['sent', 'board']);
  });
});

describe('the words on a sticker', () => {
  it('get smaller rather than cut, and never go by the size of the text on this phone', () => {
    render(<Sheet layers={[newSticker('name', { kind: 'nameGrade' }), ...TWO]} />);
    const grades = board.words.filter(({ children }) => children === CLIMB.line);
    expect(grades).toHaveLength(2);
    // The grade has a line of its own, next to a name that needs two.
    grades.forEach((grade) => expect(grade).toMatchObject({ numberOfLines: 1, adjustsFontSizeToFit: true }));
    expect(board.words.every(({ allowFontScaling }) => allowFontScaling === false)).toBe(true);
    expect(screen.getAllByText(LONG_NAME)).toHaveLength(2);
  });
});
