import { useMemo, useState } from 'react';
import type { Attempt } from '../attempts/types';
import { sendSlot } from './posted-sends';
import { stillChosen, type BatchChoice } from './batch-choice';
import { eligibleSend, isSameFile } from './send-batch';
import { postViews } from './video-posts';

/** Climbs with a video of theirs on its way. */
const slotsOnTheirWay = () =>
  new Set(
    postViews.all().flatMap(({ status, climb }) => {
      const isMoving = status.kind !== 'failed' && status.kind !== 'live';
      return isMoving ? [sendSlot({ boardName: climb.boardName, climbUuid: climb.uuid })] : [];
    }),
  );

export function useSendBatch(
  clips: readonly Attempt[],
  approved: readonly BatchChoice[],
  /** These keep their card without their video, because why it is not posted is told there. */
  told: ReadonlySet<string>,
) {
  // As it was when they opened this. What they post from here closes it.
  const [onTheirWay] = useState(slotsOnTheirWay);
  const eligible = useMemo(
    () => new Map(clips.flatMap((clip) => (eligibleSend(clip) ? [[clip.id, clip] as const] : []))),
    [clips],
  );
  const rows = useMemo(() => clips.filter(({ id }) => eligible.has(id) || told.has(id)), [clips, eligible, told]);
  const selected = useMemo(
    () =>
      approved.filter((item) => {
        const row = eligible.get(item.attempt.id);
        return row && stillChosen(item, row);
      }),
    [approved, eligible],
  );
  /** Approved before the climber changed the video in their photos, so it left the selection without a tap. */
  const changed = useMemo(() => {
    const now = new Map(clips.map((clip) => [clip.id, clip]));
    return new Set(
      approved.flatMap(({ attempt }) => {
        const latest = now.get(attempt.id);
        return attempt.link && latest && !isSameFile(attempt, latest) ? [attempt.id] : [];
      }),
    );
  }, [approved, clips]);
  const chosen = useMemo(() => new Map(selected.map((entry) => [entry.attempt.id, entry])), [selected]);
  /** Another video of its climb has the yes, or is on its way. */
  const occupied = useMemo(() => {
    const bySlot = new Map(selected.map(({ attempt }) => [sendSlot(attempt), attempt.id]));
    return (clip: Attempt) => {
      const slot = sendSlot(clip);
      const chosenId = bySlot.get(slot);
      return onTheirWay.has(slot) || (chosenId !== undefined && chosenId !== clip.id);
    };
  }, [selected, onTheirWay]);
  return { rows, selected, changed, chosen, occupied };
}
