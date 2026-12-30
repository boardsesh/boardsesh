import type { GymToday } from '../../../lib/gym-today/use-gym-today';

const FACES_SHOWN = 5;
const NAMES_SHOWN = 2;

type NamedClimber = { id: string; name: string; avatarUrl: string | null };

export type ClimbedToday = {
  /** Everybody, also who isn't named. */
  climberCount: number;
  faces: readonly NamedClimber[];
  /** The first two. None when nobody can be named. */
  names: readonly string[];
  /** Everybody whose name isn't in `names`. */
  others: number;
};

/** Null when nobody climbed. A climber without a name is in the counts alone: no face, no initials. */
export function climbedToday(today: GymToday | null): ClimbedToday | null {
  if (!today || today.climberCount < 1) {
    return null;
  }
  const named = today.climbers.flatMap(({ id, displayName, avatarUrl }) => {
    const name = displayName?.trim();
    return name ? [{ id, name, avatarUrl: avatarUrl ?? null }] : [];
  });
  const names = named.slice(0, NAMES_SHOWN).map(({ name }) => name);
  return {
    climberCount: today.climberCount,
    faces: named.slice(0, FACES_SHOWN),
    names,
    others: Math.max(0, today.climberCount - names.length),
  };
}
