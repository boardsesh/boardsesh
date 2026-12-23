import type { BoardName, Gym, UserBoard } from '@boardsesh/shared-schema';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import type { GymBoardFilter } from '@boardsesh/gym-filters';
import type { GymMapMarker } from './GymMap';

// One flat, heterogeneous row list for the gym panel's FlashList. The gyms are
// flattened into one virtualized array; the expanded gym carries its own (tiny,
// ≤~5) board list so it renders as one cohesive rounded card — only ever one gym
// is expanded at a time, so this is not a virtualization concern. `kind` drives
// FlashList's getItemType.

/** A finder gym plus the board types it may show (visible types, summary order). */
export type FinderGym = GymFinderGym & { boardTypes: BoardName[] };

export type GymListRow =
  | { kind: 'sectionHeader'; key: string; label: string }
  | { kind: 'loading'; key: string }
  | { kind: 'empty'; key: string; label: string }
  /** The lookup failed and nothing is on screen: never "No gyms nearby yet". */
  | { kind: 'error'; key: string; title: string; detail: string; retryLabel: string; onRetry: () => void }
  /** A line under the rows, e.g. "Showing the 50 closest of 112". */
  | { kind: 'notice'; key: string; label: string }
  | {
      kind: 'gym';
      key: string;
      gym: FinderGym;
      /** The address, or null without one. */
      subtitle: string | null;
      /** "2.3 km" from the climber or the searched place, or null with neither. */
      distance: string | null;
      expanded: boolean;
      selected: boolean;
      /** The expanded gym's boards; empty for a folded gym. */
      boards: UserBoard[];
      /** The expanded gym's roster has not settled (loading or failed): don't claim "no boards". */
      boardsPending: boolean;
      /** The expanded gym's full record (`canClaim`, `canEdit`, website), once loaded. */
      detail: Gym | null;
    };

export type GymListLabels = {
  gymsSection: string;
  empty: string;
  loadFailed: string;
  loadFailedDetail: string;
  retry: string;
  truncated: (shown: number, total: number) => string;
};

type BuildGymListRowsArgs = {
  gyms: FinderGym[];
  expandedGymUuid: string | null;
  /** The expanded gym's own linked boards (already narrowed by the chip filters). */
  expandedGymBoards?: readonly UserBoard[];
  /** True while the roster query is loading or has failed with nothing to show. */
  expandedGymBoardsPending?: boolean;
  /** The expanded gym's full record, read lazily for that one gym. */
  expandedGymDetail?: Gym | null;
  /** The selected gym (mirrors the map pin) — drives the row accent. */
  selectedId: string | null;
  gymsLoading: boolean;
  /** The last lookup failed. With gyms still on screen the status pill says so instead. */
  loadFailed?: boolean;
  onRetry?: () => void;
  /**
   * How many gyms matched in all, when that is more than the page holds and the
   * page is the closest ones (a proximity read). Null otherwise.
   */
  truncatedTotal?: number | null;
  distanceFor: (gym: FinderGym) => string | null;
  labels: GymListLabels;
};

const noRetry = () => undefined;

/**
 * Applies the board-type / layout / size chips to a gym's roster, as the server
 * does for the gym search. Angles are deliberately not filtered (this screen
 * never sends them). The name filter is skipped on purpose: it matched
 * the gym, and a gym's boards need not share its name.
 */
export function filterBoardsByChips(boards: readonly UserBoard[], filter: GymBoardFilter): UserBoard[] {
  const { boardTypes, layoutIds, sizeIds } = filter;
  return boards.filter(
    (board) =>
      (!boardTypes?.length || (boardTypes as string[]).includes(board.boardType)) &&
      (!layoutIds?.length || layoutIds.includes(board.layoutId)) &&
      (!sizeIds?.length || sizeIds.includes(board.sizeId)),
  );
}

/** Board types in the order the summaries list them, once each. */
export function boardTypesFromSummaries(gym: GymFinderGym): BoardName[] {
  return [...new Set(gym.boardSummaries.map((summary) => summary.boardType as BoardName))];
}

/** A pin for every gym that has coordinates, in list order. */
export function gymMapMarkers(gyms: readonly FinderGym[]): GymMapMarker[] {
  return gyms
    .filter((gym) => Number.isFinite(gym.latitude) && Number.isFinite(gym.longitude))
    .map((gym) => ({
      id: gym.uuid,
      latitude: gym.latitude as number,
      longitude: gym.longitude as number,
      name: gym.name,
    }));
}

function statusRow(args: BuildGymListRowsArgs): GymListRow | null {
  const { gyms, gymsLoading, loadFailed = false, labels } = args;
  if (gyms.length > 0) {
    return null;
  }
  if (gymsLoading) {
    return { kind: 'loading', key: 'loading' };
  }
  if (loadFailed) {
    return {
      kind: 'error',
      key: 'error',
      title: labels.loadFailed,
      detail: labels.loadFailedDetail,
      retryLabel: labels.retry,
      onRetry: args.onRetry ?? noRetry,
    };
  }
  return { kind: 'empty', key: 'empty', label: labels.empty };
}

export function buildGymListRows(args: BuildGymListRowsArgs): GymListRow[] {
  const { gyms, expandedGymUuid, selectedId, truncatedTotal = null, distanceFor, labels } = args;
  const rows: GymListRow[] = [{ kind: 'sectionHeader', key: 'sh:gyms', label: labels.gymsSection }];
  const status = statusRow(args);
  if (status) {
    rows.push(status);
  }

  for (const gym of gyms) {
    const expanded = expandedGymUuid === gym.uuid;
    rows.push({
      kind: 'gym',
      key: `gym:${gym.uuid}`,
      gym,
      subtitle: gym.address?.trim() || null,
      distance: distanceFor(gym),
      expanded,
      selected: selectedId === gym.uuid,
      boards: expanded ? [...(args.expandedGymBoards ?? [])] : [],
      boardsPending: expanded && (args.expandedGymBoardsPending ?? false),
      detail: expanded ? (args.expandedGymDetail ?? null) : null,
    });
  }

  if (truncatedTotal !== null && gyms.length > 0 && truncatedTotal > gyms.length) {
    rows.push({ kind: 'notice', key: 'truncated', label: labels.truncated(gyms.length, truncatedTotal) });
  }

  return rows;
}

/** Index of the row carrying a given key (for scrollToIndex on a marker tap). O(n) once per tap. */
export function findRowIndex(rows: GymListRow[], key: string): number {
  return rows.findIndex((row) => row.key === key);
}
