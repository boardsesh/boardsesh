// Search's "Browse" tiles (#8387, design "Search A"): before typing, playlist
// search shows colour tiles for the climber's boards, four grade bands, the
// three kinds of Boardsesh mix and short sessions. Each tile opens the existing
// Community list (`app/(tabs)/discover/community.tsx`) with its filter applied,
// through the route params this file also reads back.
//
// Pure: the screen supplies the boards and the translated labels.

import { getBoulderGradesForBoard } from '@boardsesh/board-constants/boulder-grade-mapping';
import { V_GRADE_COLORS } from '@boardsesh/board-constants/grade-colors';
import type { CommunityPlaylistsInput } from '@boardsesh/playlists-react';
import { SUPPORTED_BOARDS } from '@boardsesh/shared-schema';
import { discoverLayoutLabel } from './discover-scope';

/**
 * The three kinds of mix Boardsesh makes for each board setup, by their backend
 * slug: `COHORT_RECOMMENDATION_KINDS` in `@boardsesh/db`. `discoverPlaylists`'
 * `generatedKind` filter also takes the new-benchmarks lists, which have their
 * own Discover shelf rather than a Browse tile.
 */
export const GENERATED_MIX_KINDS = ['crowd-favorites', 'hidden-gems', 'fresh'] as const;
export type GeneratedMixKind = (typeof GENERATED_MIX_KINDS)[number];

export function isGeneratedMixKind(value: unknown): value is GeneratedMixKind {
  return typeof value === 'string' && (GENERATED_MIX_KINDS as readonly string[]).includes(value);
}

/** "Short sessions": a list you can finish in one go. */
export const SHORT_SESSION_MAX_CLIMBS = 12;

/** The V bands the grade tiles offer, inclusive. A null top is open-ended ("V9+"). */
export const BROWSE_GRADE_BANDS = [
  { key: 'v0-v2', lowV: 0, highV: 2, title: 'V0–V2', color: V_GRADE_COLORS.V1 },
  { key: 'v3-v5', lowV: 3, highV: 5, title: 'V3–V5', color: V_GRADE_COLORS.V4 },
  { key: 'v6-v8', lowV: 6, highV: 8, title: 'V6–V8', color: V_GRADE_COLORS.V7 },
  { key: 'v9-plus', lowV: 9, highV: null, title: 'V9+', color: V_GRADE_COLORS.V10 },
] as const;

const MIX_TILE_COLORS: Record<GeneratedMixKind, string> = {
  'crowd-favorites': '#DB2777',
  'hidden-gems': '#047857',
  fresh: '#0891B2',
};
const SHORT_SESSIONS_COLOR = '#CA8A04';

/** A board tile's colour by board type. A second tile on the same brand takes the spare. */
const BOARD_TILE_COLORS: Record<string, string> = {
  kilter: '#7855FF',
  tension: '#2563EB',
  moonboard: '#0F766E',
  decoy: '#B45309',
  touchstone: '#4D7C0F',
  grasshopper: '#65A30D',
  soill: '#BE123C',
  woods: '#92400E',
  quantum: '#4338CA',
};
const SPARE_BOARD_TILE_COLOR = '#475569';

/** How many of the climber's boards get a tile. */
export const MAX_BROWSE_BOARD_TILES = 2;

/**
 * What a Browse tile opens: the Community list narrowed to one board, a grade
 * band, a kind of Boardsesh mix or short lists. Every field is optional; the
 * list falls back to Discover's own width for whatever is left out.
 */
export type CommunityBrowse = {
  /** The list's title in the header: the tile's own title. */
  title?: string;
  /** With `layoutId` (or alone, for a whole brand): a fixed board, not Discover's width. */
  boardType?: string;
  layoutId?: number;
  /** Difficulty ids on `boardType`'s scale. */
  minGrade?: number;
  maxGrade?: number;
  /** Boardsesh lists of this kind only. */
  mixKind?: GeneratedMixKind;
  maxClimbs?: number;
};

/** Route params for `community.tsx`: strings only, empty fields left out. */
export type CommunityBrowseParams = {
  title?: string;
  boardType?: string;
  layoutId?: string;
  minGrade?: string;
  maxGrade?: string;
  kind?: string;
  maxClimbs?: string;
};

export function communityBrowseParams(browse: CommunityBrowse): CommunityBrowseParams {
  const params: CommunityBrowseParams = {};
  if (browse.title) {
    params.title = browse.title;
  }
  if (browse.boardType) {
    params.boardType = browse.boardType;
  }
  if (browse.layoutId !== undefined) {
    params.layoutId = String(browse.layoutId);
  }
  if (browse.minGrade !== undefined) {
    params.minGrade = String(browse.minGrade);
  }
  if (browse.maxGrade !== undefined) {
    params.maxGrade = String(browse.maxGrade);
  }
  if (browse.mixKind) {
    params.kind = browse.mixKind;
  }
  if (browse.maxClimbs !== undefined) {
    params.maxClimbs = String(browse.maxClimbs);
  }
  return params;
}

function parseWholeNumber(
  value: string | string[] | undefined,
  { min, max }: { min: number; max: number },
): number | undefined {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max ? parsed : undefined;
}

/** The bounds `discoverPlaylists` validates, so a hand-made link can't build input the server rejects. */
const ROUTE_GRADE_BOUNDS = { min: 1, max: 100 };
const ROUTE_LAYOUT_BOUNDS = { min: 1, max: Number.MAX_SAFE_INTEGER };
const ROUTE_MAX_CLIMBS_BOUNDS = { min: 1, max: 10000 };
/** A title longer than this is not one a tile wrote. */
const ROUTE_TITLE_MAX_LENGTH = 60;

/** A board a tile can open: any supported board but a spray wall, whose lists stay with the wall. */
function isBrowseBoardType(value: unknown): value is string {
  return typeof value === 'string' && value !== 'spray' && (SUPPORTED_BOARDS as readonly string[]).includes(value);
}

/**
 * Reads the params back, dropping anything malformed or out of the server's
 * bounds, and an upside-down grade band. Null when there is no browse filter at
 * all (a plain "See all" from a Discover shelf).
 */
export function parseCommunityBrowse(
  params: Partial<Record<keyof CommunityBrowseParams, string | string[]>>,
): CommunityBrowse | null {
  const browse: CommunityBrowse = {};
  const title = typeof params.title === 'string' ? params.title.trim() : '';
  if (title.length > 0 && title.length <= ROUTE_TITLE_MAX_LENGTH) {
    browse.title = title;
  }
  if (isBrowseBoardType(params.boardType)) {
    browse.boardType = params.boardType;
    const layoutId = parseWholeNumber(params.layoutId, ROUTE_LAYOUT_BOUNDS);
    if (layoutId !== undefined) {
      browse.layoutId = layoutId;
    }
  }
  const minGrade = parseWholeNumber(params.minGrade, ROUTE_GRADE_BOUNDS);
  const maxGrade = parseWholeNumber(params.maxGrade, ROUTE_GRADE_BOUNDS);
  if (minGrade === undefined || maxGrade === undefined || minGrade <= maxGrade) {
    if (minGrade !== undefined) {
      browse.minGrade = minGrade;
    }
    if (maxGrade !== undefined) {
      browse.maxGrade = maxGrade;
    }
  }
  if (isGeneratedMixKind(params.kind)) {
    browse.mixKind = params.kind;
  }
  const maxClimbs = parseWholeNumber(params.maxClimbs, ROUTE_MAX_CLIMBS_BOUNDS);
  if (maxClimbs !== undefined) {
    browse.maxClimbs = maxClimbs;
  }
  return Object.keys(browse).length > 0 ? browse : null;
}

/**
 * Applies what the climber's own filters can't say: a kind of Boardsesh mix
 * (read from the list's stored key on the server, so the climber's own search
 * inside the list still narrows it) and a climb cap tighter than the size band's.
 */
export function applyCommunityBrowse(
  input: CommunityPlaylistsInput,
  browse: CommunityBrowse | null,
): CommunityPlaylistsInput {
  if (!browse) {
    return input;
  }
  const next: CommunityPlaylistsInput = { ...input };
  if (browse.mixKind) {
    next.generatedRecommendation = true;
    next.generatedKind = browse.mixKind;
    // Boardsesh makes these lists, so "everyone but me" says nothing.
    delete next.excludeCreatorIds;
  }
  if (browse.maxClimbs !== undefined) {
    next.maxClimbs = next.maxClimbs === undefined ? browse.maxClimbs : Math.min(next.maxClimbs, browse.maxClimbs);
  }
  return next;
}

/**
 * The difficulty ids a V band covers on one board's scale: the lowest id at the
 * bottom V to the highest at the top. MoonBoard labels 6A as V2, so its V0–V2
 * reaches one id higher than everyone else's. A null top leaves the ceiling open.
 */
export function vBandDifficultyIds(
  boardType: string,
  lowV: number,
  highV: number | null,
): { minGrade: number; maxGrade?: number } | null {
  const ids = getBoulderGradesForBoard(boardType).flatMap((grade) => {
    const match = /^V(\d+)$/.exec(grade.v_grade);
    if (!match) {
      return [];
    }
    const v = Number(match[1]);
    return v >= lowV && (highV === null || v <= highV) ? [grade.difficulty_id] : [];
  });
  if (ids.length === 0) {
    return null;
  }
  const minGrade = Math.min(...ids);
  return highV === null ? { minGrade } : { minGrade, maxGrade: Math.max(...ids) };
}

/** A board the climber climbs on, as a tile draws it. */
export type BrowseBoard = {
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  name?: string | null;
};

export type BrowseTile =
  | { key: string; kind: 'board'; title: string; color: string; board: BrowseBoard; browse: CommunityBrowse }
  | { key: string; kind: 'grade' | 'mix' | 'short'; title: string; color: string; browse: CommunityBrowse };

/** Translated titles for the tiles that have words on them. */
export type BrowseTileLabels = Record<GeneratedMixKind, string> & { shortSessions: string };

/**
 * The active board first, then the next board the climber owns on a different
 * layout. Spray walls are left out: a wall's playlists stay with the wall.
 */
export function browseBoards(
  activeBoard: BrowseBoard | null | undefined,
  myBoards: readonly BrowseBoard[] | null | undefined,
): BrowseBoard[] {
  const picked: BrowseBoard[] = [];
  const seen = new Set<string>();
  for (const board of [activeBoard, ...(myBoards ?? [])]) {
    if (!board || board.boardType === 'spray') {
      continue;
    }
    const key = `${board.boardType}:${board.layoutId}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    picked.push(board);
    if (picked.length === MAX_BROWSE_BOARD_TILES) {
      break;
    }
  }
  return picked;
}

/**
 * Every Browse tile, in the order the screen lays them out two to a row: the
 * climber's boards, the grade bands on their active board's scale (none without
 * a board: a grade id means nothing across boards), the three kinds of mix, and
 * short sessions. Lists open on the active board's layout, or every board
 * without one.
 */
export function buildBrowseTiles({
  activeBoard,
  myBoards,
  labels,
}: {
  activeBoard: BrowseBoard | null | undefined;
  myBoards: readonly BrowseBoard[] | null | undefined;
  labels: BrowseTileLabels;
}): BrowseTile[] {
  const tiles: BrowseTile[] = [];
  const usedColors = new Set<string>();
  for (const board of browseBoards(activeBoard, myBoards)) {
    const brandColor = BOARD_TILE_COLORS[board.boardType];
    const color = brandColor && !usedColors.has(brandColor) ? brandColor : SPARE_BOARD_TILE_COLOR;
    usedColors.add(color);
    const title = discoverLayoutLabel(board.boardType, board.layoutId);
    tiles.push({
      key: `board:${board.boardType}:${board.layoutId}`,
      kind: 'board',
      title,
      color,
      board,
      browse: { title, boardType: board.boardType, layoutId: board.layoutId },
    });
  }

  const onBoard: CommunityBrowse =
    activeBoard && activeBoard.boardType !== 'spray'
      ? { boardType: activeBoard.boardType, layoutId: activeBoard.layoutId }
      : {};
  if (onBoard.boardType) {
    for (const band of BROWSE_GRADE_BANDS) {
      const ids = vBandDifficultyIds(onBoard.boardType, band.lowV, band.highV);
      if (!ids) {
        continue;
      }
      tiles.push({
        key: `grade:${band.key}`,
        kind: 'grade',
        title: band.title,
        color: band.color,
        browse: { ...onBoard, title: band.title, ...ids },
      });
    }
  }
  for (const kind of GENERATED_MIX_KINDS) {
    tiles.push({
      key: `mix:${kind}`,
      kind: 'mix',
      title: labels[kind],
      color: MIX_TILE_COLORS[kind],
      browse: { ...onBoard, title: labels[kind], mixKind: kind },
    });
  }
  tiles.push({
    key: 'short',
    kind: 'short',
    title: labels.shortSessions,
    color: SHORT_SESSIONS_COLOR,
    browse: { ...onBoard, title: labels.shortSessions, maxClimbs: SHORT_SESSION_MAX_CLIMBS },
  });
  return tiles;
}

/** What `Playlist Search Refined` reports for a tile: its kind and band, never a board name. */
export function browseTileAnalyticsValue(tile: BrowseTile): string {
  switch (tile.kind) {
    case 'board':
      return 'board';
    case 'grade':
    case 'mix':
      return tile.key.slice(tile.key.indexOf(':') + 1);
    case 'short':
      return 'short';
  }
}
