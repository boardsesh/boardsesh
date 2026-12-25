import { describe, expect, it } from 'vitest';
import {
  addSticker,
  cardOf,
  changeSticker,
  defaultEdit,
  MOST_STICKERS,
  newSticker,
  removeSticker,
  showsFor,
  stickersOf,
  type NewSticker,
  type VideoEdit,
} from '..';

const CLEAN = defaultEdit(19_000);
const BOARD: NewSticker = { kind: 'board' };
const fire: NewSticker = { kind: 'emoji', emoji: '🔥' };
/** One sticker after another, named after the order they came in. */
const withStickers = (...made: NewSticker[]): VideoEdit =>
  made.reduce((edit, each, index) => addSticker(edit, newSticker(`${index + 1}`, each)), CLEAN);
const kinds = (edit: VideoEdit) => edit.layers.map(({ kind }) => kind);
const place = (edit: VideoEdit, id: string) => stickersOf(edit).find((sticker) => sticker.id === id)?.content.place;

describe('adding a sticker', () => {
  it('keeps the board on top, whatever comes after it', () => {
    expect(kinds(withStickers(BOARD, fire, { kind: 'text', text: 'Heel!', look: 'white' }))).toEqual([
      'emoji',
      'text',
      'board',
    ]);
  });

  it('has one board and one name and grade', () => {
    const once = withStickers(BOARD, { kind: 'nameGrade' });
    expect(addSticker(once, newSticker('again', BOARD))).toBe(once);
    expect(addSticker(once, newSticker('again', { kind: 'nameGrade' }))).toBe(once);
  });

  it('says one thing about how it went, in the same spot', () => {
    const flashed = changeSticker(withStickers({ kind: 'flash' }), '1', {
      place: { x: 0.1, y: 0.2, scale: 2, turn: 5 },
      show: 'whole',
    });
    const [sent, ...more] = stickersOf(addSticker(flashed, newSticker('2', { kind: 'attempts', tries: 3 })));
    expect(more).toEqual([]);
    expect(sent).toMatchObject({
      id: '2',
      kind: 'attempts',
      content: { tries: 3, show: 'whole', place: { x: 0.1, y: 0.2, scale: 2, turn: 5 } },
    });
  });

  it('shows how it went at the end, and the rest all through', () => {
    const shows = stickersOf(withStickers(BOARD, { kind: 'nameGrade' }, { kind: 'send' }, fire)).map(
      ({ kind, content }) => [kind, content.show],
    );
    expect(Object.fromEntries(shows)).toEqual({ board: 'whole', nameGrade: 'whole', send: 'end', emoji: 'whole' });
  });

  it('puts the next emoji beside the last one, and never off the video', () => {
    const three = withStickers(fire, fire, fire);
    const heights = ['1', '2', '3'].map((id) => place(three, id)?.y);
    expect(new Set(heights).size).toBe(3);
    const many = withStickers(...Array.from({ length: MOST_STICKERS }, () => fire));
    expect(stickersOf(many).every(({ content }) => content.place.y <= 1)).toBe(true);
  });

  it('stops at what the exporter takes, but still swaps a result', () => {
    const full = withStickers({ kind: 'flash' }, ...Array.from({ length: MOST_STICKERS + 3 }, () => fire));
    expect(full.layers).toHaveLength(MOST_STICKERS);
    expect(kinds(addSticker(full, newSticker('sent', { kind: 'send' })))[0]).toBe('send');
  });
});

describe('changing a sticker', () => {
  const edit = withStickers({ kind: 'text', text: 'Heel!', look: 'white' }, BOARD);

  it('changes only that one', () => {
    const changed = changeSticker(edit, '1', { look: 'violet', show: 'start' });
    expect(stickersOf(changed)[0]).toMatchObject({ content: { text: 'Heel!', look: 'violet', show: 'start' } });
    expect(changed.layers[1]).toBe(edit.layers[1]);
  });

  it('gives the same edit back when nothing changed, or there is no such sticker', () => {
    expect(changeSticker(edit, '1', { look: 'white' })).toBe(edit);
    expect(changeSticker(edit, 'gone', { look: 'violet' })).toBe(edit);
    expect(removeSticker(edit, 'gone')).toBe(edit);
  });

  it('takes one away', () => expect(kinds(removeSticker(edit, '1'))).toEqual(['board']));
});

describe('a board before the video', () => {
  const moved = { x: 0.4, y: 0.6, scale: 2, turn: 5 };
  const edit = changeSticker(withStickers(fire, BOARD), '2', { place: moved });

  it('is a time only the board has', () => {
    expect(showsFor('board')).toEqual(['before', 'whole', 'start', 'end']);
    expect(showsFor('nameGrade')).toEqual(['whole', 'start', 'end']);
  });

  it('stays two seconds unless the climber says so, and that is remembered', () => {
    expect(cardOf(edit)).toBeNull();
    const before = changeSticker(edit, '2', { show: 'before' });
    expect(cardOf(before)).toEqual({ id: '2', ms: 2_000 });
    const longer = changeSticker(before, '2', { beforeMs: 5_000 });
    const back = changeSticker(longer, '2', { show: 'end' });
    expect([cardOf(longer)?.ms, cardOf(back)]).toEqual([5_000, null]);
    expect(cardOf(changeSticker(back, '2', { show: 'before' }))?.ms).toBe(5_000);
  });

  it('goes back to where it was on the video', () => {
    const before = changeSticker(edit, '2', { show: 'before' });
    expect(place(changeSticker(before, '2', { show: 'whole' }), '2')).toEqual(moved);
    expect(changeSticker(before, '2', { show: 'whole' })).toEqual(edit);
  });
});
