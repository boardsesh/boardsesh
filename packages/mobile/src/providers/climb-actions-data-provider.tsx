import type { ReactNode } from 'react';
import { useClimbLaterLoader } from '../hooks/use-climb-later-loader';
import { useMobileClimbActionsData } from '../lib/graphql/hooks';
import { FavoritesProvider } from './favorites-provider';
import { PlaylistsProvider } from './playlists-provider';

// Fills the Climb later store, which needs no provider: buttons subscribe to it.
// Beside the wrapper's tree, so reading the list again after a tick renders nothing.
function ClimbLaterLoader() {
  useClimbLaterLoader();
  return null;
}

// Wires real React Query data into FavoritesProvider and PlaylistsProvider.
// Has to live below AuthProvider (uses auth state) and QueryProvider (uses
// useQuery), and above the two providers it feeds.
export function ClimbActionsDataWrapper({ children }: { children: ReactNode }) {
  const { favoritesProviderProps, playlistsProviderProps } = useMobileClimbActionsData();
  return (
    <FavoritesProvider {...favoritesProviderProps}>
      <ClimbLaterLoader />
      <PlaylistsProvider {...playlistsProviderProps}>{children}</PlaylistsProvider>
    </FavoritesProvider>
  );
}
