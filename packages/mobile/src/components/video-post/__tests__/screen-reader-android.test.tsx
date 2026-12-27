// @vitest-environment jsdom
//
// TalkBack only gets the gestures that a view publishes as actions. What VoiceOver gets is in the tests of each view.
import { cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

// Which actions are published is settled when the app starts, so this is an Android phone before anything loads.
vi.mock('react-native', async () => {
  const { native, reactNative } = await import('./fake-native');
  native.os = 'android';
  return reactNative;
});
vi.mock('react-native-reanimated', async () => ({
  ...(await import('../../video-compare/__tests__/fake-reanimated')).reanimated,
  default: { View: (await import('./fake-native')).Box },
}));
vi.mock('react-native-gesture-handler', async () => (await import('./fake-gestures')).gestureHandler);
vi.mock('react-i18next', async () => (await import('./english')).reactI18next);
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('posthog-react-native', async () => ({ PostHogMaskView: (await import('./fake-native')).Box }));
vi.mock('../../../hooks/use-reduce-motion', () => ({ useReduceMotion: () => false }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: () => {} }));
vi.mock('../../Button', () => ({ Button: () => null }));
vi.mock('../../Text', async () => (await import('./fake-native')).controls.Text);

import { CENTRED_CROP } from '../../../lib/video-compare/comparison';
import { gestureHandler } from './fake-gestures';
import { native, resetNative } from './fake-native';
import { WatchStage } from '../../video-player/WatchStage';
import { EditStrip } from '../EditStrip';
import { useCropActions } from '../use-crop-actions';
import { useVideoEdit } from '../use-video-edit';

const CLIP_MS = 90_000;
const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  resetNative();
  native.os = 'android';
});
afterEach(cleanup);

it('moves a handle of the trim, has the value on its own, and leaves the reading to TalkBack', () => {
  const touch = vi.fn();
  function Strip() {
    const editor = useVideoEdit(CLIP_MS, () => {});
    return (
      <EditStrip
        clipMs={CLIP_MS}
        editor={editor}
        playhead={{ value: 0 } as never}
        onLook={() => {}}
        touch={{ held: null, touch }}
        names={{ start: 'Start', end: 'End' }}
        stills={() => null}
      />
    );
  }
  render(<Strip />);
  const end = screen.getByTestId('post-end');
  expect([end.getAttribute('aria-label'), end.dataset.value]).toEqual(['End', '1 minute 30 seconds']);
  tap('swipe down on post-end');
  expect([end.dataset.value, native.said]).toEqual(['1 minute 29.5 seconds', []]);
  touch.mockClear();
  tap('double tap: post-end');
  expect([touch.mock.calls, end.dataset.value]).toEqual([[['end']], '1 minute 29.5 seconds']);
});

it('plays the video in the crop with a double tap, and has no double tap without a video', () => {
  const play = vi.fn();
  const frame = { width: 225, height: 400 };
  const actionsWith = (given: (() => void) | null) =>
    renderHook(() =>
      useCropActions({
        frame,
        aspect: 16 / 9,
        crop: CENTRED_CROP,
        mostZoom: 1,
        canCrop: false,
        isWhole: false,
        setWhole: null,
        step: () => CENTRED_CROP,
        play: given,
      }),
    ).result.current;
  const { accessibilityActions, onAccessibilityAction } = actionsWith(play);
  expect(accessibilityActions).toEqual([{ name: 'activate' }]);
  onAccessibilityAction({ nativeEvent: { actionName: 'activate' } } as never);
  expect(play).toHaveBeenCalledOnce();
  expect(actionsWith(null).accessibilityActions).toEqual([]);
});

it('plays a video in the player, and goes to the next one', () => {
  const [run, onNext] = [vi.fn(), vi.fn()];
  const rect = { left: 0, top: 0, width: 300, height: 400 };
  render(
    <WatchStage
      label="Video by Kim"
      room={rect}
      frame={rect}
      still={null}
      backdrop={null}
      isBackdropAway={false}
      notice={null}
      gesture={gestureHandler.Gesture.Tap() as never}
      isActive
      tap={{ hint: 'Play', run }}
      turns={{ onNext, isLast: false, onPrevious: null }}
    />,
  );
  tap('double tap: watch-stage');
  tap('Next video: watch-stage');
  expect([run.mock.calls.length, onNext.mock.calls.length]).toEqual([1, 1]);
});
