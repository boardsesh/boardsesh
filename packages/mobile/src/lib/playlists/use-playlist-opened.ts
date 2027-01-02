import { useEffect, useRef } from 'react';
import type { Playlist } from '@boardsesh/graphql/operations/playlists';
import { forgetLastPlaylist, lastPlaylist, rememberLastPlaylist } from './last-playlist-memory';
import type { PlaylistCoverGradeProps } from './playlist-cover-grade';
import { recordPlaylistOpen } from './recents-store';

type OpenedPlaylist = {
  uuid: string;
  /** Undefined while it loads, null when the server has none. */
  playlist: Playlist | null | undefined;
  /** Who opened it; none signed out. */
  account: string | null | undefined;
  /** Memoized: a new object is taken for a change. */
  cover: PlaylistCoverGradeProps;
};

/**
 * What a playlist's screen leaves behind: the open itself, for the library's "recently opened" fallback, and the
 * playlist, for its tile on Home. Once per open, whatever is pinned or edited after. The tile's copy follows a new
 * name, colour or grade, as long as no other playlist was opened since. Smart lists are another screen and are not
 * recorded: Home has tiles and cards of their own for them.
 */
export function usePlaylistOpened({ uuid, playlist, account, cover }: OpenedPlaylist): void {
  const recordedUuidRef = useRef<string | null>(null);
  useEffect(() => {
    if (!playlist || recordedUuidRef.current === playlist.uuid) {
      return;
    }
    recordedUuidRef.current = playlist.uuid;
    void recordPlaylistOpen({
      uuid: playlist.uuid,
      boardType: playlist.boardType,
      layoutId: playlist.layoutId ?? null,
    });
  }, [playlist]);

  const rememberedRef = useRef<string | null>(null);
  useEffect(() => {
    if (playlist === null) {
      forgetLastPlaylist(uuid);
    }
    if (!playlist || !account) {
      return;
    }
    const open = `${account}:${playlist.uuid}`;
    // Another was opened on top of this one, or this one was deleted.
    if (rememberedRef.current === open && lastPlaylist(account)?.uuid !== playlist.uuid) {
      return;
    }
    rememberedRef.current = open;
    const { name, color, icon } = playlist;
    rememberLastPlaylist(account, { uuid: playlist.uuid, name, color, icon, cover });
  }, [uuid, playlist, account, cover]);
}
