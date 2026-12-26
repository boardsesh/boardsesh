import { useCallback, useEffect, useRef, useState } from 'react';
import type { VideoPlayer, VideoThumbnail } from 'expo-video';
import { cleanEdit, coverTime, type VideoEdit } from '@boardsesh/video-edit';
import { VideoChanged } from '../../lib/attempts/link-version';
import { reportHandledError } from '../../lib/error-reporting';
import { releaseClip } from '../../lib/temporary-share-image';
import { isCopiedSmaller } from '../../lib/video-post/phone-copy';
import { PostNotQueued } from '../../lib/video-post/post-engine-io';
import { NoSmallerCopy, type ClipToSend, type PickedClip } from '../../lib/video-post/smaller-copy';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { dropVideoDraft, type VideoDraft } from './open-post-video';
import { useSmallerCopy } from './use-smaller-copy';

/** The still is only for this screen, so posting never waits long for it. */
const COVER_WITHIN_MS = 1_500;
const STILL_PIXELS = 800;

export type PostProblem = PostNotQueued['reason'] | NoSmallerCopy['reason'] | 'changed' | 'unknown';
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
 * Hands the picked video to the queue, once, or a smaller copy of it when it is large. The picker's file is
 * this screen's to clean up: it goes when the screen does, but never while something still reads it. A lent
 * file stays until it is posted, because whoever lent it can pick another climb.
 */
export function usePosting(draftId: string, draft: VideoDraft, boardUuid: string | null, generation: number) {
  const { target, video, bytes, lender, archive } = draft;
  const { climb } = target;
  const { uri, seconds } = video;
  const [sent, setSent] = useState<SentVideo | null>(null);
  const [isPosting, setPosting] = useState(false);
  const [problem, setProblem] = useState<PostProblem | null>(null);
  const { making, make, clear, stop: stopCopy } = useSmallerCopy(generation);
  const isBusy = useRef(false);
  const flight = useRef<Promise<unknown> | null>(null);
  /** Android's Instagram can still be reading the picked file. */
  const handedOver = useRef(false);
  const isOurs = useRef(!lender && !archive);
  const linked = useRef(archive?.linked);

  useEffect(
    () => () => {
      dropVideoDraft(draftId);
      void Promise.resolve(flight.current).then(() => {
        if (isOurs.current) {
          releaseClip(uri, generation, handedOver.current);
        }
        linked.current?.release();
      });
    },
    [draftId, uri, generation],
  );

  const letGo = useCallback(() => {
    isBusy.current = false;
    setPosting(false);
    clear();
  }, [clear]);

  const post = useCallback(
    (edit: VideoEdit, player: VideoPlayer) => {
      if (isBusy.current || (archive && !archive.current())) {
        return;
      }
      isBusy.current = true;
      setProblem(null);
      setPosting(true);
      // Boardsesh never gets the stickers, not even as numbers.
      const picked: PickedClip = { uri, bytes, edit: cleanEdit(edit), clipMs: seconds * 1000, requireCut: !!archive };
      const send = ({ uri: sentUri, edit: sentEdit, clipMs, isCut }: Omit<ClipToSend, 'release'>) => {
        if (archive && (!archive.current() || !isCut || sentUri === uri)) {
          throw new PostNotQueued('signed-out');
        }
        return videoPostActions.post({
          uri: sentUri,
          climb,
          boardUuid,
          edit: sentEdit,
          clipMs,
          isCut,
          ...(archive && { expectedOwner: archive.owner }),
        });
      };
      const sendSmaller = async () => {
        // What goes up is what they saw. An edit in their photos takes a new look at the trim.
        const check = async () => {
          if (archive?.linked && !(await archive.linked.isSame())) {
            throw new VideoChanged();
          }
        };
        await check();
        const copy = await make(picked).catch(async (error: unknown) => {
          await check();
          throw error;
        });
        try {
          if (copy) {
            await check();
          }
          return copy && (await send(copy));
        } finally {
          copy?.release();
        }
      };
      flight.current = Promise.all([
        archive || isCopiedSmaller(bytes) ? sendSmaller() : send({ ...picked, isCut: false }),
        readStill(player, edit),
      ]).then(
        ([id, still]) => {
          // Null for a copy that was stopped. The page may be posting again by now.
          if (id !== null) {
            isOurs.current = !archive;
            if (archive?.current()) {
              archive.onQueued(id);
            }
            lender?.onPosted();
            setSent({ id, edit, still });
          }
        },
        (error: unknown) => {
          letGo();
          if (error instanceof PostNotQueued || error instanceof NoSmallerCopy) {
            setProblem(error.reason);
          } else if (error instanceof VideoChanged) {
            setProblem('changed');
          } else {
            if (!archive) {
              reportHandledError(error, { tags: { source: 'video-post', op: 'post' } });
            }
            setProblem('unknown');
          }
        },
      );
    },
    [uri, bytes, seconds, climb, boardUuid, make, letGo, lender, archive],
  );
  /** Back to the page as it was. Nothing happens once the video is on its way to the queue. */
  const stop = useCallback(() => {
    if (stopCopy()) {
      letGo();
    }
  }, [stopCopy, letGo]);
  const markHandedOver = useCallback(() => {
    handedOver.current = true;
  }, []);
  return { sent, isPosting, making, problem, post, stop, markHandedOver };
}
