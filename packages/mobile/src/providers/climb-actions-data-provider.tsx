import type { ReactNode } from 'react';
import { useClimbLaterLoader } from '../hooks/use-climb-later-loader';
import { useMobileClimbActionsData } from '../lib/graphql/hooks';
import { PlaylistsProvider } from './playlists-provider';

// Fills the Climb later store, which needs no provider: buttons subscribe to it.
// Beside the wrapper's tree, so reading the list again after a tick renders nothing.
function ClimbLaterLoader() {
  useClimbLaterLoader();
  return null;
}

// Wires real React Query data into PlaylistsProvider. Has to live below
// AuthProvider (uses auth state) and QueryProvider (uses useQuery), and above
// the provider it feeds.
export function ClimbActionsDataWrapper({ children }: { children: ReactNode }) {
  const { playlistsProviderProps } = useMobileClimbActionsData();
  return (
    <>
      <ClimbLaterLoader />
      <PlaylistsProvider {...playlistsProviderProps}>{children}</PlaylistsProvider>
    </>
  );
}
