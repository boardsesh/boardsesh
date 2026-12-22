/**
 * The finder's filters, counted on the device over the gyms in view: no query
 * per change, and the same numbers on web and app.
 *
 * `@boardsesh/gym-filters` keeps the board cascade (one type, then layout, then
 * size) and its option lists; this module adds what the finder needs on top:
 * - Setup filters (layout, size, angle) match only confirmed setups (verdict
 *   §4.1). "Include gyms that haven't confirmed their setup" lets the rest through.
 * - Angle is "adjustable" or "fixed", read only from an Aurora crawl. There is no
 *   degree filter: 40° is a default on most rows, not a fact.
 * - Home walls are hidden unless "Show home walls" is on; your own gyms never are.
 * - Counts are gyms, never people.
 */
import { buildLayoutOptions, buildSizeOptions, setBoardTypesFilter, type GymBoardFilter } from '@boardsesh/gym-filters';
import type { BoardName } from '@boardsesh/shared-schema';
import { FINDER_BOARD_TYPES, isHiddenHomeWall, type FinderBoard, type FinderGym } from './finder-gym';

export type AngleStateFilter = 'adjustable' | 'fixed';

/** The board cascade without its degree filter, plus the finder's own switches. */
export interface GymFinderFilter extends Omit<GymBoardFilter, 'angles'> {
  angleStates?: AngleStateFilter[];
  includeUnconfirmed?: boolean;
  showHomeWalls?: boolean;
}

export function hasActiveFinderFilter(filter: GymFinderFilter): boolean {
  return (
    (filter.boardTypes?.length ?? 0) > 0 ||
    (filter.layoutIds?.length ?? 0) > 0 ||
    (filter.sizeIds?.length ?? 0) > 0 ||
    (filter.angleStates?.length ?? 0) > 0 ||
    filter.multiBoardTypeOnly === true ||
    filter.showHomeWalls === true
  );
}

/**
 * Filters in force, for the Filters chip's badge ("Filters · 2"): each board
 * type, then one per setup facet in use, then each switch. "Include gyms that
 * haven't confirmed" widens a setup filter rather than adding one, so it is
 * not counted.
 */
export function activeFinderFilterCount(filter: GymFinderFilter): number {
  const setupFacets = [filter.layoutIds, filter.sizeIds, filter.angleStates].filter((ids) => (ids?.length ?? 0) > 0);
  return (
    (filter.boardTypes?.length ?? 0) +
    setupFacets.length +
    (filter.multiBoardTypeOnly ? 1 : 0) +
    (filter.showHomeWalls ? 1 : 0)
  );
}

/** The gym-filters board-type rule, which also drops the angle states when the type changes. */
export function setFinderBoardTypes(filter: GymFinderFilter, boardTypes: BoardName[]): GymFinderFilter {
  const before = new Set(filter.boardTypes ?? []);
  const next: GymFinderFilter = setBoardTypesFilter(filter, boardTypes);
  const after = next.boardTypes ?? [];
  const unchanged = after.length === before.size && after.every((boardType) => before.has(boardType));
  return unchanged ? next : { ...next, angleStates: undefined, includeUnconfirmed: undefined };
}

export function toggleAngleState(filter: GymFinderFilter, angleState: AngleStateFilter): GymFinderFilter {
  const current = filter.angleStates ?? [];
  const next = current.includes(angleState)
    ? current.filter((state) => state !== angleState)
    : [...current, angleState];
  return { ...filter, angleStates: next.length > 0 ? next : undefined };
}

function hasSetupFilter(filter: GymFinderFilter): boolean {
  return (
    (filter.layoutIds?.length ?? 0) > 0 || (filter.sizeIds?.length ?? 0) > 0 || (filter.angleStates?.length ?? 0) > 0
  );
}

/** One board against the setup filters. An unknown fact passes only with "Include gyms that haven't confirmed". */
function boardMatchesSetup(board: FinderBoard, filter: GymFinderFilter): boolean {
  const lenient = filter.includeUnconfirmed === true;
  const { layoutIds, sizeIds, angleStates } = filter;
  if (layoutIds?.length) {
    if (!board.confirmed || board.layoutId === null) {
      if (!lenient) {
        return false;
      }
    } else if (!layoutIds.includes(board.layoutId)) {
      return false;
    }
  }
  if (sizeIds?.length) {
    if (!board.confirmed || board.sizeId === null) {
      if (!lenient) {
        return false;
      }
    } else if (!sizeIds.includes(board.sizeId)) {
      return false;
    }
  }
  if (angleStates?.length) {
    return board.angleState === null ? lenient : angleStates.includes(board.angleState);
  }
  return true;
}

/** Whether a gym passes the filter. Board facets must hold for one physical board, as on the server. */
export function gymMatchesFilter(gym: FinderGym, filter: GymFinderFilter): boolean {
  if (isHiddenHomeWall(gym) && !filter.showHomeWalls) {
    return false;
  }
  if (filter.multiBoardTypeOnly && gym.boardTypes.length < 2) {
    return false;
  }
  const boardTypes: readonly string[] = filter.boardTypes ?? [];
  if (boardTypes.length === 0) {
    return true;
  }
  const setup = boardTypes.length === 1 && hasSetupFilter(filter);
  return gym.boards.some(
    (board) => boardTypes.includes(board.boardType) && (!setup || boardMatchesSetup(board, filter)),
  );
}

export function applyFinderFilter(gyms: readonly FinderGym[], filter: GymFinderFilter): FinderGym[] {
  return gyms.filter((gym) => gymMatchesFilter(gym, filter));
}

export interface SetupFacetCounts {
  kind: 'counts';
  boardType: BoardName;
  layouts: { id: number; label: string; count: number }[];
  /** Only once exactly one layout is picked (sizes hang off a layout). */
  sizes: { label: string; sizeIds: number[]; count: number }[];
  /** Null when no crawled board of this type is in view, so the Angle row hides. */
  angleStates: Record<AngleStateFilter, number> | null;
  /** "Counts only boards with a confirmed setup: {{confirmed}} of {{total}} {{brand}} gyms here." */
  confirmedGyms: number;
  totalGyms: number;
}

export interface FinderFacetCounts {
  /** Gyms matching the whole filter: the "{{count}} gyms" under the Filters title. */
  matched: number;
  /** Gyms in view with every board filter off: "{{count}} without filters". */
  withoutFilters: number;
  /** Gyms in view with each board type, in finder order (zeros included, for dimming). */
  boardTypes: { boardType: BoardName; count: number }[];
  /**
   * With exactly one board type picked: the setup counts, or `moonboard` (no
   * setup section: "MoonBoard gyms don't list their set or angle yet."). Null otherwise.
   */
  setup: SetupFacetCounts | { kind: 'moonboard' } | null;
  /** Results if "Two or more board types" were on. */
  multiBoardType: number;
  /** Home walls in view that "Show home walls" would add (your own already show). */
  homeWalls: number;
}

function countSetup(gyms: readonly FinderGym[], filter: GymFinderFilter, boardType: BoardName): SetupFacetCounts {
  const layoutCounts = new Map<number, number>();
  const sizeCounts = new Map<number, Set<string>>();
  const angleCounts: Record<AngleStateFilter, number> = { adjustable: 0, fixed: 0 };
  let crawled = false;
  let confirmedGyms = 0;
  let totalGyms = 0;
  const selectedLayout = filter.layoutIds?.length === 1 ? filter.layoutIds[0] : null;
  for (const gym of gyms) {
    const boards = gym.boards.filter((board) => board.boardType === boardType);
    if (boards.length === 0) {
      continue;
    }
    totalGyms += 1;
    const confirmed = boards.filter((board) => board.confirmed);
    confirmedGyms += confirmed.length > 0 ? 1 : 0;
    crawled ||= boards.some((board) => board.src === 'a');
    const angleOnly = { angleStates: filter.angleStates };
    for (const layoutId of new Set(
      confirmed.filter((board) => boardMatchesSetup(board, angleOnly)).map((board) => board.layoutId),
    )) {
      if (layoutId !== null) {
        layoutCounts.set(layoutId, (layoutCounts.get(layoutId) ?? 0) + 1);
      }
    }
    for (const board of confirmed) {
      if (board.sizeId !== null && board.layoutId === selectedLayout && boardMatchesSetup(board, angleOnly)) {
        sizeCounts.set(board.sizeId, (sizeCounts.get(board.sizeId) ?? new Set()).add(gym.slug));
      }
    }
    const withoutAngle = { layoutIds: filter.layoutIds, sizeIds: filter.sizeIds };
    for (const state of ['adjustable', 'fixed'] as const) {
      if (boards.some((board) => board.angleState === state && boardMatchesSetup(board, withoutAngle))) {
        angleCounts[state] += 1;
      }
    }
  }
  const scoped: GymBoardFilter = { boardTypes: [boardType], layoutIds: filter.layoutIds };
  return {
    kind: 'counts',
    boardType,
    layouts: buildLayoutOptions(scoped).map((option) => ({ ...option, count: layoutCounts.get(option.id) ?? 0 })),
    sizes: buildSizeOptions(scoped).map((option) => {
      const gymsWithSize = new Set(option.sizeIds.flatMap((sizeId) => [...(sizeCounts.get(sizeId) ?? [])]));
      return { ...option, count: gymsWithSize.size };
    }),
    angleStates: crawled ? angleCounts : null,
    confirmedGyms,
    totalGyms,
  };
}

/**
 * Counts for the Filters view, over the gyms in view. Each facet is counted with
 * its own selection left out, so a count is what picking that option would show.
 * Setup counts include confirmed setups only, whatever the include switch says.
 */
export function facetCounts(gymsInView: readonly FinderGym[], filter: GymFinderFilter): FinderFacetCounts {
  const gymLevel = { showHomeWalls: filter.showHomeWalls, multiBoardTypeOnly: filter.multiBoardTypeOnly };
  const listed = applyFinderFilter(gymsInView, gymLevel);
  const boardTypes = FINDER_BOARD_TYPES.map((boardType) => ({
    boardType,
    count: listed.filter((gym) => gym.boardTypes.includes(boardType)).length,
  }));
  const sole = filter.boardTypes?.length === 1 ? filter.boardTypes[0] : null;
  let setup: FinderFacetCounts['setup'] = null;
  if (sole === 'moonboard') {
    setup = { kind: 'moonboard' };
  } else if (sole !== null) {
    setup = countSetup(listed, filter, sole);
  }
  return {
    matched: applyFinderFilter(gymsInView, filter).length,
    withoutFilters: applyFinderFilter(gymsInView, { showHomeWalls: filter.showHomeWalls }).length,
    boardTypes,
    setup,
    multiBoardType: applyFinderFilter(gymsInView, { ...filter, multiBoardTypeOnly: true }).length,
    homeWalls: applyFinderFilter(gymsInView.filter(isHiddenHomeWall), { ...filter, showHomeWalls: true }).length,
  };
}
