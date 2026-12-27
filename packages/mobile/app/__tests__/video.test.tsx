// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  done: [] as unknown[][],
  /** The pages by their keys, the one in front last. */
  stack: ['tabs', 'video'],
  isFocused: true,
  /** The route's own address. */
  id: 'video-1',
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('react-native-edge-to-edge', () => ({
  SystemBars: ({ style }: { style: string }) => createElement('i', { 'data-testid': `bars ${style}` }),
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: phone.id }),
  useRouter: () => ({
    canGoBack: () => true,
    back: () => phone.done.push(['back']),
    dismiss: (count: number) => phone.done.push(['dismiss', count]),
    replace: (to: string) => phone.done.push(['replace', to]),
  }),
  useNavigation: () => ({
    getState: () => ({ index: phone.stack.length - 1, routes: phone.stack.map((key) => ({ key })) }),
    setParams: (params: { id: string }) => phone.done.push(['set', params.id]),
  }),
  useRoute: () => ({ key: 'video' }),
  useIsFocused: () => phone.isFocused,
}));
vi.mock('../../src/components/launch-update/hold-until-launch-ready', () => ({
  holdUntilLaunchReady: <Screen,>(Screen: Screen) => Screen,
}));
vi.mock('../../src/components/story-player/story-palette', () => ({ storyColors: { ground: '#000' } }));
vi.mock('../../src/components/video-post/use-page-top', async () => ({
  WholeScreenContext: (await import('react')).createContext(false),
}));
vi.mock('../../src/providers/theme-provider', () => ({
  AlwaysDark: ({ children }: { children: ReactNode }) => children,
}));
// What the player does when the account that opened it signs out.
vi.mock('../../src/components/video-player/VideoScreen', async () => {
  const { useState } = await import('react');
  return {
    VideoScreen: ({ id, onClose }: { id: string; onClose: () => void }) => {
      // The video it was opened on, as the real screen keeps it.
      const [opened] = useState(id);
      return createElement('button', { onClick: onClose, 'data-opened': opened }, 'Signed out');
    },
  };
});

import { videoRouteUnder } from '../../src/lib/climb-videos/drawer-over-video';
import VideoRoute from '../video';

const closes = () => {
  render(createElement(VideoRoute));
  fireEvent.click(screen.getByRole('button', { name: 'Signed out' }));
  return phone.done;
};

beforeEach(() => {
  Object.assign(phone, { done: [], stack: ['tabs', 'video'], isFocused: true, id: 'video-1' });
});
afterEach(cleanup);

describe('the video closing itself', () => {
  it('goes back when it is in front', () => {
    expect(closes()).toEqual([['back']]);
  });

  it('closes nothing once it is on its way out, as when a delete finishes after Android’s Back', () => {
    phone.stack = ['tabs'];
    expect(closes()).toEqual([]);
  });

  it('takes the drawer of its climb along, which lies over it, and leaves the page under it', () => {
    phone.stack = ['tabs', 'video', 'play'];
    phone.isFocused = false;
    expect(closes()).toEqual([['dismiss', 2]]);
  });
});

describe('the bars', () => {
  it('are light over the video, and the app’s own while the drawer of its climb covers it', () => {
    const { rerender } = render(createElement(VideoRoute));
    expect(screen.queryByTestId('bars light')).not.toBeNull();
    phone.isFocused = false;
    rerender(createElement(VideoRoute));
    expect(screen.queryByTestId('bars light')).toBeNull();
  });
});

describe('another video from the drawer over it', () => {
  const nothing = () => {};
  /** How the drawer reaches the video under it. */
  const drawer = (videoUnder: string) =>
    videoRouteUnder({
      videosUnder: () => 1,
      videoUnder: () => videoUnder,
      close: nothing,
      closeOverVideo: nothing,
      leave: nothing,
    });

  it('comes in place of its own, under the id it is told, on this route', () => {
    const { rerender } = render(createElement(VideoRoute));
    drawer('video')?.('video-3~1');
    expect(phone.done).toEqual([['set', 'video-3~1']]);
    phone.id = 'video-3~1';
    rerender(createElement(VideoRoute));
    // A screen of its own, as after a close and an open.
    expect(screen.getByRole('button').dataset.opened).toBe('video-3~1');
  });

  it('is no route once it is gone', () => {
    const { unmount } = render(createElement(VideoRoute));
    unmount();
    expect(drawer('video')).toBeNull();
  });
});
