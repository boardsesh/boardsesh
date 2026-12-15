/**
 * The undo list for repair-tick-edited-at.ts: its CSV format, and putting the old
 * edited_at back from it.
 *
 * Only ticks that still hold the value the repair wrote are restored. A tick a later
 * content edit, provider correction or regroup-with-edit changed keeps its newer value,
 * and whatever content a provider sync wrote after the repair stays: the undo restores the
 * edit guard, not the tick.
 */

import { sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { rowsFromResult } from '@boardsesh/db/client';
import { acquireUserTickMutationLock } from '@boardsesh/db/queries';
import { db } from '../db/client';
import { logger } from '../utils/logger';

const LOG = '[repair-tick-edited-at]';

export const UNDO_HEADER = 'id,uuid,old_edited_at,new_edited_at,user_id';

export type UndoRow = { id: string; uuid: string; oldEditedAt: string | null; newEditedAt: string; userId: string };

/** One CSV line. user_id goes last, so a comma inside it stays inside it. An empty old value is NULL. */
export function undoLine(row: UndoRow): string {
  return `${row.id},${row.uuid},${row.oldEditedAt ?? ''},${row.newEditedAt},${row.userId}\n`;
}

/** Parse an undo list. Fails on any line it cannot read rather than skipping it. */
export function readUndoFile(path: string): UndoRow[] {
  const [header, ...lines] = readFileSync(path, 'utf8').split('\n');
  if (header !== UNDO_HEADER) {
    throw new Error(`${path} is not a repair undo list (header ${JSON.stringify(header)})`);
  }
  return lines
    .filter((line) => line !== '')
    .map((line, index) => {
      const [id, uuid, oldEditedAt, newEditedAt, ...userId] = line.split(',');
      if (!/^\d+$/.test(id ?? '') || !uuid || !newEditedAt || userId.length === 0) {
        throw new Error(`${path}:${index + 2} cannot be read: ${line}`);
      }
      return { id, uuid, oldEditedAt: oldEditedAt || null, newEditedAt, userId: userId.join(',') };
    });
}

/** Restore (or, without `apply`, count) one climber's rows in one transaction. */
export async function undoClimber(userId: string, rows: UndoRow[], apply: boolean): Promise<number> {
  const values = sql.join(
    rows.map((row) => sql`(${row.id}::bigint, ${row.oldEditedAt}::timestamp, ${row.newEditedAt}::timestamp)`),
    sql`, `,
  );
  return db.transaction(async (tx) => {
    await acquireUserTickMutationLock(tx, userId);
    if (!apply) {
      const [{ count }] = rowsFromResult<{ count: number }>(
        await tx.execute(sql`
          SELECT count(*)::int AS count
            FROM boardsesh_ticks t JOIN (VALUES ${values}) AS u(id, old, new) ON t.id = u.id
           WHERE t.user_id = ${userId} AND t.edited_at = u.new
        `),
      );
      return count;
    }
    // The same setting the repair used: the triggers keep the value and leave updated_at
    // and logbook_changes alone.
    await tx.execute(sql`SET LOCAL boardsesh.tick_edited_at_repair = 'on'`);
    const restored = rowsFromResult<{ id: number }>(
      await tx.execute(sql`
        UPDATE boardsesh_ticks t SET edited_at = u.old
          FROM (VALUES ${values}) AS u(id, old, new)
         WHERE t.id = u.id AND t.user_id = ${userId} AND t.edited_at = u.new
        RETURNING t.id
      `),
    );
    return restored.length;
  });
}

/** Put a whole undo list back, climber by climber, `batchSize` rows per transaction. */
export async function undoRepair(
  path: string,
  options: { apply: boolean; batchSize: number; delayMs: number },
): Promise<number> {
  const rows = readUndoFile(path);
  const byClimber = new Map<string, UndoRow[]>();
  for (const row of rows) {
    const climberRows = byClimber.get(row.userId) ?? [];
    climberRows.push(row);
    byClimber.set(row.userId, climberRows);
  }
  logger.info(
    `${LOG} ${options.apply ? 'UNDOING' : 'SIMULATING UNDO'} from ${path}: ` +
      `${rows.length} tick(s), ${byClimber.size} climber(s)`,
  );

  let restored = 0;
  let failed = 0;
  for (const [userId, climberRows] of byClimber) {
    try {
      for (let start = 0; start < climberRows.length; start += options.batchSize) {
        restored += await undoClimber(userId, climberRows.slice(start, start + options.batchSize), options.apply);
        await new Promise((done) => setTimeout(done, options.delayMs));
      }
    } catch (error) {
      failed++;
      logger.error(`${LOG} undo ${userId} failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  logger.info(
    `${LOG} undo ${options.apply ? 'restored' : 'would restore'} ${restored} of ${rows.length} tick(s); ` +
      `${rows.length - restored} changed since the repair and keep their newer value; ${failed} failure(s)`,
  );
  if (!options.apply) {
    logger.info(`${LOG} simulation: nothing was written. Re-run with --apply to restore.`);
  }
  return failed > 0 ? 1 : 0;
}
