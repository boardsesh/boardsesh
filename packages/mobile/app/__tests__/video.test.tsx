// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  done: [] as unknown[][],
  /** The pages by their keys, the one in front last. */
  stack: ['tabs', 'video'],
  isFocused: true,
}));
vi.mock('react-native', () => ({
  StyleSheet: { create: (styles: unknown) => styles },
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('react-native-edge-to-edge', () => ({
  SystemBars: ({ style }: { style: string }) => createElement('i', { 'data-testid': `bars ${style}` }),
}));
vi.mock('expo-router', () => ({
  useLocalSearchParams: () => ({ id: 'video-1' }),
  useRouter: () => ({
    canGoBack: () => true,
    back: () => phone.done.push(['back']),
    dismiss: (count: number) => phone.done.push(['dismiss', count]),
    replace: (to: string) => phone.done.push(['replace', to]),
  }),
  useNavigation: () => ({
    getState: () => ({ index: phone.stack.length - 1, routes: phone.stack.map((key) => ({ key })) }),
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
vi.mock('../../src/components/video-player/VideoScreen', () => ({
  VideoScreen: ({ onClose }: { onClose: () => void }) => createElement('button', { onClick: onClose }, 'Signed out'),
}));

import VideoRoute from '../video';

const closes = () => {
  render(createElement(VideoRoute));
  fireEvent.click(screen.getByRole('button', { name: 'Signed out' }));
  return phone.done;
};

beforeEach(() => {
  Object.assign(phone, { done: [], stack: ['tabs', 'video'], isFocused: true });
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
