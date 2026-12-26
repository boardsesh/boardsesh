import { postOf } from '../climb-videos/log-videos';
import { postFates } from '../climb-videos/post-fates';
import type { Archive } from './archive';
import { notifyArchive } from './changes';
import { sameLinkedSource, type LinkedSource } from './link-version';
import { playableAttempts } from './playable-attempts';
import { postLinks, type PostLink, type PublishedOn } from './post-links';
import type { Attempt, AttemptEdit, AttemptProject, ProjectKey } from './types';
import { currentArchive } from './use-archive';

const AT_ONCE = 50;

/** A saved attempt and its posted video are one video, so they are on one log. */
function onThatLog(attempt: Pick<Attempt, 'tickUuid'>, log: PublishedOn): AttemptEdit & Partial<AttemptProject> {
  const { uuid, angle, isMirror } = log;
  // The session belongs to the log it was filed under before.
  return attempt.tickUuid === uuid ? {} : { tickUuid: uuid, sessionId: null, angle, isMirror };
}

type PublishedAttempt = Pick<Attempt, 'id' | 'tickUuid' | 'link'> & LinkedSource;

const write = (archive: Archive, attempt: PublishedAttempt, { postId, log }: PostLink) =>
  archive.change([attempt.id], async (id) => {
    if (attempt.link) {
      const [now] = await playableAttempts(archive, [id]);
      if (!now || !sameLinkedSource(attempt, now)) {
        return;
      }
    }
    await archive.edit(id, { postId, ...(log && onThatLog(attempt, log)) });
  });

/**
 * Notes that a saved attempt is on the climb now, on that log. Without a log it stays where it was filed. When the
 * library can't be written to, the attempt reads as posted all the same, and `linkPosts` tries again.
 */
export async function markPublished(
  archive: Archive,
  attempt: PublishedAttempt,
  postId: string,
  log: PublishedOn | null,
): Promise<void> {
  const link = { owner: archive.owner, postId, log };
  postLinks.keep(attempt.id, link);
  try {
    await write(archive, attempt, link);
  } catch (error) {
    notifyArchive();
    throw error;
  }
  postLinks.settle(attempt.id, link);
}

/** Writes down what `markPublished` could not. Fails when the library still can't be written to. */
export async function linkPosts(archive: Archive): Promise<void> {
  for (const [id, link] of postLinks.of(archive.owner)) {
    const row = await archive.run(() => archive.catalog.find(id));
    // The payload itself: `parseRow` already gives the attempt its post.
    const kept = row && (JSON.parse(row.payload) as Pick<Attempt, 'postId' | 'tickUuid'>);
    const isWritten = kept?.postId === link.postId && (link.log === null || kept.tickUuid === link.log.uuid);
    if (kept && !isWritten && postLinks.get(id) === link) {
      await write(archive, { id, tickUuid: kept.tickUuid }, link);
    }
    postLinks.settle(id, link);
  }
}

/** Its video went to another log, so the attempt this phone has of it goes along. Most videos have none. */
export async function movePublishedAttempt(postId: string, climb: ProjectKey, log: PublishedOn): Promise<void> {
  const archive = currentArchive();
  if (!archive) {
    return;
  }
  for (let offset = 0; archive.current(); offset += AT_ONCE) {
    const attempts = await archive.list({ ...climb, limit: AT_ONCE, offset });
    // The attempt can still go by an id that its post had before.
    const published = attempts.find((attempt) => postOf(attempt, postFates.names()) === postId);
    if (published) {
      return markPublished(archive, published, postId, log);
    }
    if (attempts.length < AT_ONCE) {
      return;
    }
  }
}
