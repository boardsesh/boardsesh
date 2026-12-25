// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import { act, render } from '@testing-library/react';

const { wrapperRenders, reread } = vi.hoisted(() => ({
  wrapperRenders: vi.fn(),
  reread: { current: () => {} },
}));
vi.mock('../../lib/graphql/hooks', () => ({
  useMobileClimbActionsData: () => {
    wrapperRenders();
    return { favoritesProviderProps: {}, playlistsProviderProps: {} };
  },
}));
vi.mock('../favorites-provider', () => ({ FavoritesProvider: ({ children }: { children: ReactNode }) => children }));
vi.mock('../playlists-provider', () => ({ PlaylistsProvider: ({ children }: { children: ReactNode }) => children }));
vi.mock('../../hooks/use-climb-later-loader', async () => {
  const { useState } = await import('react');
  return {
    useClimbLaterLoader: () => {
      const [, setReads] = useState(0);
      reread.current = () => setReads((reads) => reads + 1);
    },
  };
});

import { ClimbActionsDataWrapper } from '../climb-actions-data-provider';

it('renders nothing of the app when the Climb later list is read again', () => {
  render(<ClimbActionsDataWrapper>{null}</ClimbActionsDataWrapper>);
  wrapperRenders.mockClear();
  act(() => reread.current());
  expect(wrapperRenders).not.toHaveBeenCalled();
});
