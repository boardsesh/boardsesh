import type postgres from 'postgres';
import { catalogClimbUuid } from './identity.js';
import type { MoonLogRow } from './types.js';
import { moonBoardVariantMethod } from './variant-alias.js';

// =============================================================================
// Ticks logged on a method variant
// =============================================================================
// The catalogue import resolves a MoonBoard method variant ("No kickboard") to
// its twin's climb and records the method in the alias source. The logbook
// import keeps the tick on the twin and adds one line to its comment, so the
// climber can still see which version they logged. The comment is the
// climber's own text: the line is appended, never written over it, and never
// twice.
//
// A new tick gets the line as it is inserted (withVariantNote). A tick the
// climber logged, which the import claims or links, gets it from the database
// function moonboard_note_variant_tick (migration
// moonboard_variant_tick_note): the import's login may not read tick comments,
// and appending needs a read. The function applies the same rules as
// withVariantNote and builds the same line from the method; the tests hold the
// two to each other.
// =============================================================================

/** The tick comment limit the app enforces on edits, in JavaScript string length. */
export const TICK_COMMENT_MAX_LENGTH = 2000;

// The method names as MoonBoard shows them. The comment is stored text, not a
// localised label, so this one line stays in English like the problem names.
// moonboard_note_variant_tick holds the same list.
const METHOD_LABELS: Readonly<Record<string, string>> = {
  method_no_kickboard: 'No kickboard',
  method_footless: 'Footless',
  method_footless_kickboard: 'Footless + kickboard',
};

/** The method token (`method_no_kickboard`, ...) and the comment line for an entry on a method variant. */
export type TickVariant = { method: string; note: string };

/** The variant an entry was logged on, or undefined for any other entry or an unknown method. */
export function tickVariant(row: MoonLogRow, sourceByAlias: ReadonlyMap<string, string>): TickVariant | undefined {
  const method = moonBoardVariantMethod(sourceByAlias.get(catalogClimbUuid({ id: row.problemId })));
  const label = method ? METHOD_LABELS[method] : undefined;
  return method && label ? { method, note: `Logged on MoonBoard as the ${label} version` } : undefined;
}

/** The comment line for an entry logged on a method variant, or undefined for any other entry. */
export function variantTickNote(row: MoonLogRow, sourceByAlias: ReadonlyMap<string, string>): string | undefined {
  return tickVariant(row, sourceByAlias)?.note;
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
 * Whether this login may note a variant on a claimed tick: the function exists
 * and the login holds EXECUTE on it. False before the migration has run or
 * before the operator has granted it, never an error.
 */
export async function canNoteVariantTicks(connection: postgres.TransactionSql): Promise<boolean> {
  const [privileges] = await connection<{ allowed: boolean }[]>`
    SELECT coalesce(has_function_privilege(
      to_regprocedure('moonboard_note_variant_tick(text,text,text)')::oid, 'EXECUTE'), false) AS allowed`;
  return privileges.allowed;
}

/**
 * Append the variant's line to a tick the climber already logged, by the
 * import's rules: once, after their words, and not past the length limit. The
 * caller holds the tick's row lock from the candidate read.
 */
export async function noteVariantOnTick(
  connection: postgres.TransactionSql,
  userId: string,
  tickUuid: string,
  method: string,
): Promise<void> {
  await connection`SELECT moonboard_note_variant_tick(${tickUuid}, ${userId}, ${method})`;
}
