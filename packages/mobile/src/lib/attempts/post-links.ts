import { keptByOwner } from '../climb-videos/kept-by-owner';
import type { KeptStorage } from '../climb-videos/kept-map';
import type { LibraryItem, LinkedSource } from './link-version';

export type PostSource = ReturnType<LibraryItem['postFingerprint']>;

/** The log a video went on, and how the climb was up for it. */
export type PublishedOn = { uuid: string; angle: number; isMirror: boolean };
/** Without a log the attempt stays where it was filed. */
export type PostLink = {
  owner: string;
  postId: string;
  log: PublishedOn | null;
  source?: PostSource;
  /** They were asked to check that it is their send, and posted it. */
  isSendSeen?: true;
};
/** The saved attempt that a post is made of, for as long as no link is kept. The server never hears of it. */
export type PostedAttempt = { id: string } & Pick<PostLink, 'source' | 'isSendSeen'>;

export function postedAttempt({
  id,
  version,
  libraryItem,
  postId,
  checkFinishBeforePost,
}: { id: string; postId?: string | null; checkFinishBeforePost?: true } & LinkedSource): PostedAttempt {
  const source = libraryItem?.postFingerprint(id, version);
  // One that needed a check only goes up from the page that asks for it. A post that moves is no answer.
  return { id, ...(source && { source }), ...(checkFinishBeforePost && !postId && { isSendSeen: true }) };
}

/** Older receipts and recordings in the archive have no library address. */
export function matchesPost(link: Pick<PostLink, 'source'>, id: string, clip: LinkedSource) {
  const before = link.source;
  if (!before) {
    return true;
  }
  const now = clip.libraryItem?.postFingerprint(id, clip.version);
  // As in isSameVersion, the OS can omit the edit time or file size on a later read.
  const same = (a: string | null, b: string | null) => a === null || b === null || a === b;
  return before.item === now?.item && same(before.bytes, now.bytes) && same(before.editedAt, now.editedAt);
}

const fieldsOf = (stored: unknown) =>
  typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};

export function parsePostSource(stored: unknown): PostSource | undefined {
  const { item, bytes, editedAt } = fieldsOf(stored);
  const digest = (field: unknown): field is string => typeof field === 'string' && /^[0-9a-f]{64}$/.test(field);
  const digestOrNull = (field: unknown): field is string | null => field === null || digest(field);
  return digest(item) && digestOrNull(bytes) && digestOrNull(editedAt) ? { item, bytes, editedAt } : undefined;
}

/** Whatever can't be read of it is no reason to forget that this attempt went up. */
export function parsePostedAttempt(stored: unknown): PostedAttempt | undefined {
  const { id, source, isSendSeen } = fieldsOf(stored);
  const known = parsePostSource(source);
  return typeof id === 'string' && id
    ? { id, ...(known && { source: known }), ...(isSendSeen === true && { isSendSeen }) }
    : undefined;
}

function parse(stored: unknown): PostLink | undefined {
  const { owner, postId, log, source, isSendSeen } = fieldsOf(stored);
  if (typeof owner !== 'string' || typeof postId !== 'string') {
    return undefined;
  }
  const { uuid, angle, isMirror } = fieldsOf(log);
  const isLog = typeof uuid === 'string' && typeof angle === 'number' && typeof isMirror === 'boolean';
  const link: PostLink = {
    owner,
    postId,
    log: isLog ? { uuid, angle, isMirror } : null,
    ...(isSendSeen === true && { isSendSeen }),
  };
  if (source === undefined) {
    return link;
  }
  const parsed = parsePostSource(source);
  return parsed && { ...link, source: parsed };
}

/**
 * Which post a saved attempt became, by the id of the attempt, until the library has it as well. The library can be
 * locked just then, and without this the attempt would be free to go to another climb or to be posted again. Kept
 * here and not with the upload: that one only knows which attempt it came from until there is a link (`rememberPosts`).
 */
export function createPostLinks(storage?: () => KeptStorage) {
  const links = keptByOwner<PostLink>({ key: 'links', parse, atMost: 500, storage });
  return {
    get: (attemptId: string): PostLink | undefined => links.all().get(attemptId),
    ids: () => [...links.all().keys()],
    of: links.of,
    keep: (attemptId: string, link: PostLink) => void links.keep(link.owner, new Map([[attemptId, link]])),
    /** The library has this one, or the attempt is no post any more. A newer link stays. */
    settle(attemptId: string, link = links.all().get(attemptId)) {
      if (link && links.all().get(attemptId) === link) {
        links.drop([attemptId]);
      }
    },
    forgetAccount: (owner: string) => links.forget(owner),
  };
}

export const postLinks = createPostLinks();
