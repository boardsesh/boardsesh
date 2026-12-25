import { aliveHolds } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { isS3Configured, presignGetObject } from '../../../storage/s3';
import { logger } from '../../../utils/logger';
import type { RawRow } from './row-normalize';

/**
 * A wall's alive holds, in the shape the offline mirror stores and the mobile
 * render path reads back: canonical centre, radius and silhouette.
 *
 * Internal ids stay on the server. `installed_version_id` / `removed_version_id`
 * are the wall's own history bookkeeping and a device that holds only the
 * published generation has nothing to do with them; `moved_from_hold_id` belongs
 * to remix, which is a network operation.
 */
type CanonicalSprayHold = {
  id: number;
  cx: number;
  cy: number;
  r: number;
  outline: number[] | null;
};

/**
 * Fill in the two fields a single SELECT cannot produce: the wall's holds and a
 * presigned URL for its photo.
 *
 * `holds` is fetched through `aliveHolds` rather than re-expressed as a JSON
 * aggregate in the page query on purpose. "Which holds are on the wall right
 * now" is a three-way range test over version status that took a long docblock
 * to get right (an abandoned draft's additions AND its removals both have to be
 * ignored), and a second copy of it in SQL would be a second chance to get it
 * wrong — a wall whose offline copy disagreed with the server would draw holds
 * that are not there. One extra round trip is the right price: a readable page
 * carries at most one wall, because the visibility gate below answers an empty
 * page unless the caller named a layout, and a layout is exactly one wall.
 *
 * `photo_url` is a TRANSIENT field — it is not a local column, the device hands
 * it to its photo store and drops it (`TableSyncConfig.transientColumns`). The
 * bucket is private and the signature lapses in fifteen minutes, so nothing may
 * persist it; `photo_key` is the identity that survives.
 */
export async function enrichSprayWallDocument(document: RawRow): Promise<RawRow> {
  // `spray_walls.id` is both the cursor's seq component and the wall id
  // `aliveHolds` takes — the page selects it once, as `sync_seq`.
  const wallId = Number(document.sync_seq);
  const versionNumber = document.current_version_number == null ? undefined : Number(document.current_version_number);

  // No published version means no generation to be alive at. `aliveHolds` would
  // answer [] for it anyway; skipping the query says so without asking.
  const holds: CanonicalSprayHold[] =
    versionNumber === undefined
      ? []
      : (await aliveHolds(db, wallId, versionNumber)).map((hold) => ({
          id: hold.holdId,
          cx: hold.cx,
          cy: hold.cy,
          r: hold.r,
          outline: hold.outline ?? null,
        }));

  let photoUrl: string | null = null;
  const photoKey = typeof document.photo_key === 'string' ? document.photo_key : null;
  if (photoKey && isS3Configured('private')) {
    try {
      photoUrl = (await presignGetObject('private', photoKey)).url;
    } catch (error) {
      // A wall that syncs its holds and not its photo still renders a board with
      // an empty background, and the renderer re-asks for a signature on demand.
      // Failing the page would cost the holds too.
      logger.warn('Failed to presign a spray wall photo for sync', { photoKey }, error);
    }
  }

  return { ...document, holds, photo_url: photoUrl };
}
