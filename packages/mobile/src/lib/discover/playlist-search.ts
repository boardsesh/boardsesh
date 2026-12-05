// Discover's playlist search (#8387): one search over every board's public
// playlists and the climbers who make them. The scope capsule narrows it to the
// climber's layout or board type; at any width the server ranks their own
// layout first, then the rest of their board type, then every other board.
//
// Pure helpers plus the per-device recent searches, so the screen stays a view.

import { useMemo } from 'react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import type { DiscoverablePlaylist, PlaylistCreator } from '@boardsesh/graphql/operations/playlists';
import type { PlaylistSearchInput } from '@boardsesh/playlists-react';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { getSetting, setSetting, useSetting } from '../../settings';
import { SEARCH_QUERY_MIN_LENGTH } from '../../hooks/use-debounced-search-query';
import { track } from '../analytics';
import {
  discoverBrandLabel,
  type DiscoverScope,
  type DiscoverScopeBoard,
  type DiscoverScopeWidth,
} from './discover-scope';

/** Rows per page of playlists. */
export const PLAYLIST_SEARCH_PAGE_SIZE = 20;
/** How many recent searches the screen keeps. The oldest drops off first. */
export const MAX_RECENT_PLAYLIST_SEARCHES = 6;
/** Longer text is cut before it is stored or sent (the server takes 200). */
export const PLAYLIST_SEARCH_MAX_LENGTH = 100;

/**
 * The server input for a query at one width. "All boards" and "All {brand}"
 * still rank the climber's own layout first; their layout filters to it.
 */
export function playlistSearchInput(
  query: string,
  scope: DiscoverScope,
  board: DiscoverScopeBoard | null | undefined,
): PlaylistSearchInput {
  const trimmed = query.trim();
  if (scope.width === 'layout' && scope.boardType && scope.layoutId !== undefined) {
    return { query: trimmed, boardType: scope.boardType, layoutId: scope.layoutId };
  }
  const prefer = board ? { preferBoardType: board.boardType, preferLayoutId: board.layoutId } : {};
  if (scope.width === 'brand' && scope.boardType) {
    return { query: trimmed, boardType: scope.boardType, ...prefer };
  }
  return { query: trimmed, ...prefer };
}

/** The next width out from `width` the board offers, or null at the widest. */
export function widerScopeWidth(
  width: DiscoverScopeWidth,
  widths: readonly DiscoverScopeWidth[],
): DiscoverScopeWidth | null {
  const index = widths.indexOf(width);
  return index >= 0 && index < widths.length - 1 ? widths[index + 1] : null;
}

/** The playlist fields a result row's board line reads. */
export type SearchResultBoard = Pick<DiscoverablePlaylist, 'boardType' | 'layoutId' | 'primaryLayoutId'>;

/**
 * The board a search result is for: "Kilter Original", "Tension 2 Mirror",
 * "MoonBoard 2024". Every row names one, since search crosses boards. A spray
 * wall is "Spray wall", never its name; a playlist spread over several layouts
 * names its brand.
 */
export function searchResultBoardLabel(playlist: SearchResultBoard): string {
  if (playlist.boardType === 'spray') return formatBoardDisplayName('spray');
  const layoutId = playlist.primaryLayoutId ?? playlist.layoutId ?? null;
  if (layoutId === null) return discoverBrandLabel(playlist.boardType);
  return getLayoutDisplayName(playlist.boardType, layoutId);
}

/** Whether a result is for the climber's own layout, the rows the server ranks first. */
export function isOnClimbersLayout(playlist: SearchResultBoard, board: DiscoverScopeBoard | null | undefined): boolean {
  if (!board || playlist.boardType !== board.boardType) return false;
  return (playlist.primaryLayoutId ?? playlist.layoutId ?? null) === board.layoutId;
}

export type PlaylistSearchSection = 'playlists' | 'climbers' | 'morePlaylists';

/** One row of the search list. Headers and the empty line are rows, so one FlashList holds it all. */
export type PlaylistSearchRow =
  | { kind: 'header'; key: string; section: PlaylistSearchSection }
  | { kind: 'playlist'; key: string; playlist: DiscoverablePlaylist; boardLabel: string; index: number }
  | { kind: 'noPlaylists'; key: string }
  | { kind: 'creator'; key: string; creator: PlaylistCreator }
  | { kind: 'recentHeader'; key: string }
  | { kind: 'recent'; key: string; query: string };

/** Before typing: the recent searches under their own header, or nothing. */
export function buildRecentSearchRows(recents: readonly string[]): PlaylistSearchRow[] {
  if (recents.length === 0) return [];
  return [
    { kind: 'recentHeader', key: 'recentHeader' },
    ...recents.map((query): PlaylistSearchRow => ({ kind: 'recent', key: `recent:${query}`, query })),
  ];
}

/**
 * The results list: Playlists, then Climbers. Climbers only come with the first
 * page, so they sit after it and later pages continue under "More playlists".
 * Without climbers the playlists run on in one section. Empty when there is
 * nothing at all, so the screen shows its own empty state.
 */
export function buildPlaylistSearchRows(
  playlists: readonly DiscoverablePlaylist[],
  creators: readonly PlaylistCreator[],
  firstPageSize: number = PLAYLIST_SEARCH_PAGE_SIZE,
): PlaylistSearchRow[] {
  if (playlists.length === 0 && creators.length === 0) return [];
  const playlistRow = (playlist: DiscoverablePlaylist, index: number): PlaylistSearchRow => ({
    kind: 'playlist',
    key: `playlist:${playlist.uuid}`,
    playlist,
    boardLabel: searchResultBoardLabel(playlist),
    index,
  });
  const rows: PlaylistSearchRow[] = [{ kind: 'header', key: 'header:playlists', section: 'playlists' }];
  if (playlists.length === 0) rows.push({ kind: 'noPlaylists', key: 'noPlaylists' });
  if (creators.length === 0) {
    playlists.forEach((playlist, index) => rows.push(playlistRow(playlist, index)));
    return rows;
  }
  playlists.slice(0, firstPageSize).forEach((playlist, index) => rows.push(playlistRow(playlist, index)));
  rows.push({ kind: 'header', key: 'header:climbers', section: 'climbers' });
  for (const creator of creators) rows.push({ kind: 'creator', key: `creator:${creator.userId}`, creator });
  if (playlists.length > firstPageSize) {
    rows.push({ kind: 'header', key: 'header:morePlaylists', section: 'morePlaylists' });
    playlists
      .slice(firstPageSize)
      .forEach((playlist, offset) => rows.push(playlistRow(playlist, firstPageSize + offset)));
  }
  return rows;
}

// --- Recent searches -------------------------------------------------------

const EMPTY_RECENTS: readonly string[] = [];

/** Keeps the strings, newest first, up to the cap. Anything malformed reads as none. */
function normaliseRecents(stored: unknown): readonly string[] {
  if (!Array.isArray(stored)) return EMPTY_RECENTS;
  const recents = stored
    .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
    .slice(0, MAX_RECENT_PLAYLIST_SEARCHES);
  return recents.length > 0 ? recents : EMPTY_RECENTS;
}

/** The stored searches, newest first. */
export function readRecentPlaylistSearches(): readonly string[] {
  return normaliseRecents(getSetting('playlistSearchRecentsV1'));
}

/**
 * Puts `query` first, dropping an earlier copy in any letter case and the
 * oldest past the cap. Text too short to search is not kept.
 */
export function rememberPlaylistSearch(query: string): void {
  const trimmed = query.trim().slice(0, PLAYLIST_SEARCH_MAX_LENGTH);
  if (trimmed.length < SEARCH_QUERY_MIN_LENGTH) return;
  const folded = trimmed.toLocaleLowerCase();
  const others = readRecentPlaylistSearches().filter((entry) => entry.toLocaleLowerCase() !== folded);
  setSetting('playlistSearchRecentsV1', [trimmed, ...others].slice(0, MAX_RECENT_PLAYLIST_SEARCHES));
}

/** Forgets every recent search. */
export function clearRecentPlaylistSearches(): void {
  setSetting('playlistSearchRecentsV1', null);
}

/** The recent searches, live. */
export function useRecentPlaylistSearches(): readonly string[] {
  // `useSetting` hands back the same stored array until the next write.
  const [stored] = useSetting('playlistSearchRecentsV1');
  return useMemo(() => normaliseRecents(stored), [stored]);
}

// --- Analytics -------------------------------------------------------------

export type PlaylistSearchSubmission = {
  query: string;
  width: DiscoverScopeWidth;
  /** Playlists the server found for the query at this width. */
  resultCount: number;
  /** Climbers in the Climbers section. */
  creatorCount: number;
};

/**
 * Reports `Playlist Search Submitted`. Only the query's length leaves the
 * phone: a search can be someone's name.
 */
export function trackPlaylistSearchSubmitted({ query, width, resultCount, creatorCount }: PlaylistSearchSubmission) {
  track(SHARED_EVENTS.PlaylistSearchSubmitted, {
    queryLength: query.trim().length,
    scope: width,
    resultCount,
    creatorCount,
  });
}
