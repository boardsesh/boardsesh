// How far the shared card is (`share-work.ts`), from 0 to 1. The system's card never goes back, and iOS prefers to end
// a task that shows no progress, so a change of who is on the card must neither drop it nor hold it still. On every
// change it keeps what was shown as a floor and shares the rest between the sources that are on it now, each from
// where it is at that moment: shown = floor + (1 − floor) × the mean of how much of its rest each source has done.

const clamp = (fraction: number) => (Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0);

export function cardProgress() {
  let shown = 0;
  let floor = 0;
  /** Where each source was when the floor was set. A source that isn't here counts from 0. */
  let bases = new Map<string, number>();

  return {
    /** A new task: nothing shown yet, and every source counts from 0. */
    reset(): void {
      shown = 0;
      floor = 0;
      bases = new Map();
    },
    /** Who is on the card changed. `fractions` are those on it now, as they are now. */
    rebase(fractions: ReadonlyMap<string, number>): void {
      floor = shown;
      bases = new Map([...fractions].map(([name, fraction]) => [name, clamp(fraction)]));
    },
    /** What the card shows for these fractions. Never less than before. */
    look(fractions: ReadonlyMap<string, number>): number {
      if (fractions.size === 0) {
        return shown;
      }
      let done = 0;
      for (const [name, fraction] of fractions) {
        const base = bases.get(name) ?? 0;
        done += base >= 1 ? 1 : Math.max(0, (clamp(fraction) - base) / (1 - base));
      }
      shown = Math.max(shown, floor + (1 - floor) * (done / fractions.size));
      return shown;
    },
  };
}
