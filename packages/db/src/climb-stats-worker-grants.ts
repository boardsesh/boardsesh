import type { WorkerTableGrant } from './job-queue-schema';
import { RECOMPUTE_VOTE_GRADE_GRANTS } from './provider-sync-grants';

/**
 * What `climb-stats-self-heal` reads and writes: the stale-key scan and the
 * bulk recompute (`climb-stats/self-heal.ts`, `recompute.ts`). Column grants
 * keep the tick notes, comments and the rest of a climber's row out of reach.
 */
export const CLIMB_STATS_SELF_HEAL_GRANTS: readonly WorkerTableGrant[] = [
  {
    table: 'boardsesh_ticks',
    privileges: ['SELECT'],
    columns: [
      'id',
      'user_id',
      'board_type',
      'climb_uuid',
      'angle',
      'status',
      'origin',
      'quality',
      'difficulty',
      'climbed_at',
      'updated_at',
      'kilter_id',
      'kilter_synced_at',
      'kilter_detached_at',
      // Unused since the holds-epoch rule was removed (#6023); a worker image
      // from before that still reads it. Goes when the column is dropped.
      'climb_revision',
    ],
  },
  {
    table: 'board_climbs',
    privileges: ['SELECT'],
    // `holds_revision_number`: unused since the holds-epoch rule was removed
    // (#6023), kept for a worker image from before that. Goes with the column.
    columns: ['uuid', 'board_type', 'user_id', 'holds_revision_number'],
  },
  // The repair reads only aggregate inputs. No identities, comments or provider IDs.
  {
    table: 'board_climb_ratings',
    privileges: ['SELECT'],
    columns: [
      'board_type',
      'climb_uuid',
      'angle',
      'rating',
      'rating_updated_at',
      'rating_origin',
      'difficulty',
      'difficulty_updated_at',
      'difficulty_origin',
      'kilter_detached_at',
    ],
  },
  { table: 'board_climb_stats', privileges: ['SELECT', 'INSERT', 'UPDATE'] },
  // Pending keys a stopped worker left behind: read `FOR UPDATE SKIP LOCKED`
  // (which needs UPDATE), recomputed, deleted. The tick scan's recompute also
  // upserts a marker for each of its keys first (INSERT) to hold its lock.
  { table: 'climb_stats_recompute_pending', privileges: ['SELECT', 'INSERT', 'UPDATE', 'DELETE'] },
  // The first ascensionist's crown: COALESCE(display_name, name).
  { table: 'users', privileges: ['SELECT'], columns: ['id', 'name'] },
  { table: 'user_profiles', privileges: ['SELECT'], columns: ['user_id', 'display_name'] },
  ...RECOMPUTE_VOTE_GRADE_GRANTS,
];
