import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { cloudDownloads } from './cloud-downloads';
import { isUnsettled, type CloudHold, type CloudItem } from './cloud-queue';
import type { Archive } from './use-archive';

/** How one video stands in the queue, or null when it isn't in there. Only changes when this one does. */
export function useCloudItem(archive: Archive, id: string): CloudItem | null {
  const { queue } = cloudDownloads(archive);
  const read = useCallback(() => queue.current().items.get(id) ?? null, [queue, id]);
  return useSyncExternalStore(queue.subscribe, read, read);
}

/** Whether anything is on its way right now. */
export function useIsCloudMoving(archive: Archive): boolean {
  const { queue } = cloudDownloads(archive);
  const read = useCallback(
    () => [...queue.current().items.values()].some(({ state }) => state === 'fetching'),
    [queue],
  );
  return useSyncExternalStore(queue.subscribe, read, read);
}

/** For a row on screen, which the phone is asked about before the rest of its list. */
export function useIsCloudOnly(archive: Archive, id: string): boolean {
  const downloads = cloudDownloads(archive);
  useEffect(() => downloads.see(id), [downloads, id]);
  const read = useCallback(() => downloads.cloudOnly().has(id), [downloads, id]);
  return useSyncExternalStore(downloads.subscribe, read, read);
}

/**
 * What a list says about its own videos. `ids` are all of them and `loaded` the ones that it has read so far. Both
 * have to stay the same while they do.
 */
export function useCloudList(archive: Archive, scope: string, ids: readonly string[], loaded: readonly string[]) {
  const downloads = cloudDownloads(archive);
  const { queue } = downloads;
  const run = useSyncExternalStore(queue.subscribe, queue.current, queue.current);
  const cloudOnly = useSyncExternalStore(downloads.subscribe, downloads.cloudOnly, downloads.cloudOnly);
  const visit = useSyncExternalStore(downloads.subscribe, downloads.visits, downloads.visits);
  const answers = useSyncExternalStore(downloads.subscribe, downloads.answers, downloads.answers);
  const readGathering = useCallback(() => downloads.isGathering(scope), [downloads, scope]);
  const isGathering = useSyncExternalStore(downloads.subscribe, readGathering, readGathering);
  // Every one of them was asked about, so a count of them is a count of all.
  const isExact = useMemo(() => ids.every(downloads.isAnswered), [downloads, ids, answers]);
  useEffect(() => {
    if (!ids.length) {
      return;
    }
    const leaving = new AbortController();
    const first = new Set(loaded);
    const rest = ids.filter((id) => !first.has(id));
    void downloads.find(loaded, leaving.signal, rest).catch(() => {});
    return () => leaving.abort();
  }, [downloads, ids, loaded, visit]);
  return useMemo(() => {
    const by: Record<CloudItem['state'], string[]> = { waiting: [], fetching: [], done: [], failed: [] };
    const only: string[] = [];
    let isFull = false;
    let hold: CloudHold = null;
    let isHeld = true;
    for (const id of ids) {
      const item = run.items.get(id);
      if (item) {
        by[item.state].push(id);
      }
      if (cloudOnly.has(id) && !isUnsettled(item)) {
        only.push(id);
      }
      isFull ||= item?.state === 'failed' && item.code === 'full';
      if (item?.state === 'waiting' && item.hold) {
        hold = item.hold;
      } else if (isUnsettled(item)) {
        isHeld = false;
      }
    }
    const { waiting, fetching, done, failed } = by;
    return {
      waiting,
      fetching,
      done,
      failed,
      isGathering,
      isExact,
      isRunning: isGathering || waiting.length + fetching.length > 0,
      /** Why none of them moves. Null while one does. */
      hold: isHeld ? hold : null,
      /** Without the ones that are on their way. */
      cloudOnly: only,
      isFull,
    };
  }, [ids, run, cloudOnly, isGathering, isExact]);
}
