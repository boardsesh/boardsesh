// @vitest-environment jsdom
import { button, hasButton, inBar, onVideo, phone, says, tap } from './editor-harness';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../providers/theme-provider', () => ({
  AlwaysDark: ({ children }: { children: unknown }) => children,
  useTheme: () => ({ systemColors: {}, brandColors: {} }),
}));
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
vi.mock('../../ChromeIconButton', () => ({
  ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) => (
    <button aria-label={accessibilityLabel} onClick={onPress} />
  ),
}));
vi.mock('../../ModalSheet', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.ModalSheet);
vi.mock('../../AppMenu', async () => (await import('../../video-player/__tests__/fake-sheets')).sheets.AppMenu);
vi.mock(
  '../../InsetGroupedList',
  async () => (await import('../../video-post/__tests__/fake-native')).controls.InsetGroupedList,
);

import { defaultEdit, type VideoEdit } from '@boardsesh/video-edit';
import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import { useVideoEdit, type VideoEditor } from '../../video-post/use-video-edit';
import type { VideoPostTarget } from '../../video-post/video-post-target';
import { BOARD, ON_A_BOARD } from './editor-harness';
import { InstagramEditorView } from '../InstagramEditorView';
import module from '../InstagramEditor.stories';

let editor: VideoEditor;
const shared = vi.fn();
const noop = () => {};

function Page({ target, saved, clipMs }: { target: VideoPostTarget; saved: VideoEdit; clipMs: number }) {
  editor = useVideoEdit(clipMs, noop, [BOARD], saved);
  return (
    <InstagramEditorView
      target={target}
      aspect={9 / 16}
      editor={editor}
      playback={{
        isPlaying: phone.isPlaying,
        canPlay: true,
        playhead: { value: 0, get: () => 0 } as never,
        toggle: () => void (phone.toggled += 1),
        look: noop,
        showCard: noop,
      }}
      canOpen
      tries={6}
      video={null}
      onTrimCrop={noop}
      onShare={shared}
      onCancel={noop}
    />
  );
}
const open = ({ target = ON_A_BOARD, clipMs = 20_000 } = {}) =>
  render(<Page target={target} saved={defaultEdit(clipMs)} clipMs={clipMs} />);
const kinds = () => editor.read().layers.map(({ kind }) => kind);
const choose = () => fireEvent.click(onVideo().getByRole('button', { name: 'double tap: sticker-board' }));
const share = () => screen.getByTestId<HTMLButtonElement>('sheet-top-bar-trailing');

describe('the copy for Instagram', () => {
  it('opens ready to share, with two buttons and nothing else under the video', async () => {
    open();
    expect(hasButton('Add')).toBe(true);
    expect(hasButton('Trim and crop')).toBe(true);
    for (const gone of ['Undo', 'Redo', 'Sound', 'Remove', 'Options']) {
      expect(hasButton(gone)).toBe(false);
    }
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    await inBar('trailing');
    expect(shared).toHaveBeenCalledTimes(1);
  });

  it('puts one on the video with one tap, and the sheet is gone', async () => {
    open();
    await tap('Add');
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Flash' }));
    expect(kinds()).toEqual(['flash', 'board']);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(hasButton('Add')).toBe(false);
    await tap('Undo');
    expect(kinds()).toEqual(['board']);
    expect(hasButton('Undo')).toBe(false);
  });

  it('writes words once the sheet is gone', async () => {
    open();
    await tap('Add');
    await tap('Text');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByTestId('text-entry')).toBeTruthy();
  });

  it('offers no board on a spray wall', async () => {
    open({ target: { ...ON_A_BOARD, sticker: null } as unknown as VideoPostTarget });
    await tap('Add');
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.queryByRole('button', { name: 'Board' })).toBeNull();
    expect(sheet.getByRole('button', { name: 'Name and grade' })).toBeTruthy();
  });

  it('changes the row for a chosen sticker, and back once it is removed', async () => {
    open();
    choose();
    expect(hasButton('Trim and crop')).toBe(false);
    await tap('Move, size and turn');
    await tap('Back to the stickers');
    await tap('Remove');
    expect(kinds()).toEqual([]);
    expect(hasButton('Trim and crop')).toBe(true);
  });

  it('can be played with a screen reader', () => {
    open();
    fireEvent.click(button('double tap: stage-play'));
    expect(phone.toggled).toBe(1);
  });

  it('says that it is too long only when it is, and does not share it then', async () => {
    open({ clipMs: 60_000 });
    expect(share().disabled).toBe(false);
    choose();
    await tap('Before');
    expect(says(/too long for Reels/)).toBe(true);
    expect(share().disabled).toBe(true);
  });
});

describe('its stories', () => {
  const registry = buildStoryRegistry([{ path: 'video-editor/InstagramEditor.stories.tsx', module }]);
  it.each([
    ['opening', 'Trim and crop'],
    ['add', 'Sent in 6'],
    ['chosen', 'Remove'],
    ['narrow', 'Trim and crop'],
  ])('%s shows "%s"', (key, words) => {
    const onReady = vi.fn();
    const onError = vi.fn();
    const found = registry.find(({ id }) => id === `instagram-editor--${key}`);
    render(<>{found?.story.render({ onReady, onError })}</>);
    expect(document.body.textContent).toContain(words);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
  });
});
