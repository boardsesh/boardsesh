import { generatedPlaylistNamedSize, generatedPlaylistSizeName, toBoardName } from '@boardsesh/board-config';
import type { SmartPlaylistType } from '@boardsesh/graphql/operations/playlists';

// What the Discover hub (#8387, "Hub B") draws, worked out away from the
// screen: which playlists fill the quick grid, which Boardsesh list is the
// pick, and the one muted line under every card. Pure, so the rules have tests.

/** The quick grid holds at most this many tiles: three rows of two. */
export const QUICK_GRID_LIMIT = 6;
/**
 * Smart lists with no climbs only fill the grid up to this many tiles (two
 * rows), so a new climber sees a grid, not six empty lists.
 */
export const QUICK_GRID_EMPTY_FILL = 4;

/**
 * The climber's own smart lists, in the order the grid offers them: what they
 * gave five stars first, then what they set, their projects and their most repeated.
 * Climb later is not here: `buildQuickGridTiles` places it.
 */
export const PERSONAL_SMART_PLAYLIST_TYPES: readonly SmartPlaylistType[] = [
  'FIVE_STARS',
  'CREATED_CLIMBS',
  'PROJECTS',
  'MOST_REPEATED',
];

/** Smart lists Boardsesh picks for the climber: they join "More from Boardsesh". */
export const RECOMMENDED_SMART_PLAYLIST_TYPES: readonly SmartPlaylistType[] = [
  'RECOMMENDED_AT_LEVEL',
  'RECOMMENDED_HIDDEN_GEMS',
  'RECOMMENDED_FRESH',
  'RECOMMENDED_CROWD_FAVORITES',
];

export type QuickGridPlaylist = { uuid: string; climbCount?: number };
export type QuickGridSmartList = { type: SmartPlaylistType; count: number };

export type QuickGridTile<Playlist extends QuickGridPlaylist> =
  | { kind: 'saved'; playlist: Playlist }
  | { kind: 'own'; playlist: Playlist }
  | { kind: 'smart'; smart: QuickGridSmartList };

export function quickGridTileKey<Playlist extends QuickGridPlaylist>(tile: QuickGridTile<Playlist>): string {
  return tile.kind === 'smart' ? `smart:${tile.smart.type}` : `${tile.kind}:${tile.playlist.uuid}`;
}

/**
 * The quick grid: Climb later while it holds climbs, ahead of everything, since
 * six saved playlists would push it off. Empty, it is the first of the empty
 * smart lists. Then saved playlists, then the climber's
 * own (a playlist they saved is not repeated, and one of their own with no climbs
 * yet is left for the library), then their smart lists. Smart lists with climbs
 * fill any room left; empty ones only fill up to two rows, so a climber with
 * nothing saved yet still gets Climb later and Liked Climbs to start from.
 */
export function buildQuickGridTiles<Playlist extends QuickGridPlaylist>({
  climbLaterCount = 0,
  saved,
  own,
  smart,
  limit = QUICK_GRID_LIMIT,
}: {
  /** Climbs on the Climb later list. At zero its tile, if any, comes from `smart`. */
  climbLaterCount?: number;
  saved: readonly Playlist[];
  own: readonly Playlist[];
  /** The personal smart lists with their counts, in grid order. */
  smart: readonly QuickGridSmartList[];
  limit?: number;
}): QuickGridTile<Playlist>[] {
  const tiles: QuickGridTile<Playlist>[] =
    climbLaterCount > 0 ? [{ kind: 'smart', smart: { type: 'CLIMB_LATER', count: climbLaterCount } }] : [];
  const seen = new Set<string>();
  for (const playlist of saved) {
    if (tiles.length >= limit) {
      return tiles;
    }
    if (seen.has(playlist.uuid)) {
      continue;
    }
    seen.add(playlist.uuid);
    tiles.push({ kind: 'saved', playlist });
  }
  for (const playlist of own) {
    if (tiles.length >= limit) {
      return tiles;
    }
    if (seen.has(playlist.uuid) || playlist.climbCount === 0) {
      continue;
    }
    seen.add(playlist.uuid);
    tiles.push({ kind: 'own', playlist });
  }
  for (const smartList of smart) {
    if (tiles.length >= limit) {
      return tiles;
    }
    if (smartList.count > 0) {
      tiles.push({ kind: 'smart', smart: smartList });
    }
  }
  const emptyFill = Math.min(limit, QUICK_GRID_EMPTY_FILL);
  for (const smartList of smart) {
    if (tiles.length >= emptyFill) {
      break;
    }
    if (smartList.count <= 0) {
      tiles.push({ kind: 'smart', smart: smartList });
    }
  }
  return tiles;
}

/** "Crowd Favorites · Kilter Original 12 x 12 @ 40°": how Boardsesh names the lists it builds. */
const GENERATED_NAME_SEPARATOR = ' · ';
const GENERATED_ANGLE = /@\s*(\d+)\s*°\s*$/;
/** The icon Boardsesh gives its Crowd Favorites lists (`refresh-recommendations.ts`). */
const CROWD_FAVORITES_ICON = 'LocalFireDepartmentOutlined';
const CROWD_FAVORITES_LABEL = 'Crowd Favorites';

export type GeneratedPlaylistDisplay = {
  /** What the card calls it: "Crowd Favorites". The board is said elsewhere. */
  title: string;
  /** The angle its climbs were picked at, or null when the name gives none. */
  angle: number | null;
};

/**
 * A Boardsesh list's name, split for a card: the list's kind as the title, and
 * the angle from its "@ 40°" tail. A name without the separator is the title as
 * it is.
 */
export function generatedPlaylistDisplay(name: string): GeneratedPlaylistDisplay {
  const separatorAt = name.indexOf(GENERATED_NAME_SEPARATOR);
  const angleMatch = GENERATED_ANGLE.exec(name);
  return {
    title: separatorAt > 0 ? name.slice(0, separatorAt) : name,
    angle: angleMatch ? Number(angleMatch[1]) : null,
  };
}

export type HeroCandidate = {
  uuid: string;
  name: string;
  icon?: string | null;
  boardType?: string;
  layoutId?: number | null;
};

/** What `withoutRepeatedLists` compares. */
export type RepeatablePlaylist = { creatorId: string; name: string };

/**
 * A community shelf with one list per creator and name: the same climber's
 * "Kids" twice (one per board, or saved over) reads as a bug, not as choice.
 * Names compare without case or edge spaces. The first, most saved or newest
 * by the shelf's order, stays.
 *
 * `boardOf` is the board a widened card prints in place of its creator. Lists
 * it tells apart ("Kids · Kilter Original", "Kids · Kilter Homewall") are two
 * real lists that no longer look alike, so both stay.
 */
export function withoutRepeatedLists<Playlist extends RepeatablePlaylist>(
  playlists: readonly Playlist[],
  boardOf?: (playlist: Playlist) => string | null,
): Playlist[] {
  const seen = new Set<string>();
  return playlists.filter((playlist) => {
    const board = boardOf?.(playlist) ?? '';
    const key = `${playlist.creatorId}\u0000${playlist.name.trim().toLocaleLowerCase()}\u0000${board}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

/** What the mix rules read. */
export type AngledMix = { name: string; boardType: string; layoutId?: number | null };

/** A mix as the size and angle checks read it; a hero candidate may not say its board. */
type MixNameAndBoard = { name: string; boardType?: string | null; layoutId?: number | null };

/** The climber's board, as the mix rules compare it. */
export type MixBoard = { boardType: string; layoutId: number; sizeId: number };

/** What a mix's name says after its kind and before its angle: "Dungeon Trainer 8 x 12". */
function mixBoardWords(name: string): string {
  const separatorAt = name.indexOf(GENERATED_NAME_SEPARATOR);
  const tail = separatorAt > 0 ? name.slice(separatorAt + GENERATED_NAME_SEPARATOR.length) : name;
  return tail.replace(GENERATED_ANGLE, '').trimEnd();
}

/**
 * The board size a Boardsesh mix names ("8 x 12"), read back from its name the
 * way the nightly job writes it. Null for a one-size layout, or when the name
 * names no size of the mix's layout.
 */
export function mixSizeName(mix: MixNameAndBoard): string | null {
  const boardName = toBoardName(mix.boardType);
  if (!boardName || mix.layoutId == null) {
    return null;
  }
  return generatedPlaylistNamedSize(boardName, mix.layoutId, mixBoardWords(mix.name));
}

/** The climber's board size as a mix names it; null for a one-size layout. */
export function boardMixSizeName(board: MixBoard): string | null {
  const boardName = toBoardName(board.boardType);
  return boardName ? generatedPlaylistSizeName(boardName, board.layoutId, board.sizeId) : null;
}

/**
 * One Boardsesh list's kind and board, without its angle:
 * "Crowd Favorites · Dungeon Trainer 8 x 12 @ 40°" and its 45° copy share a key;
 * the 12 x 12 list does not. How a widened shelf groups mixes, where each size
 * stays and says which it is.
 */
export function mixGroupKey(mix: AngledMix): string {
  return `${mix.boardType}:${mix.layoutId ?? ''}:${mix.name.replace(GENERATED_ANGLE, '').trimEnd()}`;
}

/**
 * One Boardsesh list's kind on its layout, whatever its size and angle. How the
 * layout-width shelf groups mixes: one Crowd Favorites, the one for the
 * climber's board.
 */
export function mixKindKey(mix: AngledMix): string {
  return `${mix.boardType}:${mix.layoutId ?? ''}:${generatedPlaylistDisplay(mix.name).title}`;
}

/** What makes one mix fit the climber better than another of its group. */
export type MixPreference = {
  angle: number | null | undefined;
  /** The climber's board; its size counts only for mixes on its layout. */
  board?: MixBoard | null;
};

/** 3 for the climber's size and angle, 2 for the size alone, 1 for the angle alone. */
function mixFit(mix: MixNameAndBoard, { angle, board }: MixPreference): number {
  const onBoard = board != null && mix.boardType === board.boardType && mix.layoutId === board.layoutId;
  const boardSize = onBoard ? boardMixSizeName(board) : null;
  const sizeFits = boardSize != null && mixSizeName(mix) === boardSize ? 2 : 0;
  const angleFits = angle != null && generatedPlaylistDisplay(mix.name).angle === angle ? 1 : 0;
  return sizeFits + angleFits;
}

/**
 * One Boardsesh list per group (`groupOf`): the one that best fits the climber's
 * board, its size first, then its angle; among equals the first, the most saved.
 * Boardsesh builds each kind at several sizes and angles, so without this a
 * shelf read "Fresh, Hidden Gems, Fresh". A kind with nothing at the climber's
 * size still shows its best other list, as one with nothing at their angle does.
 * Lists keep their order.
 */
export function mixesForBoard<Mix extends AngledMix>(
  mixes: readonly Mix[],
  preference: MixPreference,
  groupOf: (mix: Mix) => string = mixGroupKey,
): Mix[] {
  const chosen = new Map<string, { mix: Mix; fit: number }>();
  for (const mix of mixes) {
    const key = groupOf(mix);
    const fit = mixFit(mix, preference);
    const current = chosen.get(key);
    if (!current || fit > current.fit) {
      chosen.set(key, { mix, fit });
    }
  }
  const kept = new Set(Array.from(chosen.values(), (entry) => entry.mix));
  return mixes.filter((mix) => kept.has(mix));
}

/**
 * The mixes on a widened shelf that need their size said: two of one kind whose
 * muted lines (`labelOf`, the board) would otherwise read the same, as a layout
 * built at two sizes does. Only mixes whose name says a size.
 */
export function mixesNeedingSize<Mix extends AngledMix & { uuid: string }>(
  mixes: readonly Mix[],
  labelOf: (mix: Mix) => string | null,
): Set<string> {
  const byLook = new Map<string, Mix[]>();
  for (const mix of mixes) {
    const look = `${generatedPlaylistDisplay(mix.name).title}\u0000${labelOf(mix) ?? ''}`;
    byLook.set(look, [...(byLook.get(look) ?? []), mix]);
  }
  const needing = new Set<string>();
  for (const group of byLook.values()) {
    if (group.length < 2) {
      continue;
    }
    for (const mix of group) {
      if (mixSizeName(mix)) {
        needing.add(mix.uuid);
      }
    }
  }
  return needing;
}

function isCrowdFavorites(candidate: HeroCandidate): boolean {
  return candidate.icon === CROWD_FAVORITES_ICON || candidate.name.startsWith(CROWD_FAVORITES_LABEL);
}

/**
 * The one Boardsesh list the hub puts up front: Crowd Favorites for the board,
 * the one that best fits the climber's board (size, then angle), else the most
 * saved Crowd Favorites. With no Crowd Favorites, the kind of the most saved list
 * Boardsesh made, again the one that best fits: More from Boardsesh leaves the
 * pick's whole group off, so a pick at another angle would hide the climber's.
 * The candidates come most saved first. Null when Boardsesh made nothing here.
 */
export function pickDiscoverHero<Candidate extends HeroCandidate>(
  candidates: readonly Candidate[],
  preference: MixPreference,
): Candidate | null {
  const first = candidates[0];
  if (!first) {
    return null;
  }
  const hasCrowdFavorites = candidates.some(isCrowdFavorites);
  const firstKind = generatedPlaylistDisplay(first.name).title;
  let best: { candidate: Candidate; fit: number } | null = null;
  for (const candidate of candidates) {
    const inKind = hasCrowdFavorites
      ? isCrowdFavorites(candidate)
      : generatedPlaylistDisplay(candidate.name).title === firstKind;
    if (!inKind) {
      continue;
    }
    const fit = mixFit(candidate, preference);
    if (!best || fit > best.fit) {
      best = { candidate, fit };
    }
  }
  return best?.candidate ?? first;
}

/** Two parts so a card can keep the grade whole and shorten only what follows it. */
export type DiscoverMutedLine = {
  /** The grade band, "V4–V6". Never shortened: a V-grade always shows its number. */
  grade: string | null;
  /** What follows the grade: the creator, the board, or a Boardsesh list's angle. */
  detail: string | null;
};

/**
 * The one muted line under a Discover card (#8387): grade first, then who made
 * it. On a widened scope the board replaces the creator, since that is what
 * tells two lists apart once several boards share a shelf.
 */
export function discoverMutedLine({
  grade,
  byline,
  boardLabel,
  widened,
}: {
  grade: string | null | undefined;
  /** Who made it ("DynoKing"), or for a Boardsesh list the angle it was built at ("40°"). */
  byline: string | null | undefined;
  /** The playlist's board ("Tension 2 Mirror"); only read on a widened scope. */
  boardLabel: string | null | undefined;
  widened: boolean;
}): DiscoverMutedLine {
  const detail = widened ? (boardLabel ?? byline) : byline;
  return { grade: grade || null, detail: detail || null };
}

/** The muted line as one string, for a screen reader or a test: "V4–V6 · DynoKing". */
export function joinDiscoverMutedLine(line: DiscoverMutedLine): string {
  return [line.grade, line.detail].filter(Boolean).join(' · ');
}
