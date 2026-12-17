import { Instagram, InstagramError, instagramId, isPermalink, retryTransient } from './instagram-api';
import { accessToken, accountId, readState, saveState, type InstagramStore } from './instagram-storage';

export { refreshInstagramToken } from './instagram-storage';

type Post = InstagramStore & { postId: string };
type Reel = Post & {
  caption: string;
  shareToFeed: boolean;
  videoUrl: string;
  sha256: string;
};
type Result = { permalink?: string; alreadyPublished: boolean; captionMissing?: boolean };
type Attempt = { containerId: string; sha256: string };
type Receipt = Attempt & { status: 'published'; mediaId?: string; permalink?: string; captionMissing?: boolean };
type Entry = Receipt | (Attempt & { status: 'pending' | 'failed' });

function postKey(userId: string, postId: string): string {
  if (!/^[a-zA-Z0-9_-]+$/.test(postId)) {
    throw new Error('Invalid Instagram post ID.');
  }
  return `instagram/${userId}/posts/${postId}.json`;
}

function parsePost(body: string): Entry {
  try {
    const post = JSON.parse(body) as Record<string, unknown>;
    if (
      instagramId(post.containerId) &&
      typeof post.sha256 === 'string' &&
      /^[a-f0-9]{64}$/.test(post.sha256) &&
      (post.status === 'pending' || post.status === 'failed' || post.status === 'published') &&
      (post.captionMissing === undefined || typeof post.captionMissing === 'boolean') &&
      (post.permalink === undefined || isPermalink(post.permalink)) &&
      (post.mediaId === undefined || instagramId(post.mediaId))
    ) {
      return post as Entry;
    }
  } catch {
    // The contents of a private object must never appear in action logs.
  }
  throw new Error('Invalid Instagram publishing record. Check the post manually before continuing.');
}

function result(receipt: Receipt, alreadyPublished: boolean): Result {
  return {
    alreadyPublished,
    ...(receipt.permalink && { permalink: receipt.permalink }),
    ...(receipt.captionMissing && { captionMissing: true }),
  };
}

/** Read-only preview lookup. No access token or requests to Meta are needed. */
export async function publishedReel(post: Post): Promise<Result | undefined> {
  const saved = await readState(post, postKey(accountId(), post.postId));
  if (!saved) {
    return undefined;
  }
  const previous = parsePost(saved.body);
  if (previous.status === 'published') {
    return result(previous, true);
  }
  if (previous.status === 'pending') {
    throw new Error('An earlier Instagram publish attempt needs reconciliation. Rerun the original release first.');
  }
  return undefined;
}

async function reconcile(ig: Instagram, attempt: Attempt): Promise<boolean> {
  try {
    const status = await ig.status(attempt.containerId, 'reconcile');
    if (status === 'PUBLISHED') {
      return true;
    }
    if (status === 'ERROR' || status === 'EXPIRED') {
      return false;
    }
  } catch (error) {
    // Only include errors from our API wrapper. Never log the raw transport error.
    if (error instanceof InstagramError) {
      throw new Error(`${error.message} Instagram publication uncertain. Verify the Reel before retrying.`);
    }
  }
  throw new Error('Instagram publication uncertain. Verify the Reel before retrying.');
}

/**
 * Container creation cannot publish. Only the worker that saves a conditional
 * attempt record may invoke media_publish. Never retry that POST blindly.
 */
export async function publishReel(reel: Reel): Promise<Result> {
  const userId = accountId();
  const key = postKey(userId, reel.postId);
  const saved = await readState(reel, key);
  const previous = saved && parsePost(saved.body);
  if (previous?.status === 'published' && (previous.permalink || !previous.mediaId)) {
    return result(previous, true);
  }
  const ig = new Instagram(userId, await accessToken(reel, userId));
  let etag = saved?.etag;
  async function persist(post: Entry) {
    etag = await saveState(reel, key, JSON.stringify(post), etag);
  }

  async function complete(receipt: Receipt, alreadyPublished: boolean): Promise<Result> {
    if (receipt.mediaId && !receipt.permalink) {
      const mediaId = receipt.mediaId;
      const permalink = await retryTransient(() => ig.permalink(mediaId)).catch(() => undefined);
      if (permalink) {
        receipt = { ...receipt, permalink };
        await persist(receipt);
      }
    }
    return result(receipt, alreadyPublished);
  }

  if (previous?.status === 'published') {
    return complete(previous, true);
  }
  if (previous?.status === 'pending') {
    if (await reconcile(ig, previous)) {
      await persist({ ...previous, status: 'published' });
      return { alreadyPublished: true };
    }
    await persist({ ...previous, status: 'failed' });
  }
  return retryTransient(async () => {
    const containerId = await ig.createContainer(reel.videoUrl, reel.caption, reel.shareToFeed);
    const status = await ig.status(containerId, 'prepare');
    if (status !== 'FINISHED') {
      throw new Error(`Instagram did not prepare the Reel (${status}). Check the approved video.`);
    }
    const attempt = { containerId, sha256: reel.sha256 };
    await persist({ ...attempt, status: 'pending' });
    let published;
    try {
      published = await ig.publish(containerId);
    } catch (error) {
      if (!(await reconcile(ig, attempt))) {
        await persist({ ...attempt, status: 'failed' });
        throw error;
      }
      // Meta confirms publication but the original response (and media ID)
      // was lost. A missing public URL must never trigger another post.
      await persist({ ...attempt, status: 'published' });
      return { alreadyPublished: false };
    }
    const receipt: Receipt = { ...attempt, ...published, status: 'published' };
    await persist(receipt);
    return complete(receipt, false);
  });
}
