// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { DismissAndWaitResult } from '../../src/providers/sheet-presentation-provider';

// The drawer tells a video that opens from it how to leave (`registerPlayerRoute`), so a video from its Beta never
// opens over it. Everything else about `/play` is in play.test.tsx.

const done = vi.hoisted(() => [] as string[]);
const wayBack = vi.hoisted(() => ({
  videos: 1,
  onLeaving: () => {},
  closes: () => 1,
  leaves: () => 1 + wayBack.videos,
  videosUnder: () => wayBack.videos,
  videoUnder: () => 'video',
  keepVideoOnClose: () => void done.push('keep the video on close'),
}));
const route = vi.hoisted(() => ({
  close: () => void done.push('close'),
  /** How many routes the dismiss before a page takes, as `/play` gave them. */
  dismisses: null as (() => number) | null,
}));

vi.mock('react-native', () => ({
  StyleSheet: { create: <Styles,>(styles: Styles) => styles, absoluteFill: {} },
  Platform: { OS: 'ios', isPad: false },
  useWindowDimensions: () => ({ width: 400, height: 900 }),
}));
vi.mock('react-native-reanimated', () => ({
  default: { View: ({ children }: { children?: ReactNode }) => createElement('div', null, children) },
}));
vi.mock('../../src/components/launch-update/hold-until-launch-ready', () => ({
  holdUntilLaunchReady: <Screen,>(Screen: Screen) => Screen,
}));
vi.mock('../../src/components/play-drawer/use-way-back-to-video', () => ({ useWayBackToVideo: () => wayBack }));
vi.mock('../../src/components/play-drawer/use-play-swipe-dismiss', () => ({
  usePlaySwipeDismiss: () => ({
    swipeDismiss: {},
    animatedStyle: {},
    onLayout: () => {},
    close: route.close,
    canConsumeTarget: () => true,
    dismissAndWait: (wait: () => Promise<DismissAndWaitResult>) => wait(),
  }),
}));
vi.mock('../../src/components/create-climb/use-player-dismiss-and-wait', () => ({
  usePlayerDismissAndWait: (routes?: () => number) => {
    route.dismisses = routes ?? null;
    return async () => {
      done.push(`dismiss ${routes?.() ?? 1}`);
      return { status: 'dismissed' };
    };
  },
}));
vi.mock('../../src/providers/drawer-host-provider', () => ({
  usePlayDrawerRoute: () => ({
    activeBoardConfig: null,
    onPlayDrawerClosed: () => {},
    onPlayDrawerTargetConsumed: () => {},
    playTarget: null,
  }),
  useDrawerHost: () => ({ boardConfig: null }),
}));
vi.mock('../../src/providers/queue-provider', () => ({
  useQueueActions: () => ({}),
  useQueueSessionControls: () => ({}),
}));
vi.mock('../../src/hooks/use-play-drawer-surface', () => ({
  usePlayDrawerSurface: () => ({ backgroundProps: {}, fieldColor: undefined }),
}));
vi.mock('../../src/components/play-drawer/use-queue-sheet-handlers', () => ({ useQueueSheetHandlers: () => ({}) }));
vi.mock('../../src/components/tick/use-log-ascent-sheet-host', () => ({
  useLogAscentSheetHost: () => ({ openLogAscent: () => {}, sheet: null }),
}));
vi.mock('../../src/components/play-drawer/route-player-handoff', () => ({ useReportRoutePlayerBusy: () => {} }));
vi.mock('../../src/providers/ble-picker-host', () => ({ useBlePickerHost: () => ({ pickerState: null }) }));
vi.mock('../../src/providers/sheet-presentation-provider', () => ({ dismissManagedSheetAndWait: async () => ({}) }));
vi.mock('../../src/lib/error-reporting', () => ({ reportHandledError: () => void done.push('an error') }));
const { nothing } = vi.hoisted(() => ({ nothing: () => null }));
vi.mock('../../src/components/highlight-share/HighlightShareHost', () => ({ HighlightShareHost: nothing }));
vi.mock('../../src/components/ScreenBackground', () => ({ ScreenBackground: nothing }));
vi.mock('../../src/components/play-drawer', () => ({ PlayDrawer: nothing }));
vi.mock('../../src/components/play-drawer/QueueSheet', () => ({ QueueSheet: nothing }));
vi.mock('../../src/components/play-drawer/PlayerSidePanel', () => ({ PlayerSidePanel: nothing }));
vi.mock('../../src/components/ble/DevicePickerSheetHost', () => ({ DevicePickerSheetHost: nothing }));
vi.mock('../../src/components/comp-climber/CompSheetHost', () => ({ CompSheetHost: nothing }));

import { drawerOverVideo } from '../../src/lib/climb-videos/drawer-over-video';
import PlayScreen from '../play';

beforeEach(() => {
  done.length = 0;
  wayBack.videos = 1;
  route.dismisses = null;
});
afterEach(cleanup);

it('is the drawer a video opens from while it lies on a video, and closes the way ✕ does', () => {
  render(createElement(PlayScreen));
  const drawer = drawerOverVideo();
  expect(drawer?.videosUnder()).toBe(1);
  drawer?.close();
  expect(done).toEqual(['close']);
  // On a page instead of a video it has nothing to say.
  wayBack.videos = 0;
  expect(drawerOverVideo()).toBeNull();
});

it('closes only itself for a video that came in place of the one under it, and knows which route that is', () => {
  render(createElement(PlayScreen));
  const drawer = drawerOverVideo();
  drawer?.closeOverVideo();
  expect([done, drawer?.videoUnder()]).toEqual([['keep the video on close', 'close'], 'video']);
});

it('leaves the way its exits to a page do: itself and the videos under it go, and only then the video opens', async () => {
  render(createElement(PlayScreen));
  await act(async () => drawerOverVideo()?.leave(() => void done.push('open the video')));
  expect(done).toEqual(['dismiss 2', 'open the video']);
  expect(route.dismisses).toBe(wayBack.leaves);
});

it('is gone with the route', () => {
  const { unmount } = render(createElement(PlayScreen));
  unmount();
  expect(drawerOverVideo()).toBeNull();
});
