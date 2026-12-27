import { describe, expect, it } from 'vitest';
import { addSticker, defaultEdit, newSticker, parseCrop, parseVideoEdit, type NewSticker, type VideoEdit } from '..';

const clipMs = 90_000;
const saved: VideoEdit = {
  version: 1,
  trim: { startMs: 5_000, endMs: 50_000 },
  muted: true,
  coverAtMs: 6_000,
  layers: [],
};
const drawn = [
  { kind: 'nameGrade' },
  { kind: 'attempts', tries: 3 },
  { kind: 'emoji', emoji: '🔥' },
  { kind: 'text', text: 'Heel!', look: 'violet' },
  { kind: 'board' },
] satisfies NewSticker[];
const stickered: VideoEdit = drawn.reduce(
  (edit, sticker, index) => addSticker(edit, newSticker(`${index}`, sticker)),
  saved,
);
const [nameGrade, attempts, emoji, text, board] = stickered.layers;
/** One layer with something else in it. */
const other = (layer: { content: unknown }, content: Record<string, unknown>) => ({
  ...layer,
  content: { ...(layer.content as Record<string, unknown>), ...content },
});
const at = (place: Record<string, unknown>) => ({ place: { x: 0.5, y: 0.5, scale: 1, turn: 0, ...place } });
const roundTrip = (stored: unknown, length = clipMs) => parseVideoEdit(JSON.parse(JSON.stringify(stored)), length);

describe('parseVideoEdit', () => {
  it('reads back what was saved', () => {
    expect(roundTrip(saved)).toEqual(saved);
    expect(roundTrip({ ...saved, coverAtMs: null })).toEqual({ ...saved, coverAtMs: null });
    expect(roundTrip(defaultEdit(640.5), 640.5)).toEqual(defaultEdit(640.5));
  });

  it('still reads a trim of a second, from when the handles went that far', () => {
    const short = { ...saved, trim: { startMs: 5_000, endMs: 6_000 } };
    expect(roundTrip(short)).toEqual(short);
  });

  it('drops fields it does not know', () => {
    expect(roundTrip({ ...saved, extra: 1 })).toEqual(saved);
  });

  it('keeps layers of a kind it does not know', () => {
    const layers = [{ id: 'a', kind: 'grade', version: 2, content: { x: 0.5 } }];
    expect(roundTrip({ ...saved, layers })).toEqual({ ...saved, layers });
  });

  it('reads back stickers and a layout', () => {
    const edit = { ...stickered, layout: { fit: 'fill', focusX: 0.2, focusY: 0.5 } } as const;
    expect(roundTrip(edit)).toEqual(edit);
  });

  it.each([1, 1.125, 2])('reads back a zoom of %s', (zoom) => {
    const edit = { ...saved, layout: { fit: 'fill', focusX: 0.2, focusY: 0.5, zoom } } as const;
    expect(roundTrip(edit)).toEqual(edit);
  });

  it('reads back a board before the video, with or without its length', () => {
    const before = { ...saved, layers: [other(board, { show: 'before' })] };
    const longer = { ...saved, layers: [other(board, { show: 'before', beforeMs: 3_000 })] };
    expect([roundTrip(before), roundTrip(longer)]).toEqual([before, longer]);
  });

  it('keeps one of ours in a version it does not know', () => {
    const layers = [{ ...board, version: 2, content: { anything: true } }];
    expect(roundTrip({ ...saved, layers })).toEqual({ ...saved, layers });
  });

  it('has no layout for an edit that has none', () => expect('layout' in (roundTrip(saved) ?? {})).toBe(false));

  it.each([
    ['a sticker without a place', { ...saved, layers: [other(board, { place: null })] }],
    ['a sticker off the video', { ...saved, layers: [other(board, at({ x: 1.2 }))] }],
    ['a sticker of no size', { ...saved, layers: [other(board, at({ scale: 0 }))] }],
    ['a turn that is no number', { ...saved, layers: [other(board, at({ turn: null }))] }],
    ['a sticker that shows some other time', { ...saved, layers: [other(board, { show: 'middle' })] }],
    ['anything but a board before the video', { ...saved, layers: [other(nameGrade, { show: 'before' })] }],
    ['a board that stays too short', { ...saved, layers: [other(board, { show: 'before', beforeMs: 999 })] }],
    ['a board that stays too long', { ...saved, layers: [other(board, { show: 'before', beforeMs: 5_001 })] }],
    ['a board that stays a word', { ...saved, layers: [other(board, { beforeMs: '2000' })] }],
    ['no tries', { ...saved, layers: [other(attempts, { tries: 0 })] }],
    ['half a try', { ...saved, layers: [other(attempts, { tries: 1.5 })] }],
    ['no emoji', { ...saved, layers: [other(emoji, { emoji: '' })] }],
    ['words that say nothing', { ...saved, layers: [other(text, { text: '  ' })] }],
    ['too many words', { ...saved, layers: [other(text, { text: 'a'.repeat(81) })] }],
    ['words in an unknown look', { ...saved, layers: [other(text, { look: 'neon' })] }],
    ['a sticker of ours that is empty', { ...saved, layers: [{ ...board, content: null }] }],
    ['a sticker over the board', { ...saved, layers: [board, nameGrade] }],
    ['two boards', { ...saved, layers: [board, { ...board, id: 'other' }] }],
    ['two layers with one id', { ...saved, layers: [emoji, { ...text, id: emoji.id }] }],
    ['a layout that is null', { ...saved, layout: null }],
    ['a layout of another sort', { ...saved, layout: { fit: 'cover', focusX: 0.5, focusY: 0.5 } }],
    ['a focus past the edge', { ...saved, layout: { fit: 'fill', focusX: 1.5, focusY: 0.5 } }],
    ['a zoom that leaves a bar', { ...saved, layout: { fit: 'fill', focusX: 0.5, focusY: 0.5, zoom: 0.9 } }],
    ['a zoom past the most', { ...saved, layout: { fit: 'fill', focusX: 0.5, focusY: 0.5, zoom: 2.1 } }],
    ['a zoom that is a word', { ...saved, layout: { fit: 'fill', focusX: 0.5, focusY: 0.5, zoom: '2' } }],
    ['a layout without a focus', { ...saved, layout: { fit: 'fill' } }],
  ])('refuses %s', (_, stored) => expect(roundTrip(stored)).toBeNull());

  it.each([
    ['nothing', undefined],
    ['null', null],
    ['text', 'edit'],
    ['a list', [saved]],
    ['another version', { ...saved, version: 2 }],
    ['no trim', { ...saved, trim: null }],
    ['a trim that is a list', { ...saved, trim: [0, 5_000] }],
    ['a trim that is text', { ...saved, trim: { startMs: '0', endMs: '5000' } }],
    ['a negative start', { ...saved, trim: { startMs: -1, endMs: 5_000 }, coverAtMs: null }],
    ['a fraction', { ...saved, trim: { startMs: 5_000.5, endMs: 50_000 } }],
    ['no number', { ...saved, trim: { startMs: Number.NaN, endMs: 50_000 } }],
    ['a trim the wrong way round', { ...saved, trim: { startMs: 50_000, endMs: 5_000 }, coverAtMs: null }],
    ['a trim past the clip', { ...saved, trim: { startMs: 60_000, endMs: 90_001 }, coverAtMs: null }],
    ['a trim that is too long', { ...saved, trim: { startMs: 0, endMs: 60_001 } }],
    ['a trim that is too short', { ...saved, trim: { startMs: 0, endMs: 999 }, coverAtMs: null }],
    ['sound that is not a yes or no', { ...saved, muted: 'yes' }],
    ['a cover outside the trim', { ...saved, coverAtMs: 4_999 }],
    ['a cover that is missing', { ...saved, coverAtMs: undefined }],
    ['layers that are not a list', { ...saved, layers: {} }],
    ['a layer without an id', { ...saved, layers: [{ kind: 'grade', version: 1, content: null }] }],
    ['a layer that is nothing', { ...saved, layers: [null] }],
  ])('refuses %s', (_, stored) => {
    expect(parseVideoEdit(stored, clipMs)).toBeNull();
  });

  it('refuses everything for a clip without a length', () => {
    expect(parseVideoEdit(saved, Number.NaN)).toBeNull();
    expect(parseVideoEdit(saved, 0)).toBeNull();
  });
});

describe('parseCrop', () => {
  it.each([
    ['a crop', { focusX: 0.2, focusY: 0.5 }],
    ['one with a zoom', { focusX: 0, focusY: 1, zoom: 1.4 }],
  ])('reads %s, and nothing else that came along', (_, crop) => {
    expect(parseCrop({ ...crop, fit: 'fit', path: 'private' })).toEqual(crop);
  });

  it.each([undefined, null, 'crop', [], {}, { focusX: 2, focusY: 0 }, { focusX: 0, focusY: 0, zoom: 9 }])(
    'has nothing for %j',
    (stored) => {
      expect(parseCrop(stored)).toBeNull();
    },
  );
});
