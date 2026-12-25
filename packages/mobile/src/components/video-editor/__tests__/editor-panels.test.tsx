// @vitest-environment jsdom
import {
  BOARD,
  button,
  change,
  CLIP_MS,
  edit,
  goTo,
  hasButton,
  inBar,
  isPicked,
  onVideo,
  open,
  openTab,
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

describe('stickers', () => {
  const openStickers = (props: Parameters<typeof open>[0] = {}) => {
    open({ first: [], ...props });
    goTo('Stickers');
  };

  it('put one on with a tap, and a second tap goes to the one that is there', async () => {
    openStickers();
    expect(says('Tap one to put it on your video.')).toBe(true);
    await tap('Name and grade');
    expect([kinds(), onVideo().queryByText('V3 · 40°') !== null]).toEqual([['nameGrade'], true]);
    await tap('Name and grade');
    expect(kinds()).toEqual(['nameGrade']);
  });

  it('show how it went at the end, one at a time, in the place the climber gave it', async () => {
    openStickers();
    await tap('Flash');
    expect([last().content.show, phone.looks.at(-1)]).toEqual(['end', [CLIP_MS - 3_000, true]]);
    await tap('Move, size and turn');
    await tap('Move left');
    const { place } = last().content;
    await tap('Back to the stickers');
    await tap('Send');
    expect([kinds(), last().content.place]).toEqual([['send'], place]);
  });

  it('know how many tries from the logbook, and count further by hand', async () => {
    openStickers({ tries: 6 });
    await tap('Sent in 6');
    expect(last()).toMatchObject({ kind: 'attempts', content: { tries: 6 } });
    await tap('One try more');
    await tap('One try fewer');
    await tap('One try fewer');
    expect([last().content, native.said.at(-1)]).toMatchObject([{ tries: 5 }, 'Sent in 5']);
    expect(onVideo().queryByText('Sent in 5')).toBeTruthy();
  });

  it('ask for the tries when the logbook does not have them, and never go under one', async () => {
    openStickers();
    await tap('Sent in…');
    for (let step = 0; step < 4; step += 1) {
      await tap('One try fewer');
    }
    expect(last().content).toMatchObject({ tries: 1 });
  });

  it('do everything two fingers do with buttons, and say where the sticker is', async () => {
    openStickers({ first: [BOARD] });
    await tap('Board');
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

  it('run on while a button is held, and stop with the finger', async () => {
    openStickers({ first: [BOARD] });
    await tap('Board');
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
    // A hold is one thing to take back.
    await tap('Undo');
    expect(last().content.place.x).toBeCloseTo(0.22);
  });

  it('show from the start, at the start or at the end', async () => {
    openStickers({ first: [BOARD] });
    await tap('Board');
    expect(isPicked('Whole video')).toBe(true);
    pick('End');
    expect([last().content.show, isPicked('End'), phone.looks.at(-1)]).toEqual(['end', true, [CLIP_MS - 3_000, true]]);
    pick('Start');
    expect([last().content.show, phone.looks.at(-1)]).toEqual(['start', [0, true]]);
  });

  it('come off, and that is said', async () => {
    openStickers({ first: [BOARD] });
    await tap('Board');
    await tap('Remove');
    expect([edit().layers, native.said.at(-1), hasButton('Remove')]).toEqual([[], 'Board removed', false]);
  });

  it('have the emoji a tap further, always under the board', async () => {
    openStickers({ first: [BOARD] });
    await tap('More');
    await tap('💪');
    expect(kinds()).toEqual(['emoji', 'board']);
    await tap('More');
    await tap('🔥');
    // The board stays on top, so nothing ever covers the climb.
    expect(kinds()).toEqual(['emoji', 'emoji', 'board']);
  });

  const fillUp = () =>
    change((now) =>
      Array.from({ length: MOST_STICKERS }).reduce<typeof now>(
        (full, _each, index) => addSticker(full, newSticker(`${index}`, { kind: 'emoji', emoji: '🔥' })),
        now,
      ),
    );

  it('never count the tries of another sticker when there is no room for one with tries', async () => {
    openStickers();
    fillUp();
    await tap('double tap: sticker-3');
    await tap('Sent in…');
    // Still the row to pick from, with the emoji chosen.
    expect([hasButton('One try more'), hasButton('Name and grade'), hasButton('Remove')]).toEqual([false, true, true]);
    expect(edit().layers).toHaveLength(MOST_STICKERS);
    // How it went is one sticker, so another takes its place on a full video too, and that one can be counted.
    await tap('Remove');
    await tap('Flash');
    await tap('Sent in…');
    expect([hasButton('One try more'), kinds().at(-1), edit().layers.length]).toEqual([
      true,
      'attempts',
      MOST_STICKERS,
    ]);
  });

  it('say so when there is no room for more', async () => {
    openStickers();
    fillUp();
    expect(says('That’s as many as fit on one video.')).toBe(true);
    await tap('More');
    expect(button('💪').disabled).toBe(true);
    goTo('Text');
    expect(button('Add text').disabled).toBe(true);
  });
});

describe('a sticker for a screen reader', () => {
  it('says what and where it is, and moves with named actions', async () => {
    open();
    goTo('Stickers');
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
    goTo('Stickers');
    const sticker = screen.getByTestId('sticker-board');
    expect([sticker.getAttribute('aria-label'), sticker.dataset.value]).toEqual([
      'Board',
      'Whole video, 22% across, 30% down, size 100%, turned 0°',
    ]);
  });
});

describe('text', () => {
  const write = (words: string) => fireEvent.change(screen.getByRole('textbox'), { target: { value: words } });

  it('is written on a page of its own, and lands on the video in the colours that were picked', async () => {
    open({ first: [] });
    goTo('Text');
    await tap('Add text');
    expect(screen.getAllByTestId('sheet-top-bar-trailing')[1].hasAttribute('disabled')).toBe(true);
    write('  Left foot stays on ');
    pick('Violet');
    await inBar('trailing', 1);
    expect([last(), openTab()]).toMatchObject([
      { kind: 'text', content: { text: 'Left foot stays on', look: 'violet' } },
      'Text',
    ]);
    expect(onVideo().queryByText('Left foot stays on')).toBeTruthy();
    pick('Black');
    expect(last().content).toMatchObject({ look: 'black' });
  });

  it('changes words that are there, and takes them off when they are emptied', async () => {
    open({ first: [newSticker('words', { kind: 'text', text: 'Heel', look: 'white' })] });
    goTo('Stickers');
    // Picking the words opens their own tab.
    await tap('double tap: sticker-words');
    expect([openTab(), isPicked('White')]).toEqual(['Text', true]);
    await tap('Change text');
    expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('Heel');
    write('Heel hook');
    await inBar('trailing', 1);
    expect([last().id, last().content]).toMatchObject(['words', { text: 'Heel hook', look: 'white' }]);
    await tap('Change text');
    write('');
    await inBar('trailing', 1);
    expect([edit().layers, hasButton('Remove')]).toEqual([[], false]);
  });

  it('closes with Android’s Back, and only the page for words', async () => {
    native.os = 'android';
    open({ first: [] });
    goTo('Text');
    await tap('Add text');
    await act(async () => pressBack());
    expect([screen.queryByRole('textbox'), phone.closed]).toEqual([null, 0]);
    await act(async () => pressBack());
    expect(phone.closed).toBe(1);
  });

  it('goes back without a trace', async () => {
    open({ first: [] });
    goTo('Text');
    await tap('Add text');
    write('Never mind');
    await inBar('leading', 1);
    expect([edit().layers, phone.closed, phone.questions, screen.queryByRole('textbox')]).toEqual([[], 0, [], null]);
  });
});

describe('layout', () => {
  it('shows all of the video or fills the frame, and puts back what it was', async () => {
    open({ first: [], aspect: 3 / 4 });
    goTo('Layout');
    expect([isPicked('Fit'), says('All of the video shows.'), hasButton('Show more on the left')]).toEqual([
      true,
      true,
      false,
    ]);
    pick('Fill');
    expect([edit().layout?.fit, says('Drag the video to choose what shows.')]).toEqual(['fill', true]);
    pick('Fit');
    await inBar('leading');
    expect([phone.closed, phone.questions]).toEqual([1, []]);
  });

  it('moves the part that shows with buttons, along the side that is cut off', async () => {
    open({ first: [], aspect: 3 / 4 });
    goTo('Layout');
    pick('Fill');
    expect(hasButton('Show more at the top')).toBe(false);
    await tap('Show more on the left');
    await tap('Show more on the left');
    expect([edit().layout?.focusX, native.said.at(-1)]).toEqual([0.3, '30%']);
  });

  it('starts a sideways video with all of it in sight, and one that fits has nothing to move', () => {
    open({ first: [], aspect: 16 / 9 });
    goTo('Layout');
    expect(isPicked('Fit')).toBe(true);
    pick('Fill');
    expect(hasButton('Show more on the right')).toBe(true);
  });

  it('has nothing to drag on a video with the shape of the frame', () => {
    open({ first: [] });
    goTo('Layout');
    expect([isPicked('Fill'), says('All of the video shows.')]).toEqual([true, true]);
  });
});
