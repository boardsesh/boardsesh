// How far one video is, for the ring in the corner of its still (`ProgressRing`). Pure: `use-item-progress.ts` has the
// hooks. One row in the list of tasks is about a whole import, and this is about one video of it.

import type { CloudItem } from '../../attempts/cloud-queue';
import type { ImportJob, ImportSlot } from '../../attempts/import-job-state';

/** `look` is one of the ring's own. `progress` goes from 0 to 1, and is null while the phone doesn't say. */
export type ItemProgress = {
  readonly look: 'queued' | 'running' | 'waiting' | 'failed' | 'done';
  readonly progress: number | null;
};

const QUEUED: ItemProgress = { look: 'queued', progress: null };
const WAITING: ItemProgress = { look: 'waiting', progress: null };
const FAILED: ItemProgress = { look: 'failed', progress: null };
const DONE: ItemProgress = { look: 'done', progress: 1 };

/** The id of a video that isn't in yet. Once it is, it has the id of its clip. */
export const importSlotId = ({ index }: Pick<ImportSlot, 'index'>) => `slot:${index}`;

/** What the import has about one video. The same object until something about this one changes. */
export function importItem(job: ImportJob | null, itemId: string): ImportSlot | 'landed' | null {
  return job?.slots.find((slot) => importSlotId(slot) === itemId) ?? (job?.landed.includes(itemId) ? 'landed' : null);
}

export function slotProgress(item: ImportSlot | 'landed' | null): ItemProgress | null {
  if (item === null) {
    return null;
  }
  if (item === 'landed') {
    return DONE;
  }
  switch (item.state) {
    case 'waiting':
      return QUEUED;
    case 'loading':
      return { look: 'running', progress: item.fraction };
    case 'failed':
      return FAILED;
  }
}

/** One video of an import, by the id of its clip or by `importSlotId`. Null for one it doesn't have. */
export const importItemProgress = (job: ImportJob | null, itemId: string): ItemProgress | null =>
  slotProgress(importItem(job, itemId));

/** One video in the iCloud queue. Null when nobody asked for it. */
export function cloudItemProgress(item: CloudItem | null): ItemProgress | null {
  switch (item?.state) {
    case 'waiting':
      return item.hold === null ? QUEUED : WAITING;
    case 'fetching':
      return { look: 'running', progress: item.fraction };
    case 'failed':
      return FAILED;
    case 'done':
      return DONE;
    default:
      return null;
  }
}
