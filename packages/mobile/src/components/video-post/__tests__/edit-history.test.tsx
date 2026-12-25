// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newSticker, removeSticker, type Sticker } from '@boardsesh/video-edit';

vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock(
  'react-native-reanimated',
  async () => (await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
);

import { useVideoEdit } from '../use-video-edit';

const CLIP_MS = 19_000;
const BOARD = newSticker('first', { kind: 'board' });
const looks: number[] = [];
const onShow = (atMs: number) => void looks.push(atMs);
const start = (first?: readonly Sticker[]) => renderHook(() => useVideoEdit(CLIP_MS, onShow, first)).result;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  looks.length = 0;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('undo and redo of an edit', () => {
  it('take a whole drag back in one go, the handles and the video with it', () => {
    const editor = start();
    expect([editor.current.canUndo, editor.current.canRedo]).toEqual([false, false]);
    act(() => {
      editor.current.move('start', 1_000, false);
      editor.current.move('start', 2_000, false);
      editor.current.move('start', 3_000, true);
      // Another drag straight after, on the same handle, is a step of its own.
      editor.current.move('start', 4_000, true);
    });
    let part: unknown;
    act(() => void (part = editor.current.undo()));
    expect([part, editor.current.edit.trim.startMs, editor.current.places.start.value]).toEqual(['trim', 3_000, 3_000]);
    act(() => void editor.current.undo());
    expect([editor.current.edit.trim.startMs, editor.current.canUndo, looks.at(-1)]).toEqual([0, false, 0]);
    act(() => void editor.current.redo());
    expect([editor.current.edit.trim.startMs, looks.at(-1)]).toEqual([3_000, 3_000]);
  });

  it('take quick taps on one button back together, and slow ones one by one', () => {
    const editor = start();
    const later = () => act(() => editor.current.nudge('end', -100));
    later();
    later();
    vi.setSystemTime(12_000);
    later();
    act(() => void editor.current.undo());
    expect(editor.current.edit.trim.endMs).toBe(CLIP_MS - 200);
    act(() => void editor.current.undo());
    expect([editor.current.edit.trim.endMs, editor.current.canUndo]).toEqual([CLIP_MS, false]);
  });

  it('do not count a drag that ended where it began', () => {
    const editor = start();
    act(() => {
      editor.current.move('start', 1_000, false);
      editor.current.move('start', 0, true);
    });
    expect(editor.current.canUndo).toBe(false);
  });

  it('answer null when there is nothing to do', () => {
    const editor = start();
    expect([editor.current.undo(), editor.current.redo()]).toEqual([null, null]);
  });
});

describe('the first sticker', () => {
  it('is no edit of the climber’s own, and taking it off is', () => {
    const editor = start([BOARD]);
    expect([editor.current.edit.layers, editor.current.isEdited]).toEqual([[BOARD], false]);
    act(() => void editor.current.change((now) => removeSticker(now, 'first'), 'remove'));
    expect(editor.current.isEdited).toBe(true);
  });
});

describe('Cancel', () => {
  it('puts everything back, with nothing left to undo or redo', () => {
    const editor = start([BOARD]);
    act(() => editor.current.nudge('start', 500));
    act(() => editor.current.forget());
    const before = editor.current.read();
    act(() => {
      editor.current.toggleSound();
      editor.current.move('cover', 9_000, true);
      void editor.current.undo();
      editor.current.restore(before);
    });
    expect(editor.current.edit).toBe(before);
    // Trimmed before the editor opened, so that stays.
    expect([editor.current.edit.trim.startMs, editor.current.places.start.value]).toEqual([500, 500]);
    expect([editor.current.canUndo, editor.current.canRedo]).toEqual([false, false]);
  });
});
