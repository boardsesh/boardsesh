import { describe, expect, it } from 'vitest';
import { addSticker, defaultEdit, newSticker, type NewSticker } from '@boardsesh/video-edit';
import { LAST_STICKERS, lastStickerOf, openingSticker, sanitiseLastSticker, type LastSticker } from '../last-sticker';

const withStickers = (...made: NewSticker[]) =>
  made.map((each, index) => newSticker(`${index}`, each)).reduce(addSticker, defaultEdit(19_000));

describe('the sticker a video for Instagram opens with', () => {
  const inSix = { hasBoard: true, send: { tries: 6 } };
  const flashed = { hasBoard: true, send: { tries: 1 } };
  const attempt = { hasBoard: true, send: null };
  const onAWall = { hasBoard: false, send: null };

  it.each<[LastSticker, Parameters<typeof openingSticker>[1], NewSticker | null]>([
    ['board', attempt, { kind: 'board' }],
    ['nameGrade', attempt, { kind: 'nameGrade' }],
    ['none', inSix, null],
    ['attempts', inSix, { kind: 'attempts', tries: 6 }],
    ['send', inSix, { kind: 'send' }],
    ['flash', flashed, { kind: 'flash' }],
  ])('is the one they used last: %s', (last, clip, made) => expect(openingSticker(last, clip)).toEqual(made));

  it.each<[LastSticker, string, Parameters<typeof openingSticker>[1]]>([
    ['board', 'on a spray wall', onAWall],
    ['attempts', 'for an attempt', attempt],
    ['attempts', 'for a flash', flashed],
    ['flash', 'for a send in six', inSix],
    ['send', 'for an attempt', attempt],
  ])('is the name and grade where %s would be wrong, %s', (last, _where, clip) =>
    expect(openingSticker(last, clip)).toEqual({ kind: 'nameGrade' }),
  );

  it('is the board again for something a later version stored', () =>
    expect(['none', 'confetti', undefined].map(sanitiseLastSticker)).toEqual(['none', 'board', 'board']));
});

describe('what is remembered of a video', () => {
  it.each(LAST_STICKERS.filter((kind) => kind !== 'none' && kind !== 'attempts'))('%s', (kind) =>
    expect(lastStickerOf(withStickers({ kind }))).toBe(kind),
  );

  it('is that there was nothing on it', () => expect(lastStickerOf(withStickers())).toBe('none'));

  it('is the board, and how it went only when that is all there is', () => {
    expect(lastStickerOf(withStickers({ kind: 'send' }, { kind: 'board' }))).toBe('board');
    expect(lastStickerOf(withStickers({ kind: 'send' }, { kind: 'nameGrade' }))).toBe('nameGrade');
    expect(lastStickerOf(withStickers({ kind: 'attempts', tries: 4 }))).toBe('attempts');
  });

  it('is never something they wrote', () =>
    expect(lastStickerOf(withStickers({ kind: 'text', text: 'Heel!', look: 'white' }))).toBeNull());
});
