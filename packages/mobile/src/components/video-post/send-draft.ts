import { defaultEdit, LONGEST_MS, type ClipCrop, type VideoEdit } from '@boardsesh/video-edit';
import { markPublished } from '../../lib/attempts/published-attempt';
import { filmedMsOf, type Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { LinkedSend } from '../../lib/video-post/open-linked-send';
import type { VideoDraft } from './open-post-video';
import { targetWithoutClimb, type VideoPostTarget } from './video-post-target';

/** One that stays in the climber's own photos. */
export const linkedDraft = (archive: Archive, { attempt, uri, bytes, isSame, release }: LinkedSend) => {
  // The attempt itself doesn't know how large its video is.
  const draft = sendDraft(archive, { ...attempt, bytes }, uri);
  draft.archive.linked = { isSame, release };
  return draft;
};

/** The climb it is on, and its log when it has one. */
export function sendTarget(attempt: Attempt): VideoPostTarget {
  const { boardName, climbUuid, climbName, angle, isMirror, layoutId, tickUuid } = attempt;
  return {
    ...targetWithoutClimb({ boardName, uuid: climbUuid, name: climbName, angle, isMirror }, null),
    layoutId: layoutId ?? undefined,
    isFromLog: true,
    ...(tickUuid !== null && { logUuids: [tickUuid] }),
  };
}

/** How it opens: their own trim and crop, without sound, and no more than the last minute of it. */
export function sendEdit({ durationMs, startMs, endMs, crop }: Attempt): VideoEdit {
  const trim = { startMs: Math.max(startMs, endMs - LONGEST_MS), endMs };
  return { ...defaultEdit(durationMs), trim, ...(crop && { layout: { ...crop, fit: 'fill' } }) };
}

/** The lender keeps the original. Only the approved edit can leave the library. */
export function sendDraft(
  archive: Archive,
  attempt: Attempt,
  uri: string,
): VideoDraft & { archive: NonNullable<VideoDraft['archive']> } {
  const { durationMs, width, height, bytes, undated } = attempt;
  const saveCrop = async (kept: ClipCrop | null) => {
    // Picked on this video. After an edit in their photos it says nothing.
    if (!lent.linked || (await lent.linked.isSame())) {
      await archive.update(attempt.id, { crop: kept ?? undefined });
    }
  };
  const lent: NonNullable<VideoDraft['archive']> = {
    owner: archive.owner,
    attempt,
    savedTrim: { startMs: attempt.startMs, endMs: attempt.endMs },
    edit: sendEdit(attempt),
    current: () => archive.current(),
    hold: () => archive.films.hold(),
    isSaved: async () => (await archive.run(() => archive.catalog.byIds([attempt.id]))).length > 0,
    saveCrop: (kept) => void saveCrop(kept).catch(() => {}),
    ...(!attempt.link && { isHere: () => archive.uri(attempt.id) === uri }),
    ...(attempt.isKept && {
      linked: { isSame: () => archive.links.isSame(attempt), release: () => {} },
    }),
    onQueued: (postId, log) => void markPublished(archive, attempt, postId, log).catch(() => {}),
  };
  return {
    target: sendTarget(attempt),
    video: { uri, seconds: durationMs / 1000, width, height, bytes },
    bytes,
    filmedMs: filmedMsOf(attempt),
    ...(undated && { undated }),
    archive: lent,
  };
}
