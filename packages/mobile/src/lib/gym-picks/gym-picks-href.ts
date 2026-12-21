import type { Href } from 'expo-router';

/**
 * The staff picks editor (`app/gyms/picks.tsx`, epic #8915 slice 3): Edit opens
 * it on the gym's picks, the + card opens it straight on the add sheet. The one
 * place that names the route, typed as a plain `Href` so it compiles before the
 * route file exists; once it does, typed routes check the pathname again here.
 */
export function gymPicksEditorHref(gymUuid: string, options: { add?: boolean } = {}): Href {
  return {
    pathname: '/gyms/picks',
    params: options.add ? { gymUuid, add: '1' } : { gymUuid },
  } as unknown as Href;
}

/** The list a pick opens: the playlist screen, which lives in the Discover tab. */
export function gymPickPlaylistHref(playlistUuid: string) {
  return { pathname: '/(tabs)/discover/[playlist_uuid]', params: { playlist_uuid: playlistUuid } } as const;
}
