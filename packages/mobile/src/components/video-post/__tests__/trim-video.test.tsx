// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import { nudgeLeft } from '../nudge-place';
import { SoundButton, TrimTools } from '../TrimTools';
import { useStripDrag } from '../use-strip-drag';
import { useTrimTouch } from '../use-trim-touch';
import { useVideoEdit } from '../use-video-edit';
import { fingers, touches } from './fake-gestures';
import { native, resetNative, styleOf } from './fake-native';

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

  it('starts with the whole video without its sound, or the last minute of a long one', () => {
    expect(edit().result.current.edit).toMatchObject({ trim: { startMs: 0, endMs: CLIP_MS }, muted: true });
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
    expect(result.current.edit).toMatchObject({ trim: { startMs: 200 }, muted: false });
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
  function strip() {
    const onTouch = vi.fn();
    const { result } = renderHook(() => {
      const editor = useVideoEdit(CLIP_MS, () => {});
      useStripDrag({ width: 190, gutter: 16, clipMs: CLIP_MS, editor, onLook: onShow, onTouch });
      return editor;
    });
    const drag = (from: number, ...to: number[]) =>
      act(() => {
        // The gesture only starts after a few points, and the thumb is that much further by then.
        fingers.pan.onStart({ x: from + 4, translationX: 4 });
        to.forEach((x) => fingers.pan.onUpdate({ x }));
        fingers.pan.onFinalize({});
      });
    return { editor: () => result.current.edit, drag, onTouch };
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

  it('picks the handle that is tapped, looks at its frame, and moves nothing', () => {
    const { editor, onTouch } = strip();
    act(() => fingers.tap.onEnd({ x: 210 }));
    expect(onTouch.mock.calls).toEqual([['end']]);
    expect(looks).toEqual([[CLIP_MS, true]]);
    act(() => fingers.tap.onEnd({ x: 100 }));
    expect(onTouch).toHaveBeenCalledOnce();
    expect(editor().trim).toEqual({ startMs: 0, endMs: CLIP_MS });
  });

  it('keeps what a drag did when the phone takes the touch away before the first move', () => {
    const { editor } = strip();
    act(() => fingers.pan.onFinalize({}));
    expect(editor().trim).toEqual({ startMs: 0, endMs: CLIP_MS });
  });
});

describe('TrimTools', () => {
  function Tools({ clipMs = CLIP_MS, isPlaying = false }: { clipMs?: number; isPlaying?: boolean }) {
    const editor = useVideoEdit(clipMs, onShow);
    const playhead = { value: 0 } as never;
    const touch = useTrimTouch(isPlaying);
    const playback = { isPlaying, canPlay: true, playhead, toggle: () => {}, look: onShow, showCard: () => {} };
    return (
      <TrimTools
        clipMs={clipMs}
        editor={editor}
        playback={playback}
        touch={touch}
        stills={() => null}
        sound={<SoundButton editor={editor} />}
      >
        <button>Crop</button>
      </TrimTools>
    );
  }
  const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
  const arrows = () =>
    screen
      .queryAllByRole('button', { name: /0\.1 seconds/ })
      .map((each) => each.getAttribute('aria-label')?.split(',')[0]);

  it('has one pair of small steps, for the end that was touched last', () => {
    render(<Tools />);
    expect(arrows()).toEqual([]);
    tap('swipe up on post-start');
    expect(arrows()).toEqual(['Start', 'Start']);
    tap('Start, 0.1 seconds later');
    expect(screen.getByTestId('post-start').getAttribute('aria-label')).toBe('Start, 0.6 seconds');
    tap('swipe down on post-end');
    expect(arrows()).toEqual(['End', 'End']);
  });

  it('brings up the small steps by activating a handle, which moves nothing', () => {
    render(<Tools />);
    tap('double tap: post-end');
    expect(arrows()).toEqual(['End', 'End']);
    expect(screen.getByTestId('post-end').getAttribute('aria-label')).toBe('End, 19 seconds');
  });

  it('has them after a finger that rested on a handle for as long as it liked', () => {
    render(<Tools />);
    act(() => touches('post-strip', { x: 316 }, { ms: 3_000 }));
    expect(arrows()).toEqual(['End', 'End']);
    expect(screen.getByTestId('post-end').getAttribute('aria-label')).toBe('End, 19 seconds');
  });

  it('leaves a swipe up or down over the strip to the page', () => {
    render(<Tools />);
    act(() => touches('post-strip', { x: 316 }, { moved: 40 }));
    expect([arrows(), looks]).toEqual([[], []]);
  });

  it('keeps them under the finger that taps them, until the handle is touched again', () => {
    native.widths['small-steps'] = 140;
    render(<Tools />);
    const left = () => styleOf(screen.getByTestId('small-steps')).marginLeft;
    act(() => {
      fingers.pan.onStart({ x: 312, translationX: -4 });
      fingers.pan.onUpdate({ x: 166 });
      fingers.pan.onFinalize({});
    });
    expect(screen.getByTestId('post-end').getAttribute('aria-label')).toBe('End, 9.5 seconds');
    // Half of the 268 points between the gutters, and the middle of the pair is under that.
    expect(left()).toBeCloseTo(16 + 134 - 70);
    for (let step = 0; step < 5; step++) {
      tap('End, 0.1 seconds earlier');
    }
    expect(screen.getByTestId('post-end').getAttribute('aria-label')).toBe('End, 9 seconds');
    expect(left()).toBeCloseTo(80);
    act(() => touches('post-strip', { x: 158 }));
    expect(left()).toBeCloseTo(16 + (268 * 9) / 19 - 70);
  });

  it('says where a handle is while a finger has it, and has its small steps after that', () => {
    render(<Tools />);
    act(() => {
      fingers.pan.onStart({ x: 10, translationX: 4 });
      fingers.pan.onUpdate({ x: 30 });
    });
    expect(screen.getByTestId('held-time').textContent).toMatch(/^0:01\.\d$/);
    expect(arrows()).toEqual([]);
    act(() => fingers.pan.onFinalize({}));
    expect(screen.queryByTestId('held-time')).toBeNull();
    expect(arrows()).toEqual(['Start', 'Start']);
  });

  it('is done with the small steps once the video plays', () => {
    const { rerender } = render(<Tools />);
    tap('double tap: post-end');
    rerender(<Tools isPlaying />);
    expect(arrows()).toEqual([]);
    rerender(<Tools />);
    expect(arrows()).toEqual([]);
    expect(screen.getByText('0:19')).toBeTruthy();
  });

  it('keeps Crop where it is, with and without them', () => {
    render(<Tools />);
    expect(screen.getByRole('button', { name: 'Crop' })).toBeTruthy();
    tap('double tap: post-end');
    expect(screen.getByRole('button', { name: 'Crop' })).toBeTruthy();
  });

  it('only says how much is kept when that can’t be all of it', () => {
    render(<Tools />);
    expect(screen.queryByText(/ of /)).toBeNull();
    cleanup();
    render(<Tools clipMs={90_000} />);
    expect(screen.getByText('1:00 of 1:30 · Drag to pick up to 60 s')).toBeTruthy();
  });

  it('goes out without sound, until they turn that on', () => {
    render(<Tools />);
    const sound = screen.getByRole('switch', { name: 'Sound' });
    expect(sound.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(sound);
    expect(sound.getAttribute('aria-checked')).toBe('true');
  });

  it('lets a screen reader move a handle by half a second, and says where it is', () => {
    render(<Tools />);
    const start = screen.getByTestId('post-start');
    expect([start.dataset.role, start.getAttribute('aria-label')]).toEqual(['adjustable', 'Start, 0 seconds']);
    tap('swipe up on post-start');
    tap('swipe up on post-start');
    tap('swipe down on post-end');
    expect(start.getAttribute('aria-label')).toBe('Start, 1 second');
    // VoiceOver has read the old value by then.
    expect(native.said).toEqual(['0.5 seconds', '1 second', '18.5 seconds']);
  });

  it('has nothing for VoiceOver to read out by a raw name', () => {
    render(<Tools />);
    expect(screen.queryAllByRole('button', { name: /^(activate|increment|decrement)/ })).toEqual([]);
  });
});

describe('nudgeLeft', () => {
  // A strip after the play button, and room for the small steps as wide as the page.
  const strip = { x: 48, width: 232 };
  it.each([
    ['under a handle in the middle', 0.5, 280, 94],
    ['not past the left edge', 0, 280, 0],
    ['not past the right one', 1, 280, 140],
    ['at the left when there is no room at all', 1, 100, 0],
  ])('puts the small steps %s', (_where, share, room, left) => {
    expect(nudgeLeft(share, strip, room, 140)).toBe(left);
  });
});
