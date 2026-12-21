import { compCategoryMutations } from './category-mutations';
import { compMutationsForComps } from './comp-mutations';
import { compEntrantMutations } from './entrant-mutations';
import { compLadderMutations } from './ladder-mutations';

/**
 * Gym competitions (epic #8916, docs/product/gym-comps.md): the setup API.
 * SDL: packages/shared-schema/src/schema/comps.ts. Later slices reuse
 * `requireCompStaff` (access.ts) for every comp write and build their public
 * snapshot on public-view.ts, never on staff-view.ts.
 */

export { compQueries } from './queries';
export { requireCompStaff, requireCompHost, resolveCompRole } from './access';

export const compMutations = {
  ...compMutationsForComps,
  ...compCategoryMutations,
  ...compLadderMutations,
  ...compEntrantMutations,
};
