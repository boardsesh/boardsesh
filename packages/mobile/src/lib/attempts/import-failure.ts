import type { ImportSlot } from './import-job-state';

/** What to say about the videos that didn't come in, in one line. */
export type ImportFailure =
  | { kind: 'full' }
  /** The others are not in this number: these only need a connection. */
  | { kind: 'offline'; count: number }
  /** They have to be picked again. */
  | { kind: 'lost'; count: number }
  | { kind: 'damaged'; count: number }
  | { kind: 'missed'; count: number };

/** Null when none of them failed. A full phone goes first, then a connection: those are what the climber can fix. */
export function importFailure(slots: readonly Pick<ImportSlot, 'problem'>[]): ImportFailure | null {
  const count = slots.length;
  if (count === 0) {
    return null;
  }
  if (slots.some(({ problem }) => problem === 'full')) {
    return { kind: 'full' };
  }
  const offline = slots.filter(({ problem }) => problem === 'offline').length;
  if (offline > 0) {
    return { kind: 'offline', count: offline };
  }
  if (slots.every(({ problem }) => problem === 'lost')) {
    return { kind: 'lost', count };
  }
  return { kind: slots.every(({ problem }) => problem === 'damaged') ? 'damaged' : 'missed', count };
}
