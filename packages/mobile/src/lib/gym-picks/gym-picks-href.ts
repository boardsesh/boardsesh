/** The list a pick opens: the playlist screen, which lives in the Discover tab. */
export function gymPickPlaylistHref(playlistUuid: string) {
  return { pathname: '/(tabs)/discover/[playlist_uuid]', params: { playlist_uuid: playlistUuid } } as const;
}
