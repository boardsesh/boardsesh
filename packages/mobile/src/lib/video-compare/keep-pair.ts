import { randomUUID } from 'expo-crypto';
import { nowMs } from '../clock';
import type { ComparedClimb, ComparedWith, Comparison } from './comparison';
import { addComparison, dropOldVideos, listComparisons } from './comparison-store';
import { comparisonFor, type PickedVideo } from './new-comparison';

type NewPair = {
  owner: string;
  climb: ComparedClimb;
  /** Two tries in any order, or the climber's own and then somebody else's. */
  picked: readonly [PickedVideo, PickedVideo];
  other: ComparedWith;
  /** False once the climber has signed out, so nothing is saved for them behind their back. */
  stillWanted: () => boolean;
};

/**
 * Saves two picked videos as a comparison. `restored`: with the moves of an earlier visit found again.
 * Null when it was no longer wanted: nothing is saved, and the picked files are the caller's to discard.
 */
export async function keepPair({
  owner,
  climb,
  picked,
  other,
  stillWanted,
}: NewPair): Promise<{ comparison: Comparison; restored: boolean } | null> {
  const known = await listComparisons(owner);
  const { comparison, pair, restored } = comparisonFor({
    id: randomUUID(),
    owner,
    climb,
    picked,
    other,
    known,
    now: nowMs(),
  });
  if (!(await addComparison(comparison, { a: pair.a.uri, b: pair.b.uri }, stillWanted))) {
    return null;
  }
  // Only frees up room, so it may fail without anybody missing anything.
  dropOldVideos().catch(() => {});
  return { comparison, restored };
}
