import { parseVideoEdit } from '@boardsesh/video-edit';
import { parsePostedAttempt } from '../attempts/post-links';
import { isBeingSaved } from './log-to-post';
import { POST_FAILURES, type PostedClimb, type PostStage, type VideoPost } from './video-post';

type Fields = Record<string, unknown>;

export const fields = (stored: unknown): Fields | null =>
  typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? (stored as Fields) : null;
export const finite = (stored: unknown): stored is number => typeof stored === 'number' && Number.isFinite(stored);
/** The id of a size of wall. One from an older app has none. */
export const sizeId = (stored: unknown): number | null =>
  Number.isSafeInteger(stored) && Number(stored) > 0 ? Number(stored) : null;
export const text = (stored: unknown): stored is string => typeof stored === 'string' && stored !== '';

/** Both end up in a file path, so neither may leave its folder. */
export const isId = (stored: unknown): stored is string => text(stored) && /^[\da-f-]{36}$/.test(stored);
const isFileName = (stored: unknown): stored is string => text(stored) && /^[\w-]+\.[a-z\d]+$/i.test(stored);

export function parseClimb(stored: unknown): PostedClimb | null {
  const { boardName, uuid, name, angle, isMirror } = fields(stored) ?? {};
  if (!text(boardName) || !text(uuid) || typeof name !== 'string' || !finite(angle) || typeof isMirror !== 'boolean') {
    return null;
  }
  return { boardName, uuid, name, angle, isMirror };
}

function parseStage(stored: unknown): PostStage | null {
  const { kind, reason } = fields(stored) ?? {};
  switch (kind) {
    case 'copying':
    case 'uploading':
    case 'processing':
    case 'live':
    case 'stopping':
      return { kind };
    case 'failed': {
      const known = POST_FAILURES.find((each) => each === reason);
      return known ? { kind, reason: known } : null;
    }
    default:
      return null;
  }
}

function parsePost(stored: unknown, owner: string): VideoPost | null {
  const saved = fields(stored);
  if (!saved || saved.version !== 1 || saved.owner !== owner || !isId(saved.id) || !isFileName(saved.file)) {
    return null;
  }
  const { id, file, clipMs, bytes, percent, landed, mobileData } = saved;
  if (!finite(clipMs) || !finite(bytes) || !Number.isSafeInteger(bytes) || bytes <= 0) {
    return null;
  }
  const climb = parseClimb(saved.climb);
  const edit = parseVideoEdit(saved.edit, clipMs);
  const stage = parseStage(saved.stage);
  // This version sends no layers. Without them the video would go public without what the climber
  // drew on it, which can be the blur over a face.
  if (!climb || !edit || edit.layers.length > 0 || !stage) {
    return null;
  }
  const attempt = parsePostedAttempt(saved.attempt);
  return {
    version: 1,
    id,
    owner,
    climb,
    // Neither is a reason to give up the video: one from an older app has no such fields.
    boardUuid: text(saved.boardUuid) ? saved.boardUuid : null,
    wallSizeId: sizeId(saved.wallSizeId),
    logUuid: text(saved.logUuid) && !isBeingSaved(saved.logUuid) ? saved.logUuid : null,
    isBoundToLog: saved.isBoundToLog === true,
    ...(saved.confirmPublicBeta === true && { confirmPublicBeta: true as const }),
    edit,
    clipMs,
    file,
    bytes,
    // Not sure means no. Then a video only gets cut once more for Instagram.
    isCut: saved.isCut === true,
    stage,
    percent: finite(percent) ? Math.min(Math.max(Math.floor(percent), 0), 99) : 0,
    // Not sure means nothing, so the climber is asked before all of it goes over mobile data.
    landed: finite(landed) ? Math.min(Math.max(landed, 0), bytes) : 0,
    // Not sure means yes: then the server is asked, which is always safe.
    asked: saved.asked !== false,
    handedOver: saved.handedOver === true,
    // One from before the native uploader finishes the way it started.
    isSentNatively: saved.isSentNatively === true,
    startedOver: saved.startedOver === true,
    earlierIds: Array.isArray(saved.earlierIds) ? saved.earlierIds.filter(isId) : [],
    mobileData: mobileData === 'allowed' || mobileData === 'wait' ? mobileData : 'unasked',
    ...(attempt && { attempt }),
  };
}

/**
 * A post of this account that this version can't read: a newer one wrote it, and the phone went back.
 * It is kept as it is, video included, for when the newer version returns. Never shown and never sent.
 */
export type UnreadPost = { saved: unknown; file: string | null };
export type SavedPosts = { posts: VideoPost[]; unread: UnreadPost[] };

/**
 * One account's saved posts, in order. Never throws. A post of another account is left out: a video
 * must never go up under the wrong name.
 */
export function parseVideoPosts(saved: string | null | undefined, owner: string): SavedPosts {
  const found: SavedPosts = { posts: [], unread: [] };
  let stored: unknown;
  try {
    stored = saved ? JSON.parse(saved) : null;
  } catch {
    return found;
  }
  for (const each of Array.isArray(stored) ? stored : []) {
    const post = parsePost(each, owner);
    const unread = fields(each);
    if (post && found.posts.every(({ id }) => id !== post.id)) {
      found.posts.push(post);
    } else if (!post && unread?.owner === owner) {
      found.unread.push({ saved: each, file: isFileName(unread.file) ? unread.file : null });
    }
  }
  return found;
}
