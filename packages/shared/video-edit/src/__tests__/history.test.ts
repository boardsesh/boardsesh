import { describe, expect, it } from 'vitest';
import {
  addSticker,
  changedPart,
  changeSticker,
  defaultEdit,
  isSameEdit,
  moveCover,
  moveTrim,
  newSticker,
  NO_HISTORY,
  redo,
  remember,
  undo,
  type VideoEdit,
} from '..';

const CLIP_MS = 19_000;
const start = defaultEdit(CLIP_MS);
const trimmed = moveTrim(start, CLIP_MS, 'start', 2_000);
const covered = moveCover(trimmed, 5_000);
const stickered = addSticker(covered, newSticker('1', { kind: 'flash' }));

describe('undo and redo', () => {
  it('goes back through a trim, a cover and a sticker, and forth again', () => {
    let history = remember(NO_HISTORY, start, 'trim', 0);
    history = remember(history, trimmed, 'cover', 10);
    history = remember(history, covered, 'sticker', 20);
    const seen: VideoEdit[] = [];
    let now = stickered;
    for (let step = undo(history, now); step; step = undo(history, now)) {
      ({ history, edit: now } = step);
      seen.push(now);
    }
    expect(seen).toEqual([covered, trimmed, start]);
    for (let step = redo(history, now); step; step = redo(history, now)) {
      ({ history, edit: now } = step);
      seen.push(now);
    }
    expect(seen.slice(3)).toEqual([trimmed, covered, stickered]);
    expect(redo(history, now)).toBeNull();
  });

  it('takes fast taps on one button back in one go, and slow ones or another button on their own', () => {
    let history = remember(NO_HISTORY, start, 'start', 0);
    history = remember(history, trimmed, 'start', 500);
    expect(history.past).toEqual([start]);
    history = remember(history, trimmed, 'end', 600);
    history = remember(history, covered, 'end', 1_600);
    expect(history.past).toEqual([start, trimmed, covered]);
  });

  it('starts a new step after an undo, and forgets what was taken back', () => {
    const undone = undo(remember(NO_HISTORY, start, 'start', 0), trimmed);
    const history = remember(undone!.history, start, 'start', 100);
    expect(history).toMatchObject({ past: [start], future: [] });
  });

  it('keeps a hundred steps', () => {
    let history = NO_HISTORY;
    for (let step = 0; step < 130; step += 1) {
      history = remember(history, start, `${step}`, step);
    }
    expect(history.past).toHaveLength(100);
  });
});

describe('what changed', () => {
  const text = addSticker(start, newSticker('2', { kind: 'text', text: 'Heel!', look: 'white' }));
  it.each([
    ['trim', start, trimmed],
    ['cover', trimmed, covered],
    ['stickers', covered, stickered],
    ['stickers', stickered, changeSticker(stickered, '1', { show: 'whole' })],
    ['text', start, text],
    ['text', text, changeSticker(text, '2', { look: 'black' })],
    ['sound', start, { ...start, muted: false }],
    ['layout', start, { ...start, layout: { fit: 'fit', focusX: 0.5, focusY: 0.5 } }],
    [null, start, { ...start }],
  ] as const)('is the %s', (part, from, to) => {
    expect([changedPart(from, to), changedPart(to, from)]).toEqual([part, part]);
    expect(isSameEdit(from, to)).toBe(part === null);
  });
});
