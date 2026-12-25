import type { LookedAt, LookProblem } from '../../lib/share-video/look-at-video';
import type { SharedVideo, SharedVideoProblem } from '../../lib/share-video/shared-video-store';
import { shapeProblem, type ShapeProblem } from '../../lib/video-post/video-shape';

/** What the climber wants to do with it. Everything but posting is for somebody who can't post, or not this one. */
export type Purpose = 'post' | 'compare' | 'link';

type Access = { canPost: boolean; postingStopped: boolean; isAsking: boolean; isKnown: boolean };

export type StepFacts = {
  isSignedIn: boolean;
  stage: Exclude<SharedVideo['stage'], { kind: 'used' }>;
  /** Null while it is being read. */
  look: LookedAt | LookProblem | null;
  access: Access;
  /** False until it is known what is switched on for this climber. */
  areFlagsKnown: boolean;
  isOffline: boolean;
  purpose: Purpose;
};

/** Why the climber can't choose a climb. */
export type Hurdle =
  | 'signed-out'
  | SharedVideoProblem
  /** It is 0 seconds long. */
  | 'empty'
  /** Nobody knows if they can post, and there is no signal to ask with. */
  | 'no-signal'
  /** The same, with a signal: the server didn't answer. */
  | 'no-answer';

/** Why this video can't be posted, when there is something else to do with it. */
export type CantPostReason = 'not-yet' | 'stopped' | ShapeProblem;

export type ShareVideoStep =
  | { kind: 'getting' }
  | { kind: 'hurdle'; hurdle: Hurdle }
  | { kind: 'cant-post'; reason: CantPostReason }
  | { kind: 'choose'; looked: LookedAt; bytes: number };

const GETTING: ShareVideoStep = { kind: 'getting' };
const stoppedBy = (hurdle: Hurdle): ShareVideoStep => ({ kind: 'hurdle', hurdle });

/** The video first: whoever can't post hears that a video is no good before they choose what to do with it. */
export function shareVideoStep(facts: StepFacts): ShareVideoStep {
  const { isSignedIn, stage, look, access, areFlagsKnown, isOffline, purpose } = facts;
  if (!isSignedIn) {
    return stoppedBy('signed-out');
  }
  if (stage.kind === 'failed') {
    return stoppedBy(stage.problem);
  }
  if (stage.kind === 'copying' || look === null) {
    return GETTING;
  }
  if (typeof look === 'string') {
    return stoppedBy(look);
  }
  // Only a climb wants a video in one shape. Compare takes any, so this is no hurdle.
  const wrongShape = purpose === 'post' && access.canPost ? shapeProblem(look.video) : null;
  if (wrongShape) {
    return { kind: 'cant-post', reason: wrongShape };
  }
  if (purpose !== 'post' || access.canPost) {
    return { kind: 'choose', looked: look, bytes: stage.bytes };
  }
  if (!areFlagsKnown || access.isAsking) {
    return GETTING;
  }
  if (!access.isKnown) {
    return stoppedBy(isOffline ? 'no-signal' : 'no-answer');
  }
  return { kind: 'cant-post', reason: access.postingStopped ? 'stopped' : 'not-yet' };
}
