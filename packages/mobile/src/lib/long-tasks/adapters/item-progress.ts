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

/** The engine keeps the slot of a video that didn't move, so the answer about it stays the same object too. */
const loadingProgress = new WeakMap<ImportSlot, ItemProgress>();

function slotProgress(slot: ImportSlot): ItemProgress {
  switch (slot.state) {
    case 'waiting':
      return QUEUED;
    case 'loading': {
      const progress = loadingProgress.get(slot) ?? { look: 'running', progress: slot.fraction };
      loadingProgress.set(slot, progress);
      return progress;
    }
    case 'failed':
      return FAILED;
  }
}

/** Made once per job, because every still on screen asks about each one. */
const progressByJob = new WeakMap<ImportJob, ReadonlyMap<string, ItemProgress>>();

function progressById(job: ImportJob): ReadonlyMap<string, ItemProgress> {
  const known = progressByJob.get(job);
  if (known) {
    return known;
  }
  const made = new Map<string, ItemProgress>();
  job.landed.forEach((id) => made.set(id, DONE));
  job.slots.forEach((slot) => made.set(importSlotId(slot), slotProgress(slot)));
  progressByJob.set(job, made);
  return made;
}

/**
 * One video of an import, by the id of its clip or by `importSlotId`. Null for one it doesn't have. The same object
 * until something about this video changes.
 */
export const importItemProgress = (job: ImportJob | null, itemId: string): ItemProgress | null =>
  (job && progressById(job).get(itemId)) ?? null;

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
