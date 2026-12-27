import { cleanEdit, parseVideoEdit, postFrame, type VideoEdit } from '@boardsesh/video-edit';
import type { ApprovedPlace } from '../../components/video-post/use-place-to-post';
import type { LogOfPost } from '../../components/video-post/use-log-to-post';
import { sameLinkedSource, VideoChanged } from '../attempts/link-version';
import { markPublished } from '../attempts/published-attempt';
import type { MayFetch } from '../attempts/open-latest';
import type { Attempt } from '../attempts/types';
import type { Archive } from '../attempts/use-archive';
import { realClimbName } from '../climb-name';
import { LogNotSaved } from './log-not-saved';
import { isBeingSaved } from './log-to-post';
import { openLinkedSend } from './open-linked-send';
import { makeSmallerCopyHere } from './phone-copy';
import { postedSends, sendSlot } from './posted-sends';
import { NoSmallerCopy } from './smaller-copy';
import { videoPostActions } from './use-video-posts';
import { postViews } from './video-posts';
import type { ClimbVideoBoard } from './climb-video-requests';
import { eligibleSend } from './eligible-send';

/**
 * Each video has a log and a board of its own. The log also says who can watch it, so both are approved together
 * with the edit.
 */
export type ApprovedSend = ApprovedPlace & { attempt: Attempt; edit: VideoEdit };
/** The same, for whoever only posts it: also one from before the app was closed. */
export type SendToPost = Omit<ApprovedSend, 'board'> & { board: Pick<ClimbVideoBoard, 'uuid'> | null };
export type QueuedSend = SendToPost & { on: LogOfPost; postId: string };

export { eligibleSend };

/** A repaired link can point at a different video with the same version metadata. */
export const isSameFile = (before: Attempt, after: Attempt) =>
  before.link ? sameLinkedSource(before, after) : !after.link && before.bytes === after.bytes;

/** Another climb, trim or file is another video. What they approved has its crop with it. */
export function sameVideo(before: Attempt, after: Attempt) {
  return (
    before.id === after.id &&
    before.boardName === after.boardName &&
    before.climbUuid === after.climbUuid &&
    // A name that was missing can be found while they look at it.
    (!realClimbName(before.climbName) || before.climbName === after.climbName) &&
    before.layoutId === after.layoutId &&
    before.recordedAt === after.recordedAt &&
    isSameFile(before, after) &&
    before.durationMs === after.durationMs &&
    before.startMs === after.startMs &&
    before.endMs === after.endMs &&
    before.coverMs === after.coverMs &&
    before.width === after.width &&
    before.height === after.height
  );
}

/** Filed under another log since than the one they approved, other people could watch. That needs fresh consent. */
export function isStillApproved({ attempt, log }: Pick<ApprovedSend, 'attempt' | 'log'>, now: Attempt) {
  const isOnItsLog = attempt.tickUuid === now.tickUuid || (now.tickUuid !== null && now.tickUuid === log.uuid);
  return isOnItsLog && attempt.angle === now.angle && attempt.isMirror === now.isMirror && sameVideo(attempt, now);
}

/** `changed`: they edited the video in their photos after they approved it. Words are about its log. */
export type SkipReason = 'changed' | 'not-cropped' | 'phone-full' | 'other' | { words: string };

type Batch = {
  archive: Archive;
  /** `postId`: what it goes by already, for one that is shown as on its way. */
  selected: readonly (SendToPost & { postId?: string })[];
  generation: number;
  signal: AbortSignal;
  /** The phone can have moved a video to iCloud since they looked at it. */
  mayFetch: MayFetch;
  /** Which climbs have a video of theirs already, for whoever asked the server for more than these. */
  occupied?: () => ReturnType<typeof postedSends>;
  /** The connection now, asked before each cut: it decides how large that one may be. */
  isMetered: () => Promise<boolean>;
  /**
   * The log is still there, and still for the people it was approved for. Asked of the server once the video is cut,
   * because that can take minutes.
   */
  isLogStillGood: (item: SendToPost) => Promise<boolean>;
  onQueued: (item: QueuedSend) => void;
  /** The log was new and is in the logbook now, whatever becomes of the video. */
  onLogSaved: (id: string, on: LogOfPost) => void;
  onSkipped: (id: string, reason: SkipReason) => void;
};

/** Our own file, or the climber's own video for as long as it takes to cut it. */
async function openSource(archive: Archive, attempt: Attempt, signal: AbortSignal, mayFetch: MayFetch) {
  const file = archive.uri(attempt.id);
  if (file || !attempt.link) {
    return { uri: file, bytes: attempt.bytes, release: () => {} };
  }
  const { opened, release } = openLinkedSend(archive, attempt, () => {}, mayFetch);
  signal.addEventListener('abort', release);
  try {
    const { uri, bytes, attempt: playing } = await opened;
    if (!isSameFile(attempt, playing)) {
      release();
      throw new VideoChanged();
    }
    return { uri, bytes, release };
  } finally {
    signal.removeEventListener('abort', release);
  }
}

/** Why there is no cut, where the climber can do something about it. */
function reasonOf(error: unknown): SkipReason {
  if (error instanceof NoSmallerCopy && (error.reason === 'not-cropped' || error.reason === 'phone-full')) {
    return error.reason;
  }
  return 'other';
}

/** Run only after confirmation. The copies it makes belong to the normal queue. */
export async function queueSends(batch: Batch) {
  // What was filmed here is cut from its file, and stays one for as long as that takes.
  const letGo = batch.archive.films.hold();
  try {
    await queueEach(batch);
  } finally {
    letGo();
  }
}

async function queueEach({ archive, selected, generation, signal, mayFetch, isMetered, ...tell }: Batch) {
  const { isLogStillGood, onQueued, onLogSaved, onSkipped } = tell;
  let answer: Promise<boolean> | undefined;
  // One question about mobile data for all of them.
  const askOnce = () => (answer ??= mayFetch());
  const current = () => !signal.aborted && archive.current();
  const projects = selected.map(({ attempt }) => attempt);
  if (
    new Set(projects.map(sendSlot)).size !== projects.length ||
    new Set(projects.map((a) => a.id)).size !== projects.length
  ) {
    throw new Error('Duplicate selection');
  }
  const occupied = await (tell.occupied?.() ?? postedSends(archive.owner, projects, current));
  /** `false` when it needs another look, and `changed` when that is because of an edit in their photos. */
  async function isApproved(item: SendToPost, isCut = false): Promise<boolean | 'changed'> {
    const { attempt } = item;
    if (!current() || occupied.has(sendSlot(attempt)) || !eligibleSend(attempt)) {
      return false;
    }
    const row = attempt.link
      ? await archive.links.certain(attempt.id)
      : (await archive.run(() => archive.catalog.byIds([attempt.id])))[0];
    if (!row || !current()) {
      return false;
    }
    if (attempt.link && !isSameFile(attempt, row)) {
      return 'changed';
    }
    // The cut is all that a post needs. What happens to the video in their photos after it changes nothing.
    if (!eligibleSend(isCut && row.link ? { ...row, local: true } : row) || !isStillApproved(item, row)) {
      return false;
    }
    return !postViews.onClimb(row.boardName, row.climbUuid).some(
      // This is one of those that are made ready. They have their turn one after the other.
      ({ status }) => status.kind !== 'failed' && status.kind !== 'preparing',
    );
  }
  const skip = (id: string, why?: boolean | SkipReason) => {
    if (current()) {
      onSkipped(id, why === undefined || typeof why === 'boolean' ? 'other' : why);
    }
  };
  for (const item of selected) {
    if (!current()) {
      return;
    }
    const { attempt, edit, log } = item;
    const { id, durationMs } = attempt;
    const boardUuid = item.board?.uuid ?? null;
    let source: Awaited<ReturnType<typeof openSource>> | null = null;
    try {
      const before = await isApproved(item);
      if (before !== true || !parseVideoEdit(edit, durationMs)) {
        skip(id, before);
        continue;
      }
      source = await openSource(archive, attempt, signal, askOnce);
      const { uri, bytes } = source;
      if (!uri || !current()) {
        skip(id);
        continue;
      }
      const copy = await makeSmallerCopyHere(
        {
          uri,
          bytes,
          edit: cleanEdit(edit),
          clipMs: durationMs,
          requireCut: true,
          frame: postFrame(edit, attempt),
          isMetered: await isMetered(),
        },
        generation,
        { signal, onProgress: () => {} },
      );
      if (!copy) {
        skip(id);
        continue;
      }
      try {
        const isStillGood = await isLogStillGood(item);
        // Finding a video in their photos can take a moment too, so what is known by then counts as well.
        const after = await isApproved(item, true);
        const isOurFile = !attempt.link || attempt.isKept;
        const sameSource = () => !isOurFile || archive.uri(id) === uri;
        const isCutWell = copy.isCut && copy.uri !== uri && sameSource();
        if (after !== true || !isCutWell || !isStillGood || !current()) {
          skip(id, after);
          continue;
        }
        const on = await log.settle(boardUuid);
        if (log.uuid === null && archive.current()) {
          onLogSaved(id, on);
        }
        // Saving a log can take as long as the signal does.
        if (!current()) {
          return;
        }
        // The server would pick a log by itself, and nobody approved that one.
        if (on.uuid === null || isBeingSaved(on.uuid)) {
          skip(id);
          continue;
        }
        if (log.uuid === null) {
          // Saving a new log can take a network round trip. The video may
          // now belong to that log, but a different edit needs another look.
          const saved = { ...item, log: { ...log, uuid: on.uuid } };
          const approved = await isApproved(saved, true);
          // For the settings that it was meant for. They can have changed while it was saved.
          if (approved !== true || !(await isLogStillGood(item)) || !current() || !sameSource()) {
            skip(id, approved);
            continue;
          }
        }
        const postId = await videoPostActions.post({
          ...(item.postId !== undefined && { id: item.postId }),
          uri: copy.uri,
          climb: on.target.climb,
          boardUuid,
          logUuid: on.uuid,
          isBoundToLog: log.audience !== 'public',
          edit: copy.edit,
          clipMs: copy.clipMs,
          isCut: true,
          expectedOwner: archive.owner,
        });
        // Taken back while the queue copied it, it is not posted.
        if (current()) {
          onQueued({ ...item, on, postId });
          const { angle, isMirror } = on.target.climb;
          await markPublished(archive, attempt, postId, { uuid: on.uuid, angle, isMirror }).catch(() => {});
        }
      } finally {
        if (copy.uri !== uri) {
          copy.release();
        }
      }
    } catch (error) {
      if (error instanceof VideoChanged) {
        skip(id, 'changed');
        continue;
      }
      if (error instanceof LogNotSaved) {
        skip(id, { words: error.words });
        continue;
      }
      const isEdited = attempt.link && current() && (await isApproved(item).catch(() => false)) === 'changed';
      skip(id, isEdited ? 'changed' : reasonOf(error));
    } finally {
      source?.release();
    }
  }
}
