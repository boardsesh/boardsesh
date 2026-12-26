import { cleanEdit, parseVideoEdit, type VideoEdit } from '@boardsesh/video-edit';
import type { ApprovedLog, LogOfPost } from '../../components/video-post/use-log-to-post';
import { markPublished } from '../attempts/published-attempt';
import type { Attempt } from '../attempts/types';
import type { Archive } from '../attempts/use-archive';
import { LogNotSaved } from './log-not-saved';
import { isBeingSaved } from './log-to-post';
import { makeSmallerCopyHere } from './phone-copy';
import { postedSends, sendSlot } from './posted-sends';
import { videoPostActions } from './use-video-posts';
import { postViews } from './video-posts';
import { shapeProblem } from './video-shape';

/** Each video has a log of its own. That also says who can watch it, so it is approved together with the edit. */
export type ApprovedSend = { attempt: Attempt; edit: VideoEdit; log: ApprovedLog };
export type QueuedSend = ApprovedSend & { on: LogOfPost; postId: string; queueUri?: string };

export const eligibleSend = (attempt: Attempt) =>
  attempt.outcome === 'send' && attempt.local && !attempt.postId && !shapeProblem(attempt);

/** Another climb, edit or file is another video. */
export function sameVideo(before: Attempt, after: Attempt) {
  return (
    before.id === after.id &&
    before.boardName === after.boardName &&
    before.climbUuid === after.climbUuid &&
    before.climbName === after.climbName &&
    before.layoutId === after.layoutId &&
    before.recordedAt === after.recordedAt &&
    before.bytes === after.bytes &&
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

type Batch = {
  archive: Archive;
  selected: readonly ApprovedSend[];
  generation: number;
  signal: AbortSignal;
  /** The log is still there, and still for the people it was approved for. */
  isLogGood: (item: ApprovedSend) => boolean;
  onQueued: (item: QueuedSend) => void;
  /** The log was new and is in the logbook now, whatever becomes of the video. */
  onLogSaved: (id: string, on: LogOfPost) => void;
  /** With words when it is about the log. */
  onSkipped: (id: string, words: string | null) => void;
};

/** Run only after confirmation. Stop prevents new enqueues. Existing copies belong to the normal queue. */
export async function queueSends({ archive, selected, generation, signal, ...tell }: Batch) {
  const { isLogGood, onQueued, onLogSaved } = tell;
  const onSkipped = (id: string, words: string | null = null) => tell.onSkipped(id, words);
  const current = () => !signal.aborted && archive.current();
  const projects = selected.map(({ attempt }) => attempt);
  if (
    new Set(projects.map(sendSlot)).size !== projects.length ||
    new Set(projects.map((a) => a.id)).size !== projects.length
  ) {
    throw new Error('Duplicate selection');
  }
  const occupied = await postedSends(archive.owner, projects, current);
  async function source(item: ApprovedSend) {
    const { attempt } = item;
    if (!current() || occupied.has(sendSlot(attempt)) || !eligibleSend(attempt)) {
      return null;
    }
    const [row] = await archive.run(() => archive.catalog.byIds([attempt.id]));
    if (!row || !current() || !eligibleSend(row) || !isStillApproved(item, row)) {
      return null;
    }
    if (postViews.onClimb(row.boardName, row.climbUuid).some(({ status }) => status.kind !== 'failed')) {
      return null;
    }
    return archive.uri(row.id);
  }
  for (const item of selected) {
    if (!current()) {
      return;
    }
    const { attempt, edit, log } = item;
    const { id, durationMs, bytes } = attempt;
    try {
      const uri = await source(item);
      if (!current()) {
        return;
      }
      if (!uri || !parseVideoEdit(edit, durationMs) || !isLogGood(item)) {
        onSkipped(id);
        continue;
      }
      const copy = await makeSmallerCopyHere(
        { uri, bytes, edit: cleanEdit(edit), clipMs: durationMs, requireCut: true },
        generation,
        { signal, onProgress: () => {} },
      );
      if (!copy) {
        if (current()) {
          onSkipped(id);
        }
        continue;
      }
      try {
        if (!copy.isCut || copy.uri === uri || (await source(item)) !== uri || !isLogGood(item) || !current()) {
          if (current()) {
            onSkipped(id);
          }
          continue;
        }
        const on = await log.settle();
        if (log.uuid === null && archive.current()) {
          onLogSaved(id, on);
        }
        // Saving a log can take as long as the signal does.
        if (!current()) {
          return;
        }
        // The server would pick a log by itself, and nobody approved that one.
        if (on.uuid === null || isBeingSaved(on.uuid)) {
          onSkipped(id);
          continue;
        }
        const postId = await videoPostActions.post({
          uri: copy.uri,
          climb: on.target.climb,
          boardUuid: null,
          logUuid: on.uuid,
          isBoundToLog: log.audience !== 'public',
          edit: copy.edit,
          clipMs: copy.clipMs,
          isCut: true,
          expectedOwner: archive.owner,
        });
        // A confirmed post can finish copying as the review closes. Preserve the receipt.
        if (archive.current()) {
          onQueued({ ...item, on, postId, queueUri: postViews.byId(postId)?.uri });
          const { angle, isMirror } = on.target.climb;
          await markPublished(archive, attempt, postId, { uuid: on.uuid, angle, isMirror }).catch(() => {});
        }
      } finally {
        if (copy.uri !== uri) {
          copy.release();
        }
      }
    } catch (error) {
      if (current()) {
        onSkipped(id, error instanceof LogNotSaved ? error.words : null);
      }
    }
  }
}
