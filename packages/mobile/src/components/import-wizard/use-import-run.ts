import { useMemo, useSyncExternalStore } from 'react';
import { importPipeline } from '../../lib/attempts/import-pipeline/pipeline';
import { importJob, subscribeImport } from '../../lib/attempts/import-job-state';
import { cloudDownloads } from '../../lib/attempts/cloud-downloads';
import { runItems, type RunItem } from '../../lib/attempts/import-wizard/run-items';
import { idsOf, type ImportRun } from '../../lib/attempts/import-pipeline/state';
import type { Archive } from '../../lib/attempts/use-archive';

export const useImportRun = () =>
  useSyncExternalStore(importPipeline.subscribe, importPipeline.snapshot, () => null as ImportRun | null);

/** Why the check of how videos end stands still. The last import has it after a restart too, when it has no run. */
export const useCheckHold = () =>
  useSyncExternalStore(
    importPipeline.subscribe,
    importPipeline.checkHold,
    () => null as ReturnType<typeof importPipeline.checkHold>,
  );

const NO_ITEMS: RunItem[] = [];

/** Each video of the run with how far it is, for the rings on their pictures. */
export function useRunItems(archive: Archive, run: ImportRun | null): RunItem[] {
  const { queue } = cloudDownloads(archive);
  const cloud = useSyncExternalStore(queue.subscribe, queue.current, queue.current);
  const job = useSyncExternalStore(subscribeImport, importJob, () => null);
  return useMemo(() => {
    if (!run) {
      return NO_ITEMS;
    }
    // Copies come in the order they were picked, so the first that is still on its way is the first without a clip.
    const slots = run.phase === 'copying' && job?.owner ? job.slots.filter(({ state }) => state !== 'failed') : [];
    const missing = run.videos.flatMap(({ state }, place) => (state === 'unlanded' ? [place] : []));
    const copying = new Map(
      slots.map(({ state, fraction }, at) => [missing[at], state === 'loading' ? fraction : null]),
    );
    const inCloud = new Set(idsOf(run.videos, 'landed'));
    return runItems(run, ({ clipId }, place) => {
      const item = clipId !== null && inCloud.has(clipId) ? cloud.items.get(clipId) : undefined;
      return item?.state === 'fetching' ? item.fraction : (copying.get(place) ?? null);
    });
  }, [run, cloud, job]);
}
