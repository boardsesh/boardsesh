import { defaultEdit, LONGEST_MS, type ClipCrop } from '@boardsesh/video-edit';
import { markPublished } from '../../lib/attempts/published-attempt';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import type { LinkedSend } from '../../lib/video-post/open-linked-send';
import type { VideoDraft } from './open-post-video';
import { targetWithoutClimb } from './video-post-target';

/** One that stays in the climber's own photos. */
export const linkedDraft = (archive: Archive, { attempt, uri, bytes, isSame, release }: LinkedSend) => {
  // The attempt itself doesn't know how large its video is.
  const draft = sendDraft(archive, { ...attempt, bytes }, uri);
  draft.archive.linked = { isSame, release };
  return draft;
};

/** The lender keeps the original. Only the approved edit can leave the library. */
export function sendDraft(
  archive: Archive,
  attempt: Attempt,
  uri: string,
): VideoDraft & { archive: NonNullable<VideoDraft['archive']> } {
  const { boardName, climbUuid, climbName, angle, isMirror, layoutId, durationMs, width, height, bytes } = attempt;
  const { tickUuid, recordedAt, crop } = attempt;
  const trim = { startMs: Math.max(attempt.startMs, attempt.endMs - LONGEST_MS), endMs: attempt.endMs };
  const target = targetWithoutClimb({ boardName, uuid: climbUuid, name: climbName, angle, isMirror }, null);
  const saveCrop = async (kept: ClipCrop | null) => {
    // Picked on this video. After an edit in their photos it says nothing.
    if (!lent.linked || (await lent.linked.isSame())) {
      await archive.update(attempt.id, { crop: kept ?? undefined });
    }
  };
  const lent: NonNullable<VideoDraft['archive']> = {
    owner: archive.owner,
    savedTrim: { startMs: attempt.startMs, endMs: attempt.endMs },
    edit: { ...defaultEdit(durationMs), trim, ...(crop && { layout: { ...crop, fit: 'fill' } }) },
    current: () => archive.current(),
    hold: () => archive.films.hold(),
    saveCrop: (kept) => void saveCrop(kept).catch(() => {}),
    ...(attempt.isKept && {
      linked: { isSame: () => archive.links.isSame(attempt), release: () => {} },
    }),
    onQueued: (postId, log) => void markPublished(archive, attempt, postId, log).catch(() => {}),
  };
  return {
    target: {
      ...target,
      layoutId: layoutId ?? undefined,
      isFromLog: true,
      ...(tickUuid !== null && { logUuids: [tickUuid] }),
    },
    video: { uri, seconds: durationMs / 1000, width, height, bytes },
    bytes,
    filmedMs: recordedAt,
    archive: lent,
  };
}
