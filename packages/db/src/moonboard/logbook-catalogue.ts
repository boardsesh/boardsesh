import type postgres from 'postgres';
import { catalogClimbUuid, HOLDSETUP_TO_LAYOUT, terminalCanonicalUuid } from './identity.js';
import { MoonBoardLogbookNeedsAttention } from './errors.js';
import type { MoonLogRow } from './types.js';

export type ResolvedLogRow = { row: MoonLogRow; canonical: string };
/**
 * A row the catalogue cannot place yet. `canonical` is set when its alias
 * exists but the climb is not catalogued on that setup or angle.
 */
export type WaitingLogRow = { row: MoonLogRow; canonical?: string };

/**
 * Join each logbook row to its canonical Boardsesh climb: the problem id's
 * catalogue uuid, followed through `board_climb_aliases`, which must exist on
 * the hold setup's layout with statistics at the row's angle.
 *
 * A row the catalogue cannot place yet (no alias for the problem, or no climb on
 * that layout and angle) is left out rather than holding the job. The caller
 * writes no receipt for it, so a retry of the same snapshot imports it once the
 * catalogue has the climb. Its problem id is returned, unique and ascending,
 * and the row itself in `waiting`, so matching can tell which days it may join.
 * An alias chain that loops is a broken catalogue, not a gap, and still throws.
 */
export async function resolveCatalogueClimbs(
  connection: postgres.TransactionSql,
  pending: readonly MoonLogRow[],
  byAlias: ReadonlyMap<string, string>,
): Promise<{ resolved: ResolvedLogRow[]; waiting: WaitingLogRow[]; unresolvedProblemIds: number[] }> {
  const unresolved = new Set<number>();
  const waiting: WaitingLogRow[] = [];
  const joined: ResolvedLogRow[] = [];
  for (const row of pending) {
    const alias = catalogClimbUuid({ id: row.problemId });
    if (!byAlias.has(alias)) {
      unresolved.add(row.problemId);
      waiting.push({ row });
      continue;
    }
    const canonical = terminalCanonicalUuid(alias, byAlias);
    if (!canonical) {
      throw new MoonBoardLogbookNeedsAttention('A catalogue alias chain does not end');
    }
    joined.push({ row, canonical });
  }
  let resolved = joined;
  if (joined.length) {
    const wanted = JSON.stringify(
      joined.map(({ row, canonical }, ordinal) => ({
        ordinal,
        uuid: canonical,
        layout_id: HOLDSETUP_TO_LAYOUT[row.setup],
        angle: row.angle,
      })),
    );
    const misplaced = await connection<{ ordinal: number }[]>`
      SELECT k.ordinal FROM jsonb_to_recordset(${wanted}::jsonb)
        AS k(ordinal integer, uuid text, layout_id integer, angle integer)
      WHERE (SELECT count(*) FROM board_climbs c JOIN board_climb_stats s
        ON s.board_type = c.board_type AND s.climb_uuid = c.uuid
        WHERE c.board_type = 'moonboard' AND c.uuid = k.uuid
        AND c.layout_id = k.layout_id AND s.angle = k.angle) <> 1`;
    const skipped = new Set(misplaced.map(({ ordinal }) => ordinal));
    resolved = joined.filter((entry, ordinal) => {
      if (skipped.has(ordinal)) {
        unresolved.add(entry.row.problemId);
        waiting.push(entry);
        return false;
      }
      return true;
    });
  }
  return { resolved, waiting, unresolvedProblemIds: [...unresolved].sort((left, right) => left - right) };
}
