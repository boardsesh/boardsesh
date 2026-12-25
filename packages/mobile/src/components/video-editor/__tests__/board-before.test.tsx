// @vitest-environment jsdom
//
// The board before the video: picking it, how long it stays, and taking it back.
import {
  BOARD,
  change,
  edit,
  goTo,
  hasButton,
  isPicked,
  onVideo,
  open,
  phone,
  pick,
  says,
  tap,
} from './editor-harness';
import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { cardOf, newSticker, stickersOf, type StickerPlace, type VideoEdit } from '@boardsesh/video-edit';
import { native, styleOf } from '../../video-post/__tests__/fake-native';

const board = () => stickersOf(edit()).find(({ kind }) => kind === 'board')?.content;
const inFront = () => screen.getByTestId('sticker-board');
const trimTo = (startMs: number, endMs: number) => (now: VideoEdit) => ({ ...now, trim: { startMs, endMs } });
const openBoard = async (props: Parameters<typeof open>[0] = {}) => {
  open({ first: [BOARD], ...props });
  goTo('Stickers');
  await tap('Board');
};

describe('the board before the video', () => {
  it('is the first of the four times, and shows for two seconds', async () => {
    await openBoard();
    const times = screen.getAllByRole('radio').map(({ textContent }) => textContent);
    expect(times).toEqual(['Before', 'Whole video', 'Start', 'End']);
    pick('Before');
    expect([isPicked('Before'), isPicked('2 seconds'), cardOf(edit())]).toEqual([
      true,
      true,
      { id: 'board', ms: 2_000 },
    ]);
    // The preview goes to where the board is, two seconds in front of the video.
    expect(phone.looks.at(-1)).toEqual([-2_000, true]);
    expect(says('0:02 / 0:22')).toBe(true);
  });

  it('is only for the board, and only in a build that can put it there', async () => {
    await openBoard({ canOpen: false });
    expect([says('Whole video'), says('Before')]).toEqual([true, false]);
  });

  it('is not there for another sticker', async () => {
    open({ first: [newSticker('name', { kind: 'nameGrade' })] });
    goTo('Stickers');
    await tap('Name and grade');
    expect([says('Whole video'), says('Before')]).toEqual([true, false]);
  });

  it('stays as long as the climber picks, and undo goes back one length at a time', async () => {
    await openBoard();
    pick('Before');
    pick('5 seconds');
    expect([cardOf(edit())?.ms, phone.looks.at(-1), says('0:05 / 0:25')]).toEqual([5_000, [-5_000, true], true]);
    await tap('Undo');
    expect([cardOf(edit())?.ms, phone.looks.at(-1)]).toEqual([2_000, [-2_000, true]]);
    phone.at = -2_000;
    await tap('Undo');
    expect([board()?.show, phone.looks.at(-1), hasButton('Move, size and turn')]).toEqual(['whole', [0, true], true]);
    await tap('Redo');
    await tap('Redo');
    expect([cardOf(edit())?.ms, phone.looks.at(-1)]).toEqual([5_000, [-5_000, true]]);
  });

  it('can not be moved, and is where it was once it goes back on the video', async () => {
    const place: StickerPlace = { x: 0.7, y: 0.6, scale: 1.4, turn: 12 };
    await openBoard({ first: [{ ...BOARD, content: { ...BOARD.content, place } } as typeof BOARD] });
    await tap('Move, size and turn');
    pick('Before');
    expect([hasButton('Move, size and turn'), hasButton('Move left'), says('3 s')]).toEqual([false, false, true]);
    pick('3 seconds');
    pick('End');
    expect([board()?.place, hasButton('Move, size and turn'), says('3 s')]).toEqual([place, true, false]);
    // Its length is still there too.
    pick('Before');
    expect(isPicked('3 seconds')).toBe(true);
  });

  it('fills the frame until the video starts, and goes from the preview when it is taken off', async () => {
    await openBoard();
    change(trimTo(4_000, 14_000));
    pick('Before');
    expect(phone.looks.at(-1)).toEqual([2_000, true]);
    phone.at = 2_000;
    pick('1 second');
    expect([styleOf(inFront()).opacity, onVideo().queryByText('V3 · 40°') !== null]).toEqual([1, true]);
    phone.at = 4_000;
    pick('2 seconds');
    expect(styleOf(inFront()).opacity).toBe(0);
    phone.at = 3_000;
    await tap('Remove');
    expect([edit().layers, phone.looks.at(-1)]).toEqual([[], [4_000, true]]);
  });

  it('opens its length again after a look at the other stickers', async () => {
    await openBoard();
    pick('Before');
    await tap('Back to the stickers');
    expect([says('3 s'), hasButton('Flash')]).toEqual([false, true]);
    await tap('Board');
    expect(isPicked('2 seconds')).toBe(true);
  });

  it('plays along on the tabs for Instagram, and not where the plain video shows', async () => {
    await openBoard();
    pick('Before');
    expect(phone.playsCard).toBe(true);
    for (const [tab, plays, length] of [
      ['Trim', false, '0:20'],
      ['Text', true, '0:22'],
      ['Layout', true, '0:22'],
      ['Cover', false, '0:20'],
    ] as const) {
      goTo(tab);
      expect([tab, phone.playsCard, document.body.textContent?.includes(`/ ${length}`)]).toEqual([tab, plays, true]);
    }
  });

  it('is said in full to a screen reader, with nothing to move', async () => {
    await openBoard();
    pick('Before');
    expect(inFront().getAttribute('aria-label')).toBe('Board, Before, 2 seconds');
    expect(hasButton('Turn right: sticker-board')).toBe(false);
    native.os = 'android';
    pick('1 second');
    expect([inFront().getAttribute('aria-label'), inFront().dataset.value]).toEqual(['Board', 'Before, 1 second']);
  });

  it('says so when it makes the copy too long for Reels', async () => {
    await openBoard({ clipMs: 90_000 });
    expect(says('Only on your Instagram copy. Boardsesh shows the plain video.')).toBe(true);
    pick('Before');
    const tooLong = 'With the board first it’s over 60 seconds, too long for Reels. Trim the video a little.';
    expect(says(tooLong)).toBe(true);
    // Trim is where it can be made to fit.
    goTo('Trim');
    expect(says(tooLong)).toBe(true);
    goTo('Cover');
    expect(says(tooLong)).toBe(false);
    goTo('Trim');
    change(trimTo(0, 58_000));
    expect(says(tooLong)).toBe(false);
  });
});
