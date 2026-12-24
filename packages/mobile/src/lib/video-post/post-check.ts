// One look at a post whose parts are all there, or that the climber took back: ask the server how it
// is doing, or tell it to forget the video.

import type { PostEngineIO, Trouble } from './post-engine-io';
import type { PostEvent } from './post-queue';
import { missingParts } from './post-upload';
import type { VideoPost } from './video-post';

export type CheckOutcome =
  | { kind: 'settled'; event: PostEvent }
  | { kind: 'not-yet' }
  /** The climb does not list it. Once can be a slow server; again and again means it was deleted. */
  | { kind: 'not-listed' };

export type CheckIO = { server: PostEngineIO['server']; explain: (error: unknown) => Trouble };

const settled = (event: PostEvent): CheckOutcome => ({ kind: 'settled', event });

async function checkResult(post: VideoPost, server: CheckIO['server']): Promise<CheckOutcome> {
  const { id } = post;
  const result = await server.find(post);
  switch (result?.state) {
    case undefined:
      return { kind: 'not-listed' };
    case 'READY':
      return settled({ type: 'live', id });
    case 'FAILED':
      return settled({ type: 'failed', id, reason: result.failure ?? 'internal' });
    case 'REMOVED':
      return settled({ type: 'failed', id, reason: 'removed' });
    case 'PROCESSING':
      return { kind: 'not-yet' };
    case 'UPLOADING': {
      // Usually the server has every part and has not caught up yet. Its list of parts settles it.
      const missing = missingParts(post, await server.post(post));
      return missing.length > 0 ? settled({ type: 'parts-missing', id }) : { kind: 'not-yet' };
    }
  }
}

export async function checkPost(post: VideoPost, { server, explain }: CheckIO): Promise<CheckOutcome> {
  if (post.stage.kind === 'processing') {
    return checkResult(post, server);
  }
  if (post.stage.kind === 'stopping') {
    try {
      await server.remove(post);
    } catch (error) {
      // Refused for good means there is nothing there to delete.
      if (explain(error).kind !== 'refused') {
        throw error;
      }
    }
  }
  return settled({ type: 'forgotten', id: post.id });
}
