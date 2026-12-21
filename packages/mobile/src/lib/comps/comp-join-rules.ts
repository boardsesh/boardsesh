import type { Comp, MyCompEntry } from '@boardsesh/graphql/operations';

// Which categories a climber can join or leave from the app (epic #8916,
// slices 7 and 8). The server is the judge (`joinComp`, `leaveComp`); these
// only decide what the screen offers.

type CompCategory = Comp['categories'][number];

const TAKES_ENTRIES = new Set<CompCategory['status']>(['draft', 'ready']);
const OPEN_COMP = new Set<Comp['status']>(['scheduled', 'live']);

/**
 * Categories the "I'm in" sheet offers: not started yet, in a comp that is
 * scheduled or live, and not one the climber is already in. The server also
 * takes late entries while a division's first climb is unlit; staff add those
 * from the roster, so the app keeps to the simple rule.
 */
export function joinableCategories(comp: Comp | null, myEntries: readonly MyCompEntry[]): CompCategory[] {
  if (!comp || !OPEN_COMP.has(comp.status)) {
    return [];
  }
  const entered = new Set(myEntries.map((entry) => entry.categoryUuid));
  return [...comp.categories]
    .filter((category) => TAKES_ENTRIES.has(category.status) && !entered.has(category.uuid))
    .sort((a, b) => a.position - b.position);
}

/** The climber can leave this entry: its category has not started. */
export function canLeaveEntry(comp: Comp | null, entry: MyCompEntry): boolean {
  const category = comp?.categories.find((candidate) => candidate.uuid === entry.categoryUuid);
  return category !== undefined && TAKES_ENTRIES.has(category.status);
}

/** The first division in order, the sheet's starting pick. */
export function firstDivisionUuid(category: CompCategory | undefined): string | null {
  if (!category || category.divisions.length === 0) {
    return null;
  }
  return [...category.divisions].sort((a, b) => a.position - b.position)[0].uuid;
}
