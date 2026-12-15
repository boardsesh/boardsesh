import { sql, type Column, type SQL } from 'drizzle-orm';
import { boardseshTicks } from '../../schema';

/**
 * When a tick's content last changed: `COALESCE(edited_at, updated_at)`.
 *
 * `updated_at` is the offline-sync cursor, so it also moves when only
 * `session_id` changes (an inferred-session regroup must reach phones).
 * `edited_at` is trigger-owned (migration 0374) and does not: a session-only
 * change carries the previous value forward. It is NULL on insert and on rows
 * untouched since the column arrived, which is why readers fall back to
 * `updated_at`.
 *
 * Every provider edit-clobber guard ("edited here since the last
 * Aurora/Kilter sync?") must compare this, never bare `updated_at`. Raw-SQL
 * guards spell it `COALESCE(t.edited_at, t.updated_at)`. Mapped like
 * `updated_at`, so the selected value has the same string shape as the
 * `*_synced_at` it is compared with.
 *
 * Takes the columns structurally so a drizzle alias of the table works too.
 */
export function tickEditedAt(ticks: { editedAt: Column; updatedAt: Column } = boardseshTicks): SQL<string> {
  // mapWith(Column) loses the data type for a structural Column; it is updated_at's string.
  return sql`COALESCE(${ticks.editedAt}, ${ticks.updatedAt})`.mapWith(ticks.updatedAt) as SQL<string>;
}
