import type { Attempt } from '../attempts/types';
import { shapeProblem } from './video-shape';

/** Shared by the lightweight session entry, the editor and the final queue check. */
export const eligibleSend = (attempt: Attempt) =>
  attempt.outcome === 'send' && attempt.local && !attempt.postId && !shapeProblem(attempt);
