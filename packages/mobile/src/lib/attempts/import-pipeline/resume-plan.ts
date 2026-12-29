import { canRetry } from '../import-job-state';
import type { ReviewClip } from '../review';
import type { StoredRun } from './journal';
import type { RunVideo } from './state';

/** After this long nobody waits for the rest of an import. What came in stays where it is. */
export const resumableMs = 7 * 24 * 60 * 60_000;

export const canResume = ({ phase, startedAt }: StoredRun, now: number) =>
  phase !== 'ready' && phase !== 'failed' && phase !== 'stopped' && now - startedAt < resumableMs;

const unlanded: RunVideo = { state: 'unlanded', clipId: null, assetId: null, problem: null, provenance: null };

/**
 * What a restart does with each video. The picker's own files went with the app, so one that did not land comes back
 * by the phone's id of it (`reload`, places in `videos`), or not at all (`lost`).
 */
export function planResume(
  { videos: stored, picked, startedAt }: StoredRun,
  clips: readonly Pick<ReviewClip, 'id' | 'addedAt' | 'needsConfirmation'>[],
  mayReload: boolean,
): { videos: RunVideo[]; reload: number[] } {
  const listed = new Set(stored.map(({ clipId }) => clipId));
  // In the library, and the app ended before the journal heard of it. Links all land in one step, for example.
  const unlisted = clips.filter(
    ({ id, addedAt, needsConfirmation }) => addedAt >= startedAt && !needsConfirmation && !listed.has(id),
  );
  const missing = Array.from({ length: Math.max(0, picked - stored.length) }, () => unlanded);
  const reload: number[] = [];
  const videos = [...stored, ...missing].map((video, place): RunVideo => {
    const { state, problem, assetId } = video;
    const isOpen =
      state === 'unlanded' ||
      state === 'left-out' ||
      (state === 'failed' && canRetry({ state, problem: problem ?? undefined }));
    if (!isOpen) {
      return video;
    }
    const landed = state === 'unlanded' ? unlisted.shift() : undefined;
    if (landed) {
      return { ...video, state: 'landed', clipId: landed.id };
    }
    if (assetId !== null && mayReload) {
      reload.push(place);
      return { ...video, state: 'unlanded', problem: null };
    }
    return { ...video, state: 'lost', problem: 'lost' };
  });
  return { videos, reload };
}
