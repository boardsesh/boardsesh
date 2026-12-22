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
  rows: GymRowModel[];
  /** The gym page a row opens: its uuid, by row key (the slug). */
  uuidByKey: ReadonlyMap<string, string>;
};

export function allListingsResult(
  results: readonly GymFinderGym[],
  snapshot: DecodedGymSnapshot | null,
  context: GymModelContext,
): AllListingsResult {
  const rows: GymRowModel[] = [];
  const uuidByKey = new Map<string, string>();
  for (const result of results) {
    if (!result.slug || uuidByKey.has(result.slug)) {
      continue;
    }
    const pinned = snapshot?.bySlug.get(result.slug) ?? finderGymFromSearch(result);
    // No pin: a stand-in position the row never measures from.
    const gym = pinned ?? finderGymFromSearch({ ...result, latitude: 0, longitude: 0 });
    if (!gym) {
      continue;
    }
    rows.push(deriveGymRowModel(gym, pinned ? context : { ...context, origin: null }));
    uuidByKey.set(result.slug, result.uuid);
  }
  return { rows, uuidByKey };
}

/**
 * What the panel says under the listings' header: loading, a failed read with
 * Retry, or that the server has nothing by that name either (with Add your
 * gym). Null once there are rows to show.
 */
export function allListingsMessage(
  status: 'loading' | 'error' | 'ready',
  rowCount: number,
  query: string,
): FinderState | null {
  const state = GYM_FINDER_COPY.state;
  const quiet = { notice: null, prompt: null };
  if (status === 'loading') {
    return { key: 'loading', title: copy(state.loading), body: null, actions: [], ...quiet };
  }
  if (status === 'error') {
    return { key: 'error', title: copy(state.errorTitle), body: copy(state.errorBody), actions: ['retry'], ...quiet };
  }
  if (rowCount > 0) {
    return null;
  }
  return { key: 'noMatch', title: copy(state.allListingsEmpty, { query }), body: null, actions: ['addGym'], ...quiet };
}
