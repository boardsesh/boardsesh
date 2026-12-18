import type { BoardName, ClimbSearchInput } from '@boardsesh/shared-schema';
import { getTallWideScope } from '@boardsesh/board-constants';

type Bind = string | number | null;
type PushCondition = (clause: string, ...binds: Bind[]) => void;

/**
 * Tall / Wide (size-grid) filters over the synced compatible_size_ids —
 * mirrors the server (create-climb-filters.ts) so an online and offline search
 * return the same rows. getTallWideScope fails closed (empty sets) when the
 * active size is the shortest/narrowest in its axis or the board has no grid,
 * so the filter then matches nothing (`0 = 1`), exactly like the server's
 * `false`. The `IS NOT NULL` guard matches the server's `NOT (NULL && …)` NULL
 * handling (a null array is not tall/wide) — json_each(NULL) would otherwise
 * yield an empty set that a bare NOT EXISTS reads as a match.
 */
export function pushSizeGridFiltersLocal(
  input: Pick<ClimbSearchInput, 'layoutId' | 'sizeId' | 'onlyTallClimbs' | 'onlyWideClimbs'>,
  boardType: string,
  push: PushCondition,
): void {
  if (!input.onlyTallClimbs && !input.onlyWideClimbs) {
    return;
  }
  const { narrowerSizeIds, shorterSizeIds, hasNarrower, hasShorter } = getTallWideScope(
    boardType as BoardName,
    input.layoutId,
    input.sizeId,
  );
  const pushSizeGridFilter = (enabled: boolean | null | undefined, hasSmaller: boolean, smallerSizeIds: number[]) => {
    if (!enabled) {
      return;
    }
    if (!hasSmaller) {
      push('0 = 1');
      return;
    }
    const placeholders = smallerSizeIds.map(() => '?').join(', ');
    push(
      `c.compatible_size_ids IS NOT NULL AND NOT EXISTS (SELECT 1 FROM json_each(c.compatible_size_ids) WHERE value IN (${placeholders}))`,
      ...smallerSizeIds,
    );
  };
  pushSizeGridFilter(input.onlyTallClimbs, hasShorter, shorterSizeIds);
  pushSizeGridFilter(input.onlyWideClimbs, hasNarrower, narrowerSizeIds);
}
