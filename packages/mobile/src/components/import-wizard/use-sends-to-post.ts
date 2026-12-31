import { useMemo, useRef } from 'react';
import { savedIds } from '../../lib/attempts/import-wizard/done-rows';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { sendSlot } from '../../lib/video-post/posted-sends';
import { eligibleSend } from '../../lib/video-post/send-batch';
import { useSavedClips } from '../attempts/use-saved-clips';
import { openPostSends } from '../video-post/open-post-video';
import { useCanPostSaved } from '../video-post/use-can-post-saved';

type Options = {
  archive: Archive;
  /** All that the import brought in. */
  videoIds: readonly string[];
  waiting: readonly { id: string }[];
  /** Nothing is read before it shows. */
  isShown: boolean;
};

const NO_IDS: readonly string[] = [];
const NO_CLIPS: readonly Attempt[] = [];

/** The sends of an import that are ready to post, for its last page and for its card on Home. */
export function useSendsToPost({ archive, videoIds, waiting, isShown }: Options) {
  // As text, so that a run that only got further doesn't read the library again.
  const idsText = JSON.stringify(savedIds(videoIds, waiting));
  const ids = useMemo(() => JSON.parse(idsText) as string[], [idsText]);
  const saved = useSavedClips(archive, isShown ? ids : NO_IDS);
  const held = useRef(NO_CLIPS);
  if (saved !== null) {
    held.current = saved;
  }
  const before = held.current;
  // While they are read again, what was there stays, less what was taken back. The page would blink otherwise.
  const clips = useMemo(() => saved ?? before.filter(({ id }) => ids.includes(id)), [saved, before, ids]);
  const canPost = useCanPostSaved(archive);
  const sends = useMemo(() => (canPost ? clips.filter(eligibleSend) : NO_CLIPS), [canPost, clips]);
  /** One video per climb. */
  const covers = useMemo(() => [...new Map(sends.map((clip) => [sendSlot(clip), clip])).values()], [sends]);
  return {
    /** What is in Your videos by now. */
    ids,
    clips,
    /** How many videos that is. One that they deleted since is not counted. */
    count: saved === null && clips.length === 0 ? ids.length : clips.length,
    covers,
    /** The videos were read, and so was whether this climber may post. */
    isKnown: isShown && saved !== null && canPost !== null,
    /** Opens the list of them. Nothing is posted before they checked it. */
    post: () => {
      if (archive.current()) {
        openPostSends(archive, sends, 'saved');
      }
    },
  };
}
