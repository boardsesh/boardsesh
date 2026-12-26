import { useEffect, useState } from 'react';
import { subscribeArchive } from '../../lib/attempts/changes';
import { currentArchive } from '../../lib/attempts/use-archive';
import type { ComparedVideo, Comparison } from '../../lib/video-compare/comparison';
import { listComparisons, onComparisonsChange, videoUri } from '../../lib/video-compare/comparison-store';

/** `playable`: both videos are still on the phone. */
export type SavedComparison = { comparison: Comparison; playable: boolean };

// Every climb a climber swipes past asks for this list, so it is read once and
// kept until something changes.
let known: { owner: string; list: Promise<SavedComparison[]> } | null = null;

/** Videos in the climber's own photos that can be opened, among the ones that have no file here. */
async function linkedWithin(saved: readonly Comparison[], owner: string): Promise<ReadonlySet<string>> {
  const archive = currentArchive();
  const ids = saved.flatMap(({ videos: { a, b } }) => [a, b].flatMap(({ attempt }) => (attempt ? [attempt.id] : [])));
  const elsewhere = archive?.owner === owner ? ids.filter((id) => !archive.uri(id)) : [];
  if (!archive || elsewhere.length === 0) {
    return new Set();
  }
  return archive.links.within(elsewhere).catch(() => new Set<string>());
}

const forget = () => {
  known = null;
};
onComparisonsChange(forget);
subscribeArchive(forget);

/** This climber's comparisons on this phone, newest first. */
export function savedComparisons(owner: string): Promise<SavedComparison[]> {
  if (known?.owner !== owner) {
    const list = listComparisons(owner).then(async (saved) => {
      const within = await linkedWithin(saved, owner);
      const archive = currentArchive();
      const present = (clip: ComparedVideo) =>
        clip.attempt ? Boolean(archive?.uri(clip.attempt.id)) || within.has(clip.attempt.id) : videoUri(clip) !== null;
      return saved
        .filter(({ videos }) => archive?.owner === owner || (!videos.a.attempt && !videos.b.attempt))
        .map((comparison) => ({
          comparison,
          playable: present(comparison.videos.a) && present(comparison.videos.b),
        }));
    });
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
    const stopArchive = subscribeArchive(load);
    return () => {
      asked = -1;
      stop();
      stopArchive();
    };
  }, [owner]);
  return read && read.owner === owner ? read.list : null;
}
