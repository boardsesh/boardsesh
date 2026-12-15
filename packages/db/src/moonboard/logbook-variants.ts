import { and, eq } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type postgres from 'postgres';
import { boardseshTicks } from '../schema/app/ascents.js';
import { catalogClimbUuid } from './identity.js';
import type { MoonLogRow } from './types.js';
import { moonBoardVariantMethod } from './variant-alias.js';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

// =============================================================================
// Ticks logged on a method variant
// =============================================================================
// The catalogue import resolves a MoonBoard method variant ("No kickboard") to
// its twin's climb and records the method in the alias source. The logbook
// import keeps the tick on the twin and adds one line to its comment, so the
// climber can still see which version they logged. The comment is the
// climber's own text: the line is appended, never written over it, and never
// twice.
// =============================================================================

/** The tick comment limit the app enforces on edits. */
export const TICK_COMMENT_MAX_LENGTH = 2000;

// The method names as MoonBoard shows them. The comment is stored text, not a
// localised label, so this one line stays in English like the problem names.
const METHOD_LABELS: Readonly<Record<string, string>> = {
  method_no_kickboard: 'No kickboard',
  method_footless: 'Footless',
  method_footless_kickboard: 'Footless + kickboard',
};

/** The comment line for an entry logged on a method variant, or undefined for any other entry. */
export function variantTickNote(row: MoonLogRow, sourceByAlias: ReadonlyMap<string, string>): string | undefined {
  const method = moonBoardVariantMethod(sourceByAlias.get(catalogClimbUuid({ id: row.problemId })));
  const label = method ? METHOD_LABELS[method] : undefined;
  return label ? `Logged on MoonBoard as the ${label} version` : undefined;
}

/**
 * The comment with the note on a line of its own after the climber's text. It
 * stays as it is when the note is already there, or when adding it would pass
 * the length limit: the climber's words come first.
 */
export function withVariantNote(comment: string, note: string | undefined): string {
  if (!note || comment.includes(note)) {
    return comment;
  }
  const appended = comment ? `${comment}\n${note}` : note;
  return appended.length > TICK_COMMENT_MAX_LENGTH ? comment : appended;
}

/**
 * Whether this login may read and change tick comments. A login without both
 * column rights links the tick and leaves its comment alone. The entry's
 * receipt is written either way, so a later run with the rights does not go
 * back and add the line to that tick.
 */
export async function canAppendTickComments(connection: postgres.TransactionSql): Promise<boolean> {
  const [privileges] = await connection<{ allowed: boolean }[]>`
    SELECT has_column_privilege('boardsesh_ticks', 'comment', 'SELECT')
      AND has_column_privilege('boardsesh_ticks', 'comment', 'UPDATE') AS allowed`;
  return privileges.allowed;
}

/**
 * Append the note to a tick the climber already logged. The caller holds the
 * tick's row lock from the candidate read, so the comment cannot change between
 * the read and the write.
 */
export async function appendVariantNote(db: DrizzleDb, userId: string, tickUuid: string, note: string): Promise<void> {
  const owned = and(eq(boardseshTicks.uuid, tickUuid), eq(boardseshTicks.userId, userId));
  const [tick] = await db.select({ comment: boardseshTicks.comment }).from(boardseshTicks).where(owned);
  const comment = tick?.comment ?? '';
  const appended = withVariantNote(comment, note);
  if (tick && appended !== comment) {
    await db.update(boardseshTicks).set({ comment: appended }).where(owned);
  }
}
