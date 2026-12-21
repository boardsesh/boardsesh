import { aliasedTable, sql } from 'drizzle-orm';
import { boardseshTicks } from '@boardsesh/db/schema';
import { isDirectAuroraTwin, isRealAuroraPullRow, notAuroraTwinDuplicate } from '@boardsesh/db/queries';

const row = aliasedTable(boardseshTicks, 't');
const sibling = aliasedTable(boardseshTicks, 'sibling');

// Match selectTickMutationGroupForUpdate. Only a visible, direct Aurora
// witness may edit this row. A witness bridging two real Kilter IDs cannot
// edit either one. Expose only a tick UUID, never the provider's identifiers.
export const syncTickMutationGroup = sql`CASE WHEN ${isRealAuroraPullRow(row)} THEN COALESCE((
  SELECT boardsesh_ticks.uuid FROM boardsesh_ticks
  WHERE ${isDirectAuroraTwin(boardseshTicks, row)}
    AND ${notAuroraTwinDuplicate()}
    AND (boardsesh_ticks.kilter_id IS NOT NULL OR (
      SELECT COUNT(DISTINCT sibling.kilter_id) FROM boardsesh_ticks sibling
      WHERE ${isDirectAuroraTwin(boardseshTicks, sibling)}
    ) <= 1)
  ORDER BY boardsesh_ticks.aurora_id LIMIT 1
), t.uuid) ELSE t.uuid END`;
