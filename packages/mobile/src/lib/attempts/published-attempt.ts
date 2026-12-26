import type { Archive } from './archive';
import type { Attempt, AttemptEdit, AttemptProject, ProjectKey } from './types';
import { currentArchive } from './use-archive';

/** The log a video went on, and how the climb was up for it. */
export type PublishedOn = { uuid: string; angle: number; isMirror: boolean };

const AT_ONCE = 50;

/** A saved attempt and its posted video are one video, so they are on one log. */
function onThatLog(attempt: Pick<Attempt, 'tickUuid'>, log: PublishedOn): AttemptEdit & Partial<AttemptProject> {
  const { uuid, angle, isMirror } = log;
  // The session belongs to the log it was filed under before.
  return attempt.tickUuid === uuid ? {} : { tickUuid: uuid, sessionId: null, angle, isMirror };
}

/** Notes that a saved attempt is on the climb now, on that log. Without a log it stays where it was filed. */
export function markPublished(
  archive: Archive,
  attempt: Pick<Attempt, 'id' | 'tickUuid'>,
  postId: string,
  log: PublishedOn | null,
): Promise<void> {
  return archive.change([attempt.id], (id) => archive.edit(id, { postId, ...(log && onThatLog(attempt, log)) }));
}

/** Its video went to another log, so the attempt this phone has of it goes along. Most videos have none. */
export async function movePublishedAttempt(postId: string, climb: ProjectKey, log: PublishedOn): Promise<void> {
  const archive = currentArchive();
  if (!archive) {
    return;
  }
  for (let offset = 0; archive.current(); offset += AT_ONCE) {
    const attempts = await archive.list({ ...climb, limit: AT_ONCE, offset });
    const published = attempts.find((attempt) => attempt.postId === postId);
    if (published) {
      return markPublished(archive, published, postId, log);
    }
    if (attempts.length < AT_ONCE) {
      return;
    }
  }
}
