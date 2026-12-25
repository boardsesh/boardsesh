import { useEffect, useState } from 'react';
import type { Comparison } from '../../lib/video-compare/comparison';
import { listComparisons, onComparisonsChange, videoUri } from '../../lib/video-compare/comparison-store';

/** `playable`: both videos are still on the phone. */
export type SavedComparison = { comparison: Comparison; playable: boolean };

// Every climb a climber swipes past asks for this list, so it is read once and
// kept until something changes.
let known: { owner: string; list: Promise<SavedComparison[]> } | null = null;
onComparisonsChange(() => {
  known = null;
});

/** This climber's comparisons on this phone, newest first. */
export function savedComparisons(owner: string): Promise<SavedComparison[]> {
  if (known?.owner !== owner) {
    const list = listComparisons(owner).then((saved) =>
      saved.map((comparison) => ({
        comparison,
        playable: videoUri(comparison.videos.a) !== null && videoUri(comparison.videos.b) !== null,
      })),
    );
    known = { owner, list };
    list.catch(() => {
      known = null;
    });
  }
  return known.list;
}

/** The same, kept up to date. Null until they are read. */
export function useComparisons(owner: string | undefined): SavedComparison[] | null {
  const [read, setRead] = useState<{ owner: string; list: SavedComparison[] } | null>(null);
  useEffect(() => {
    if (!owner) {
      return;
    }
    let asked = 0;
    const load = () => {
      asked += 1;
      const mine = asked;
      savedComparisons(owner)
        .catch(() => [])
        .then((list) => {
          if (mine === asked) {
            setRead({ owner, list });
          }
        })
        .catch(() => {});
    };
    load();
    const stop = onComparisonsChange(load);
    return () => {
      asked = -1;
      stop();
    };
  }, [owner]);
  return read && read.owner === owner ? read.list : null;
}
