import type { Intake } from '../import-job-state';
import type { RunVideo } from './state';

export const video = (state: RunVideo['state'], over: Partial<RunVideo> = {}): RunVideo => ({
  state,
  clipId: null,
  assetId: null,
  problem: null,
  cause: null,
  provenance: null,
  ...over,
});
export const several = (count: number, state: RunVideo['state'], over?: Partial<RunVideo>) =>
  Array.from({ length: Math.max(0, count) }, () => video(state, over));

/** A pick as the videos of a run, in this order: linked, here already, to copy, and left out. */
export function videosOf(
  { linked, items, copyReason }: Intake,
  { total, toAccess, isHeld }: { total: number; toAccess: number; isHeld: boolean },
): RunVideo[] {
  const { landed = [], repeats = [] } = linked ?? {};
  const known = landed.length + repeats.length + items.length;
  const copy = isHeld ? 'held' : 'unlanded';
  return [
    ...landed.map((clipId) => video('landed', { clipId })),
    ...repeats.map((clipId) => video('repeat', { clipId })),
    ...items.map(({ assetId = null, cause = copyReason ?? null }) => video(copy, { assetId, cause })),
    ...several(toAccess, 'left-out', { cause: 'access' }),
    ...several(total - known - toAccess, 'left-out'),
  ];
}
