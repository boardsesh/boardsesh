import type { WorkerTableGrant } from './job-queue-schema';

/**
 * What `export-board-snapshots` reads on top of the rest of the batch list. It
 * writes nothing. The per-layout artifacts read board_climbs, board_climb_stats and
 * board_climb_grades (in that list); the catalogue artifact reads every
 * CATALOG_SNAPSHOT_TABLES entry. Its deletion replay observer also needs
 * pg_read_all_stats, a predefined role this migrator cannot grant: the admin grants
 * it when provisioning the login (docs/backend/background-workers.md).
 */
export const BOARD_SNAPSHOT_GRANTS: readonly WorkerTableGrant[] = [
  { table: 'board_products', privileges: ['SELECT'] },
  { table: 'board_layouts', privileges: ['SELECT'] },
  { table: 'board_product_sizes', privileges: ['SELECT'] },
  { table: 'board_placement_roles', privileges: ['SELECT'] },
  { table: 'board_leds', privileges: ['SELECT'] },
  { table: 'board_kits', privileges: ['SELECT'] },
  { table: 'board_difficulty_grades', privileges: ['SELECT'] },
  { table: 'board_attempts', privileges: ['SELECT'] },
  // Origin columns let the exporter exclude user-attached links from the
  // immutable public catalogue. They stay outside CATALOG_SNAPSHOT_COLUMNS.
  // A newly approved output column also needs a grant here or the export
  // fails. job-queue-roles-snapshots.test.ts checks the restricted projection.
  {
    table: 'board_beta_links',
    privileges: ['SELECT'],
    columns: [
      'board_type',
      'climb_uuid',
      'link',
      'foreign_username',
      'angle',
      'thumbnail',
      'is_listed',
      'created_at',
      'shortcode',
      'video_identity',
      'created_by_user_id',
      'tick_uuid',
      'board_id',
    ],
  },
  // The links that are off, to leave them out of the catalogue. Never whose log one
  // hung on or which admin took it off, and nothing of the reports. Granted with the
  // table's own migration, ahead of the exporter that reads it.
  {
    table: 'beta_link_removals',
    privileges: ['SELECT'],
    columns: ['video_identity', 'board_type', 'climb_uuid', 'reason'],
  },
];
