import type { CompSetupCategory, CompSetupRung } from '@boardsesh/graphql/operations/comps';

export type CategoryReadinessProblem =
  | { kind: 'no_climbs' }
  | { kind: 'no_divisions' }
  | { kind: 'division_start_beyond_ladder'; divisionName: string; startPosition: number; ladderLength: number };

/** Main climbs on the ladder, spares left out, by position. */
export function mainRungs(category: Pick<CompSetupCategory, 'rungs'>): CompSetupRung[] {
  return category.rungs
    .filter((rung) => rung.spareOfRungUuid == null)
    .sort((left, right) => left.position - right.position);
}

/** Spares per main rung uuid, in the server's order. */
export function sparesByRung(category: Pick<CompSetupCategory, 'rungs'>): Map<string, CompSetupRung[]> {
  const spares = new Map<string, CompSetupRung[]>();
  for (const rung of category.rungs) {
    if (rung.spareOfRungUuid != null) {
      spares.set(rung.spareOfRungUuid, [...(spares.get(rung.spareOfRungUuid) ?? []), rung]);
    }
  }
  return spares;
}

/**
 * The server's three readiness checks (`setCompCategoryReady`), run before the
 * request so the host reads them in their own language. The server checks again.
 */
export function categoryReadinessProblems(
  category: Pick<CompSetupCategory, 'rungs' | 'divisions'>,
): CategoryReadinessProblem[] {
  const problems: CategoryReadinessProblem[] = [];
  const ladderLength = mainRungs(category).length;
  if (ladderLength === 0) {
    problems.push({ kind: 'no_climbs' });
  }
  if (category.divisions.length === 0) {
    problems.push({ kind: 'no_divisions' });
  }
  for (const division of category.divisions) {
    if (ladderLength > 0 && division.startRungPosition > ladderLength) {
      problems.push({
        kind: 'division_start_beyond_ladder',
        divisionName: division.name,
        startPosition: division.startRungPosition,
        ladderLength,
      });
    }
  }
  return problems;
}

/** A copy of `items` with the item at `from` moved to `to` (both clamped). */
export function moveItem<Item>(items: readonly Item[], from: number, to: number): Item[] {
  const next = [...items];
  if (from < 0 || from >= next.length) {
    return next;
  }
  const target = Math.max(0, Math.min(next.length - 1, to));
  const [moved] = next.splice(from, 1);
  next.splice(target, 0, moved);
  return next;
}

/** Fisher–Yates over a copy. `random` is injectable for tests. */
export function shuffled<Item>(items: readonly Item[], random: () => number = Math.random): Item[] {
  const next = [...items];
  for (let index = next.length - 1; index > 0; index -= 1) {
    const swapWith = Math.floor(random() * (index + 1));
    [next[index], next[swapWith]] = [next[swapWith], next[index]];
  }
  return next;
}

/** Setup changes to a category's ladder, divisions, angle, lives and name: draft only. */
export function isCategoryEditable(category: Pick<CompSetupCategory, 'status'>): boolean {
  return category.status === 'draft';
}

/** Roster changes (add, names, order, check-in): until the category finishes. */
export function isRosterOpen(category: Pick<CompSetupCategory, 'status'>): boolean {
  return (
    category.status === 'draft' ||
    category.status === 'ready' ||
    category.status === 'live' ||
    category.status === 'paused'
  );
}

/** Removing an entrant or moving them to another division: before the category starts. */
export function isRosterStructureEditable(category: Pick<CompSetupCategory, 'status'>): boolean {
  return category.status === 'draft' || category.status === 'ready';
}
