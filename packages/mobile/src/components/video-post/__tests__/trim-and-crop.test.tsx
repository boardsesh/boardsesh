// @vitest-environment jsdom
import { hasButton, inBar, phone, tap } from '../../video-editor/__tests__/editor-harness';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('../../task-progress/TellMeRow', () => ({ TellMeRow: () => null }));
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
import { fingersOn } from './fake-gestures';

type SwitchProps = { label: string; value: boolean; onValueChange: (next: boolean) => void };

// The page itself. What it does with a private video is in `video-player/__tests__/attempt-editor.test.tsx`.

const CLIP_MS = 84_000;
const done = vi.fn<(layout: VideoLayout) => void>();
const whole = () => screen.getByRole('switch', { name: 'Show the whole video' });
const fill = () => fireEvent.click(screen.getByRole('button', { name: 'Zoom in: crop-picture' }));
const steps = () => screen.queryAllByRole('button', { name: /0\.1 seconds/ }).length;

type PageProps = { isSaving?: boolean; isForInstagram?: boolean; first?: VideoLayout };
function Page({ isSaving = false, isForInstagram = false, first = ALL_OF_IT }: PageProps) {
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
      first={first}
      mostZoom={1}
      canCrop
      hasBars
      isForInstagram={isForInstagram}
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

  it('starts from the whole clip, and fills the frame once they zoom in', async () => {
    render(<Page />);
    expect(screen.queryByRole('switch')).toBeNull();
    await tap('Done');
    expect(done).toHaveBeenLastCalledWith(ALL_OF_IT);
    fill();
    await tap('Done');
    expect(done).toHaveBeenLastCalledWith({ ...ALL_OF_IT, fit: 'fill' });
  });

  it('asks before it throws anything away, and just closes when there is nothing', async () => {
    render(<Page />);
    await inBar('leading');
    expect([phone.questions, phone.left]).toEqual([[], 1]);
    fill();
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

describe('trim and crop of a copy for Instagram', () => {
  it('has the sound and a switch for the whole clip', async () => {
    render(<Page isForInstagram />);
    expect(screen.getByRole('switch', { name: 'Sound' })).toBeTruthy();
    expect(whole().getAttribute('aria-checked')).toBe('true');
    fireEvent.click(whole());
    expect(whole().getAttribute('aria-checked')).toBe('false');
    await tap('Done');
    expect(done).toHaveBeenLastCalledWith({ ...ALL_OF_IT, fit: 'fill' });
  });
});

describe('the small steps', () => {
  it('go away when they turn to the picture', () => {
    render(<Page />);
    expect(steps()).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: 'double tap: post-start' }));
    expect(steps()).toBe(2);
    fill();
    expect(steps()).toBe(0);
  });

  it('go away when they drag the picture', () => {
    render(<Page first={{ ...ALL_OF_IT, fit: 'fill' }} />);
    fireEvent.click(screen.getByRole('button', { name: 'double tap: post-start' }));
    expect(steps()).toBe(2);
    act(() => {
      const { pan } = fingersOn('crop-picture');
      pan.onBegin({});
      pan.onUpdate({ translationX: 40, translationY: 0 });
      pan.onEnd({});
    });
    expect(steps()).toBe(0);
  });
});

describe('its stories', () => {
  const registry = buildStoryRegistry([{ path: 'video-post/TrimAndCrop.stories.tsx', module: stories }]);
  it.each([
    ['upright', 0, 'Drag to move, pinch to zoom'],
    ['sideways', 0, 'Double-tap to fill the frame'],
    ['filled', 0, 'Drag to move, pinch to zoom'],
    ['start', 2, '0:09.0'],
    ['end', 2, '1:20.0'],
    ['changed', 0, 'Go back and open it again'],
  ])('%s', (key, arrows, words) => {
    const onReady = vi.fn();
    const onError = vi.fn();
    const found = registry.find(({ id }) => id === `trim-and-crop--${key}`);
    render(<>{found?.story.render({ onReady, onError })}</>);
    expect(document.body.textContent).toContain(words);
    expect([steps(), hasButton('Done')]).toEqual([arrows, true]);
    expect([onReady.mock.calls.length > 0, onError.mock.calls.length]).toEqual([true, 0]);
  });
});
