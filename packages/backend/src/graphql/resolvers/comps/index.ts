import { compCategoryMutations } from './category-mutations';
import { compMutationsForComps } from './comp-mutations';
import { compControlMutations } from './control-mutations';
import { compEntrantMutations } from './entrant-mutations';
import { compLadderMutations } from './ladder-mutations';
import { compLiveQueries, compLiveSubscriptions } from './live-queries';
import { compQueries as compSetupQueries } from './queries';
import { compScoreMutations } from './score-mutations';

/**
 * Gym competitions (epic #8916, docs/product/gym-comps.md): the setup API,
 * the host's control moves, scoring and the live snapshot.
 * SDL: packages/shared-schema/src/schema/comps.ts and comp-live.ts. Later
 * slices reuse `requireCompStaff` (access.ts) for every comp write and build
 * their public snapshot on public-view.ts, never on staff-view.ts.
 */

export { requireCompStaff, requireCompHost, resolveCompRole } from './access';

export const compQueries = {
  ...compSetupQueries,
  ...compLiveQueries,
};

export const compMutations = {
  ...compMutationsForComps,
  ...compCategoryMutations,
  ...compLadderMutations,
  ...compEntrantMutations,
  ...compControlMutations,
  ...compScoreMutations,
};

export const compSubscriptions = compLiveSubscriptions;
