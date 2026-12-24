// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { StripTool } from '../strip-grab';

vi.mock('react-native', async () => (await import('./fake-native')).reactNative);
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('./fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('../../../lib/haptics', () => ({ hapticSelection: () => {} }));
vi.mock('../../Icon', async () => (await import('./fake-native')).controls.Icon);
vi.mock('../../PressableSurface', async () => (await import('./fake-native')).controls.PressableSurface);
vi.mock('../../SegmentedControl', async () => (await import('./fake-native')).controls.SegmentedControl);
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);
vi.mock('expo-image', () => ({ Image: () => null }));

import { EditPanel } from '../EditPanel';
import { useStripDrag } from '../use-strip-drag';
import { useVideoEdit } from '../use-video-edit';
import { fingers } from './fake-gestures';
import { native, resetNative } from './fake-native';

const CLIP_MS = 19_000;
const looks: [atMs: number, isDone: boolean][] = [];
const onShow = (atMs: number, isDone: boolean) => void looks.push([atMs, isDone]);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(10_000);
  looks.length = 0;
  resetNative();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useVideoEdit', () => {
  const edit = (clipMs = CLIP_MS) => renderHook(() => useVideoEdit(clipMs, onShow));

  it('starts with the whole video and its sound, or the last minute of a long one', () => {
    expect(edit().result.current.edit).toMatchObject({ trim: { startMs: 0, endMs: CLIP_MS }, muted: false });
    expect(edit(90_000).result.current.edit.trim).toEqual({ startMs: 30_000, endMs: 90_000 });
  });

  it('draws its words at the pace of the video, and the handles on every frame', () => {
    const { result } = edit();
    act(() => result.current.move('start', 1_000, false));
    act(() => result.current.move('start', 1_100, false));
    expect(result.current.edit.trim.startMs).toBe(1_000);
    expect(result.current.places.start.value).toBe(1_100);
    // The finger leaves within the same moment, and nothing of it gets lost.
    act(() => result.current.move('start', 1_200, true));
    expect(result.current.edit.trim.startMs).toBe(1_200);
    expect(looks).toEqual([
      [1_000, false],
      [1_100, false],
      [1_200, true],
    ]);
  });

  it('adds up taps that come faster than React draws', () => {
    const { result } = edit();
    act(() => {
      result.current.nudge('start', 100);
      result.current.nudge('start', 100);
      result.current.toggleSound();
    });
    expect(result.current.edit).toMatchObject({ trim: { startMs: 200 }, muted: true });
    expect(result.current.read()).toBe(result.current.edit);
  });

  it('knows whether there is anything to lose', () => {
    const { result } = edit();
    expect(result.current.isEdited).toBe(false);
    act(() => result.current.nudge('end', -100));
    expect(result.current.isEdited).toBe(true);
    act(() => result.current.nudge('end', 100));
    expect(result.current.isEdited).toBe(false);
    act(() => result.current.toggleSound());
    expect(result.current.isEdited).toBe(true);
  });
});

describe('useStripDrag', () => {
  // 190 points for 19 seconds: ten points a second, after a gutter of 16.
  function strip(tool: StripTool = 'trim') {
    const { result } = renderHook(() => {
      const editor = useVideoEdit(CLIP_MS, () => {});
      useStripDrag({ width: 190, gutter: 16, clipMs: CLIP_MS, tool, editor, onLook: onShow });
      return editor;
    });
    const drag = (from: number, ...to: number[]) =>
      act(() => {
        // The gesture only starts after a few points, and the thumb is that much further by then.
        fingers.pan.onStart({ x: from + 4, translationX: 4 });
        to.forEach((x) => fingers.pan.onUpdate({ x }));
        fingers.pan.onFinalize({});
      });
    return { editor: () => result.current.edit, drag };
  }

  it('moves a handle by as much as the finger moves, not to where the finger is', () => {
    const { editor, drag } = strip();
    drag(6, 26);
    expect(editor().trim).toEqual({ startMs: 2_000, endMs: CLIP_MS });
    drag(210, 190);
    expect(editor().trim).toEqual({ startMs: 2_000, endMs: 17_000 });
  });

  it('only looks around between the handles', () => {
    const { editor, drag } = strip();
    drag(100, 116);
    expect(looks.at(-1)).toEqual([10_000, true]);
    expect(editor().trim).toEqual({ startMs: 0, endMs: CLIP_MS });
    act(() => fingers.tap.onEnd({ x: 66 }));
    expect(looks.at(-1)).toEqual([5_000, true]);
  });

  it('puts the cover where a finger taps or drags', () => {
    const { editor, drag } = strip('cover');
    act(() => fingers.tap.onEnd({ x: 66 }));
    expect(editor().coverAtMs).toBe(5_000);
    drag(120, 136);
    expect(editor().coverAtMs).toBe(12_000);
  });

  it('keeps what a drag did when the phone takes the touch away before the first move', () => {
    const { editor } = strip();
    act(() => fingers.pan.onFinalize({}));
    expect(editor().trim).toEqual({ startMs: 0, endMs: CLIP_MS });
  });
});

describe('EditPanel', () => {
  function Panel({ clipMs = CLIP_MS }: { clipMs?: number }) {
    const editor = useVideoEdit(clipMs, onShow);
    const playhead = { value: 0 } as never;
    const playback = { isPlaying: false, canPlay: true, playhead, toggle: () => {}, look: onShow };
    return <EditPanel clipMs={clipMs} editor={editor} playback={playback} stills={() => null} />;
  }
  const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

  it('says how much is kept, and what a long video needs', () => {
    render(<Panel />);
    tap('Start, 0.1 seconds later');
    expect(screen.getByText('0:18 of 0:19')).toBeTruthy();
    expect(screen.queryByText('Drag to pick up to 60 s')).toBeNull();
    cleanup();
    render(<Panel clipMs={90_000} />);
    expect(screen.getByText('1:00 of 1:30')).toBeTruthy();
    expect(screen.getByText('Drag to pick up to 60 s')).toBeTruthy();
  });

  it('turns the sound off and on', () => {
    render(<Panel />);
    const sound = screen.getByRole('switch', { name: 'Sound' });
    expect([sound.textContent, sound.getAttribute('aria-checked')]).toEqual(['Sound on', 'true']);
    fireEvent.click(sound);
    expect([sound.textContent, sound.getAttribute('aria-checked')]).toEqual(['Sound off', 'false']);
  });

  it('lets a screen reader move a handle by half a second, and says where it is', () => {
    render(<Panel />);
    const start = screen.getByTestId('post-start');
    expect([start.dataset.role, start.getAttribute('aria-label')]).toEqual(['adjustable', 'Start, 0 seconds']);
    tap('swipe up on post-start');
    tap('swipe up on post-start');
    tap('swipe down on post-end');
    expect(start.getAttribute('aria-label')).toBe('Start, 1 second');
    // VoiceOver has read the old value by then.
    expect(native.said).toEqual(['0.5 seconds', '1 second', '18.5 seconds']);
  });

  it('gives TalkBack the value on its own, and leaves the reading to it', () => {
    native.os = 'android';
    render(<Panel clipMs={90_000} />);
    const end = screen.getByTestId('post-end');
    expect([end.getAttribute('aria-label'), end.dataset.value]).toEqual(['End', '1 minute 30 seconds']);
    tap('swipe down on post-end');
    expect([end.dataset.value, native.said]).toEqual(['1 minute 29.5 seconds', []]);
  });

  it('shows the cover while it is being picked, with its own handle and steps', () => {
    render(<Panel />);
    fireEvent.click(screen.getByRole('radio', { name: 'Cover' }));
    expect(looks.at(-1)?.[1]).toBe(true);
    expect(screen.queryByTestId('post-start')).toBeNull();
    expect(screen.getByText('Climbers see this before they tap play. Instagram picks its own.')).toBeTruthy();
    const before = looks.at(-1)?.[0] ?? 0;
    tap('Cover, 0.1 seconds later');
    expect(looks.at(-1)).toEqual([before + 100, true]);
    expect(screen.getByTestId('post-cover').dataset.role).toBe('adjustable');
  });
});
