import { vi } from 'vitest';
import { defaultEdit } from '@boardsesh/video-edit';
import type { Attempt } from '../../attempts/types';
import type { ApprovedSend } from '../send-batch';

export function video(id: string): Attempt {
  return {
    id,
    boardName: 'kilter',
    layoutId: 1,
    climbUuid: 'climb-' + id,
    climbName: 'Mountain',
    angle: 35,
    isMirror: true,
    tickUuid: null,
    sessionId: null,
    recordedAt: 5000,
    attemptNumber: 2,
    outcome: 'send',
    durationMs: 16000,
    bytes: 4000,
    width: 720,
    height: 1280,
    startMs: 3000,
    endMs: 10000,
    coverMs: 5100,
    local: true,
    cloud: false,
    postId: null,
  };
}
/** On a log of its own, which is `log-a` for the video `a`. */
export const choice = (id: string, log: Partial<ApprovedSend['log']> = {}): ApprovedSend => {
  const { boardName, climbUuid, climbName, angle, isMirror } = video(id);
  const climb = { boardName, uuid: climbUuid, name: climbName, angle, isMirror };
  const target = { climb, difficulty: null, isHidden: null, sticker: null, caption: '' };
  const uuid = `log-${id}`;
  return {
    attempt: video(id),
    edit: { ...defaultEdit(16000), trim: { startMs: 3000, endMs: 10000 }, muted: true },
    board: null,
    wallSize: null,
    log: {
      uuid,
      newUuid: `new-${id}`,
      form: { status: 'send', tries: 1 },
      audience: 'public',
      privacyRevision: 3,
      isSavedHere: false,
      target,
      settle: vi.fn(async () => ({ uuid, audience: 'public' as const, target })),
      ...log,
    },
  };
};
