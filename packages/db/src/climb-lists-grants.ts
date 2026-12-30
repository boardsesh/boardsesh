import type { WorkerTableGrant } from './job-queue-schema';

/** What the nightly climb-list jobs of the batch role write, besides reading the catalogue in the batch list. */
export const CLIMB_LISTS_GRANTS: readonly WorkerTableGrant[] = [
  // refresh-climb-neighbors: the lists, the per-board watermark and build
  // state, and the groups a full build has finished. It reads only
  // board_climbs besides these.
  { table: 'board_climb_neighbors', privileges: ['SELECT', 'INSERT', 'DELETE'] },
  { table: 'board_climb_neighbor_runs', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
  { table: 'board_climb_neighbor_group_runs', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
  // refresh-climb-trending: the rising climbs, the daily app counts behind
  // them and its progress per board (docs/data/trending.md).
  { table: 'board_climb_trending', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
  { table: 'board_climb_ascent_days', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
  { table: 'board_climb_trending_runs', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
];
