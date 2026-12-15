import type postgres from 'postgres';
import { catalogClimbUuid, HOLDSETUP_TO_LAYOUT, legacyCatalogClimbUuid, terminalCanonicalUuid } from './identity.js';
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
 * An older catalogue climb may have no alias for the problem id, only the
 * per-angle alias for each angle it was graded at. When the problem id has no
 * alias, the row's own angle's alias is followed instead, under the same
 * layout and angle check. Another angle's alias is never tried, and a
 * per-angle chain that loops or a climb that fails the check is a gap, as the
 * missing alias was before.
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
  // Ordinals in `joined` placed through the per-angle alias.
  const perAngle = new Set<number>();
  for (const row of pending) {
    const alias = catalogClimbUuid({ id: row.problemId });
    if (byAlias.has(alias)) {
      const canonical = terminalCanonicalUuid(alias, byAlias);
      if (!canonical) {
        throw new MoonBoardLogbookNeedsAttention('A catalogue alias chain does not end');
      }
      joined.push({ row, canonical });
      continue;
    }
    const legacy = legacyCatalogClimbUuid({ id: row.problemId, angle: row.angle });
    const canonical = byAlias.has(legacy) ? terminalCanonicalUuid(legacy, byAlias) : undefined;
    if (!canonical) {
      unresolved.add(row.problemId);
      waiting.push({ row });
      continue;
    }
    perAngle.add(joined.length);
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
        // A per-angle climb that fails the check waits as if it had no alias.
        waiting.push(perAngle.has(ordinal) ? { row: entry.row } : entry);
        return false;
      }
      return true;
    });
  }
  return { resolved, waiting, unresolvedProblemIds: [...unresolved].sort((left, right) => left - right) };
}
