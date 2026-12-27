// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The drawer lies on a video and they tap another one in it, which comes in place of that video. The close that
// follows takes only the drawer. When that close doesn't start, because a sheet came up over the drawer at that
// moment, what they do next decides again.

const phone = vi.hoisted(() => ({
  platform: { OS: 'ios' },
  isFocused: true,
  dismissed: [] as (number | undefined)[],
  queued: [] as (() => void)[],
  timings: [] as ((finished: boolean) => void)[],
  frames: [] as FrameRequestCallback[],
}));
vi.mock('react-native', () => ({
  Platform: phone.platform,
  AppState: { addEventListener: () => ({ remove: () => {} }) },
  BackHandler: { addEventListener: () => ({ remove: () => {} }) },
  useWindowDimensions: () => ({ height: 900, width: 400 }),
}));
vi.mock('expo-router', () => {
  const navigation = {
    setOptions: () => {},
    isFocused: () => phone.isFocused,
    addListener: () => () => {},
  };
  const container = {
    isReady: () => true,
    getRootState: () => ({
      key: 'app',
      index: 2,
      routes: ['home', 'video', 'play'].map((name) => ({ name, key: name })),
    }),
  };
  return {
    useNavigation: () => navigation,
    useNavigationContainerRef: () => container,
    useRouter: () => ({ dismiss: (count?: number) => phone.dismissed.push(count) }),
  };
});
vi.mock('react-native-reanimated', async () => {
  const { useRef } = await import('react');
  return {
    Easing: { cubic: 'cubic', out: (curve: unknown) => curve },
    ReduceMotion: { System: 'system' },
    withTiming: (target: number, _config: unknown, complete?: (finished: boolean) => void) => {
      if (complete) {
        phone.timings.push(complete);
      }
      return target;
    },
    withSpring: (target: number) => target,
    cancelAnimation: () => {},
    useSharedValue: (initial: unknown) => useRef({ value: initial }).current,
    useAnimatedStyle: (factory: () => unknown) => factory(),
    runOnUI:
      (callback: (...args: unknown[]) => void) =>
      (...args: unknown[]) =>
        callback(...args),
    runOnJS:
      (callback: (...args: unknown[]) => void) =>
      (...args: unknown[]) =>
        phone.queued.push(() => callback(...args)),
  };
});
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: () => true,
  subscribeAuthCredentialGenerationChanges: () => () => {},
}));

import { forgetWayBack, keepVideoUnder } from '../../../lib/climb-videos/way-back';
import { usePlaySwipeDismiss } from '../use-play-swipe-dismiss';
import { useWayBackToVideo } from '../use-way-back-to-video';

/** `/play` as far as closing goes, opened from the video under it. */
function drawer() {
  const token = keepVideoUnder(1, { videoId: 'video-1', climbUuid: 'climb-1' });
  const { result } = renderHook(() => {
    const wayBack = useWayBackToVideo(token);
    const { close } = usePlaySwipeDismiss(1, wayBack.onLeaving, wayBack.closes);
    return { wayBack, close };
  });
  return {
    /** As `closeOverVideo` in `/play`. */
    closesOverVideo: () => {
      act(() => result.current.wayBack.keepVideoOnClose());
      closes();
    },
    closes,
  };
  function closes() {
    act(() => result.current.close());
    // On Android the drawer first slides down, then goes in the second frame after that.
    act(() => phone.timings.splice(0).forEach((complete) => complete(true)));
    act(() => phone.queued.splice(0).forEach((run) => run()));
    for (let frame = 0; frame < 2; frame += 1) {
      act(() => phone.frames.splice(0).forEach((callback) => callback(0)));
    }
  }
}

beforeEach(() => {
  Object.assign(phone, { isFocused: true, dismissed: [], queued: [], timings: [], frames: [] });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => phone.frames.push(callback));
  vi.stubGlobal('cancelAnimationFrame', () => {});
});
afterEach(() => {
  cleanup();
  forgetWayBack();
  vi.unstubAllGlobals();
});

describe.each(['ios', 'android'])('on %s, a close over a new video that a sheet stopped', (platform) => {
  beforeEach(() => {
    phone.platform.OS = platform;
  });

  it('leaves the next close to what they do then: put on the board, the video goes too', () => {
    const { closesOverVideo, closes } = drawer();
    phone.isFocused = false;
    closesOverVideo();
    expect(phone.dismissed).toEqual([]);
    phone.isFocused = true;
    act(() => forgetWayBack());
    closes();
    expect(phone.dismissed).toEqual([2]);
  });

  it('still takes only the drawer when it does start', () => {
    const { closesOverVideo } = drawer();
    act(() => forgetWayBack());
    closesOverVideo();
    expect(phone.dismissed).toEqual([1]);
  });
});
