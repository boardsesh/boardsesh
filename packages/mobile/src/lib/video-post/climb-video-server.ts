import {
  graphqlErrorRejectsUnknownInputField,
  hasGraphqlErrorCode,
  isPermanentRejection,
} from '@boardsesh/offline-sync/error-classification';
import { toPostInput } from '@boardsesh/video-edit';
import { wallSizeRefusal } from '../climb-videos/server-refuses';
import {
  isExpectedAuthError,
  isGraphqlValidationFailedError,
  readGraphqlRateLimit,
} from '../graphql/extract-error-message';
import {
  climbVideos,
  deleteClimbVideo,
  postClimbVideo,
  type ClimbVideoUpload,
  type PostClimbVideoInput,
} from './climb-video-requests';
import type { PostEngineIO, Trouble } from './post-engine-io';
import type { UploadTicket } from './post-upload';
import { whyItFailed } from './server-failures';
import type { VideoPost } from './video-post';

const MINUTE = 60_000;

/** Checks the reply before a single byte goes out: a wrong layout would send the wrong bytes to the wrong place. */
export function readTicket({ id, bytes }: Pick<VideoPost, 'id' | 'bytes'>, upload: ClimbVideoUpload): UploadTicket {
  const { state, failure, partSize, urls, uploadedParts } = upload;
  const isLaidOut =
    urls.length === 0 ||
    (Number.isSafeInteger(partSize) && partSize > 0 && urls.length === Math.ceil(bytes / partSize));
  // The links are keys to the upload, so they may only travel encrypted.
  if (upload.id !== id || !isLaidOut || urls.some((url) => !url.startsWith('https://'))) {
    throw new Error('The server answered with another upload than this one');
  }
  return { state, failure: failure && whyItFailed(failure), partSize, urls, uploadedParts };
}

/**
 * A server from before videos had a log or a size of wall refuses that field, and gets the video without it. Not when
 * the log is for fewer people than everyone, or nobody knows: that server would show the video to all. Then it isn't
 * posted.
 */
async function sendWithout(input: PostClimbVideoInput, isBoundToLog: boolean): Promise<ClimbVideoUpload> {
  try {
    return await postClimbVideo(input);
  } catch (error) {
    if (input.wallSizeId !== undefined && graphqlErrorRejectsUnknownInputField(error, 'wallSizeId')) {
      // From here on nobody is offered a size, and one that was picked is an open question again.
      wallSizeRefusal.remember();
      const { wallSizeId: _unknown, ...withoutSize } = input;
      return sendWithout(withoutSize, isBoundToLog);
    }
    if (isBoundToLog || input.tickUuid == null || !graphqlErrorRejectsUnknownInputField(error, 'tickUuid')) {
      throw error;
    }
    const { tickUuid: _unknown, ...withoutLog } = input;
    return postClimbVideo(withoutLog);
  }
}

/** Never both: the server refuses that. */
function whereItWas({ boardUuid, wallSizeId }: Pick<VideoPost, 'boardUuid' | 'wallSizeId'>) {
  if (boardUuid !== null) {
    return { boardUuid };
  }
  return wallSizeId === null ? null : { wallSizeId };
}

export const climbVideoServer: PostEngineIO['server'] = {
  async post(post) {
    const { id, climb, logUuid, isBoundToLog, edit, clipMs, bytes } = post;
    const upload = await sendWithout(
      {
        id,
        boardName: climb.boardName,
        climbUuid: climb.uuid,
        angle: climb.angle,
        isMirror: climb.isMirror,
        bytes,
        ...toPostInput(edit, clipMs),
        ...(post.confirmPublicBeta && { confirmPublicBeta: true }),
        ...whereItWas(post),
        // Null leaves it to the server which log, and still makes one that knows of none say so.
        ...(logUuid !== null || isBoundToLog ? { tickUuid: logUuid } : null),
      },
      isBoundToLog,
    );
    return readTicket(post, upload);
  },
  async find({ id, climb }) {
    const found = (await climbVideos(climb.boardName, climb.uuid)).find((video) => video.id === id);
    return found ? { state: found.state, failure: found.failure && whyItFailed(found.failure) } : null;
  },
  async remove({ id }) {
    await deleteClimbVideo(id);
  },
};

/** What a failed request says about the video it was for. Anything unclear counts as a broken connection. */
export function explainTrouble(error: unknown): Trouble {
  const rateLimit = readGraphqlRateLimit(error);
  if (rateLimit) {
    return { kind: 'later', ms: rateLimit.retryAfterSeconds === null ? MINUTE : rateLimit.retryAfterSeconds * 1_000 };
  }
  // Busy: the part of the server that takes videos can't be reached. That is not the climber's connection.
  if (isExpectedAuthError(error) || hasGraphqlErrorCode(error, 'CLIMB_VIDEO_BUSY')) {
    return { kind: 'later', ms: MINUTE };
  }
  if (hasGraphqlErrorCode(error, 'CLIMB_VIDEO_SLOT_TAKEN')) {
    return { kind: 'refused', reason: 'slot-taken' };
  }
  if (hasGraphqlErrorCode(error, 'CLIMB_VIDEO_LIMIT')) {
    return { kind: 'refused', reason: 'limit' };
  }
  if (hasGraphqlErrorCode(error, 'CLIMB_VIDEO_RULES')) {
    return { kind: 'refused', reason: 'rules' };
  }
  if (hasGraphqlErrorCode(error, 'CLIMB_VIDEO_POSTING_STOPPED')) {
    return { kind: 'refused', reason: 'stopped' };
  }
  // The server knows this id as another video. Only a new id can help, which is what "internal" gets.
  if (hasGraphqlErrorCode(error, 'CLIMB_VIDEO_ID_REUSED')) {
    return { kind: 'refused', reason: 'internal' };
  }
  if (hasGraphqlErrorCode(error, 'PUBLIC_BETA_CONFIRMATION_REQUIRED')) {
    return { kind: 'refused', reason: 'public-confirmation' };
  }
  const isRefused =
    hasGraphqlErrorCode(error, 'CLIMB_VIDEO_UNAVAILABLE') ||
    isGraphqlValidationFailedError(error) ||
    isPermanentRejection(error);
  return isRefused ? { kind: 'refused', reason: 'unavailable' } : { kind: 'dropped' };
}
