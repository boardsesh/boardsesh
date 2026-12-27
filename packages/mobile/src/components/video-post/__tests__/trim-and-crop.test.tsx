// @vitest-environment jsdom
import { hasButton, inBar, phone, tap } from '../../video-editor/__tests__/editor-harness';
import { fireEvent, render, screen } from '@testing-library/react';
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
      return <i data-testid="picture" />;
    },
  };
});
vi.mock('../../SwitchRow', () => ({
  SwitchRow: ({ label, value, onValueChange }: SwitchProps) => (
    <button role="switch" aria-label={label} aria-checked={value} onClick={() => onValueChange(!value)} />
  ),
}));

import { ALL_OF_IT, defaultEdit, type VideoLayout } from '@boardsesh/video-edit';
import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import { TrimAndCrop } from '../TrimAndCrop';
import stories from '../TrimAndCrop.stories';
import { useVideoEdit } from '../use-video-edit';

type SwitchProps = { label: string; value: boolean; onValueChange: (next: boolean) => void };

// The page itself. What Edit does with a private video is in `video-player/__tests__/attempt-editor.test.tsx`.

const CLIP_MS = 84_000;
const done = vi.fn<(layout: VideoLayout) => void>();
const whole = () => screen.getByRole('switch', { name: 'Show the whole clip' });

function Page({ isSaving = false }: { isSaving?: boolean }) {
  const editor = useVideoEdit(CLIP_MS, () => {}, undefined, defaultEdit(CLIP_MS), CLIP_MS);
  const playhead = { value: 0 } as never;
  const playback = { isPlaying: false, canPlay: true, playhead, toggle: () => {}, look: () => {}, showCard: () => {} };
  return (
    <TrimAndCrop
      clipMs={CLIP_MS}
      longestMs={CLIP_MS}
      aspect={16 / 9}
      editor={editor}
      playback={playback}
      first={ALL_OF_IT}
      mostZoom={1}
      canCrop
      hasBars
      hasSound={false}
      isSaving={isSaving}
      video={<i data-testid="footage" />}
      stills={() => null}
      onCancel={() => (phone.left += 1)}
      onDone={done}
    />
  );
}

describe('trim and crop of a private video', () => {
  it('has no sound to pick and no limit of a minute, and masks the footage', () => {
    render(<Page />);
    expect(screen.queryByRole('switch', { name: 'Sound' })).toBeNull();
    expect(document.body.textContent).not.toContain('60 s');
    expect(screen.getByTestId('footage').closest('[data-testid="masked"]')).not.toBeNull();
  });

  it('starts from the whole clip, and fills the frame once that is off', async () => {
    render(<Page />);
    expect(whole().getAttribute('aria-checked')).toBe('true');
    await tap('Done');
    expect(done).toHaveBeenLastCalledWith(ALL_OF_IT);
    fireEvent.click(whole());
    await tap('Done');
    expect(done).toHaveBeenLastCalledWith({ ...ALL_OF_IT, fit: 'fill' });
  });

  it('asks before it throws anything away, and just closes when there is nothing', async () => {
    render(<Page />);
    await inBar('leading');
    expect([phone.questions, phone.left]).toEqual([[], 1]);
    fireEvent.click(whole());
    await inBar('leading');
    expect([phone.questions, phone.left]).toEqual([['Discard your edits?'], 1]);
    phone.discards = true;
    await inBar('leading');
    expect(phone.left).toBe(2);
  });

  it('can’t be left while it is being saved', async () => {
    render(<Page isSaving />);
    await inBar('leading');
    expect(phone.left).toBe(0);
  });
});

describe('its stories', () => {
  const registry = buildStoryRegistry([{ path: 'video-post/TrimAndCrop.stories.tsx', module: stories }]);
  it.each([
    ['upright', false, 'Drag to move, pinch to zoom'],
    ['sideways', true, 'All of the video shows.'],
    ['changed', false, 'Go back and open it again'],
  ])('%s', (key, hasSwitch, words) => {
    const onReady = vi.fn();
    const onError = vi.fn();
    const found = registry.find(({ id }) => id === `trim-and-crop--${key}`);
    render(<>{found?.story.render({ onReady, onError })}</>);
    expect(document.body.textContent).toContain(words);
    expect([screen.queryByRole('switch') !== null, hasButton('Done')]).toEqual([hasSwitch, true]);
    expect([onReady.mock.calls.length > 0, onError.mock.calls.length]).toEqual([true, 0]);
  });
});
