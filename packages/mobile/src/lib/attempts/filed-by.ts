import type { AttemptEdit, AttemptProject } from './types';

/**
 * Who decided something about a video, or to leave it out of an import.
 * - `auto`: its filming time next to the logs, and nothing else.
 * - `log`: a log says so itself.
 * - `user`: the climber.
 */
export const provenances = ['auto', 'log', 'user'] as const;
export type Provenance = (typeof provenances)[number];
/** Kept with a saved video. One without it was saved by the climber, from the review or as they filmed it. */
export type FiledBy = { climb: Provenance; label: Provenance };

const readProvenance = (input: unknown): Provenance | null => provenances.find((one) => one === input) ?? null;

/** Null for one that nobody wrote down, or that is from a newer app. */
export function readFiledBy(input: unknown): FiledBy | null {
  const { climb, label } = (typeof input === 'object' && input !== null ? input : {}) as Partial<FiledBy>;
  const by = { climb: readProvenance(climb), label: readProvenance(label) };
  return by.climb && by.label ? { climb: by.climb, label: by.label } : null;
}

/** All of it is the climber's own word. */
export const isClimbers = ({ climb, label }: FiledBy) => climb === 'user' && label === 'user';
/** In one word, for both: the one that is worth the least. */
export const weakest = ({ climb, label }: FiledBy): Provenance =>
  provenances.find((one) => one === climb || one === label) ?? 'auto';

/**
 * A send that only the clock says is one. Somebody has to see how it ends before other people do, so a post of it goes
 * by its own page (`needs-a-look.ts`).
 */
export const isUnseenSend = ({ outcome, filedBy }: { outcome: string; filedBy?: FiledBy }) =>
  outcome === 'send' && filedBy !== undefined && filedBy.label !== 'user';

/**
 * What an edit makes of it: whoever says it, says it from then on, also when it stays the same. A post alone says
 * nothing about the label: `published-attempt.ts` gives the outcome along when they checked it for the post.
 */
export function filedByAfter(
  { filedBy }: { filedBy?: FiledBy },
  { outcome, climbUuid, tickUuid }: AttemptEdit & Partial<AttemptProject>,
): { filedBy?: FiledBy } {
  if (!filedBy) {
    return {};
  }
  const isClimbGiven = climbUuid !== undefined || tickUuid !== undefined;
  return {
    filedBy: {
      climb: isClimbGiven ? 'user' : filedBy.climb,
      label: outcome !== undefined ? 'user' : filedBy.label,
    },
  };
}
