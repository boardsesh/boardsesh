import { cleanEdit, parseVideoEdit, type VideoEdit } from '@boardsesh/video-edit';
import { isSameVideo } from '../attempts/link-version';
import type { Attempt } from '../attempts/types';
import type { Archive } from '../attempts/use-archive';
import { openLinkedSend } from './open-linked-send';
import { makeSmallerCopyHere } from './phone-copy';
import { postedSends, sendSlot } from './posted-sends';
import { videoPostActions } from './use-video-posts';
import { postViews } from './video-posts';
import { shapeProblem } from './video-shape';

export type ApprovedSend = { attempt: Attempt; edit: VideoEdit };
export type QueuedSend = ApprovedSend & { postId: string; queueUri?: string };

export const eligibleSend = (attempt: Attempt) =>
  attempt.outcome === 'send' && attempt.local && !attempt.postId && !shapeProblem(attempt);

/** A linked video has no size of its own here. Its version says when it became another one. */
const isSameFile = (before: Attempt, after: Attempt) =>
  before.link ? isSameVideo(before.version, after.version) : before.bytes === after.bytes;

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
    isSameFile(before, after) &&
    before.durationMs === after.durationMs &&
    before.startMs === after.startMs &&
    before.endMs === after.endMs &&
    before.coverMs === after.coverMs &&
    before.width === after.width &&
    before.height === after.height
  );
}

/** The post is a file of its own, so it stays theirs to open after they edit the video in their photos. */
export const isPostOf = (posted: Attempt, clip: Attempt) =>
  sameSend(posted, clip) || (!!posted.link && !isSameFile(posted, clip) && sendSlot(posted) === sendSlot(clip));

type Batch = {
  archive: Archive;
  selected: readonly ApprovedSend[];
  generation: number;
  signal: AbortSignal;
  onQueued: (item: QueuedSend) => void;
  /** `changed`: they edited the video in their photos after they approved it. */
  onSkipped: (id: string, reason?: 'changed') => void;
};

/** Our own file, or the climber's own video for as long as it takes to cut it. */
async function openSource(archive: Archive, attempt: Attempt, signal: AbortSignal) {
  const file = archive.uri(attempt.id);
  if (file || !attempt.link) {
    return { uri: file, bytes: attempt.bytes, release: () => {} };
  }
  const { opened, release } = openLinkedSend(archive, attempt, () => {});
  signal.addEventListener('abort', release);
  try {
    const { uri, bytes } = await opened;
    return { uri, bytes, release };
  } finally {
    signal.removeEventListener('abort', release);
  }
}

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
  /** `false` when it needs another look, and `changed` when that is because of an edit in their photos. */
  async function isApproved(attempt: Attempt, isCut = false): Promise<boolean | 'changed'> {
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
    if (!eligibleSend(isCut && row.link ? { ...row, local: true } : row) || !sameSend(attempt, row)) {
      return false;
    }
    return !postViews.onClimb(row.boardName, row.climbUuid).some(({ status }) => status.kind !== 'failed');
  }
  const skip = (id: string, answer?: boolean | 'changed') => {
    if (!current()) {
      return;
    }
    if (answer === 'changed') {
      onSkipped(id, answer);
    } else {
      onSkipped(id);
    }
  };
  for (const item of selected) {
    if (!current()) {
      return;
    }
    const { attempt, edit } = item;
    const { id, boardName, climbUuid, climbName, angle, isMirror, durationMs } = attempt;
    let source: Awaited<ReturnType<typeof openSource>> | null = null;
    try {
      const before = await isApproved(attempt);
      if (before !== true || !parseVideoEdit(edit, durationMs)) {
        skip(id, before);
        continue;
      }
      source = await openSource(archive, attempt, signal);
      const { uri, bytes } = source;
      if (!uri || !current()) {
        skip(id);
        continue;
      }
      const copy = await makeSmallerCopyHere(
        { uri, bytes, edit: cleanEdit(edit), clipMs: durationMs, requireCut: true },
        generation,
        { signal, onProgress: () => {} },
      );
      if (!copy) {
        skip(id);
        continue;
      }
      try {
        const after = await isApproved(attempt, true);
        const isOurFile = !attempt.link || attempt.isKept;
        if (after !== true || !copy.isCut || copy.uri === uri || (isOurFile && archive.uri(id) !== uri) || !current()) {
          skip(id, after);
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
      const isEdited = attempt.link && current() && (await isApproved(attempt).catch(() => false));
      skip(id, isEdited);
    } finally {
      source?.release();
    }
  }
}
