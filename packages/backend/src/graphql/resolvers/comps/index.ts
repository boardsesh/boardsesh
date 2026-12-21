import { compCategoryMutations } from './category-mutations';
import { compMutationsForComps } from './comp-mutations';
import { compControlMutations } from './control-mutations';
import { compEntrantMutations } from './entrant-mutations';
import { compEntryMutations } from './entry-mutations';
import { compEntryQueries } from './entry-queries';
import { compLadderMutations } from './ladder-mutations';
import { compLiveQueries, compLiveSubscriptions } from './live-queries';
import { compQueries as compSetupQueries } from './queries';
import { compScoreMutations } from './score-mutations';

/**
 * Gym competitions (epic #8916, docs/product/gym-comps.md): the setup API,
 * the host's control moves, scoring, the live snapshot and a climber's own
 * entry. SDL: packages/shared-schema/src/schema/comps.ts, comp-live.ts and
 * comp-entries.ts. Later slices reuse `requireCompStaff` (access.ts) for every
 * comp write and build their public snapshot on public-view.ts, never on
 * staff-view.ts.
 */

export { requireCompStaff, requireCompHost, resolveCompRole } from './access';

export const compQueries = {
  ...compSetupQueries,
  ...compLiveQueries,
  ...compEntryQueries,
};

export const compMutations = {
  ...compMutationsForComps,
  ...compCategoryMutations,
  ...compLadderMutations,
  ...compEntrantMutations,
  ...compControlMutations,
  ...compScoreMutations,
  ...compEntryMutations,
};

export const compSubscriptions = compLiveSubscriptions;
