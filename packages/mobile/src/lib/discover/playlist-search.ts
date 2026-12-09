// Discover's playlist search (#8387, design "Search A"). One field over every
// board's public playlists, the climbers who make them, and Boardsesh's own
// lists. Before typing it browses (tiles, see `playlist-browse.ts`); with the
// field focused it shows what the climber searched and opened lately; with
// results it leads with one top result, then sections: the climber's own
// layout, climbers, other boards, and every Boardsesh list folded into one row.
//
// Pure helpers plus the per-device recents, so the screen stays a view.

import { useMemo } from 'react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import {
  formatBoardDisplayName,
  getBoardLayouts,
  getBoardSetsForLayoutAndSize,
  getDefaultBoardSizeForLayout,
} from '@boardsesh/board-config';
import { boardTypeLabel } from '@boardsesh/board-constants';
import type { DiscoverablePlaylist, PlaylistCreator } from '@boardsesh/graphql/operations/playlists';
import type { PlaylistSearchInput } from '@boardsesh/playlists-react';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import type { BoardName } from '@boardsesh/shared-schema';
import { getSetting, setSetting, useSetting } from '../../settings';
import type { StoredPlaylistSearchRecent } from '../../settings/types';
import { SEARCH_QUERY_MIN_LENGTH } from '../../hooks/use-debounced-search-query';
import { track } from '../analytics';
import { discoverBrandLabel, discoverLayoutLabel, type DiscoverScopeBoard } from './discover-scope';
import { isGeneratedMixKind, type BrowseBoard, type BrowseTile, type GeneratedMixKind } from './playlist-browse';

/** Rows per page of playlists, and of Boardsesh mixes. */
export const PLAYLIST_SEARCH_PAGE_SIZE = 20;
/** How many recents the screen keeps. The oldest drops off first. */
export const MAX_RECENT_PLAYLIST_SEARCHES = 5;
/** Longer text is cut before it is stored or sent (the server takes 200). */
export const PLAYLIST_SEARCH_MAX_LENGTH = 100;
/** The Climbers strip under "All" shows this many circles; the Climbers chip lists them all. */
export const SEARCH_CLIMBER_CIRCLES = 6;
/** A board name matches from this many letters: "moo" finds MoonBoard, "mo" finds nothing. */
export const BOARD_MATCH_MIN_LENGTH = 3;

// --- Server input ----------------------------------------------------------

/** Climber-made playlists, or Boardsesh's own lists. */
export type PlaylistSearchKind = 'playlists' | 'mixes';

/**
 * The server input for one query. Search always covers every board; the
 * climber's layout ranks first, then the rest of their board type.
 */
export function playlistSearchInput(
  query: string,
  board: DiscoverScopeBoard | null | undefined,
  kind: PlaylistSearchKind,
): PlaylistSearchInput {
  const prefer = board ? { preferBoardType: board.boardType, preferLayoutId: board.layoutId } : {};
  return { query: query.trim(), ...prefer, generatedRecommendation: kind === 'mixes' };
}

// --- Boards ----------------------------------------------------------------

/** The playlist fields a result row's board line reads. */
export type SearchResultBoard = Pick<DiscoverablePlaylist, 'boardType' | 'layoutId' | 'primaryLayoutId'>;

/**
 * The board a search result is for: "Kilter Original", "Tension 2 Mirror",
 * "MoonBoard 2024". A spray wall is "Spray wall", never its name; a playlist
 * spread over several layouts names its brand.
 */
export function searchResultBoardLabel(playlist: SearchResultBoard): string {
  if (playlist.boardType === 'spray') {
    return formatBoardDisplayName('spray');
  }
  const layoutId = playlist.primaryLayoutId ?? playlist.layoutId ?? null;
  if (layoutId === null) {
    return discoverBrandLabel(playlist.boardType);
  }
  return getLayoutDisplayName(playlist.boardType, layoutId);
}

/** Whether a result is for the climber's own layout. */
export function isOnClimbersLayout(playlist: SearchResultBoard, board: DiscoverScopeBoard | null | undefined): boolean {
  if (!board || playlist.boardType !== board.boardType) {
    return false;
  }
  return (playlist.primaryLayoutId ?? playlist.layoutId ?? null) === board.layoutId;
}

/** A query that names a board brand: "moon" is the MoonBoard. */
export type BoardBrandMatch = {
  boardType: BoardName;
  /** "MoonBoard". Brand names are not translated. */
  label: string;
  layoutCount: number;
  /** A bare drawing of one of its layouts, or null when none can be drawn. */
  preview: BrowseBoard | null;
};

function foldForMatch(text: string): string {
  return text.toLocaleLowerCase().replace(/\s+/g, '');
}

/** One layout of the brand to draw: the climber's own when they are on it, else the first that has sets. */
function brandPreviewBoard(boardType: BoardName, activeBoard: BrowseBoard | null | undefined): BrowseBoard | null {
  if (activeBoard && activeBoard.boardType === boardType) {
    return activeBoard;
  }
  for (const layout of getBoardLayouts(boardType)) {
    const sizeId = getDefaultBoardSizeForLayout(boardType, layout.id);
    if (sizeId === null) {
      continue;
    }
    const sets = getBoardSetsForLayoutAndSize(boardType, layout.id, sizeId);
    if (sets.length === 0) {
      continue;
    }
    return { boardType, layoutId: layout.id, sizeId, setIds: sets.map((set) => set.id).join(',') };
  }
  return null;
}

/**
 * The board brand a query names, matched on the phone against the catalogue:
 * the query is the start of the brand's name, spaces ignored ("moon", "so ill").
 * Only boards this build offers count, and never a spray wall (not a brand).
 */
export function matchBoardBrand(
  query: string,
  boardTypes: readonly BoardName[],
  activeBoard: BrowseBoard | null | undefined,
): BoardBrandMatch | null {
  const folded = foldForMatch(query);
  if (folded.length < BOARD_MATCH_MIN_LENGTH) {
    return null;
  }
  for (const boardType of boardTypes) {
    if (boardType === 'spray') {
      continue;
    }
    const label = boardTypeLabel(boardType);
    if (!foldForMatch(label).startsWith(folded)) {
      continue;
    }
    const layoutCount = getBoardLayouts(boardType).length;
    if (layoutCount === 0) {
      continue;
    }
    return { boardType, label, layoutCount, preview: brandPreviewBoard(boardType, activeBoard) };
  }
  return null;
}

// --- Boardsesh mixes -------------------------------------------------------

/** The fields a Boardsesh list's row reads. `generatedKind` is parsed from the list's stored key. */
export type SearchMix = Pick<DiscoverablePlaylist, 'name'> & { generatedKind?: string | null };

/** Which kind of Boardsesh list it is, from the server; null for a key it could not read. */
export function searchMixKind(playlist: SearchMix): GeneratedMixKind | null {
  return isGeneratedMixKind(playlist.generatedKind) ? playlist.generatedKind : null;
}

/**
 * What follows the kind in a Boardsesh list's name ("Kilter Board Original 12 x
 * 12 @ 40°"), shown under the kind; null when the name has no kind to strip.
 */
export function searchMixDetail(playlist: SearchMix): string | null {
  if (searchMixKind(playlist) === null) {
    return null;
  }
  const separator = playlist.name.indexOf(' · ');
  return separator >= 0 ? playlist.name.slice(separator + 3).trim() || null : null;
}

/** A cover in the folded "Boardsesh mixes" row's stack. */
export type MixCover = { key: string; color?: string | null; icon?: string | null };

/** How many covers the stack draws. */
export const MIX_STACK_COVERS = 3;

// --- Rows ------------------------------------------------------------------

/** The result chips, in the order they show. "All" is always first. */
export type SearchFilter = 'all' | 'playlists' | 'climbers' | 'mixes';

export type PlaylistSearchHeader =
  | { type: 'browse' }
  | { type: 'recent' }
  | { type: 'top' }
  | { type: 'onLayout'; layoutLabel: string }
  | { type: 'playlists' }
  | { type: 'climbers' }
  | { type: 'otherBoards' }
  | { type: 'board'; label: string };

/** One row of the search list. Headers are rows too, so one FlashList holds everything. */
export type PlaylistSearchRow =
  | { kind: 'header'; key: string; header: PlaylistSearchHeader }
  | { kind: 'tiles'; key: string; tiles: readonly BrowseTile[] }
  | { kind: 'recent'; key: string; recent: StoredPlaylistSearchRecent }
  | { kind: 'topBoard'; key: string; match: BoardBrandMatch }
  | { kind: 'topPlaylist'; key: string; playlist: DiscoverablePlaylist; mixKind: GeneratedMixKind | null }
  | { kind: 'topClimber'; key: string; creator: PlaylistCreator }
  | {
      kind: 'playlist';
      key: string;
      playlist: DiscoverablePlaylist;
      /** The board, for a row off the climber's layout; null on it. */
      boardLabel: string | null;
      index: number;
    }
  | { kind: 'climberStrip'; key: string; creators: readonly PlaylistCreator[] }
  | { kind: 'climber'; key: string; creator: PlaylistCreator }
  | { kind: 'mixesFold'; key: string; count: number; covers: readonly MixCover[] }
  | {
      kind: 'mix';
      key: string;
      playlist: DiscoverablePlaylist;
      mixKind: GeneratedMixKind | null;
      detail: string | null;
      index: number;
    };

/** Browse tiles, two to a row. */
export function buildBrowseRows(tiles: readonly BrowseTile[]): PlaylistSearchRow[] {
  if (tiles.length === 0) {
    return [];
  }
  const rows: PlaylistSearchRow[] = [{ kind: 'header', key: 'header:browse', header: { type: 'browse' } }];
  for (let start = 0; start < tiles.length; start += 2) {
    const pair = tiles.slice(start, start + 2);
    rows.push({ kind: 'tiles', key: `tiles:${pair.map((tile) => tile.key).join('+')}`, tiles: pair });
  }
  return rows;
}

/** The stable key a recent is de-duplicated by. */
export function recentKey(recent: StoredPlaylistSearchRecent): string {
  switch (recent.kind) {
    case 'query':
      return `query:${recent.query.toLocaleLowerCase()}`;
    case 'playlist':
      return `playlist:${recent.uuid}`;
    case 'climber':
      return `climber:${recent.userId}`;
  }
}

/** With the field focused: the recents under their own header, or nothing. */
export function buildRecentRows(recents: readonly StoredPlaylistSearchRecent[]): PlaylistSearchRow[] {
  if (recents.length === 0) {
    return [];
  }
  return [
    { kind: 'header', key: 'header:recent', header: { type: 'recent' } },
    ...recents.map((recent): PlaylistSearchRow => ({ kind: 'recent', key: `recent:${recentKey(recent)}`, recent })),
  ];
}

/** What the server found for one query, both searches together. */
export type PlaylistSearchResults = {
  /** Climber-made playlists, every page loaded so far, in the server's order. */
  playlists: readonly DiscoverablePlaylist[];
  creators: readonly PlaylistCreator[];
  /** Boardsesh's own lists, every page loaded so far. */
  mixes: readonly DiscoverablePlaylist[];
  /** The server's total of Boardsesh lists for the query. */
  mixCount: number;
  boardMatch: BoardBrandMatch | null;
};

/** The chips that have something under them: "All" plus each kind with results. Empty without results. */
export function availableSearchFilters(results: PlaylistSearchResults): SearchFilter[] {
  const filters: SearchFilter[] = [];
  if (results.playlists.length > 0) {
    filters.push('playlists');
  }
  if (results.creators.length > 0) {
    filters.push('climbers');
  }
  if (results.mixCount > 0 && results.mixes.length > 0) {
    filters.push('mixes');
  }
  if (filters.length === 0) {
    return [];
  }
  return ['all', ...filters];
}

/** What fills the top result card. */
export type TopResult =
  | { type: 'board'; match: BoardBrandMatch }
  | { type: 'playlist'; playlist: DiscoverablePlaylist }
  | { type: 'climber'; creator: PlaylistCreator }
  | { type: 'mix'; playlist: DiscoverablePlaylist }
  | { type: 'none' };

/**
 * The one best match. A board the query names wins (on-device, so it never
 * waits). Then a climber whose name IS the query, unless a playlist is also
 * called exactly that; then the server's best climber-made playlist; then the
 * best climber; then Boardsesh's best list.
 */
export function pickTopResult(query: string, results: PlaylistSearchResults): TopResult {
  if (results.boardMatch) {
    return { type: 'board', match: results.boardMatch };
  }
  const folded = query.trim().toLocaleLowerCase();
  const [firstPlaylist] = results.playlists;
  const exactClimber = results.creators.find((creator) => creator.displayName.trim().toLocaleLowerCase() === folded);
  const exactPlaylist = firstPlaylist?.name.trim().toLocaleLowerCase() === folded;
  if (exactClimber && !exactPlaylist) {
    return { type: 'climber', creator: exactClimber };
  }
  if (firstPlaylist) {
    return { type: 'playlist', playlist: firstPlaylist };
  }
  if (results.creators[0]) {
    return { type: 'climber', creator: results.creators[0] };
  }
  if (results.mixes[0]) {
    return { type: 'mix', playlist: results.mixes[0] };
  }
  return { type: 'none' };
}

function playlistRow(
  playlist: DiscoverablePlaylist,
  index: number,
  board: DiscoverScopeBoard | null | undefined,
): PlaylistSearchRow & { kind: 'playlist' } {
  return {
    kind: 'playlist',
    key: `playlist:${playlist.uuid}`,
    playlist,
    boardLabel: isOnClimbersLayout(playlist, board) ? null : searchResultBoardLabel(playlist),
    index,
  };
}

function mixRow(playlist: DiscoverablePlaylist, index: number): PlaylistSearchRow {
  return {
    kind: 'mix',
    key: `mix:${playlist.uuid}`,
    playlist,
    mixKind: searchMixKind(playlist),
    detail: searchMixDetail(playlist),
    index,
  };
}

function climberRow(creator: PlaylistCreator): PlaylistSearchRow {
  return { kind: 'climber', key: `climber:${creator.userId}`, creator };
}

function topRow(top: TopResult): PlaylistSearchRow | null {
  switch (top.type) {
    case 'board':
      return { kind: 'topBoard', key: `top:board:${top.match.boardType}`, match: top.match };
    case 'playlist':
      return { kind: 'topPlaylist', key: `top:playlist:${top.playlist.uuid}`, playlist: top.playlist, mixKind: null };
    case 'mix':
      return {
        kind: 'topPlaylist',
        key: `top:playlist:${top.playlist.uuid}`,
        playlist: top.playlist,
        mixKind: searchMixKind(top.playlist),
      };
    case 'climber':
      return { kind: 'topClimber', key: `top:climber:${top.creator.userId}`, creator: top.creator };
    case 'none':
      return null;
  }
}

/**
 * "All": the top result, then the climber's own layout, the climbers, the other
 * boards, and Boardsesh's lists folded into one row. The top result never
 * repeats below it.
 */
function buildAllRows(
  query: string,
  results: PlaylistSearchResults,
  board: DiscoverScopeBoard | null | undefined,
): PlaylistSearchRow[] {
  const rows: PlaylistSearchRow[] = [];
  const top = pickTopResult(query, results);
  const topResultRow = topRow(top);
  if (topResultRow) {
    rows.push({ kind: 'header', key: 'header:top', header: { type: 'top' } }, topResultRow);
  }

  const topPlaylistUuid = top.type === 'playlist' ? top.playlist.uuid : null;
  const topClimberId = top.type === 'climber' ? top.creator.userId : null;
  const onLayout: PlaylistSearchRow[] = [];
  const elsewhere: PlaylistSearchRow[] = [];
  results.playlists.forEach((playlist, index) => {
    if (playlist.uuid === topPlaylistUuid) {
      return;
    }
    const row = playlistRow(playlist, index, board);
    if (row.boardLabel === null) {
      onLayout.push(row);
    } else {
      elsewhere.push(row);
    }
  });

  if (onLayout.length > 0 && board) {
    rows.push(
      {
        kind: 'header',
        key: 'header:onLayout',
        header: { type: 'onLayout', layoutLabel: discoverLayoutLabel(board.boardType, board.layoutId, board.name) },
      },
      ...onLayout,
    );
  }

  const climbers = results.creators
    .filter((creator) => creator.userId !== topClimberId)
    .slice(0, SEARCH_CLIMBER_CIRCLES);
  if (climbers.length > 0) {
    rows.push(
      { kind: 'header', key: 'header:climbers', header: { type: 'climbers' } },
      { kind: 'climberStrip', key: 'climberStrip', creators: climbers },
    );
  }

  if (elsewhere.length > 0) {
    // Without a board of their own nothing is "other": it is all just playlists.
    rows.push(
      { kind: 'header', key: 'header:elsewhere', header: board ? { type: 'otherBoards' } : { type: 'playlists' } },
      ...elsewhere,
    );
  }

  // A lone Boardsesh list that is already the top result has nothing left to fold.
  const foldable = top.type === 'mix' ? results.mixCount - 1 : results.mixCount;
  if (foldable > 0 && results.mixes.length > 0) {
    rows.push({
      kind: 'mixesFold',
      key: 'mixesFold',
      count: results.mixCount,
      // The count is the server's total; the covers skip a mix already shown as the top result.
      covers: results.mixes
        .filter((mix) => top.type !== 'mix' || mix.uuid !== top.playlist.uuid)
        .slice(0, MIX_STACK_COVERS)
        .map((mix) => ({ key: mix.uuid, color: mix.color, icon: mix.icon })),
    });
  }
  return rows;
}

/** "Boardsesh mixes": every Boardsesh list, grouped under its board in the order the server ranked them. */
function buildMixRows(mixes: readonly DiscoverablePlaylist[]): PlaylistSearchRow[] {
  const groups = new Map<string, DiscoverablePlaylist[]>();
  for (const mix of mixes) {
    const label = searchResultBoardLabel(mix);
    const group = groups.get(label);
    if (group) {
      group.push(mix);
    } else {
      groups.set(label, [mix]);
    }
  }
  const rows: PlaylistSearchRow[] = [];
  let index = 0;
  for (const [label, group] of groups) {
    rows.push({ kind: 'header', key: `header:board:${label}`, header: { type: 'board', label } });
    for (const mix of group) {
      rows.push(mixRow(mix, index++));
    }
  }
  return rows;
}

/** The results under one chip. Empty when there is nothing, so the screen shows its own empty state. */
export function buildResultRows(
  filter: SearchFilter,
  query: string,
  results: PlaylistSearchResults,
  board: DiscoverScopeBoard | null | undefined,
): PlaylistSearchRow[] {
  switch (filter) {
    case 'all':
      return buildAllRows(query, results, board);
    case 'playlists':
      return results.playlists.map((playlist, index) => playlistRow(playlist, index, board));
    case 'climbers':
      return results.creators.map(climberRow);
    case 'mixes':
      return buildMixRows(results.mixes);
  }
}

// --- Recents ---------------------------------------------------------------

const EMPTY_RECENTS: readonly StoredPlaylistSearchRecent[] = [];

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** One stored entry, or null when it is malformed. A bare string is a query from the first preview builds. */
function normaliseRecent(entry: unknown): StoredPlaylistSearchRecent | null {
  if (nonEmptyString(entry)) {
    return { kind: 'query', query: entry.trim() };
  }
  if (typeof entry !== 'object' || entry === null) {
    return null;
  }
  const record = entry as Record<string, unknown>;
  switch (record.kind) {
    case 'query':
      return nonEmptyString(record.query) ? { kind: 'query', query: record.query.trim() } : null;
    case 'playlist':
      if (!nonEmptyString(record.uuid) || !nonEmptyString(record.name)) {
        return null;
      }
      return {
        kind: 'playlist',
        uuid: record.uuid,
        name: record.name,
        creatorName: typeof record.creatorName === 'string' ? record.creatorName : '',
        color: optionalString(record.color),
        icon: optionalString(record.icon),
      };
    case 'climber':
      if (!nonEmptyString(record.userId) || !nonEmptyString(record.displayName)) {
        return null;
      }
      return {
        kind: 'climber',
        userId: record.userId,
        displayName: record.displayName,
        avatarUrl: optionalString(record.avatarUrl),
      };
    default:
      return null;
  }
}

/** Keeps the valid entries, newest first, one per key, up to the cap. Anything malformed reads as none. */
function normaliseRecents(stored: unknown): readonly StoredPlaylistSearchRecent[] {
  if (!Array.isArray(stored)) {
    return EMPTY_RECENTS;
  }
  const seen = new Set<string>();
  const recents: StoredPlaylistSearchRecent[] = [];
  for (const entry of stored) {
    const recent = normaliseRecent(entry);
    if (!recent) {
      continue;
    }
    const key = recentKey(recent);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    recents.push(recent);
    if (recents.length === MAX_RECENT_PLAYLIST_SEARCHES) {
      break;
    }
  }
  return recents.length > 0 ? recents : EMPTY_RECENTS;
}

/** The stored recents, newest first. */
export function readRecentPlaylistSearches(): readonly StoredPlaylistSearchRecent[] {
  return normaliseRecents(getSetting('playlistSearchRecentsV1'));
}

/** Puts `recent` first, dropping an earlier copy (any letter case for a query) and the oldest past the cap. */
export function rememberPlaylistSearchRecent(recent: StoredPlaylistSearchRecent): void {
  const key = recentKey(recent);
  const others = readRecentPlaylistSearches().filter((entry) => recentKey(entry) !== key);
  setSetting('playlistSearchRecentsV1', [recent, ...others].slice(0, MAX_RECENT_PLAYLIST_SEARCHES));
}

/** Remembers a searched query. Text too short to search is not kept. */
export function rememberPlaylistSearch(query: string): void {
  const trimmed = query.trim().slice(0, PLAYLIST_SEARCH_MAX_LENGTH);
  if (trimmed.length < SEARCH_QUERY_MIN_LENGTH) {
    return;
  }
  rememberPlaylistSearchRecent({ kind: 'query', query: trimmed });
}

/** Forgets one recent: the ✕ on its row. */
export function forgetPlaylistSearchRecent(key: string): void {
  const remaining = readRecentPlaylistSearches().filter((entry) => recentKey(entry) !== key);
  setSetting('playlistSearchRecentsV1', remaining.length > 0 ? [...remaining] : null);
}

/** Forgets every recent. */
export function clearRecentPlaylistSearches(): void {
  setSetting('playlistSearchRecentsV1', null);
}

/** The recents, live. */
export function useRecentPlaylistSearches(): readonly StoredPlaylistSearchRecent[] {
  // `useSetting` hands back the same stored array until the next write.
  const [stored] = useSetting('playlistSearchRecentsV1');
  return useMemo(() => normaliseRecents(stored), [stored]);
}

// --- Analytics -------------------------------------------------------------

export type PlaylistSearchSubmission = {
  query: string;
  /** Climber-made playlists the server found. */
  resultCount: number;
  /** Climbers in the Climbers section. */
  creatorCount: number;
  /** Boardsesh lists the server found. */
  mixCount: number;
  topResult: TopResult['type'];
};

/**
 * Reports `Playlist Search Submitted`. Only the query's length leaves the
 * phone: a search can be someone's name.
 */
export function trackPlaylistSearchSubmitted({
  query,
  resultCount,
  creatorCount,
  mixCount,
  topResult,
}: PlaylistSearchSubmission) {
  track(SHARED_EVENTS.PlaylistSearchSubmitted, {
    queryLength: query.trim().length,
    scope: 'all',
    resultCount,
    creatorCount,
    mixCount,
    topResult,
  });
}

/** Reports `Playlist Search Refined`: a Browse tile or a result chip. The value is a fixed word, never a name. */
export function trackPlaylistSearchRefined(via: 'tile' | 'chip', value: string) {
  track(SHARED_EVENTS.PlaylistSearchRefined, { via, value });
}
