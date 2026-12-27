import { useCallback, useEffect, useRef, useState } from 'react';
import { videoPostConfirmed } from '@boardsesh/analytics';
import { cleanEdit, postFrame, type VideoEdit } from '@boardsesh/video-edit';
import { VideoChanged } from '../../lib/attempts/link-version';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { useIsMetered } from '../../lib/connectivity/metered';
import { reportHandledError } from '../../lib/error-reporting';
import { releaseClip } from '../../lib/temporary-share-image';
import { trackVideoImport } from '../../lib/track-video-import';
import { isCopiedSmaller } from '../../lib/video-post/phone-copy';
import { LogNotSaved } from '../../lib/video-post/log-not-saved';
import { PostNotQueued } from '../../lib/video-post/post-engine-io';
import { NoSmallerCopy, type ClipToSend, type PickedClip } from '../../lib/video-post/smaller-copy';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import { dropVideoDraft, type VideoDraft } from './open-post-video';
import type { LogOfPost, LogToPost } from './use-log-to-post';
import { useSmallerCopy } from './use-smaller-copy';

/** Words are for a log that was not saved: why depends on the climb, the account and the signal. */
export type PostProblem = PostNotQueued['reason'] | NoSmallerCopy['reason'] | 'changed' | 'unknown' | { words: string };
/** `edit` is for the picked file, with its crop. */
export type SentVideo = { id: string; edit: VideoEdit; log: LogOfPost };

/**
 * Hands the picked video to the queue, once, or a copy of it when it is cropped or too large for the connection.
 * The picker's file is this screen's to clean up: it goes when the screen does, but never while something still
 * reads it. A lent file stays until it is posted, because whoever lent it can pick another climb.
 *
 * A new log is saved right before that, or put in the phone's own queue. When neither works the video goes
 * nowhere: without its log it could be open to more people than the climber chose.
 */
export function usePosting(
  draftId: string,
  draft: VideoDraft,
  { boardUuid, begin, letGo: letLogGo }: { boardUuid: string | null } & Pick<LogToPost, 'begin' | 'letGo'>,
  generation: number,
) {
  const { video, bytes, lender, archive } = draft;
  const { uri, seconds } = video;
  const [sent, setSent] = useState<SentVideo | null>(null);
  const [isPosting, setPosting] = useState(false);
  const [problem, setProblem] = useState<PostProblem | null>(null);
  const { making, make, clear, stop: stopCopy } = useSmallerCopy(generation);
  const isMetered = useIsMetered();
  const isBusy = useRef(false);
  /** Post after a failure or a stopped copy is the same yes. */
  const isCounted = useRef(false);
  const flight = useRef<Promise<unknown> | null>(null);
  const isOurs = useRef(!lender && !archive);
  const linked = useRef(archive?.linked);

  useEffect(
    () => () => {
      dropVideoDraft(draftId);
      void Promise.resolve(flight.current).then(() => {
        if (isOurs.current) {
          releaseClip(uri, generation, false);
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
    letLogGo();
  }, [clear, letLogGo]);

  const post = useCallback(
    (edit: VideoEdit) => {
      if (isBusy.current || (archive && !archive.current())) {
        return;
      }
      isBusy.current = true;
      if (!isCounted.current) {
        isCounted.current = true;
        // One of their private videos comes from the library, and any other from a climb.
        trackVideoImport(videoPostConfirmed({ count: 1, surface: archive ? 'library' : 'climb' }));
      }
      setProblem(null);
      setPosting(true);
      const settle = begin();
      const frame = postFrame(edit, video);
      // Boardsesh never gets the stickers, not even as numbers.
      const picked: PickedClip = {
        uri,
        bytes,
        edit: cleanEdit(edit),
        clipMs: seconds * 1000,
        requireCut: !!archive,
        frame,
        isMetered,
        picture: video,
      };
      const send = async ({ uri: sentUri, edit: sentEdit, clipMs, isCut }: Omit<ClipToSend, 'release'>) => {
        const checkOwner = () => {
          const isTheirs = !archive || (archive.current() && isCut && sentUri !== uri);
          if (!isTheirs || !isAuthCredentialGenerationCurrent(generation)) {
            throw new PostNotQueued('signed-out');
          }
        };
        checkOwner();
        const log = await settle(boardUuid);
        // Saving a log can take as long as the signal does.
        checkOwner();
        const id = await videoPostActions.post({
          uri: sentUri,
          climb: log.target.climb,
          boardUuid,
          logUuid: log.uuid,
          isBoundToLog: log.audience !== 'public',
          edit: sentEdit,
          clipMs,
          isCut,
          ...(archive && { expectedOwner: archive.owner }),
        });
        return { id, log };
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
      const sending = archive || frame || isCopiedSmaller(picked) ? sendSmaller() : send({ ...picked, isCut: false });
      flight.current = sending.then(
        (posted) => {
          // Null for a copy that was stopped. The page may be posting again by now.
          if (posted !== null) {
            const { id, log } = posted;
            const { angle, isMirror } = log.target.climb;
            isOurs.current = !archive;
            if (archive?.current()) {
              archive.onQueued(id, log.uuid === null ? null : { uuid: log.uuid, angle, isMirror });
            }
            lender?.onPosted();
            setSent({ id, edit, log });
          }
        },
        (error: unknown) => {
          letGo();
          if (error instanceof PostNotQueued || error instanceof NoSmallerCopy) {
            setProblem(error.reason);
          } else if (error instanceof VideoChanged) {
            setProblem('changed');
          } else if (error instanceof LogNotSaved) {
            setProblem({ words: error.words });
          } else {
            if (!archive) {
              reportHandledError(error, { tags: { source: 'video-post', op: 'post' } });
            }
            setProblem('unknown');
          }
        },
      );
    },
    [uri, bytes, seconds, video, boardUuid, begin, make, letGo, lender, archive, generation, isMetered],
  );
  /** Back to the page as it was. Nothing happens once the video is on its way to the queue. */
  const stop = useCallback(() => {
    if (stopCopy()) {
      letGo();
    }
  }, [stopCopy, letGo]);
  /** The page of the video goes on with the file, and gives back when it is done with it. */
  const handOver = useCallback(() => {
    const wasOurs = isOurs.current;
    const lent = linked.current;
    // This screen stops holding it when it goes.
    const letGoOfFilm = archive?.hold?.();
    isOurs.current = false;
    linked.current = undefined;
    return (isAtInstagram: boolean) => {
      if (wasOurs) {
        releaseClip(uri, generation, isAtInstagram);
      }
      lent?.release();
      letGoOfFilm?.();
    };
  }, [uri, generation, archive]);
  return { sent, isPosting, making, problem, post, stop, handOver };
}
