import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

/**
 * One row (key `catalog`): who may write Kilter's catalog right now, and how far
 * the saved copy is known to be complete. docs/data/kilter-sync.md explains both.
 */
export const kilterCatalogControl = pgTable('kilter_catalog_control', {
  key: text('key').primaryKey(),
  ownerId: text('owner_id').notNull(),
  leaseUntil: timestamp('lease_until', { withTimezone: true }).notNull(),
  /** Start of the last full import, finished or not. Paces retries. */
  baselineStartedAt: timestamp('baseline_started_at', { withTimezone: true }),
  /** End of the last full import that finished. Null: no incremental refresh may run. */
  baselineCompletedAt: timestamp('baseline_completed_at', { withTimezone: true }),
  /** Climbs and counts are complete up to this moment; the next change request starts from it. */
  confirmedThrough: timestamp('confirmed_through', { withTimezone: true }),
  /** Hash of the layouts and placements that full import used. */
  mappingVersion: text('mapping_version'),
});

/** Kilter's product layouts as the last full import saw them, so a refresh can ask for changes without them. */
export const kilterCatalogLayouts = pgTable('kilter_catalog_layouts', {
  layoutUuid: text('layout_uuid').primaryKey(),
  layoutId: integer('layout_id').notNull(),
  productName: text('product_name').notNull(),
  edgeLeft: doublePrecision('edge_left').notNull(),
  edgeRight: doublePrecision('edge_right').notNull(),
  edgeBottom: doublePrecision('edge_bottom').notNull(),
  edgeTop: doublePrecision('edge_top').notNull(),
  isListed: boolean('is_listed').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// Structural copy of the wire statistic; the database package cannot depend on
// the provider importer. Keep upstream values here before quality conversion.
export type KilterCatalogSourceStatPayload = {
  climbUuid: string;
  angle: number;
  ascentCount: number;
  currentDifficultyId: number | null;
  difficultyAverage: number | null;
  qualityAverage: number | null;
  faUsername: string | null;
  faAt: string | null;
};

/**
 * What each Kilter climb last contributed to the climb it counts towards. Several
 * Kilter climbs can share one of ours, so a change to one needs the others' counts.
 */
export const kilterCatalogSourceStats = pgTable(
  'kilter_catalog_source_stats',
  {
    sourceUuid: text('source_uuid').notNull(),
    angle: integer('angle').notNull(),
    canonicalUuid: text('canonical_uuid').notNull(),
    payload: jsonb('payload').$type<KilterCatalogSourceStatPayload>().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.sourceUuid, table.angle] }),
    check('kilter_catalog_source_stats_lower_uuid', sql`${table.sourceUuid} = lower(${table.sourceUuid})`),
    index('kilter_catalog_source_stats_canonical_idx').on(table.canonicalUuid, table.angle),
  ],
);
