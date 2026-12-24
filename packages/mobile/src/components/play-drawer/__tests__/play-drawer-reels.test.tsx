// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createContext, useContext, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const Hosted = createContext(false);
const PostHosted = createContext(false);
vi.mock('../../video-compare/CompareReelHost', () => ({
  CompareReelHost: ({ children }: { children: ReactNode }) => <Hosted.Provider value>{children}</Hosted.Provider>,
}));
vi.mock('../../video-post/VideoPostHost', () => ({
  VideoPostHost: ({ children }: { children: ReactNode }) => <PostHosted.Provider value>{children}</PostHosted.Provider>,
}));
vi.mock('../PlayCore', () => ({
  PlayCore: function PlayCore() {
    const hosted = [useContext(Hosted) && 'reels', useContext(PostHosted) && 'posting'].filter(Boolean);
    return <p>{hosted.length > 0 ? `${hosted.join(' and ')} hosted here` : 'hosted elsewhere'}</p>;
  },
}));

import type { PlayDrawerProps } from '../PlayCore';
import { PlayDrawer } from '../PlayDrawer';

const player = (props: Partial<PlayDrawerProps>) => <PlayDrawer {...(props as PlayDrawerProps)} />;
afterEach(cleanup);

// Without a host every reel on the shelf quietly loses its menu, and + goes back to the sheet for links.
describe('comparing a reel and posting a video', () => {
  it('sit above the whole player when that is a screen of its own', () => {
    render(player({}));
    expect(screen.getByText('reels and posting hosted here')).toBeTruthy();
  });

  it('are up in the tabs for a pane, which goes away when the device is turned or folded', () => {
    render(player({ presentation: 'pane' }));
    expect(screen.getByText('hosted elsewhere')).toBeTruthy();
  });
});
