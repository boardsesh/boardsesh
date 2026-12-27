// @vitest-environment jsdom
//
// The board before the video: picking it, how long it stays, and taking it back.
import { add, BOARD, change, choose, edit, hasButton, onVideo, open, phone, says, tap } from './editor-harness';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { cardOf, newSticker, stickersOf, type StickerPlace, type VideoEdit } from '@boardsesh/video-edit';
import { native, styleOf } from '../../video-post/__tests__/fake-native';

const board = () => stickersOf(edit()).find(({ kind }) => kind === 'board')?.content;
const inFront = () => screen.getByTestId('sticker-board');
const trimTo = (startMs: number, endMs: number) => (now: VideoEdit) => ({ ...now, trim: { startMs, endMs } });
const options = () =>
  within(screen.getByRole('group', { name: 'Options' }))
    .getAllByRole('button')
    .map(({ textContent }) => textContent);
const openBoard = async (props: Parameters<typeof open>[0] = {}) => {
  open({ first: [BOARD], ...props });
  await choose('board');
};

describe('the board before the video', () => {
  it('is the first of the four times, and shows for two seconds', async () => {
    await openBoard();
    expect(options()).toEqual(['Move, size and turn', 'Before', 'Whole video', 'Start', 'End']);
    await tap('Before');
    expect(cardOf(edit())).toEqual({ id: 'board', ms: 2_000 });
    // The preview goes to where the board is, two seconds in front of the video.
    expect(phone.looks.at(-1)).toEqual([-2_000, true]);
    expect(phone.playsCard).toBe(true);
  });

  it('is only for the board, and only in a build that can put it there', async () => {
    await openBoard({ canOpen: false });
    expect(options()).toEqual(['Move, size and turn', 'Whole video', 'Start', 'End']);
  });

  it('is not there for another sticker', async () => {
    open({ first: [newSticker('name', { kind: 'nameGrade' })] });
    await choose('name');
    expect(options()).not.toContain('Before');
  });

  it('stays as long as the climber picks, and undo goes back one length at a time', async () => {
    await openBoard();
    await tap('Before');
    await tap('5 seconds');
    expect([cardOf(edit())?.ms, phone.looks.at(-1)]).toEqual([5_000, [-5_000, true]]);
    await tap('Undo');
    expect([cardOf(edit())?.ms, phone.looks.at(-1)]).toEqual([2_000, [-2_000, true]]);
    phone.at = -2_000;
    await tap('Undo');
    expect([board()?.show, phone.looks.at(-1), hasButton('Move, size and turn')]).toEqual(['whole', [0, true], true]);
  });

  it('can not be moved, and is where it was once it goes back on the video', async () => {
    const place: StickerPlace = { x: 0.7, y: 0.6, scale: 1.4, turn: 12 };
    await openBoard({ first: [{ ...BOARD, content: { ...BOARD.content, place } } as typeof BOARD] });
    await tap('Before');
    expect([hasButton('Move, size and turn'), hasButton('3 seconds')]).toEqual([false, true]);
    await tap('3 seconds');
    await tap('End');
    expect([board()?.place, hasButton('Move, size and turn'), hasButton('3 seconds')]).toEqual([place, true, false]);
    // Its length is still there too.
    await tap('Before');
    expect(cardOf(edit())?.ms).toBe(3_000);
  });

  it('fills the frame until the video starts, and goes from the preview when it is taken off', async () => {
    await openBoard();
    change(trimTo(4_000, 14_000));
    await tap('Before');
    expect(phone.looks.at(-1)).toEqual([2_000, true]);
    phone.at = 2_000;
    await tap('1 second');
    expect([styleOf(inFront()).opacity, onVideo().queryByText('V3 · 40°') !== null]).toEqual([1, true]);
    phone.at = 4_000;
    await tap('2 seconds');
    expect(styleOf(inFront()).opacity).toBe(0);
    phone.at = 3_000;
    await tap('Remove');
    expect([edit().layers, phone.looks.at(-1)]).toEqual([[], [4_000, true]]);
  });

  it('is said in full to a screen reader, with nothing to move', async () => {
    await openBoard();
    await tap('Before');
    expect(inFront().getAttribute('aria-label')).toBe('Board, Before, 2 seconds');
    expect(hasButton('Turn right: sticker-board')).toBe(false);
    native.os = 'android';
    await tap('1 second');
    expect([inFront().getAttribute('aria-label'), inFront().dataset.value]).toEqual(['Board', 'Before, 1 second']);
  });

  it('says so when it makes the copy too long for Reels, and not once the video is shorter', async () => {
    await openBoard({ clipMs: 60_000 });
    const tooLong = 'With the board first it’s over 60 seconds, too long for Reels. Trim the video a little.';
    expect(says(tooLong)).toBe(false);
    await tap('Before');
    expect(says(tooLong)).toBe(true);
    change(trimTo(0, 58_000));
    expect(says(tooLong)).toBe(false);
  });

  it('goes back to the board with Add when it is there already', async () => {
    open({ first: [BOARD] });
    await add('Board');
    expect([stickersOf(edit()).length, hasButton('Remove')]).toEqual([1, true]);
  });
});
