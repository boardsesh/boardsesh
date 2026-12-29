import { postOf } from '../climb-videos/log-videos';
import { postFates } from '../climb-videos/post-fates';
import type { Archive } from './archive';
import { notifyArchive } from './changes';
import type { LinkedSource } from './link-version';
import { isUnseenSend } from './filed-by';
import { playableAttempts } from './playable-attempts';
import { matchesPost, postLinks, type PostLink, type PublishedOn } from './post-links';
import type { Attempt, AttemptEdit, AttemptProject, ProjectKey } from './types';
import { currentArchive } from './use-archive';

const AT_ONCE = 50;

/** A saved attempt and its posted video are one video, so they are on one log. */
function onThatLog(attempt: Pick<Attempt, 'tickUuid'>, log: PublishedOn): AttemptEdit & Partial<AttemptProject> {
  const { uuid, angle, isMirror } = log;
  // The session belongs to the log it was filed under before.
  return attempt.tickUuid === uuid ? {} : { tickUuid: uuid, sessionId: null, angle, isMirror };
}

type PublishedAttempt = Pick<Attempt, 'id' | 'tickUuid' | 'link'> &
  Partial<Pick<Attempt, 'postId' | 'checkFinishBeforePost'>> &
  LinkedSource;

const write = (archive: Archive, attempt: PublishedAttempt, link: PostLink) =>
  archive.change([attempt.id], async (id) => {
    const row = await archive.catalog.find(id);
    if (!row) {
      // It left the library meanwhile. There is nothing to note, and trying again brings it no closer.
      return;
    }
    if (link.source) {
      const [now] = await playableAttempts(archive, [id]);
      if (!now || !matchesPost(link, id, now)) {
        return;
      }
    }
    if (postLinks.get(id) === link) {
      const { postId, log, isSendSeen } = link;
      const isAnswer = isSendSeen && isUnseenSend(JSON.parse(row.payload) as Pick<Attempt, 'outcome' | 'filedBy'>);
      await archive.edit(id, {
        postId,
        ...(log && onThatLog(attempt, log)),
        ...(isAnswer && { outcome: 'send' }),
      });
    }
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
  if (attempt.link && !attempt.libraryItem) {
    return;
  }
  const source = attempt.libraryItem?.postFingerprint(attempt.id, attempt.version);
  // One that needed a check only goes up from the page that asks for it. A post that moves is no answer.
  const isSendSeen = attempt.checkFinishBeforePost && !attempt.postId;
  const link: PostLink = { owner: archive.owner, postId, log, source, ...(isSendSeen && { isSendSeen }) };
  postLinks.keep(attempt.id, link);
  try {
    await write(archive, attempt, link);
  } catch (error) {
    notifyArchive();
    throw error;
  }
  postLinks.settle(attempt.id, link);
}

/** Retry each post. A phone that cannot verify one video should not hold up the others. */
export async function linkPosts(archive: Archive): Promise<boolean> {
  let complete = true;
  for (const [id, link] of postLinks.of(archive.owner)) {
    const row = await archive.run(() => archive.catalog.find(id));
    // The payload itself: `parseRow` already gives the attempt its post.
    const kept = row && (JSON.parse(row.payload) as Pick<Attempt, 'postId' | 'tickUuid'>);
    const isWritten = kept?.postId === link.postId && (link.log === null || kept.tickUuid === link.log.uuid);
    if (kept && !isWritten && postLinks.get(id) === link) {
      if (link.source) {
        // The app can start recovering posts before its first Photos refresh. Never
        // wait on the phone inside the write transaction. write checks the row again.
        const current = await archive.links.certain(id).catch(() => null);
        if (current === null || (current?.link === 'access' && !current.isKept)) {
          complete = false;
          continue;
        }
        if (!current || !matchesPost(link, id, current)) {
          postLinks.settle(id, link);
          continue;
        }
      }
      await write(archive, { id, tickUuid: kept.tickUuid }, link);
    }
    postLinks.settle(id, link);
  }
  return complete;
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
