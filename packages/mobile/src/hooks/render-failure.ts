/**
 * Why a render failed, at a cardinality Sentry can group on.
 *
 * `disk_full` is the device being out of space, which is a user condition rather
 * than a defect in this code: the write cannot succeed, and every recycled
 * FlashList row tries again.
 */
export type RenderFailureKind = 'disk_full' | 'render_failed';

/** iOS's NSFileManager wording, plus the POSIX shapes Android surfaces. */
const DISK_FULL_PATTERN = /out of space|ENOSPC|No space left/i;

/**
 * Below this much free space, a failed write is the disk — whatever language the
 * OS said so in.
 *
 * A board overlay PNG is a few hundred KB, so 32 MB is far more headroom than one
 * write needs: this is not "would this render have fit", it is "this phone is out
 * of room", the same condition the English wording describes. The margin covers
 * the gap between our probe and the write, and iOS's habit of refusing writes
 * before the volume literally hits zero.
 */
const DISK_FULL_FREE_SPACE_BYTES = 32 * 1024 * 1024;

/**
 * @param freeDiskBytes free space on the cache volume, or null when unavailable.
 *
 * The message match is the fast path, but `NSError.localizedDescription` is
 * TRANSLATED: on a Spanish, French or German phone a full volume reads "no hay
 * espacio suficiente" / "n'a plus d'espace" / "nicht genügend Speicherplatz" and
 * matches none of the English wording. Misclassifying that as `render_failed`
 * costs exactly the storm this whole path exists to stop — no back-off, no sweep,
 * every recycled row re-encoding a PNG it cannot write. Free space is the same
 * question asked in a way no locale can change the answer to.
 */
export function classifyRenderFailure(message: string, freeDiskBytes: number | null = null): RenderFailureKind {
  if (DISK_FULL_PATTERN.test(message)) {
    return 'disk_full';
  }
  if (freeDiskBytes !== null && freeDiskBytes < DISK_FULL_FREE_SPACE_BYTES) {
    return 'disk_full';
  }
  return 'render_failed';
}
