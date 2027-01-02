import { parseTickTime } from './format-tick-time';

// Home's "Back to your projects" shelf (#7691): the climbs a climber has tried
// and never sent. Same rule as the Projects smart playlist on the server
// (`projectClimbsSubquery`): one entry per board and climb, across every angle,
// and gone as soon as any tick on it is a flash or a send. The shelf orders by
// the latest try, where the playlist orders by tries, because the shelf is for
// what the climber was on lately.

/** One logged tick, attempts included. */
export type ProjectTickEntry = {
  climbUuid: string;
  boardType: string;
  status: 'flash' | 'send' | 'attempt';
  /** Tries the tick records. Missing or below one counts as one. */
  attemptCount: number | null;
  climbedAt: string;
};

export type ClimbProject<T extends ProjectTickEntry> = {
  /** The latest tick on the climb: its angle, grade and board open the climb where it was last tried. */
  latest: T;
  /** Every try on the climb, at every angle. */
  tries: number;
  /** Climbing days with a try on it, as This week counts sessions. At least one. */
  sessions: number;
  lastTriedMs: number;
};

/** The climber's projects, the latest tried first. */
export function deriveProjects<T extends ProjectTickEntry>(
  entries: readonly T[],
  canonicalUuid?: (entry: T) => string | undefined,
): ClimbProject<T>[] {
  const byClimb = new Map<
    string,
    Omit<ClimbProject<T>, 'sessions'> & { climbUuid: string; sent: boolean; days: Set<number> }
  >();
  for (const entry of entries) {
    // Group before checking sends, at every angle and under any known alias.
    const climbUuid = canonicalUuid?.(entry) ?? entry.climbUuid;
    const key = `${entry.boardType}\u0000${climbUuid}`;
    const climbedAt = parseTickTime(entry.climbedAt);
    const parsedMs = climbedAt.valueOf();
    // An unreadable date still counts its tries, but never reads as the latest.
    const climbedMs = Number.isNaN(parsedMs) ? 0 : parsedMs;
    const tries = Math.max(1, entry.attemptCount ?? 1);
    const sent = entry.status === 'flash' || entry.status === 'send';
    // A number and not a formatted day: this runs over every tick of a logbook.
    const day = climbedAt.year() * 10_000 + climbedAt.month() * 100 + climbedAt.date();
    const existing = byClimb.get(key);
    if (!existing) {
      const days = new Set(climbedMs === 0 ? [] : [day]);
      byClimb.set(key, { climbUuid, latest: entry, tries, lastTriedMs: climbedMs, sent, days });
      continue;
    }
    if (climbedMs !== 0) {
      existing.days.add(day);
    }
    existing.tries += tries;
    existing.sent ||= sent;
    if (climbedMs > existing.lastTriedMs) {
      existing.latest = entry;
      existing.lastTriedMs = climbedMs;
    }
  }
  const projects: ClimbProject<T>[] = [];
  for (const { sent, days, climbUuid, ...project } of byClimb.values()) {
    if (!sent) {
      // Opening the project and looking up its beta both use the latest tick.
      if (project.latest.climbUuid !== climbUuid) {
        project.latest = { ...project.latest, climbUuid };
      }
      projects.push({ ...project, sessions: Math.max(1, days.size) });
    }
  }
  // Ties break on board and climb, as the server's list does, so the order is stable.
  return projects.sort(
    (left, right) =>
      right.lastTriedMs - left.lastTriedMs ||
      left.latest.boardType.localeCompare(right.latest.boardType) ||
      left.latest.climbUuid.localeCompare(right.latest.climbUuid),
  );
}
