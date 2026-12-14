import type { ReactNode } from 'react';
import { useMobileClimbActionsData } from '../lib/graphql/hooks';
import { FavoritesProvider } from './favorites-provider';
import { PlaylistsProvider } from './playlists-provider';

// Wires real React Query data into FavoritesProvider and PlaylistsProvider.
// Has to live below AuthProvider (uses auth state) and QueryProvider (uses
// useQuery), and above the two providers it feeds.
export function ClimbActionsDataWrapper({ children }: { children: ReactNode }) {
  const { favoritesProviderProps, playlistsProviderProps } = useMobileClimbActionsData();
  return (
    <FavoritesProvider {...favoritesProviderProps}>
      <PlaylistsProvider {...playlistsProviderProps}>{children}</PlaylistsProvider>
    </FavoritesProvider>
  );
}
