// @vitest-environment jsdom
//
// The stickers on the copy for Instagram: putting one on, changing it, and taking it off again.
import {
  add,
  button,
  change,
  choose,
  CLIP_MS,
  edit,
  hasButton,
  inBar,
  onVideo,
  open,
  phone,
  pick,
  says,
  tap,
} from './editor-harness';
import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { addSticker, MOST_STICKERS, newSticker, stickersOf, type Sticker } from '@boardsesh/video-edit';
import { native, pressBack } from '../../video-post/__tests__/fake-native';

const last = (): Sticker => {
  const found = stickersOf(edit()).at(-1);
  if (!found) {
    throw new Error('there is no sticker');
  }
  return found;
};
const kinds = () => stickersOf(edit()).map(({ kind }) => kind);
const fillUp = () =>
  change((now) =>
    Array.from({ length: MOST_STICKERS }).reduce<typeof now>(
      (full, _each, index) => addSticker(full, newSticker(`${index}`, { kind: 'emoji', emoji: '🔥' })),
      now,
    ),
  );

describe('Add', () => {
  it('puts one on with a tap, and the row is about it at once', async () => {
    open({ first: [] });
    await add('Name and grade');
    expect([kinds(), onVideo().queryByText('V3 · 40°') !== null]).toEqual([['nameGrade'], true]);
    expect([hasButton('Remove'), hasButton('Add')]).toEqual([true, false]);
  });

  it('shows how it went at the end, one at a time, in the place the climber gave it', async () => {
    open({ first: [] });
    await add('Flash');
    expect([last().content.show, phone.looks.at(-1)]).toEqual(['end', [CLIP_MS - 3_000, true]]);
    await tap('Move, size and turn');
    await tap('Move left');
    const { place } = last().content;
    await tap('Back to the stickers');
    change((now) => addSticker(now, newSticker('send', { kind: 'send' })));
    expect([kinds(), last().content.place]).toEqual([['send'], place]);
  });

  it('knows how many tries from the logbook, and counts further by hand', async () => {
    open({ first: [], tries: 6 });
    await add('Sent in 6');
    expect(last()).toMatchObject({ kind: 'attempts', content: { tries: 6 } });
    await tap('One try more');
    await tap('One try fewer');
    await tap('One try fewer');
    expect([last().content, native.said.at(-1)]).toMatchObject([{ tries: 5 }, 'Sent in 5']);
    expect(onVideo().queryByText('Sent in 5')).toBeTruthy();
  });

  it('asks for the tries when the logbook does not have them, and never goes under one', async () => {
    open({ first: [] });
    await add('Sent in…');
    for (let step = 0; step < 4; step += 1) {
      await tap('One try fewer');
    }
    expect(last().content).toMatchObject({ tries: 1 });
  });

  it('keeps the board on top, so nothing ever covers the climb', async () => {
    open();
    await add('💪');
    expect(kinds()).toEqual(['emoji', 'board']);
  });

  it('says so when there is no room for more, and still lets them go to the ones that are there', async () => {
    open();
    fillUp();
    await tap('Add');
    expect(says('That’s as many as fit on one video.')).toBe(true);
    expect([button('💪').disabled, button('Text').disabled, button('Board').disabled]).toEqual([true, true, false]);
  });
});

describe('Options', () => {
  it('is words like the ones beside it, and keeps its rows from before the video to its end', async () => {
    open();
    await choose('board');
    const { dataset } = screen.getByRole('group', { name: 'Options' });
    expect(dataset).toMatchObject({ text: 'plainHeadline', order: 'kept' });
  });

  it('does everything two fingers do with buttons, and says where the sticker is', async () => {
    open();
    await choose('board');
    await tap('Move, size and turn');
    for (const name of ['Move right', 'Move down', 'Make bigger', 'Turn right']) {
      await tap(name);
    }
    expect(last().content.place).toEqual({
      x: expect.closeTo(0.24),
      y: expect.closeTo(0.32),
      scale: expect.closeTo(1.1),
      turn: 5,
    });
    expect(native.said.at(-1)).toBe('24% across, 32% down, size 110%, turned 5°');
    for (const name of ['Move left', 'Move up', 'Make smaller', 'Turn left']) {
      await tap(name);
    }
    expect(last().content.place.x).toBeCloseTo(0.22);
    expect(last().content.place.turn).toBe(0);
  });

  it('runs on while a button is held, which is one thing to take back', async () => {
    open();
    await choose('board');
    await tap('Move, size and turn');
    vi.useFakeTimers();
    fireEvent.contextMenu(button('Move right'));
    act(() => void vi.advanceTimersByTime(900));
    fireEvent.mouseLeave(button('Move right'));
    const { x } = last().content.place;
    act(() => void vi.advanceTimersByTime(900));
    vi.useRealTimers();
    expect(x).toBeCloseTo(0.42);
    expect(last().content.place.x).toBe(x);
    await tap('Undo');
    expect(last().content.place.x).toBeCloseTo(0.22);
  });

  it('shows it for the whole video, at the start or at the end, and the video goes there', async () => {
    open();
    await choose('board');
    await tap('End');
    expect([last().content.show, phone.looks.at(-1)]).toEqual(['end', [CLIP_MS - 3_000, true]]);
    await tap('Start');
    expect([last().content.show, phone.looks.at(-1)]).toEqual(['start', [0, true]]);
  });

  it('is gone with the sticker, and that is said', async () => {
    open();
    await choose('board');
    await tap('Remove');
    expect([edit().layers, native.said.at(-1), hasButton('Remove')]).toEqual([[], 'Board removed', false]);
  });
});

describe('a sticker for a screen reader', () => {
  it('says what and where it is, and moves with named actions', async () => {
    open();
    const sticker = screen.getByTestId('sticker-board');
    expect([sticker.dataset.role, sticker.getAttribute('aria-label')]).toEqual([
      'adjustable',
      'Board, Whole video, 22% across, 30% down, size 100%, turned 0°',
    ]);
    await tap('swipe up on sticker-board');
    await tap('Turn right: sticker-board');
    expect(last().content.place).toMatchObject({ scale: expect.closeTo(1.1), turn: 5 });
    expect(native.said.at(-1)).toBe('22% across, 30% down, size 110%, turned 5°');
  });

  it('leaves the value to TalkBack', () => {
    native.os = 'android';
    open();
    const sticker = screen.getByTestId('sticker-board');
    expect([sticker.getAttribute('aria-label'), sticker.dataset.value]).toEqual([
      'Board',
      'Whole video, 22% across, 30% down, size 100%, turned 0°',
    ]);
  });
});

describe('words', () => {
  const write = (words: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value: words } });

  it('are written on a page of their own, and land on the video in the colours that were picked', async () => {
    open({ first: [] });
    await add('Text');
    expect(screen.getAllByTestId('sheet-top-bar-trailing')[1].hasAttribute('disabled')).toBe(true);
    write('  Left foot stays on ');
    pick('Violet');
    await inBar('trailing', 1);
    expect(last()).toMatchObject({ kind: 'text', content: { text: 'Left foot stays on', look: 'violet' } });
    expect(onVideo().queryByText('Left foot stays on')).toBeTruthy();
  });

  it('can be changed with their colours, and go when they are emptied', async () => {
    open({ first: [newSticker('words', { kind: 'text', text: 'Heel', look: 'white' })] });
    await choose('words');
    await tap('Change text');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Heel');
    write('Heel hook');
    pick('Black');
    await inBar('trailing', 1);
    expect([last().id, last().content]).toMatchObject(['words', { text: 'Heel hook', look: 'black' }]);
    await tap('Change text');
    write('');
    await inBar('trailing', 1);
    expect([edit().layers, hasButton('Remove')]).toEqual([[], false]);
  });

  it('close with Android’s Back, and only their own page', async () => {
    native.os = 'android';
    open({ first: [] });
    await add('Text');
    await act(async () => pressBack());
    expect([screen.queryByRole('textbox'), phone.left]).toEqual([null, 0]);
    await act(async () => pressBack());
    expect(phone.left).toBe(1);
  });

  it('leave no trace when they go back', async () => {
    open({ first: [] });
    await add('Text');
    write('Never mind');
    await inBar('leading', 1);
    expect([edit().layers, phone.left, screen.queryByRole('textbox'), hasButton('Undo')]).toEqual([[], 0, null, false]);
  });
});
