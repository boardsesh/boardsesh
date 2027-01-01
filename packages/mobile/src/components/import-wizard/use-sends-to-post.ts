import { useMemo, useRef, useSyncExternalStore } from 'react';
import { useStoreList } from '../../hooks/use-store-list';
import { savedIds } from '../../lib/attempts/import-wizard/done-rows';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { sendSlot } from '../../lib/video-post/posted-sends';
import { eligibleSend } from '../../lib/video-post/send-batch';
import { videoPosts } from '../../lib/video-post/video-posts';
import { useSavedClips } from '../attempts/use-saved-clips';
import { occupiesSendSlot, toPosts } from '../climb-videos/use-post-fates';
import { openPostSends } from '../video-post/open-post-video';
import { useCanPostSaved } from '../video-post/use-can-post-saved';

type Options = {
  archive: Archive;
  /** All that the import brought in, with what was cut out of it. Null while that is being read. */
  videoIds: readonly string[] | null;
  waiting: readonly { id: string }[];
  /** Nothing is read before it shows. */
  isShown: boolean;
};

const NO_IDS: readonly string[] = [];
const NO_CLIPS: readonly Attempt[] = [];

/** What an import saved and which sends of it are ready to post. Its last page and its card on Home both go by this. */
export function useSendsToPost({ archive, videoIds, waiting, isShown }: Options) {
  // As text, so that a run that only got further doesn't read the library again.
  const idsText = JSON.stringify(savedIds(videoIds ?? NO_IDS, waiting));
  const ids = useMemo(() => JSON.parse(idsText) as string[], [idsText]);
  const saved = useSavedClips(archive, isShown ? ids : NO_IDS);
  const isWanted = isShown && videoIds !== null;
  /** What was read last. Null before the first time. */
  const held = useRef<readonly Attempt[] | null>(null);
  if (!isWanted) {
    held.current = null;
  } else if (saved !== null) {
    held.current = saved;
  }
  const before = held.current;
  // While they are read again, what was there stays, less what was taken back. The page would blink otherwise.
  const clips = useMemo(() => saved ?? before?.filter(({ id }) => ids.includes(id)) ?? NO_CLIPS, [saved, before, ids]);
  const canPost = useCanPostSaved(archive);
  const occupying = useStoreList(toPosts, () =>
    canPost ? clips.filter(({ postId }) => postId && occupiesSendSlot(postId)) : NO_CLIPS,
  );
  const sends = useMemo(() => {
    if (!canPost) {
      return NO_CLIPS;
    }
    // Once one take went up, the other takes of that climb cannot be posted too.
    const posted = new Set(occupying.map(sendSlot));
    return clips.filter((clip) => eligibleSend(clip) && !posted.has(sendSlot(clip)));
  }, [canPost, clips, occupying]);
  /** One video per climb. */
  const covers = useMemo(() => [...new Map(sends.map((clip) => [sendSlot(clip), clip])).values()], [sends]);
  const isAnyPosting = () => clips.some(({ id }) => videoPosts.isPosting(id));
  const isPosting = useSyncExternalStore(videoPosts.subscribe, isAnyPosting, isAnyPosting);
  return {
    /** What is in Your videos by now. */
    ids,
    clips,
    /** How many videos that is, without what they deleted since. Null until they are read: `ids` still has those. */
    count: before === null ? null : clips.length,
    covers,
    /** Some climb has more than one send that could be posted, and only one of them is. */
    isOnePerClimb: covers.length < sends.length,
    /** None of them is posted or on its way. */
    isAllPrivate: !isPosting && clips.every(({ postId }) => !postId),
    /** The videos were read, and so was whether this climber may post. */
    isKnown: isWanted && saved !== null && canPost !== null,
    /** Opens the list of them. Nothing is posted before they checked it. */
    post: () => {
      if (archive.current()) {
        openPostSends(archive, sends, 'saved');
      }
    },
  };
}
