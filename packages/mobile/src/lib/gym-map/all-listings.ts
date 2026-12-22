// "Search all listings" (verdict §2.3, §4.1): the server's text search, for
// what the map leaves out. Other climbers' home walls come back labelled "Home
// wall" (the snapshot knows which they are), and gyms without a pin come back
// with no distance. A result opens the gym's page, never a pin.

import {
  GYM_FINDER_COPY,
  copy,
  deriveGymRowModel,
  type DecodedGymSnapshot,
  type FinderState,
  type GymModelContext,
  type GymRowModel,
} from '@boardsesh/gym-finder';
import type { GymFinderGym } from '@boardsesh/graphql/operations';
import { finderGymFromSearch } from './fallback-gyms';

export type AllListingsResult = {
  /** Nearest first, gyms without a pin last. */
  rows: GymRowModel[];
  /** The gym page a row opens: its uuid, by row key (the slug, or the uuid when a listing has none). */
  uuidByKey: ReadonlyMap<string, string>;
  /** How many the server matched, when that is more than it sent; null otherwise. */
  total: number | null;
};

/**
 * Rows for the server's answer. A gym the snapshot holds reads as the snapshot
 * has it; any other goes through `finderGymFromSearch`, which owns the home
 * wall label and the rounded point for those. Either way the row says what
 * the gym says (`homeWall`, `approximate`) and measures from the point it
 * carries, never a more precise one.
 */
export function allListingsResult(
  answer: { gyms: readonly GymFinderGym[]; totalCount: number },
  snapshot: DecodedGymSnapshot | null,
  context: GymModelContext,
): AllListingsResult {
  const rows: GymRowModel[] = [];
  const uuidByKey = new Map<string, string>();
  const seen = new Set<string>();
  for (const result of answer.gyms) {
    // A listing without a slug still has a page, opened by its uuid: that keys its row.
    const key = result.slug || result.uuid;
    if (seen.has(result.uuid) || uuidByKey.has(key)) {
      continue;
    }
    const listing = { ...result, slug: key };
    const pinned = (result.slug ? snapshot?.bySlug.get(result.slug) : undefined) ?? finderGymFromSearch(listing);
    // No pin: a stand-in position the row never measures from.
    const gym = pinned ?? finderGymFromSearch({ ...listing, latitude: 0, longitude: 0 });
    if (!gym) {
      continue;
    }
    rows.push({ ...deriveGymRowModel(gym, pinned ? context : { ...context, origin: null }), key });
    seen.add(result.uuid);
    uuidByKey.set(key, result.uuid);
  }
  // Stable: without a location every row keeps the server's order.
  rows.sort((left, right) => (left.distanceMeters ?? Infinity) - (right.distanceMeters ?? Infinity));
  return { rows, uuidByKey, total: answer.totalCount > answer.gyms.length ? answer.totalCount : null };
}

/**
 * What the panel says under the listings' header: loading, a failed read with
 * Retry, that the server has nothing by that name either (with Add your gym),
 * or that it matched more than it sent. Null otherwise.
 */
export function allListingsMessage(
  status: 'loading' | 'error' | 'ready',
  rowCount: number,
  query: string,
  total: number | null = null,
): FinderState | null {
  const state = GYM_FINDER_COPY.state;
  const quiet = { notice: null, prompt: null };
  if (status === 'loading') {
    return { key: 'loading', title: copy(state.loading), body: null, actions: [], ...quiet };
  }
  if (status === 'error') {
    return { key: 'error', title: copy(state.errorTitle), body: copy(state.errorBody), actions: ['retry'], ...quiet };
  }
  if (rowCount > 0 && total !== null) {
    const shown = copy(state.allListingsTruncated, { shown: rowCount, total });
    return { key: 'truncated', title: shown, body: null, actions: [], ...quiet };
  }
  if (rowCount > 0) {
    return null;
  }
  return { key: 'noMatch', title: copy(state.allListingsEmpty, { query }), body: null, actions: ['addGym'], ...quiet };
}
