// How far the one system card is, from 0 to 1, over everything on it. The system's card never goes back, and iOS
// prefers to end a task that shows no progress, so a change of who is on the card must neither drop it nor hold it
// still. On every change it keeps what was shown as a floor and shares the rest between the sources that are on it
// now, each from where it is at that moment:
// shown = floor + (1 − floor) × the mean of how much of its rest each source has done. A source that was at its end by
// then has no rest, so it takes no part: its share is in the floor already.

import { clampFraction } from './progress';

/** Where the card stands. Plain data: each function below returns the next one. */
export type CardProgressState = {
  readonly shown: number;
  readonly floor: number;
  /** Where each source was when the floor was set. A source that isn't here counts from 0. */
  readonly bases: ReadonlyMap<string, number>;
};

/** A new card: nothing shown yet, and every source counts from 0. */
export const EMPTY_CARD_PROGRESS: CardProgressState = { shown: 0, floor: 0, bases: new Map() };

/** Who is on the card changed. `fractions` are those on it now, as they are now. */
export function rebaseCardProgress(
  { shown }: CardProgressState,
  fractions: ReadonlyMap<string, number>,
): CardProgressState {
  return {
    shown,
    floor: shown,
    bases: new Map([...fractions].map(([name, fraction]) => [name, clampFraction(fraction)])),
  };
}

/** What the card shows for these fractions: never less than before, and never past `ceiling` from here. */
export function advanceCardProgress(
  state: CardProgressState,
  fractions: ReadonlyMap<string, number>,
  ceiling = 1,
): CardProgressState {
  if (fractions.size === 0) {
    return state;
  }
  const { shown, floor, bases } = state;
  let done = 0;
  let sharing = 0;
  for (const [name, fraction] of fractions) {
    const base = bases.get(name) ?? 0;
    if (base < 1) {
      done += Math.max(0, (clampFraction(fraction) - base) / (1 - base));
      sharing += 1;
    }
  }
  const reached = sharing === 0 ? 1 : floor + (1 - floor) * (done / sharing);
  return { shown: Math.max(shown, Math.min(ceiling, reached)), floor, bases };
}

/** The same sums for a caller that keeps one card and wants it to hold the state. */
export function cardProgress() {
  let state = EMPTY_CARD_PROGRESS;
  return {
    reset(): void {
      state = EMPTY_CARD_PROGRESS;
    },
    rebase(fractions: ReadonlyMap<string, number>): void {
      state = rebaseCardProgress(state, fractions);
    },
    look(fractions: ReadonlyMap<string, number>): number {
      state = advanceCardProgress(state, fractions);
      return state.shown;
    },
  };
}
