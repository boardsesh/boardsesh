import type { CatalogClimbRow } from './batch.js';
import type { ExistingCatalogClimb } from './catalog-helpers.js';
import type { climbRecordLookup } from './variant-facts.js';

// =============================================================================
// Which climbs a catalogue file's withdrawn problems unlist
// =============================================================================

/**
 * The climbs withdrawn problems reach, minus every climb this batch wrote (see
 * CatalogBatchStaging) and every climb that is the own climb of a problem this
 * file still publishes (climbRecordLookup). Upstream still lists that climb,
 * even when this run staged nothing for it (no graded angle, ambiguous,
 * drifted or hijacked), so a withdrawn variant or duplicate whose ids an
 * ordinary merge redirected to it must not unlist it.
 */
export function withdrawnClimbsToUnlist(
  withdrawnUuids: ReadonlySet<string>,
  climbByUuid: ReadonlyMap<string, CatalogClimbRow>,
  existingIndex: ReadonlyMap<string, readonly ExistingCatalogClimb[]>,
  climbRecord: ReturnType<typeof climbRecordLookup>,
): string[] {
  const candidates = [...withdrawnUuids].filter((uuid) => !climbByUuid.has(uuid));
  if (candidates.length === 0) {
    return [];
  }
  // The match index files each listed climb's own row without `storedUuid`, or with its own uuid.
  const nameByUuid = new Map<string, string | null>();
  for (const entries of existingIndex.values()) {
    for (const entry of entries) {
      if ((entry.storedUuid ?? entry.uuid) === entry.uuid) {
        nameByUuid.set(entry.uuid, entry.name);
      }
    }
  }
  return candidates.filter((uuid) => {
    const record = climbRecord({ uuid, name: nameByUuid.get(uuid) ?? null });
    return record === undefined || record.withdrawn;
  });
}
