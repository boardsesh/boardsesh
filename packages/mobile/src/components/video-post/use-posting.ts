import { useCallback, useEffect, useRef, useState } from 'react';
import type { VideoPlayer, VideoThumbnail } from 'expo-video';
import { cleanEdit, coverTime, type VideoEdit } from '@boardsesh/video-edit';
import { reportHandledError } from '../../lib/error-reporting';
import { releaseClip } from '../../lib/temporary-share-image';
import { PostNotQueued } from '../../lib/video-post/post-engine-io';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { dropVideoDraft, type VideoDraft } from './open-post-video';

/** The still is only for this screen, so posting never waits long for it. */
const COVER_WITHIN_MS = 1_500;
const STILL_PIXELS = 800;

export type PostProblem = PostNotQueued['reason'] | 'unknown';
/** `edit` is everything the climber did, also what is only for Instagram. */
export type SentVideo = { id: string; edit: VideoEdit; still: VideoThumbnail | null };

async function readStill(player: VideoPlayer, edit: VideoEdit): Promise<VideoThumbnail | null> {
  const reading = player
    .generateThumbnailsAsync([coverTime(edit) / 1000], { maxWidth: STILL_PIXELS, maxHeight: STILL_PIXELS })
    .then(
      ([still]) => still ?? null,
      () => null,
    );
  const enough = new Promise<null>((resolve) => {
    setTimeout(resolve, COVER_WITHIN_MS, null);
  });
  return Promise.race([reading, enough]);
}

/**
 * Hands the picked video to the queue, once. The picker's file is this screen's to clean up: it goes
 * when the screen does, but never while the queue is still copying it.
 */
export function usePosting(draftId: string, draft: VideoDraft, generation: number) {
  const { target, video } = draft;
  const { uri, seconds } = video;
  const [sent, setSent] = useState<SentVideo | null>(null);
  const [isPosting, setPosting] = useState(false);
  const [problem, setProblem] = useState<PostProblem | null>(null);
  const flight = useRef<Promise<unknown> | null>(null);
  /** Android's Instagram can still be reading the picked file. */
  const handedOver = useRef(false);

  useEffect(
    () => () => {
      dropVideoDraft(draftId);
      void Promise.resolve(flight.current).then(() => releaseClip(uri, generation, handedOver.current));
    },
    [draftId, uri, generation],
  );

  const post = useCallback(
    (edit: VideoEdit, player: VideoPlayer) => {
      if (flight.current) {
        return;
      }
      setProblem(null);
      setPosting(true);
      const clipMs = seconds * 1000;
      flight.current = Promise.all([
        // Boardsesh never gets the stickers, not even as numbers.
        videoPostActions.post({ uri, climb: target.climb, edit: cleanEdit(edit), clipMs }),
        readStill(player, edit),
      ]).then(
        ([id, still]) => setSent({ id, edit, still }),
        (error: unknown) => {
          flight.current = null;
          setPosting(false);
          if (error instanceof PostNotQueued) {
            setProblem(error.reason);
          } else {
            reportHandledError(error, { tags: { source: 'video-post', op: 'post' } });
            setProblem('unknown');
          }
        },
      );
    },
    [uri, seconds, target.climb],
  );
  const markHandedOver = useCallback(() => {
    handedOver.current = true;
  }, []);
  return { sent, isPosting, problem, post, markHandedOver };
}
