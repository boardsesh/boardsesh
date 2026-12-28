import { LONGEST_MS, type VideoLayout } from '@boardsesh/video-edit';
import { cropPatch, trimPatch } from '../../lib/attempts/clip-edit';
import type { Attempt, AttemptEdit } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { sameVideo } from '../../lib/video-post/same-video';
import type { InstagramSource } from '../video-editor/instagram-source';
import type { OpenedSend } from './use-opened-send';

/** The private preview also depends on the saved framing, result and log. Posting elsewhere is harmless. */
function samePreview(before: Attempt, now: Attempt) {
  return (
    sameVideo(before, now) &&
    before.angle === now.angle &&
    before.isMirror === now.isMirror &&
    before.tickUuid === now.tickUuid &&
    before.outcome === now.outcome &&
    before.checkFinishBeforePost === now.checkFinishBeforePost &&
    before.crop?.focusX === now.crop?.focusX &&
    before.crop?.focusY === now.crop?.focusY &&
    (before.crop?.zoom ?? 1) === (now.crop?.zoom ?? 1)
  );
}

/** Bars are only for Instagram. */
const cropped = (layout: VideoLayout | null) => (layout?.fit === 'fit' ? {} : cropPatch(layout));

/** One preview, including any repeat trips to Instagram with the same edit. */
export function archiveReel(archive: Archive, { attempt, draft }: OpenedSend) {
  const { id } = attempt;
  const isCutToFit = attempt.endMs - attempt.startMs > LONGEST_MS;
  let savedPreview: Attempt | undefined;
  let saving: Promise<void> | undefined;
  const matches = (now: Attempt | undefined) =>
    !!now &&
    archive.current() &&
    samePreview(savedPreview ?? attempt, now) &&
    (now.link && !now.isKept ? now.link === 'here' : archive.uri(id) === draft.video.uri);

  const isSame = async () => {
    // Open again can race the trim saved on the first trip.
    await saving;
    if (!archive.current()) {
      return false;
    }
    return matches(attempt.link ? await archive.links.certain(id) : await archive.links.known(id));
  };

  const keep = async (patch: AttemptEdit) => {
    const { linked } = draft.archive;
    if (!archive.current() || (linked && !(await linked.isSame()))) {
      return;
    }
    // A sync can change the selection between opening Instagram and saving the edit.
    // Compare and write in the same archive transaction.
    let saved = false;
    await archive.change([id], async () => {
      const [now] = await archive.catalog.byIds([id]);
      if (matches(now)) {
        await archive.edit(id, patch);
        saved = true;
      }
    });
    if (saved) {
      savedPreview = { ...attempt, ...patch };
    }
  };

  const onTrimCrop: NonNullable<InstagramSource['onTrimCrop']> = ({ trim, layout }) => {
    // The editor opens just the last minute of long selections. Preserve the full saved trim.
    const patch = { ...(trim && !isCutToFit && trimPatch(trim)), ...(layout !== undefined && cropped(layout)) };
    if (!savedPreview && !saving && Object.keys(patch).length > 0) {
      // A later handoff can retry a failed save, but never rewrite a successful one.
      saving = keep(patch)
        .catch(() => {})
        .finally(() => {
          saving = undefined;
        });
    }
  };
  return { isSame, onTrimCrop };
}
