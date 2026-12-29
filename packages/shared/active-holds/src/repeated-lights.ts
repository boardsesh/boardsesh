import { DEFAULT_THRESHOLD } from './detect';
import type { LightSignal } from './light-search';

export type LightMoment = { atSeconds: number; signals: readonly LightSignal[] };

function strongHolds(signals: readonly LightSignal[]) {
  return new Set(signals.filter(({ score }) => score >= DEFAULT_THRESHOLD).map(({ holdId }) => holdId));
}

function samePattern(chosen: ReadonlySet<number>, other: ReadonlySet<number>) {
  let shared = 0;
  for (const id of chosen) {
    if (other.has(id)) {
      shared++;
    }
  }
  // A few common start holds alone cannot join two climbs in one clip.
  return shared >= 4 && shared * 3 >= Math.max(chosen.size, other.size) * 2;
}

/** Only restore visible positions on the chosen grid. A limb may cover a
 * light at this instant, so check two other independently aligned moments. */
export function confirmRepeatedLights(chosen: LightMoment, readings: readonly LightMoment[]): readonly LightSignal[] {
  const strong = strongHolds(chosen.signals);
  if (strong.size < 4) {
    return chosen.signals;
  }
  const matches = readings
    .filter(({ atSeconds }) => Math.abs(atSeconds - chosen.atSeconds) >= 0.25)
    .map(({ atSeconds, signals }) => ({ atSeconds, ids: strongHolds(signals) }))
    .filter(({ ids }) => samePattern(strong, ids));
  const additions = new Set<number>();
  for (const [index, first] of matches.entries()) {
    for (const second of matches.slice(index + 1)) {
      if (Math.abs(first.atSeconds - second.atSeconds) < 0.25 || !samePattern(first.ids, second.ids)) {
        continue;
      }
      for (const id of first.ids) {
        if (!strong.has(id) && second.ids.has(id)) {
          additions.add(id);
        }
      }
    }
  }
  // Many new lights can mean the filmed climb changed. Never remove a
  // reading or give a hidden light more weight than the marking threshold.
  if (!additions.size || additions.size > 3) {
    return chosen.signals;
  }
  return chosen.signals.map((signal) =>
    additions.has(signal.holdId) ? { ...signal, score: DEFAULT_THRESHOLD } : signal,
  );
}
