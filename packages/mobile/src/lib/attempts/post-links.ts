import { keptByOwner } from '../climb-videos/kept-by-owner';
import type { KeptStorage } from '../climb-videos/kept-map';

/** The log a video went on, and how the climb was up for it. */
export type PublishedOn = { uuid: string; angle: number; isMirror: boolean };
/** Without a log the attempt stays where it was filed. */
export type PostLink = { owner: string; postId: string; log: PublishedOn | null };

const fieldsOf = (stored: unknown) =>
  typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};

function parse(stored: unknown): PostLink | undefined {
  const { owner, postId, log } = fieldsOf(stored);
  if (typeof owner !== 'string' || typeof postId !== 'string') {
    return undefined;
  }
  const { uuid, angle, isMirror } = fieldsOf(log);
  const isLog = typeof uuid === 'string' && typeof angle === 'number' && typeof isMirror === 'boolean';
  return { owner, postId, log: isLog ? { uuid, angle, isMirror } : null };
}

/**
 * Which post a saved attempt became, by the id of the attempt, until the library has it as well. The library can be
 * locked just then, and without this the attempt would be free to go to another climb or to be posted again. Kept
 * here and not with the upload, which never hears which attempt it came from.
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
    forgetAccount: links.forget,
  };
}

export const postLinks = createPostLinks();
