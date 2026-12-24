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
  ON_A_BOARD,
  onVideo,
  open,
  openTab,
  phone,
  says,
  tap,
} from './editor-harness';
import { act, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fingers } from '../../video-post/__tests__/fake-gestures';
import { native, pressBack } from '../../video-post/__tests__/fake-native';

const ONLY_THERE = 'Only on your Instagram copy. Boardsesh shows the plain video.';
const tabs = () => screen.getAllByRole('tab').map(({ textContent }) => textContent);

describe('the tabs', () => {
  it('start with the first one, and each says which of the two copies it is about', () => {
    open();
    expect(tabs()).toEqual(['Trim', 'Stickers', 'Text', 'Layout', 'Cover']);
    expect([openTab(), says('0:20 of 0:20'), says(ONLY_THERE)]).toEqual(['Trim', true, false]);
    for (const name of ['Stickers', 'Text', 'Layout']) {
      goTo(name);
      expect([openTab(), says(ONLY_THERE)]).toEqual([name, true]);
    }
    goTo('Cover');
    expect(says('Climbers see this before they tap play. Instagram picks its own.')).toBe(true);
  });

  it('keep the same bar, buttons and video, so nothing jumps', () => {
    open();
    const always = () => ['Play', 'Undo', 'Redo'].map((name) => hasButton(name));
    for (const name of tabs()) {
      goTo(name ?? '');
      expect(always()).toEqual([true, true, true]);
      expect(screen.getAllByTestId('editor-stage')).toHaveLength(1);
      // No frame of anybody’s video in a session replay. The strip’s own stills hide themselves.
      expect(onVideo().getByTestId('frames').closest('[data-testid="masked"]')).toBeTruthy();
    }
  });

  it('show the cover as a frame of the plain video, at that frame', () => {
    open();
    expect(onVideo().queryByTestId('board-art')).toBeTruthy();
    change((now) => ({ ...now, coverAtMs: 7_000 }));
    goTo('Cover');
    expect(onVideo().queryByTestId('board-art')).toBeNull();
    expect(phone.looks.at(-1)).toEqual([7_000, true]);
  });

  it('have only what works on an app from before the stickers, and nothing about them', () => {
    open({ canDraw: false, tabs: ['trim', 'cover'], first: [] });
    expect(tabs()).toEqual(['Trim', 'Cover']);
    expect(screen.queryByTestId('editor-stage')).toBeNull();
    expect(document.body.textContent).not.toMatch(/sticker|text|layout/i);
    expect(screen.getAllByTestId('frames').length).toBeGreaterThan(0);
  });

  it('go when there is only one, because there is nothing to choose', () => {
    open({ tabs: ['stickers'] });
    expect([screen.queryByRole('tab'), says(ONLY_THERE)]).toEqual([null, true]);
  });
});

describe('leaving', () => {
  it('asks nothing when nothing changed, or changed back', async () => {
    open();
    await tap('Start, 0.1 seconds later');
    await tap('Start, 0.1 seconds earlier');
    await inBar('leading');
    expect([phone.closed, phone.questions]).toEqual([1, []]);
  });

  it('asks before it throws changes away, and Keep editing keeps them', async () => {
    open();
    await tap('Start, 0.1 seconds later');
    await inBar('leading');
    expect(phone.questions).toEqual(['Discard your edits?']);
    expect([phone.closed, edit().trim.startMs]).toEqual([0, 100]);
    phone.discards = true;
    await inBar('leading');
    // As it was when the editor opened, and not without the sticker it opened with.
    expect([phone.closed, edit().trim.startMs, edit().layers]).toEqual([1, 0, [BOARD]]);
  });

  it('keeps everything with the tick', async () => {
    open();
    await tap('Start, 0.1 seconds later');
    await inBar('trailing');
    expect([phone.closed, phone.questions, edit().trim.startMs]).toEqual([1, [], 100]);
  });

  it('does with Android’s Back what Cancel does', async () => {
    native.os = 'android';
    open();
    await tap('Start, 0.1 seconds later');
    await act(async () => pressBack());
    expect([phone.closed, phone.questions]).toEqual([0, ['Discard your edits?']]);
    phone.discards = true;
    await act(async () => pressBack());
    expect(phone.closed).toBe(1);
  });

  it('leaves Back alone while another screen is on top', () => {
    phone.focused = false;
    open();
    expect(native.back).toHaveLength(0);
  });
});

describe('undo and redo', () => {
  it('go through every tab, show what they did, and say it', async () => {
    open();
    expect([button('Undo').disabled, button('Redo').disabled]).toEqual([true, true]);
    await tap('End, 0.1 seconds earlier');
    goTo('Stickers');
    await tap('Flash');
    goTo('Cover');
    await tap('Cover, 0.1 seconds later');
    native.said = [];

    await tap('Undo');
    expect([edit().coverAtMs, openTab()]).toEqual([null, 'Cover']);
    await tap('Undo');
    expect([edit().layers, openTab()]).toEqual([[BOARD], 'Stickers']);
    await tap('Undo');
    expect([edit().trim.endMs, openTab()]).toEqual([CLIP_MS, 'Trim']);
    // The video goes to the end that came back.
    expect(phone.looks.at(-1)).toEqual([CLIP_MS, true]);
    expect(button('Undo').disabled).toBe(true);

    await tap('Redo');
    await tap('Redo');
    expect([edit().trim.endMs, edit().layers.length, openTab()]).toEqual([CLIP_MS - 100, 2, 'Stickers']);
    expect(native.said).toEqual(['Undo, Cover', 'Undo, Stickers', 'Undo, Trim', 'Redo, Trim', 'Redo, Stickers']);
  });

  it('take the sound back without going anywhere', async () => {
    open();
    goTo('Stickers');
    const sound = screen.getByRole('switch', { name: 'Sound' });
    act(() => sound.click());
    expect(edit().muted).toBe(true);
    await tap('Undo');
    expect([edit().muted, openTab()]).toEqual([false, 'Stickers']);
  });

  it('take a sticker back that was just picked, with its buttons', async () => {
    open();
    goTo('Stickers');
    await tap('Send');
    expect(hasButton('Remove')).toBe(true);
    await tap('Undo');
    expect([edit().layers.length, hasButton('Remove')]).toEqual([1, false]);
  });
});

describe('a tap on the video', () => {
  const tapVideo = () => act(() => fingers.tap.onEnd({ x: 1, y: 1 }));

  it('plays it, and lets go of a chosen sticker first', async () => {
    // Without the strip, whose own fingers would be the last ones the test sees.
    open({ tabs: ['stickers', 'layout'] });
    tapVideo();
    expect(phone.toggled).toBe(1);
    await tap('Board');
    expect(hasButton('Remove')).toBe(true);
    tapVideo();
    expect([hasButton('Remove'), phone.toggled]).toEqual([false, 1]);
    tapVideo();
    expect(phone.toggled).toBe(2);
  });

  it('stops it while it plays, and leaves the chosen sticker alone', async () => {
    phone.isPlaying = true;
    open({ tabs: ['stickers', 'layout'] });
    await tap('Board');
    tapVideo();
    expect([hasButton('Remove'), phone.toggled]).toEqual([true, 1]);
  });
});

it('never offers a board on someone’s own wall', () => {
  open({ target: { ...ON_A_BOARD, sticker: null }, first: [] });
  goTo('Stickers');
  expect([hasButton('Board'), hasButton('Name and grade')]).toEqual([false, true]);
});
