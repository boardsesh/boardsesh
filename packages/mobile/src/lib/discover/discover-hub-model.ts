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
 * liked and starred first (the lists they reach for most), then what they set,
 * their projects and their most repeated.
 */
export const PERSONAL_SMART_PLAYLIST_TYPES: readonly SmartPlaylistType[] = [
  'LIKED_CLIMBS',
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
 * The quick grid: saved playlists first, then the climber's own (a playlist they
 * saved is not repeated, and one of their own with no climbs yet is left for the
 * library), then their smart lists. Smart lists with climbs fill any room left;
 * empty ones only fill up to two rows, so a climber with nothing saved yet still
 * gets their Liked and Five Stars lists to start from.
 */
export function buildQuickGridTiles<Playlist extends QuickGridPlaylist>({
  saved,
  own,
  smart,
  limit = QUICK_GRID_LIMIT,
}: {
  saved: readonly Playlist[];
  own: readonly Playlist[];
  /** The personal smart lists with their counts, in grid order. */
  smart: readonly QuickGridSmartList[];
  limit?: number;
}): QuickGridTile<Playlist>[] {
  const tiles: QuickGridTile<Playlist>[] = [];
  const seen = new Set<string>();
  for (const playlist of saved) {
    if (tiles.length >= limit) return tiles;
    if (seen.has(playlist.uuid)) continue;
    seen.add(playlist.uuid);
    tiles.push({ kind: 'saved', playlist });
  }
  for (const playlist of own) {
    if (tiles.length >= limit) return tiles;
    if (seen.has(playlist.uuid) || playlist.climbCount === 0) continue;
    seen.add(playlist.uuid);
    tiles.push({ kind: 'own', playlist });
  }
  for (const smartList of smart) {
    if (tiles.length >= limit) return tiles;
    if (smartList.count > 0) tiles.push({ kind: 'smart', smart: smartList });
  }
  const emptyFill = Math.min(limit, QUICK_GRID_EMPTY_FILL);
  for (const smartList of smart) {
    if (tiles.length >= emptyFill) break;
    if (smartList.count <= 0) tiles.push({ kind: 'smart', smart: smartList });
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

export type HeroCandidate = { uuid: string; name: string; icon?: string | null };

/** What `withoutRepeatedLists` compares. */
export type RepeatablePlaylist = { creatorId: string; name: string };

/**
 * A community shelf with one list per creator and name: the same climber's
 * "Kids" twice (one per board, or saved over) reads as a bug, not as choice.
 * Names compare without case or edge spaces. The first, most saved or newest
 * by the shelf's order, stays.
 */
export function withoutRepeatedLists<Playlist extends RepeatablePlaylist>(playlists: readonly Playlist[]): Playlist[] {
  const seen = new Set<string>();
  return playlists.filter((playlist) => {
    const key = `${playlist.creatorId}\u0000${playlist.name.trim().toLocaleLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** What `mixesForAngle` reads. */
export type AngledMix = { name: string; boardType: string; layoutId?: number | null };

/**
 * One Boardsesh list's kind and board, without its angle:
 * "Crowd Favorites · Kilter Original 8 x 12 @ 40°" and its 45° copy share a key,
 * the 12 x 12 list does not. The size stays in the key because a climber on an
 * 8 x 12 board can't climb everything on a 12 x 12 list.
 */
export function mixGroupKey(mix: AngledMix): string {
  return `${mix.boardType}:${mix.layoutId ?? ''}:${mix.name.replace(GENERATED_ANGLE, '').trimEnd()}`;
}

/**
 * One Boardsesh list per kind and board: the one built at the climber's angle,
 * else the first (the most saved). Boardsesh builds each kind at several angles,
 * so without this a shelf read "Fresh, Hidden Gems, Fresh". Lists keep their
 * order. Without an angle, the first of each kind stays.
 */
export function mixesForAngle<Mix extends AngledMix>(mixes: readonly Mix[], angle: number | null | undefined): Mix[] {
  const chosen = new Map<string, Mix>();
  for (const mix of mixes) {
    const key = mixGroupKey(mix);
    const current = chosen.get(key);
    if (!current) {
      chosen.set(key, mix);
      continue;
    }
    const currentAtAngle = angle != null && generatedPlaylistDisplay(current.name).angle === angle;
    if (!currentAtAngle && angle != null && generatedPlaylistDisplay(mix.name).angle === angle) chosen.set(key, mix);
  }
  const kept = new Set(chosen.values());
  return mixes.filter((mix) => kept.has(mix));
}

function isCrowdFavorites(candidate: HeroCandidate): boolean {
  return candidate.icon === CROWD_FAVORITES_ICON || candidate.name.startsWith(CROWD_FAVORITES_LABEL);
}

/**
 * The one Boardsesh list the hub puts up front: Crowd Favorites for the board,
 * at the climber's angle when Boardsesh builds one there, else the most saved
 * Crowd Favorites, else the most saved list Boardsesh made. The candidates come
 * most saved first. Null when Boardsesh made nothing here.
 */
export function pickDiscoverHero<Candidate extends HeroCandidate>(
  candidates: readonly Candidate[],
  angle: number | null | undefined,
): Candidate | null {
  const crowdFavorites = candidates.filter(isCrowdFavorites);
  if (angle != null) {
    const atAngle = crowdFavorites.find((candidate) => generatedPlaylistDisplay(candidate.name).angle === angle);
    if (atAngle) return atAngle;
  }
  return crowdFavorites[0] ?? candidates[0] ?? null;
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
