/** A log that only this phone has so far. The server doesn't know this name for it. */
export const isWaiting = (uuid: string) => uuid.startsWith('temp-');

/**
 * Which logs to ask about together. Every page a list loads is one more batch, and the batches that were
 * there keep their logs: one new log on top, or one deleted, never asks about the whole list again.
 */
export function nextLogBatches(
  before: readonly (readonly string[])[],
  uuids: readonly string[],
  max: number,
): readonly (readonly string[])[] {
  const listed = new Set(uuids.filter((uuid) => !isWaiting(uuid)));
  const kept = before.filter((batch) => batch.some((uuid) => listed.has(uuid)));
  for (const uuid of kept.flat()) {
    listed.delete(uuid);
  }
  if (listed.size === 0 && kept.length === before.length) {
    return before;
  }
  const added = [...listed];
  const batches = [...kept];
  for (let start = 0; start < added.length; start += max) {
    batches.push(added.slice(start, start + max));
  }
  return batches;
}
