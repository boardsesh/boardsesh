import type { Attempt, AttemptProject } from '../../../lib/attempts/types';

export const project: AttemptProject = {
  boardName: 'kilter',
  climbName: 'The ridge',
  climbUuid: 'climb',
  angle: 40,
  isMirror: false,
  layoutId: 1,
  tickUuid: null,
  sessionId: null,
};
export const other = { ...project, climbUuid: 'other', climbName: 'Next door' };
export const film = (id: string, recordedAt: number, postId: string | null = null): Attempt => ({
  ...project,
  id,
  recordedAt,
  attemptNumber: 1,
  outcome: 'try',
  durationMs: 5000,
  width: 720,
  height: 1280,
  bytes: 1,
  startMs: 0,
  endMs: 5000,
  coverMs: 0,
  local: true,
  cloud: false,
  postId,
});
