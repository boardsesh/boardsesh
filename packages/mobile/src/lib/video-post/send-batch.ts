import { cleanEdit, parseVideoEdit, type VideoEdit } from '@boardsesh/video-edit';
import type { Attempt } from '../attempts/types';
import type { Archive } from '../attempts/use-archive';
import { makeSmallerCopyHere } from './phone-copy';
import { postedSends, sendSlot } from './posted-sends';
import { videoPostActions } from './use-video-posts';
import { postViews } from './video-posts';
import { shapeProblem } from './video-shape';

export type ApprovedSend = { attempt: Attempt; edit: VideoEdit };
export type QueuedSend = ApprovedSend & { postId: string; queueUri?: string };

export const eligibleSend = (attempt: Attempt) =>
  attempt.outcome === 'send' && attempt.local && !attempt.postId && !shapeProblem(attempt);

/** A new attachment to a tick is harmless. A different climb, edit or file needs fresh consent. */
export function sameSend(before: Attempt, after: Attempt) {
  return (
    before.id === after.id &&
    before.boardName === after.boardName &&
    before.climbUuid === after.climbUuid &&
    before.climbName === after.climbName &&
    before.layoutId === after.layoutId &&
    before.angle === after.angle &&
    before.isMirror === after.isMirror &&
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

type Batch = {
  archive: Archive;
  selected: readonly ApprovedSend[];
  generation: number;
  signal: AbortSignal;
  onQueued: (item: QueuedSend) => void;
  onSkipped: (id: string) => void;
};

/** Run only after confirmation. Stop prevents new enqueues. Existing copies belong to the normal queue. */
export async function queueSends({ archive, selected, generation, signal, onQueued, onSkipped }: Batch) {
  const current = () => !signal.aborted && archive.current();
  const projects = selected.map(({ attempt }) => attempt);
  if (
    new Set(projects.map(sendSlot)).size !== projects.length ||
    new Set(projects.map((a) => a.id)).size !== projects.length
  ) {
    throw new Error('Duplicate selection');
  }
  const occupied = await postedSends(archive.owner, projects, current);
  async function source(attempt: Attempt) {
    if (!current() || occupied.has(sendSlot(attempt)) || !eligibleSend(attempt)) {
      return null;
    }
    const [row] = await archive.run(() => archive.catalog.byIds([attempt.id]));
    if (!row || !current() || !eligibleSend(row) || !sameSend(attempt, row)) {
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
    const { attempt, edit } = item;
    const { id, boardName, climbUuid, climbName, angle, isMirror, durationMs, bytes } = attempt;
    try {
      const uri = await source(attempt);
      if (!current()) {
        return;
      }
      if (!uri || !parseVideoEdit(edit, durationMs)) {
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
        if (!copy.isCut || copy.uri === uri || (await source(attempt)) !== uri || !current()) {
          if (current()) {
            onSkipped(id);
          }
          continue;
        }
        const postId = await videoPostActions.post({
          uri: copy.uri,
          climb: { boardName, uuid: climbUuid, name: climbName, angle, isMirror },
          boardUuid: null,
          edit: copy.edit,
          clipMs: copy.clipMs,
          isCut: true,
          expectedOwner: archive.owner,
        });
        // A confirmed post can finish copying as the review closes. Preserve the receipt.
        if (archive.current()) {
          onQueued({ ...item, postId, queueUri: postViews.byId(postId)?.uri });
          await archive.update(id, { postId }).catch(() => {});
        }
      } finally {
        if (copy.uri !== uri) {
          copy.release();
        }
      }
    } catch {
      if (current()) {
        onSkipped(id);
      }
    }
  }
}
