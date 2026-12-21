import type { CategoryState } from './state-types';

export type CompTickStatus = 'flash' | 'send' | 'attempt';

export interface CompLogbookTick {
  rungId: string;
  status: CompTickStatus;
  /** Goes on that rung that still count after voids, swaps and skips. */
  attemptCount: number;
}

/**
 * The ticks the logbook writer owes one entrant: one per rung they went on,
 * `flash` for a first-go top, `send` for a later top, `attempt` when they never
 * topped it. Voided goes and goes on swapped-out or skipped rungs leave no
 * trace. Lowest rung first; empty for no-shows and unknown entrants.
 */
export function entrantLogbookTicks(state: CategoryState, entrantId: string): CompLogbookTick[] {
  const entrant = state.entrants.find((candidate) => candidate.entrantId === entrantId);
  if (!entrant || entrant.status === 'no_show') {
    return [];
  }
  return entrant.rungs
    .filter((rung) => rung.goes > 0)
    .map((rung) => {
      let status: CompTickStatus = 'attempt';
      if (rung.toppedOnGo === 1) {
        status = 'flash';
      } else if (rung.topped) {
        status = 'send';
      }
      return { rungId: rung.rungId, status, attemptCount: rung.goes };
    });
}
