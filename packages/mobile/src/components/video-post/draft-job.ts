import type { TFunction } from 'i18next';
import { cleanEdit, postFrame, type VideoEdit } from '@boardsesh/video-edit';
import { VideoChanged } from '../../lib/attempts/link-version';
import { postedAttempt } from '../../lib/attempts/post-links';
import { isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { isMeteredNow } from '../../lib/connectivity/metered';
import { reportHandledError } from '../../lib/error-reporting';
import { releaseClip } from '../../lib/temporary-share-image';
import { isCopiedSmaller, makeSmallerCopyHere } from '../../lib/video-post/phone-copy';
import { PostNotQueued } from '../../lib/video-post/post-engine-io';
import type { JobRun, PostJob } from '../../lib/video-post/post-jobs';
import { savedSend } from '../../lib/video-post/post-markers';
import type { SendToPost } from '../../lib/video-post/send-batch';
import type { ClipToSend, PickedClip } from '../../lib/video-post/smaller-copy';
import { videoPostActions } from '../../lib/video-post/use-video-posts';
import type { VideoDraft } from './open-post-video';
import { postProblem } from './problem-words';
import type { LogOfPost, LogToPost } from './use-log-to-post';

type DraftToPost = {
  draft: VideoDraft;
  edit: VideoEdit;
  boardUuid: string | null;
  wallSizeId: number | null;
  /** The log that the screen says, saved when it is a new one. */
  settle: ReturnType<LogToPost['begin']>;
  logUuid: string | null;
  /** For one of their archive: what it takes to go on after a restart. Null when the server is to find the log. */
  approved: Omit<SendToPost, 'edit'> | null;
  /** The account that picked it. */
  generation: number;
  t: TFunction<'video'>;
};

/**
 * Hands one video to the queue, or a copy of it when it is cropped or too large for the connection. The picked file
 * is this job's from here on, and goes when nothing reads it any more. A private video stays where it is.
 *
 * A new log is saved right before that, or put in the phone's own queue. When neither works the video goes
 * nowhere: without its log it could be open to more people than the climber chose.
 */
export function draftJob({
  draft,
  edit,
  boardUuid,
  wallSizeId,
  settle,
  logUuid,
  approved,
  generation,
  t,
}: DraftToPost): PostJob {
  const { video, bytes, archive, target } = draft;
  const { uri, seconds } = video;
  const clipMs = seconds * 1000;
  const frame = postFrame(edit, video);
  // A second try is on the log that the first one saved.
  let saved: LogOfPost | null = null;

  const send = async (
    { uri: sentUri, edit: sentEdit, clipMs: sentMs, isCut }: Omit<ClipToSend, 'release'>,
    { id, signal, keep }: JobRun,
  ) => {
    const checkOwner = () => {
      const isTheirs = !archive || (archive.current() && isCut && sentUri !== uri);
      if (!isTheirs || !isAuthCredentialGenerationCurrent(generation)) {
        throw new PostNotQueued('signed-out');
      }
    };
    checkOwner();
    if (signal.aborted) {
      return;
    }
    if (saved === null) {
      saved = await settle(boardUuid);
      keep();
    }
    // Saving a log can take as long as the signal does.
    checkOwner();
    if (signal.aborted) {
      return;
    }
    const { uuid, audience, target: on } = saved;
    const postId = await videoPostActions.post({
      id,
      uri: sentUri,
      climb: on.climb,
      boardUuid,
      wallSizeId,
      logUuid: uuid,
      isBoundToLog: audience !== 'public',
      edit: sentEdit,
      clipMs: sentMs,
      isCut,
      ...(archive && { expectedOwner: archive.owner, attempt: postedAttempt(archive.attempt) }),
    });
    if (archive?.current() && !signal.aborted) {
      const { angle, isMirror } = on.climb;
      archive.onQueued(postId, uuid === null ? null : { uuid, angle, isMirror });
    }
  };

  const post: PostJob['run'] = async (go) => {
    if (archive?.isHere?.() === false) {
      // Filmed here, and in their photos since the last try. The trim on it was for this file.
      return { words: t('postingNow.again'), canTryAgain: false };
    }
    // What goes up is what they saw. An edit in their photos takes a new look at the trim.
    const check = async () => {
      const isGone = archive?.isSaved && !(await archive.isSaved());
      if (isGone || (archive?.linked && !(await archive.linked.isSame()))) {
        throw new VideoChanged();
      }
    };
    try {
      // Boardsesh never gets the stickers, not even as numbers.
      const picked: PickedClip = {
        uri,
        bytes,
        edit: cleanEdit(edit),
        clipMs,
        requireCut: !!archive,
        frame,
        isMetered: await isMeteredNow(),
        picture: video,
      };
      if (!archive && !frame && !isCopiedSmaller(picked)) {
        await send({ ...picked, isCut: false }, go);
        return null;
      }
      await check();
      const { signal } = go;
      const copy = await makeSmallerCopyHere(picked, generation, { signal, onProgress: () => {} }).catch(
        async (error: unknown) => {
          await check();
          throw error;
        },
      );
      if (copy) {
        try {
          await check();
          await send(copy, go);
        } finally {
          copy.release();
        }
      }
      return null;
    } catch (error) {
      const problem = postProblem(t, error);
      if (!problem && !archive) {
        reportHandledError(error, { tags: { source: 'video-post', op: 'post' } });
      }
      return problem ?? { words: t('post.failed'), canTryAgain: true };
    }
  };
  const run: PostJob['run'] = async (go) => {
    // What was filmed here stays a file until it is cut. A failed one keeps no others from their photos.
    const letGo = archive?.hold?.();
    try {
      return await post(go);
    } finally {
      letGo?.();
    }
  };
  return {
    climb: target.climb,
    logUuid,
    edit: cleanEdit(edit),
    clipMs,
    bytes,
    uri,
    ...(archive && { attemptId: archive.attempt.id }),
    run,
    saved() {
      const uuid = saved?.uuid ?? null;
      const log = approved && uuid !== null ? { ...approved.log, uuid, isSavedHere: true } : approved?.log;
      return approved && log ? savedSend({ ...approved, log }) : null;
    },
    dispose() {
      if (!archive) {
        releaseClip(uri, generation, false);
      }
      archive?.linked?.release();
    },
  };
}
