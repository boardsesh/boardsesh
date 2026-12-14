// How wide Discover looks (#8387). The capsule under the Discover title sets it:
// the active board's layout ("Kilter Original", the default), every layout of
// that board type ("All Kilter"), or every board ("All boards"). It only sets the
// width of what Discover shows; the board pill stays the one way to change board.
//
// The choice is remembered per board (boardType + layoutId) in the synchronous
// settings store, so the first request after a launch already has the right
// width. A board on its default width takes no room in storage.

import { useCallback, useSyncExternalStore } from 'react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { getSetting, setSetting, subscribeSettings } from '../../settings';
import type { StoredDiscoverScope } from '../../settings/types';
import { track } from '../analytics';

export const DISCOVER_SCOPE_WIDTHS = ['layout', 'brand', 'all'] as const;
export type DiscoverScopeWidth = (typeof DISCOVER_SCOPE_WIDTHS)[number];

/** How many boards keep a widened scope. The oldest entry drops off first. */
export const MAX_REMEMBERED_DISCOVER_SCOPES = 50;

/** The active board fields the scope reads. Structural, so a test needs no full UserBoard. */
export type DiscoverScopeBoard = {
  boardType: string;
  layoutId: number;
  /** The board's own name. Only a spray wall's capsule uses it. */
  name?: string | null;
};

/** What the Discover queries filter on at one width. Undefined fields mean "every". */
export type DiscoverScope = {
  width: DiscoverScopeWidth;
  boardType?: string;
  layoutId?: number;
};

export function isDiscoverScopeWidth(value: unknown): value is DiscoverScopeWidth {
  return typeof value === 'string' && (DISCOVER_SCOPE_WIDTHS as readonly string[]).includes(value);
}

/** `boardType:layoutId`, the key a widened scope is remembered under. Null without a board. */
export function discoverScopeBoardKey(board: DiscoverScopeBoard | null | undefined): string | null {
  return board ? `${board.boardType}:${board.layoutId}` : null;
}

/**
 * The widths the capsule offers. Without a board there is only "All boards". A
 * spray wall has no brand to widen to (every wall is its own layout), so it
 * offers the wall and every board.
 */
const NO_BOARD_WIDTHS: readonly DiscoverScopeWidth[] = ['all'];
const SPRAY_WIDTHS: readonly DiscoverScopeWidth[] = ['layout', 'all'];
const BOARD_WIDTHS: readonly DiscoverScopeWidth[] = DISCOVER_SCOPE_WIDTHS;

export function availableDiscoverWidths(board: DiscoverScopeBoard | null | undefined): readonly DiscoverScopeWidth[] {
  if (!board) {
    return NO_BOARD_WIDTHS;
  }
  if (board.boardType === 'spray') {
    return SPRAY_WIDTHS;
  }
  return BOARD_WIDTHS;
}

/** The query filters for a width, falling back to the nearest width the board offers. */
export function resolveDiscoverScope(
  board: DiscoverScopeBoard | null | undefined,
  width: DiscoverScopeWidth,
): DiscoverScope {
  if (!board) {
    return { width: 'all' };
  }
  const available = availableDiscoverWidths(board);
  const effective = available.includes(width) ? width : 'all';
  if (effective === 'all') {
    return { width: 'all' };
  }
  if (effective === 'brand') {
    return { width: 'brand', boardType: board.boardType };
  }
  return { width: 'layout', boardType: board.boardType, layoutId: board.layoutId };
}

function isStoredDiscoverScope(value: unknown): value is StoredDiscoverScope {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const entry = value as Record<string, unknown>;
  return typeof entry.boardKey === 'string' && typeof entry.width === 'string';
}

function readEntries(): StoredDiscoverScope[] {
  const stored: unknown = getSetting('discoverScopesV1');
  if (typeof stored !== 'object' || stored === null) {
    return [];
  }
  const entries = (stored as { entries?: unknown }).entries;
  return Array.isArray(entries) ? entries.filter(isStoredDiscoverScope) : [];
}

/** The width remembered for a board, or the layout default. Without a board, every board. */
export function readDiscoverScopeWidth(boardKey: string | null): DiscoverScopeWidth {
  if (boardKey === null) {
    return 'all';
  }
  const entry = readEntries().find((candidate) => candidate.boardKey === boardKey);
  return entry && isDiscoverScopeWidth(entry.width) && entry.width !== 'layout' ? entry.width : 'layout';
}

/**
 * Remembers `width` for a board as the newest entry. The layout default removes
 * the entry instead. Writes `null` once nothing is left.
 */
export function writeDiscoverScopeWidth(boardKey: string, width: DiscoverScopeWidth): void {
  const others = readEntries().filter((entry) => entry.boardKey !== boardKey);
  const entries = width === 'layout' ? others : [{ boardKey, width }, ...others];
  setSetting(
    'discoverScopesV1',
    entries.length > 0 ? { entries: entries.slice(0, MAX_REMEMBERED_DISCOVER_SCOPES) } : null,
  );
}

function subscribeDiscoverScopes(listener: () => void): () => void {
  return subscribeSettings((change) => {
    if (change.kind === 'reset' || change.key === 'discoverScopesV1') {
      listener();
    }
  });
}

export type UseDiscoverScopeResult = {
  scope: DiscoverScope;
  /** The widths the capsule offers for this board, narrowest first. Stable per board kind. */
  widths: readonly DiscoverScopeWidth[];
  /** Remembers the width for this board and reports `Discover Scope Changed`. */
  setWidth: (width: DiscoverScopeWidth) => void;
};

/**
 * The scope Discover and its Community list show for the active board. Both
 * screens read the same stored choice, so widening on one shows on the other.
 */
export function useDiscoverScope(board: DiscoverScopeBoard | null | undefined): UseDiscoverScopeResult {
  const boardKey = discoverScopeBoardKey(board);
  const getSnapshot = useCallback(() => readDiscoverScopeWidth(boardKey), [boardKey]);
  const storedWidth = useSyncExternalStore(subscribeDiscoverScopes, getSnapshot, getSnapshot);
  const scope = resolveDiscoverScope(board, storedWidth);
  const boardType = board?.boardType ?? null;
  const currentWidth = scope.width;
  const setWidth = useCallback(
    (width: DiscoverScopeWidth) => {
      if (boardKey === null || width === currentWidth) {
        return;
      }
      writeDiscoverScopeWidth(boardKey, width);
      track(SHARED_EVENTS.DiscoverScopeChanged, { from: currentWidth, to: width, boardType });
    },
    [boardKey, boardType, currentWidth],
  );
  return { scope, widths: availableDiscoverWidths(board), setWidth };
}

/**
 * What a layout is called on a Discover surface: "Kilter Original", "Tension 2
 * Mirror", "MoonBoard 2024". A spray wall goes by its own name when the climber
 * is on it, and by "Spray wall" anywhere else, so a card never reveals someone's
 * wall name.
 */
export function discoverLayoutLabel(boardType: string, layoutId: number, ownBoardName?: string | null): string {
  if (boardType === 'spray') {
    return ownBoardName?.trim() || formatBoardDisplayName(boardType);
  }
  return getLayoutDisplayName(boardType, layoutId);
}

/** The board type's name: "Kilter", "MoonBoard". Brand names are not translated. */
export function discoverBrandLabel(boardType: string): string {
  return formatBoardDisplayName(boardType);
}

/** The playlist fields the off-scope board line reads. */
export type DiscoverPlaylistBoard = {
  boardType: string;
  layoutId?: number | null;
  primaryLayoutId?: number | null;
};

/**
 * The board line under a card's title when the playlist is for a different
 * board than the climber's ("Tension 2 Mirror"), else null. Only a widened scope
 * can show such a card. A playlist with no single layout on the climber's own
 * board type gets no line; on another board type it names the brand.
 */
export function offScopeBoardLabel(
  playlist: DiscoverPlaylistBoard,
  board: DiscoverScopeBoard | null | undefined,
): string | null {
  const layoutId = playlist.primaryLayoutId ?? playlist.layoutId ?? null;
  const sameBoardType = board?.boardType === playlist.boardType;
  if (sameBoardType && layoutId === board?.layoutId) {
    return null;
  }
  if (playlist.boardType === 'spray') {
    return formatBoardDisplayName('spray');
  }
  if (layoutId === null) {
    return sameBoardType ? null : discoverBrandLabel(playlist.boardType);
  }
  return getLayoutDisplayName(playlist.boardType, layoutId);
}

/**
 * The board a card names once Discover is widened (#8387: the board replaces
 * the creator): another board's layout, or the climber's own layout by name,
 * since a widened shelf mixes both. The brand for a playlist with no single
 * layout on the climber's board type.
 */
export function widenedBoardLabel(
  playlist: DiscoverPlaylistBoard,
  board: DiscoverScopeBoard | null | undefined,
): string | null {
  const offScope = offScopeBoardLabel(playlist, board);
  if (offScope !== null || !board || board.boardType !== playlist.boardType) {
    return offScope;
  }
  const layoutId = playlist.primaryLayoutId ?? playlist.layoutId ?? null;
  return layoutId === null
    ? discoverBrandLabel(board.boardType)
    : discoverLayoutLabel(board.boardType, layoutId, board.name);
}
