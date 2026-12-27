// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  generation: 1,
  accounts: new Set<() => void>(),
  appState: new Set<(next: string) => void>(),
  blur: new Set<() => void>(),
  /** The keys of the pages, the one in front last. */
  pages: [] as string[],
  isReady: true,
}));
vi.mock('react-native', () => ({
  Platform: { OS: 'ios' },
  AppState: {
    addEventListener: (_name: string, listener: (next: string) => void) => {
      phone.appState.add(listener);
      return { remove: () => phone.appState.delete(listener) };
    },
  },
}));
vi.mock('expo-router', () => {
  const navigation = {
    addListener: (name: string, listener: () => void) => {
      if (name === 'blur') {
        phone.blur.add(listener);
      }
      return () => phone.blur.delete(listener);
    },
  };
  const container = {
    isReady: () => phone.isReady,
    getRootState: () => ({
      key: 'app',
      index: phone.pages.length - 1,
      routes: phone.pages.map((key) => ({ name: key, key })),
    }),
  };
  return { useNavigation: () => navigation, useNavigationContainerRef: () => container };
});
vi.mock('../../../lib/auth-store', () => ({
  isAuthCredentialGenerationCurrent: (generation: number) => generation === phone.generation,
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    phone.accounts.add(listener);
    return () => phone.accounts.delete(listener);
  },
}));

import { createBleWriteActivityStore } from '../../../lib/ble/write-activity-store';
import { forgetWayBack, keepVideoUnder, keepWayBack } from '../../../lib/climb-videos/way-back';
import { PLAYER_DISMISS_CEILING_MS } from '../../../lib/player-dismiss-timing';
import { publishSheetVisibility } from '../../../lib/sheet-visibility-store';
import { BluetoothWriteActivityProvider } from '../../../providers/bluetooth-write-activity';
import { LONGEST_AWAY_MS, useWayBackToVideo } from '../use-way-back-to-video';

const video = vi.fn();
let writes = createBleWriteActivityStore();
let token: string | undefined;

/** The drawer, open on the climb of a video. */
function drawer() {
  phone.pages = ['home', 'play'];
  token = keepWayBack(phone.generation, video);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <BluetoothWriteActivityProvider store={writes}>{children}</BluetoothWriteActivityProvider>
  );
  const { result, rerender, unmount } = renderHook((shown: { token?: string }) => useWayBackToVideo(shown.token), {
    initialProps: { token },
    wrapper,
  });
  return {
    /** Another climb is opened in it. */
    opensAnother: () => rerender({ token: undefined }),
    /** Right before it goes, and then it is gone. `isClosed`: they closed it. */
    goes: (isClosed = true) => {
      act(() => result.current.onLeaving(isClosed));
      phone.pages = phone.pages.filter((page) => page !== 'play');
      act(() => phone.blur.forEach((listener) => listener()));
      unmount();
    },
    goesByItself: () => {
      phone.pages = ['home'];
      unmount();
    },
    says: (isClosed: boolean) => act(() => result.current.onLeaving(isClosed)),
  };
}
const waits = (ms = PLAYER_DISMISS_CEILING_MS) => vi.advanceTimersByTime(ms);
const appGoes = (next: string) => phone.appState.forEach((listener) => listener(next));
/** A page lies over the drawer, and then it doesn't any more. */
const pageOverIt = () => phone.blur.forEach((listener) => listener());

beforeEach(() => {
  vi.useFakeTimers();
  video.mockClear();
  phone.isReady = true;
  writes = createBleWriteActivityStore();
});
afterEach(() => {
  cleanup();
  forgetWayBack();
  publishSheetVisibility(false);
  vi.useRealTimers();
});

describe('closing the climb of a video', () => {
  it('brings the video back, once the drawer is out of the way', () => {
    drawer().goes();
    waits(PLAYER_DISMISS_CEILING_MS - 1);
    expect(video).not.toHaveBeenCalled();
    waits(1);
    expect(video).toHaveBeenCalledTimes(1);
    waits(LONGEST_AWAY_MS);
    expect(video).toHaveBeenCalledTimes(1);
  });

  it('still does after a short time in another app', () => {
    const { goes } = drawer();
    appGoes('background');
    vi.advanceTimersByTime(LONGEST_AWAY_MS);
    appGoes('active');
    goes();
    waits();
    expect(video).toHaveBeenCalledTimes(1);
  });
});

describe('no video comes back', () => {
  afterEach(() => {
    waits(LONGEST_AWAY_MS);
    expect(video).not.toHaveBeenCalled();
  });

  it('when a page opens after the drawer', () => drawer().goes(false));

  it('when the drawer goes without them closing it, as when the phone unfolds', () => drawer().goesByItself());

  it('when the drawer stays after all, and goes another way later', () => {
    const { says, goesByItself } = drawer();
    says(true);
    says(false);
    goesByItself();
  });

  it('when they queued, lit or logged the climb', () => {
    const { goes } = drawer();
    forgetWayBack();
    goes();
  });

  it('when a climb went to a board meanwhile', () => {
    const { goes } = drawer();
    writes.begin();
    goes();
  });

  it('when another climb was opened in the drawer', () => {
    const { opensAnother, goes } = drawer();
    opensAnother();
    goes();
  });

  it('when that happens right after they closed it', () => {
    const { says, opensAnother } = drawer();
    says(true);
    phone.pages = ['home'];
    opensAnother();
  });

  it('when nothing says which page is in front', () => {
    const { goesByItself } = drawer();
    phone.isReady = false;
    goesByItself();
  });

  it('when a page lay over the drawer, also when they came back to it', () => {
    const { goes } = drawer();
    pageOverIt();
    goes();
  });

  it('after minutes in another app', () => {
    const { goes } = drawer();
    appGoes('inactive');
    appGoes('background');
    vi.advanceTimersByTime(LONGEST_AWAY_MS + 1);
    appGoes('active');
    goes();
  });

  it('for another account, before or after the drawer closed', () => {
    for (const isClosed of [false, true]) {
      const { goes } = drawer();
      if (isClosed) {
        goes();
      }
      phone.generation += 1;
      phone.accounts.forEach((listener) => listener());
      if (!isClosed) {
        goes();
      }
      waits();
    }
  });

  it('when they already went somewhere while the drawer was closing', () => {
    drawer().goes();
    phone.pages = ['home', 'climb'];
  });

  it('when they opened a sheet on the page under it while the drawer was closing', () => {
    drawer().goes();
    publishSheetVisibility(true);
  });

  it('when something ended it while the drawer was closing', () => {
    drawer().goes();
    forgetWayBack();
  });

  it('when the phone put the app to sleep while the drawer was closing', () => {
    drawer().goes();
    // The clock goes on and the timer doesn't.
    vi.setSystemTime(Date.now() + 60_000);
    waits();
  });
});

describe('a drawer over the video its climb was opened from', () => {
  /** On the page, a video and the drawer, as after a tap on the climb of that video. */
  function over({ videos = 1, opened = true } = {}) {
    phone.pages = ['home', ...Array.from({ length: videos }, () => 'video'), 'play'];
    const shown = opened ? keepVideoUnder(phone.generation, { videoId: 'video-1', climbUuid: null }) : undefined;
    const wrapper = ({ children }: { children: ReactNode }) => (
      <BluetoothWriteActivityProvider store={writes}>{children}</BluetoothWriteActivityProvider>
    );
    const { result, rerender } = renderHook((props: { token?: string }) => useWayBackToVideo(props.token), {
      initialProps: { token: shown },
      wrapper,
    });
    return { result, opensAnother: () => rerender({ token: undefined }) };
  }

  it('closes on its own while they only look, so the video is there again, and opens nothing', () => {
    const { result } = over();
    expect(result.current.closes()).toBe(1);
    act(() => result.current.onLeaving(true));
    cleanup();
    waits(LONGEST_AWAY_MS);
    expect(video).not.toHaveBeenCalled();
  });

  it.each([
    ['they queued, lit or logged the climb', () => forgetWayBack()],
    ['a climb went to a board', () => writes.begin()],
  ])('takes the video along once %s', (_what, happens) => {
    const { result } = over();
    act(happens);
    expect(result.current.closes()).toBe(2);
  });

  it.each([
    ['a page lay over it and they came back', pageOverIt],
    [
      'they were six minutes in another app',
      () => {
        appGoes('background');
        vi.advanceTimersByTime(6 * 60_000);
        appGoes('active');
      },
    ],
  ])('still closes on its own after %s, because the video never went', (_what, happens) => {
    const { result } = over();
    act(happens);
    expect(result.current.closes()).toBe(1);
    act(() => forgetWayBack());
    expect(result.current.closes()).toBe(2);
  });

  it('still closes on its own once another climb was opened in it, until they do something with that one', () => {
    const { result, opensAnother } = over();
    opensAnother();
    expect(result.current.closes()).toBe(1);
    act(() => void writes.begin());
    expect(result.current.closes()).toBe(2);
  });

  it('takes every video under it on the way to a page, however it was opened', () => {
    expect(over({ videos: 2 }).result.current.leaves()).toBe(3);
    cleanup();
    const { result } = over({ opened: false });
    expect([result.current.leaves(), result.current.closes()]).toEqual([2, 1]);
  });

  it('closes on its own over a page, also once the way back is gone', () => {
    phone.pages = ['home', 'play'];
    const { result } = renderHook(() => useWayBackToVideo(keepWayBack(phone.generation, video)));
    forgetWayBack();
    expect([result.current.closes(), result.current.leaves(), result.current.videosUnder()]).toEqual([1, 1, 0]);
  });

  describe('after they tapped another video in it, which comes in place of the one under it', () => {
    it('closes on its own, also after they put the climb on the board before the tap', () => {
      const { result } = over();
      act(() => forgetWayBack());
      act(() => result.current.keepVideoOnClose());
      expect(result.current.closes()).toBe(1);
      // Only that close: the next one goes by what they do again.
      expect(result.current.closes()).toBe(2);
    });

    it('goes by the way back again when the close didn’t happen', () => {
      const { result } = over();
      act(() => forgetWayBack());
      act(() => result.current.keepVideoOnClose());
      act(() => result.current.onLeaving(false));
      expect(result.current.closes()).toBe(2);
    });

    it('takes the videos along on the way to a page all the same', () => {
      const { result } = over();
      act(() => result.current.keepVideoOnClose());
      expect(result.current.leaves()).toBe(2);
    });
  });

  it('knows the one video under it, and none of two', () => {
    phone.pages = ['home', 'video', 'play'];
    const { result } = renderHook(() => useWayBackToVideo(undefined));
    expect(result.current.videoUnder()).toBe('video');
    phone.pages = ['home', 'video', 'video', 'play'];
    expect(result.current.videoUnder()).toBeNull();
    phone.isReady = false;
    expect(result.current.videoUnder()).toBeNull();
  });
});
