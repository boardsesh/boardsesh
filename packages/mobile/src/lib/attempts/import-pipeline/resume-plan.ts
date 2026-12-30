import { canRetry } from '../import-job-state';
import type { StoredRun } from './journal';
import type { RunVideo } from './state';

/** After this long nobody waits for the rest of an import. What came in stays where it is. */
export const resumableMs = 7 * 24 * 60 * 60_000;

/** One that is `ready` only comes back for the check of what it filed (`hasUnchecked`). */
export const canResume = ({ phase, startedAt }: StoredRun, now: number) =>
  phase !== 'failed' && phase !== 'stopped' && now - startedAt < resumableMs;

/**
 * What a restart does with each video. The picker's own files went with the app, so one that did not land comes back
 * by the phone's id of it (`reload`, places in `videos`), or not at all (`lost`). Only what the journal says is in the
 * library belongs to the run: another video that came in meanwhile can be from any other import.
 */
export function planResume(
  { videos: stored }: Pick<StoredRun, 'videos'>,
  mayReload: boolean,
): { videos: RunVideo[]; reload: number[]; held: number[] } {
  const reload: number[] = [];
  const held: number[] = [];
  const videos = stored.map((video, place): RunVideo => {
    const { state, problem, assetId } = video;
    const isOpen =
      state === 'unlanded' ||
      state === 'held' ||
      (state === 'failed' && canRetry({ state, problem: problem ?? undefined }));
    if (!isOpen) {
      return video;
    }
    if (assetId === null || !mayReload) {
      return { ...video, state: 'lost', problem: 'lost' };
    }
    if (state === 'held') {
      // They never said that it may be copied.
      held.push(place);
      return video;
    }
    reload.push(place);
    return { ...video, state: 'unlanded', problem: null };
  });
  return { videos, reload, held };
}
