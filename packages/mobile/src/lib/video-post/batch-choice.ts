import { playableAttempts } from '../attempts/playable-attempts';
import type { Attempt } from '../attempts/types';
import type { Archive } from '../attempts/use-archive';
import { eligibleSend, isStillApproved, sameVideo, type ApprovedSend } from './send-batch';

/** Only until confirmation. A manual approval has its own edit, independent of the saved crop. */
export type BatchChoice = ApprovedSend & { isAutomatic?: true };

/** An edit can stay open while a crop is saved, but a different log needs a fresh page. */
export function sameSendTarget(before: Attempt, now: Attempt) {
  return (
    sameVideo(before, now) &&
    before.angle === now.angle &&
    before.isMirror === now.isMirror &&
    before.tickUuid === now.tickUuid &&
    !!before.undated === !!now.undated
  );
}

/** The exact take, framing, log and reminders that the shortcut checked. */
export function sameChoice(picked: Attempt | undefined, current: Attempt) {
  return (
    picked !== undefined &&
    sameSendTarget(picked, current) &&
    picked.checkFinishBeforePost === current.checkFinishBeforePost &&
    picked.isResetByEdit === current.isResetByEdit &&
    picked.isCopyOld === current.isCopyOld &&
    picked.crop?.focusX === current.crop?.focusX &&
    picked.crop?.focusY === current.crop?.focusY &&
    (picked.crop?.zoom ?? 1) === (current.crop?.zoom ?? 1)
  );
}

export function stillChosen(item: BatchChoice, row: Attempt) {
  return item.isAutomatic ? sameChoice(item.attempt, row) : isStillApproved(item, row);
}

/** The screen can still be showing an earlier read. Check all confirmed IDs in one archive operation. */
export async function unverifiedSends(archive: Archive, sends: readonly BatchChoice[]) {
  const ids = sends.map(({ attempt }) => attempt.id);
  try {
    const rows = await archive.run(() => playableAttempts(archive, ids));
    const current = new Map(rows.map((row) => [row.id, row]));
    return sends.flatMap((item) => {
      const row = current.get(item.attempt.id);
      return row && eligibleSend(row) && stillChosen(item, row) ? [] : [item.attempt.id];
    });
  } catch {
    return ids;
  }
}
