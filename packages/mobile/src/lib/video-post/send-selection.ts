import { newestAttemptFirst, type Attempt, type ProjectKey } from '../attempts/types';

export const sendSlot = ({ boardName, climbUuid }: ProjectKey) => JSON.stringify([boardName, climbUuid]);

/** In selection order, keep an approved take or else the newest. First pick wins ties. */
export function sendsByClimb(sends: readonly Attempt[], approved?: (id: string) => boolean) {
  const choices = new Map<string, Attempt>();
  for (const clip of sends) {
    const slot = sendSlot(clip);
    const before = choices.get(slot);
    if (!before || (!approved?.(before.id) && (approved?.(clip.id) || newestAttemptFirst(clip, before) < 0))) {
      choices.set(slot, clip);
    }
  }
  return choices;
}
