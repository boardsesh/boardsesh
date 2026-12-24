// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import { createContext, useContext, type ReactNode } from 'react';
import { expect, it, vi } from 'vitest';

const Hosted = createContext<boolean | null>(null);
vi.mock('../../video-compare/CompareReelHost', () => ({
  CompareReelHost: ({ isPane, children }: { isPane: boolean; children: ReactNode }) => (
    <Hosted.Provider value={isPane}>{children}</Hosted.Provider>
  ),
}));
vi.mock('../PlayCore', () => ({
  PlayCore: function PlayCore() {
    const isPane = useContext(Hosted);
    return <p>{isPane === null ? 'not hosted' : `hosted, pane: ${isPane}`}</p>;
  },
}));

import type { PlayDrawerProps } from '../PlayCore';
import { PlayDrawer } from '../PlayDrawer';

// Without the host every reel on the shelf quietly loses its menu.
it('holds the sheet for comparing a reel above the whole player', () => {
  const { rerender } = render(<PlayDrawer {...({} as PlayDrawerProps)} />);
  expect(screen.getByText('hosted, pane: false')).toBeTruthy();
  rerender(<PlayDrawer {...({ presentation: 'pane' } as PlayDrawerProps)} />);
  expect(screen.getByText('hosted, pane: true')).toBeTruthy();
});
