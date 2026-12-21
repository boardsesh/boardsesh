import { foldCategory } from '../fold';
import type { CategoryState, EntrantState } from '../state-types';
import type {
  CategoryStatus,
  EntrantRegistrationStatus,
  FoldCategory,
  FoldDivision,
  FoldEntrant,
  FoldRung,
  FoldScoreEvent,
  RungState,
} from '../types';

export const CATEGORY_ID = 'category-1';

export function makeCategory(overrides: Partial<FoldCategory> = {}): FoldCategory {
  return { id: CATEGORY_ID, lives: 3, status: 'live', ...overrides };
}

export function makeDivision(id: string, startRungPosition: number): FoldDivision {
  return { id, categoryId: CATEGORY_ID, startRungPosition };
}

export function makeRung(id: string, position: number, overrides: Partial<FoldRung> = {}): FoldRung {
  return { id, categoryId: CATEGORY_ID, position, spareOfRungId: null, state: 'pending', ...overrides };
}

/** Rungs r1..rN at positions 1..N: below `livePosition` done, at it live, above pending. */
export function makeLadder(count: number, livePosition: number | null): FoldRung[] {
  return Array.from({ length: count }, (_, index) => {
    const position = index + 1;
    let state: RungState = 'pending';
    if (livePosition !== null && position < livePosition) {
      state = 'done';
    }
    if (position === livePosition) {
      state = 'live';
    }
    return makeRung(`r${position}`, position, { state });
  });
}

export function makeEntrant(
  id: string,
  divisionId: string,
  runningOrder: number,
  status: EntrantRegistrationStatus = 'checked_in',
): FoldEntrant {
  return { id, categoryId: CATEGORY_ID, divisionId, runningOrder, status };
}

/** Builds score events with ids e1, e2, … and seqs 1, 2, … in call order. */
export class EventLog {
  readonly events: FoldScoreEvent[] = [];

  private add(event: Omit<FoldScoreEvent, 'id' | 'seq' | 'categoryId'>, overrides: Partial<FoldScoreEvent>) {
    const seq = this.events.length + 1;
    const built: FoldScoreEvent = { id: `e${seq}`, seq, categoryId: CATEGORY_ID, ...event, ...overrides };
    this.events.push(built);
    return built.id;
  }

  top(entrantId: string, rungId: string, overrides: Partial<FoldScoreEvent> = {}): string {
    return this.add({ kind: 'top', entrantId, rungId, targetEventId: null }, overrides);
  }

  fall(entrantId: string, rungId: string, overrides: Partial<FoldScoreEvent> = {}): string {
    return this.add({ kind: 'fall', entrantId, rungId, targetEventId: null }, overrides);
  }

  /** `count` falls in a row; returns the id of the last one. */
  falls(entrantId: string, rungId: string, count: number): string {
    let lastId = '';
    for (let fall = 0; fall < count; fall += 1) {
      lastId = this.fall(entrantId, rungId);
    }
    return lastId;
  }

  withdraw(entrantId: string, rungId: string, overrides: Partial<FoldScoreEvent> = {}): string {
    return this.add({ kind: 'withdraw', entrantId, rungId, targetEventId: null }, overrides);
  }

  void(targetEventId: string, overrides: Partial<FoldScoreEvent> = {}): string {
    return this.add({ kind: 'void', entrantId: null, rungId: null, targetEventId }, overrides);
  }

  swap(rungId: string, overrides: Partial<FoldScoreEvent> = {}): string {
    return this.add({ kind: 'rung_swapped', entrantId: null, rungId, targetEventId: null }, overrides);
  }

  skip(rungId: string, overrides: Partial<FoldScoreEvent> = {}): string {
    return this.add({ kind: 'rung_skipped', entrantId: null, rungId, targetEventId: null }, overrides);
  }

  raw(event: Omit<FoldScoreEvent, 'seq' | 'categoryId'> & Partial<FoldScoreEvent>): string {
    return this.add(event, {});
  }
}

export interface Scenario {
  category?: Partial<FoldCategory>;
  divisions: FoldDivision[];
  rungs: FoldRung[];
  entrants: FoldEntrant[];
  events?: FoldScoreEvent[];
}

export function fold(scenario: Scenario): CategoryState {
  return foldCategory(
    makeCategory(scenario.category),
    scenario.divisions,
    scenario.rungs,
    scenario.entrants,
    scenario.events ?? [],
  );
}

export function entrantOf(state: CategoryState, entrantId: string): EntrantState {
  const entrant = state.entrants.find((candidate) => candidate.entrantId === entrantId);
  if (!entrant) {
    throw new Error(`no entrant ${entrantId} in the folded state`);
  }
  return entrant;
}

export function reasonsOf(state: CategoryState): Record<string, string> {
  return Object.fromEntries(state.rejected.map((rejection) => [rejection.eventId, rejection.reason]));
}

/** One division "d" from rung 1 with entrants a, b, c, … in that running order. */
export function simpleScenario(entrantIds: string[], livePosition: number | null, rungCount = 5): Scenario {
  return {
    divisions: [makeDivision('d', 1)],
    rungs: makeLadder(rungCount, livePosition),
    entrants: entrantIds.map((id, index) => makeEntrant(id, 'd', index + 1)),
  };
}

export function withRungStates(rungs: FoldRung[], states: Record<string, RungState>): FoldRung[] {
  return rungs.map((rung) => (states[rung.id] ? { ...rung, state: states[rung.id] } : rung));
}

export function withStatus(scenario: Scenario, status: CategoryStatus): Scenario {
  return { ...scenario, category: { ...scenario.category, status } };
}
