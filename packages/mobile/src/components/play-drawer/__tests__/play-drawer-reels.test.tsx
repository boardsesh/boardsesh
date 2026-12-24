// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { createContext, useContext, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const Hosted = createContext(false);
vi.mock('../../video-compare/CompareReelHost', () => ({
  CompareReelHost: ({ children }: { children: ReactNode }) => <Hosted.Provider value>{children}</Hosted.Provider>,
}));
vi.mock('../PlayCore', () => ({
  PlayCore: function PlayCore() {
    return <p>{useContext(Hosted) ? 'hosted here' : 'hosted elsewhere'}</p>;
  },
}));

import type { PlayDrawerProps } from '../PlayCore';
import { PlayDrawer } from '../PlayDrawer';

const player = (props: Partial<PlayDrawerProps>) => <PlayDrawer {...(props as PlayDrawerProps)} />;
afterEach(cleanup);

// Without a host every reel on the shelf quietly loses its menu.
describe('the sheet for comparing a reel', () => {
  it('sits above the whole player when that is a screen of its own', () => {
    render(player({}));
    expect(screen.getByText('hosted here')).toBeTruthy();
  });

  it('is up in the tabs for a pane, which goes away when the device is turned or folded', () => {
    render(player({ presentation: 'pane' }));
    expect(screen.getByText('hosted elsewhere')).toBeTruthy();
  });
});
