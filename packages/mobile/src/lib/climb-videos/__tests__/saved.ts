import type { Attempt } from '../../attempts/types';

/** An attempt that only its climber has, on this phone. */
export const saved = (id: string, changes: Partial<Attempt> = {}): Attempt => ({
  id,
  boardName: 'kilter',
  climbUuid: 'climb-1',
  climbName: 'Floats Your Boat',
  layoutId: 1,
  angle: 40,
  isMirror: false,
  sessionId: null,
  tickUuid: 'log-1',
  outcome: 'try',
  recordedAt: 1_766_000_000_000,
  attemptNumber: 1,
  durationMs: 30_000,
  startMs: 0,
  endMs: 30_000,
  coverMs: 0,
  bytes: 15_000_000,
  width: 720,
  height: 1280,
  postId: null,
  local: true,
  cloud: false,
  ...changes,
});
