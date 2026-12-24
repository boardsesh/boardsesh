import { parseVideoEdit } from '@boardsesh/video-edit';
import { POST_FAILURES, type PostedClimb, type PostStage, type VideoPost } from './video-post';

type Fields = Record<string, unknown>;

const fields = (stored: unknown): Fields | null =>
  typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? (stored as Fields) : null;
const finite = (stored: unknown): stored is number => typeof stored === 'number' && Number.isFinite(stored);
const text = (stored: unknown): stored is string => typeof stored === 'string' && stored !== '';

/** Both end up in a file path, so neither may leave its folder. */
const isId = (stored: unknown): stored is string => text(stored) && /^[\da-f-]{36}$/.test(stored);
const isFileName = (stored: unknown): stored is string => text(stored) && /^[\w-]+\.[a-z\d]+$/i.test(stored);

function parseClimb(stored: unknown): PostedClimb | null {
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
  const { id, file, clipMs, bytes, percent, mobileData } = saved;
  if (!finite(clipMs) || !finite(bytes) || !Number.isSafeInteger(bytes) || bytes <= 0) {
    return null;
  }
  const climb = parseClimb(saved.climb);
  const edit = parseVideoEdit(saved.edit, clipMs);
  const stage = parseStage(saved.stage);
  if (!climb || !edit || !stage) {
    return null;
  }
  return {
    version: 1,
    id,
    owner,
    climb,
    edit,
    clipMs,
    file,
    bytes,
    stage,
    percent: finite(percent) ? Math.min(Math.max(Math.floor(percent), 0), 99) : 0,
    // Not sure means yes: then the server is asked, which is always safe.
    asked: saved.asked !== false,
    handedOver: saved.handedOver === true,
    mobileData: mobileData === 'allowed' || mobileData === 'wait' ? mobileData : 'unasked',
  };
}

/**
 * One account's saved posts, in order. Never throws. A post this version can't read is left out, and
 * so is one of another account: a video must never go up under the wrong name.
 */
export function parseVideoPosts(saved: string | null | undefined, owner: string): VideoPost[] {
  if (!saved) {
    return [];
  }
  let stored: unknown;
  try {
    stored = JSON.parse(saved);
  } catch {
    return [];
  }
  const posts = (Array.isArray(stored) ? stored : []).flatMap((each) => parsePost(each, owner) ?? []);
  return posts.filter(({ id }, index) => posts.findIndex((other) => other.id === id) === index);
}
