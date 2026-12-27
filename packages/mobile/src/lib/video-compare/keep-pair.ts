import { randomUUID } from 'expo-crypto';
import { nowMs } from '../clock';
import { filmedAt } from '../share-video/filmed-at';
import type { ComparedClimb, ComparedWith, Comparison } from './comparison';
import { addComparison, dropOldVideos, listComparisons } from './comparison-store';
import { comparisonFor, type PickedVideo } from './new-comparison';

type NewPair = {
  owner: string;
  climb: ComparedClimb;
  /** Two tries in any order (the one filmed first becomes `a`), or the climber's own and then somebody else's. */
  picked: readonly [PickedVideo, PickedVideo];
  other: ComparedWith;
  /** False once the climber has signed out, so nothing is saved for them behind their back. */
  stillWanted: () => boolean;
};

/** When a try was filmed: from the library, or else from the picked file itself. */
const filmedMsOf = async ({ uri, filmedMs }: PickedVideo) =>
  filmedMs !== undefined || !uri ? (filmedMs ?? null) : filmedAt(uri, nowMs());

/** "Try 1" is the earlier recording, whatever was picked first. As picked when either one doesn't say. */
async function inFilmedOrder([first, second]: NewPair['picked']): Promise<NewPair['picked']> {
  const [one, two] = await Promise.all([filmedMsOf(first), filmedMsOf(second)]);
  if (one === null || two === null) {
    return [first, second];
  }
  // Two cuts of one recording share its time, and then the one that starts first comes first.
  const after = one - two || (first.attempt?.startMs ?? 0) - (second.attempt?.startMs ?? 0);
  return after > 0 ? [second, first] : [first, second];
}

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
    picked: other.kind === 'try' ? await inFilmedOrder(picked) : picked,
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
