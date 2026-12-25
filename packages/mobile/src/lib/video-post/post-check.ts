// One look at a post whose parts are all there, or that the climber took back: ask the server how it
// is doing, or tell it to forget the video.

import type { PostEngineIO } from './post-engine-io';
import type { PostEvent } from './post-queue';
import { alreadyThere, type UploadTicket } from './post-upload';
import type { VideoPost } from './video-post';

export type CheckOutcome =
  | { kind: 'settled'; event: PostEvent }
  | { kind: 'not-yet' }
  /** The climb does not list it. That can be a slow server, so it says nothing yet. */
  | { kind: 'not-listed' };

type Server = PostEngineIO['server'];

/** Missing from the climb this many times in a row, the video's own id is asked about. */
const MISSES_BEFORE_ASKING = 3;

const settled = (event: PostEvent): CheckOutcome => ({ kind: 'settled', event });

/** Usually the server has every part and has not caught up yet. Its list of parts settles it. */
function checkParts(post: VideoPost, ticket: UploadTicket): CheckOutcome {
  const { bytes: landed } = alreadyThere(post, ticket);
  return landed < post.bytes ? settled({ type: 'parts-missing', id: post.id, landed }) : { kind: 'not-yet' };
}

/**
 * An empty list is no proof that a video is gone: a climb can be hidden for a while, or the list can
 * run behind. Only what the server says about this one id ends it.
 */
async function askAboutId(post: VideoPost, server: Server): Promise<CheckOutcome> {
  const { id } = post;
  const ticket = await server.post(post);
  switch (ticket.state) {
    case 'READY':
      return settled({ type: 'live', id });
    case 'FAILED':
      return settled({ type: 'failed', id, reason: ticket.failure ?? 'internal' });
    case 'REMOVED':
      return settled({ type: 'failed', id, reason: 'removed' });
    case 'PROCESSING':
      return { kind: 'not-yet' };
    case 'UPLOADING':
      // It had every part once. With none, the server forgot the video and takes this for a new one.
      return ticket.uploadedParts.length === 0
        ? settled({ type: 'failed', id, reason: 'removed' })
        : checkParts(post, ticket);
  }
}

async function checkResult(post: VideoPost, misses: number, server: Server): Promise<CheckOutcome> {
  const { id } = post;
  const result = await server.find(post);
  switch (result?.state) {
    case undefined:
      return misses + 1 < MISSES_BEFORE_ASKING ? { kind: 'not-listed' } : askAboutId(post, server);
    case 'READY':
      return settled({ type: 'live', id });
    case 'FAILED':
      return settled({ type: 'failed', id, reason: result.failure ?? 'internal' });
    case 'REMOVED':
      return settled({ type: 'failed', id, reason: 'removed' });
    case 'PROCESSING':
      return { kind: 'not-yet' };
    case 'UPLOADING':
      return checkParts(post, await server.post(post));
  }
}

/** `misses` is how many looks before this one did not find it. */
export async function checkPost(post: VideoPost, misses: number, server: Server): Promise<CheckOutcome> {
  if (post.stage.kind === 'processing') {
    return checkResult(post, misses, server);
  }
  if (post.stage.kind === 'stopping') {
    // Any answer but yes means it may still be there, where everybody could see it. So a refusal is
    // tried again later, like a lost connection.
    await server.remove(post);
  }
  return settled({ type: 'forgotten', id: post.id });
}
