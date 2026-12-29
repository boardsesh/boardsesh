import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { importJob, subscribeImport, type ImportArchive } from '../../attempts/import-job-state';
import type { Archive } from '../../attempts/use-archive';
import { useCloudItem } from '../../attempts/use-cloud-downloads';
import { cloudItemProgress, importItem, slotProgress, type ItemProgress } from './item-progress';

/** How far one video of the import into this library is. Draws again only when this one changes. */
export function useImportItemProgress(archive: ImportArchive, itemId: string): ItemProgress | null {
  const read = useCallback(() => {
    const job = importJob();
    return importItem(job?.archive === archive ? job : null, itemId);
  }, [archive, itemId]);
  const item = useSyncExternalStore(subscribeImport, read, read);
  return useMemo(() => slotProgress(item), [item]);
}

/** The same for a video on its way out of iCloud. */
export function useCloudItemProgress(archive: Archive, id: string): ItemProgress | null {
  const item = useCloudItem(archive, id);
  return useMemo(() => cloudItemProgress(item), [item]);
}
