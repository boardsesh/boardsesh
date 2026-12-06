import type { TFunction } from 'i18next';
import { playlistBoardLabel } from '@boardsesh/board-config';
import type { Playlist, PlaylistLibrarySource } from '@boardsesh/graphql/operations/playlists';

/** The library chips, in order: All · Made by you · Saved (#8387). */
export const LIBRARY_SOURCES: readonly PlaylistLibrarySource[] = ['ALL', 'OWNED', 'SAVED'];

/**
 * The `source` route param ("saved", "owned", "all", any case) as a library
 * source. Discover's "4 more saved on other boards ›" links with `saved`; no
 * param, or one this build does not know, opens All.
 */
export function librarySourceFromParam(param: string | string[] | undefined): PlaylistLibrarySource {
  const value = (Array.isArray(param) ? param[0] : param)?.toUpperCase();
  return value === 'SAVED' || value === 'OWNED' || value === 'ALL' ? value : 'ALL';
}

/**
 * A library row's second line. The list spans every board, so every row names
 * its board; a playlist someone else made also names them:
 * "18 climbs · Kilter Original · by Sam".
 */
export function libraryRowMeta(playlist: Playlist, t: TFunction<'playlists'>): string {
  const climbs = t('detail.climbCount', { count: playlist.climbCount ?? 0 });
  const board = playlistBoardLabel(playlist);
  const creatorName = playlist.userRole !== 'owner' ? playlist.creator?.displayName : undefined;
  return creatorName ? t('save.rowMetaBy', { climbs, board, name: creatorName }) : t('save.rowMeta', { climbs, board });
}
