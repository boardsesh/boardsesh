// @vitest-environment jsdom
import {
  add,
  button,
  choose,
  edit,
  hasButton,
  inBar,
  ON_A_BOARD,
  onVideo,
  open,
  phone,
  says,
  tap,
} from './editor-harness';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../dev/stories/use-story-photos', () => {
  const photos = ['one', 'two', 'three'];
  return { useStoryPhotos: () => photos };
});
vi.mock('expo-image', async () => {
  const { useEffect } = await import('react');
  return {
    Image: ({ onDisplay }: { onDisplay?: () => void }) => {
      useEffect(() => onDisplay?.(), [onDisplay]);
      return null;
    },
  };
});
vi.mock('../../../lib/analytics', () => ({ track: () => {} }));
vi.mock('expo-clipboard', () => ({ setStringAsync: async () => {} }));
vi.mock('../../SwitchRow', () => ({ SwitchRow: ({ label }: { label: string }) => label }));
vi.mock('../../video-post/use-reel-link-sheet', () => ({
  useReelLinkSheet: () => ({ open: () => {}, sheet: null, isAdded: false }),
}));
import { stickersOf } from '@boardsesh/video-edit';
import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import { fingers } from '../../video-post/__tests__/fake-gestures';
import { native, pressBack } from '../../video-post/__tests__/fake-native';
import module from '../InstagramEditor.stories';

const kinds = () => stickersOf(edit()).map(({ kind }) => kind);
const share = () => screen.getByTestId<HTMLButtonElement>('sheet-top-bar-trailing');
const tapVideo = () => act(() => fingers.tap.onEnd({ x: 1, y: 1 }));

describe('the copy for Instagram', () => {
  it('opens ready to share, with two buttons and nothing else under the video', async () => {
    open();
    expect([hasButton('Add'), hasButton('Trim and crop')]).toEqual([true, true]);
    for (const gone of ['Undo', 'Redo', 'Sound', 'Remove', 'Options']) {
      expect(hasButton(gone)).toBe(false);
    }
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    // No frame of anybody’s video in a session replay.
    expect(onVideo().getByTestId('frames').closest('[data-testid="masked"]')).toBeTruthy();
    await inBar('trailing');
    expect(phone.shared).toBe(1);
  });

  it('puts one on the video with one tap, and the sheet is gone', async () => {
    open();
    await add('Flash');
    expect(kinds()).toEqual(['flash', 'board']);
    expect([screen.queryByRole('dialog'), hasButton('Add')]).toEqual([null, false]);
    await tap('Undo');
    expect([kinds(), hasButton('Undo')]).toEqual([['board'], false]);
    expect(native.said.at(-1)).toBe('Undo, Stickers');
  });

  it('writes words once the sheet is gone', async () => {
    open();
    await add('Text');
    expect([screen.queryByRole('dialog'), screen.queryByTestId('text-entry') !== null]).toEqual([null, true]);
  });

  it('offers no board on a spray wall', async () => {
    open({ target: { ...ON_A_BOARD, sticker: null }, first: [] });
    await tap('Add');
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.queryByRole('button', { name: 'Board' })).toBeNull();
    expect(sheet.getByRole('button', { name: 'Name and grade' })).toBeTruthy();
  });

  it('changes the row for a chosen sticker, and back once it is removed', async () => {
    open();
    await choose('board');
    expect(hasButton('Trim and crop')).toBe(false);
    await tap('Remove');
    expect([kinds(), hasButton('Trim and crop')]).toEqual([[], true]);
  });

  it('says that it is too long only when it is, and does not share it then', async () => {
    open({ clipMs: 60_000 });
    expect(share().disabled).toBe(false);
    await choose('board');
    await tap('Before');
    expect([says(/too long for Reels/), share().disabled]).toEqual([true, true]);
  });

  it('says that it is too short for Reels', () => {
    open({ clipMs: 2_000 });
    expect([says(/Reels need at least 3 seconds/), share().disabled]).toEqual([true, true]);
  });

  it('does with Android’s Back what Cancel does, and leaves it alone under another screen', async () => {
    native.os = 'android';
    open();
    await act(async () => pressBack());
    expect(phone.left).toBe(1);
    cleanup();
    phone.focused = false;
    open();
    expect(native.back).toHaveLength(0);
  });
});

describe('a tap on the video', () => {
  it('plays it, and lets go of a chosen sticker first', async () => {
    open();
    tapVideo();
    expect(phone.toggled).toBe(1);
    await choose('board');
    tapVideo();
    expect([hasButton('Remove'), phone.toggled]).toEqual([false, 1]);
    tapVideo();
    expect(phone.toggled).toBe(2);
  });

  it('stops it while it plays, and leaves the chosen sticker alone', async () => {
    phone.isPlaying = true;
    open();
    await choose('board');
    phone.toggled = 0;
    tapVideo();
    expect([hasButton('Remove'), phone.toggled]).toEqual([true, 1]);
  });

  it('can be done with a screen reader', () => {
    open();
    fireEvent.click(button('double tap: stage-play'));
    expect(phone.toggled).toBe(1);
    // Nothing on the video is read out by the raw name of an action.
    expect(screen.queryAllByRole('button', { name: /^(activate|increment|decrement)/ })).toEqual([]);
  });
});

describe('its stories', () => {
  const registry = buildStoryRegistry([{ path: 'video-editor/InstagramEditor.stories.tsx', module }]);
  it.each([
    ['opening', 'Trim and crop'],
    ['check-finish', 'Video 2 of 3 · Check the finish'],
    ['check-finish', 'This post skips 12 seconds at the start of your saved trim.'],
    ['narrow-trim', 'This post skips 1 minute 26.1 seconds at the start and 2 minutes 5.9 seconds at the end'],
    ['add', 'Sent in 6'],
    ['chosen', 'Remove'],
    ['narrow', 'Trim and crop'],
    ['trim-crop', 'Show the whole video'],
  ])('%s shows "%s"', (key, words) => {
    const onReady = vi.fn();
    const onError = vi.fn();
    const found = registry.find(({ id }) => id === `instagram-editor--${key}`);
    render(<>{found?.story.render({ onReady, onError })}</>);
    expect(document.body.textContent).toContain(words);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });

  it.each(['after', 'after-private'])('%s has the caption and Instagram once more, and asks for nothing', (key) => {
    const found = registry.find(({ id }) => id === `instagram-editor--${key}`);
    render(<>{found?.story.render({ onReady: vi.fn(), onError: vi.fn() })}</>);
    expect(document.body.textContent).toContain('Open Instagram again');
    expect(document.body.textContent).not.toMatch(/reel link/i);
  });
});
