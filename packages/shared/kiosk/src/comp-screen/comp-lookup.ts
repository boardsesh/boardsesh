/**
 * Lookups the screen builders share: one category's public shape joined to
 * its folded live state by uuid.
 */
import type { CompCategoryHeading, CompEntrantLabel } from './screen-model-types';
import type {
  CompLiveCategory,
  CompLiveEntrant,
  CompLiveSnapshot,
  CompLiveStandingRow,
  CompPublicCategory,
  CompPublicDivision,
  CompPublicEntrant,
  CompPublicRung,
} from './snapshot-types';

export interface CategoryIndex {
  category: CompPublicCategory;
  /** Null when the snapshot carries no folded state for this category. */
  live: CompLiveCategory | null;
  divisions: CompPublicDivision[];
  divisionsByUuid: ReadonlyMap<string, CompPublicDivision>;
  entrantsByUuid: ReadonlyMap<string, CompPublicEntrant>;
  liveEntrantsByUuid: ReadonlyMap<string, CompLiveEntrant>;
  standingsByEntrantUuid: ReadonlyMap<string, CompLiveStandingRow>;
}

export function indexCategory(category: CompPublicCategory, live: CompLiveCategory | null): CategoryIndex {
  const divisions = [...category.divisions].sort((left, right) => left.position - right.position);
  const standingRows = live?.standings.flatMap((division) => division.rows) ?? [];
  return {
    category,
    live,
    divisions,
    divisionsByUuid: new Map(divisions.map((division) => [division.uuid, division])),
    entrantsByUuid: new Map(category.entrants.map((entrant) => [entrant.uuid, entrant])),
    liveEntrantsByUuid: new Map((live?.entrants ?? []).map((entrant) => [entrant.entrantUuid, entrant])),
    standingsByEntrantUuid: new Map(standingRows.map((row) => [row.entrantUuid, row])),
  };
}

/** Every category in running order, joined to its live state. */
export function indexCategories(snapshot: CompLiveSnapshot): CategoryIndex[] {
  const liveByUuid = new Map(snapshot.categories.map((live) => [live.categoryUuid, live]));
  return [...snapshot.comp.categories]
    .sort((left, right) => left.position - right.position)
    .map((category) => indexCategory(category, liveByUuid.get(category.uuid) ?? null));
}

export function entrantLabel(entrant: CompPublicEntrant): CompEntrantLabel {
  const trimmed = entrant.screenName?.trim() ?? '';
  return {
    entrantUuid: entrant.uuid,
    screenName: trimmed.length > 0 ? trimmed : null,
    runningOrder: entrant.runningOrder,
  };
}

/** Characters the label takes on screen; a stand-in ("Climber 12") is estimated at 11. */
export function labelLength(label: CompEntrantLabel): number {
  return label.screenName?.length ?? 11;
}

export function categoryHeading(category: CompPublicCategory): CompCategoryHeading {
  return { categoryUuid: category.uuid, name: category.name, angle: category.angle, lives: category.lives };
}

/** The rung climbed at a position: the live one, else the last one closed there (a spare after a swap). */
export function rungAtPosition(category: CompPublicCategory, position: number | null): CompPublicRung | null {
  if (position === null) {
    return null;
  }
  const atPosition = category.revealedRungs.filter(
    (rung) => rung.position === position && (rung.state === 'live' || rung.state === 'done'),
  );
  return atPosition.find((rung) => rung.state === 'live') ?? atPosition[atPosition.length - 1] ?? null;
}

export function gradeAtPosition(category: CompPublicCategory, position: number | null): string | null {
  return rungAtPosition(category, position)?.gradeLabel ?? null;
}

/** The category an entrant belongs to, or null when the uuid is unknown. */
export function findEntrantCategory(indices: readonly CategoryIndex[], entrantUuid: string): CategoryIndex | null {
  return indices.find((index) => index.entrantsByUuid.has(entrantUuid)) ?? null;
}

export function parseTime(iso: string | null | undefined): number | null {
  if (!iso) {
    return null;
  }
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}
