/**
 * The call band: the snapshot's `lastCall` shown for six seconds from its
 * `at`, measured on the server clock, so every screen shows the same call
 * and a reload never replays an old one.
 */
import { entrantLabel, findEntrantCategory, gradeAtPosition, parseTime, type CategoryIndex } from './comp-lookup';
import { COMP_CALL_VISIBLE_MS, type CompCall } from './screen-model-types';
import type { CompLastCall } from './snapshot-types';

/**
 * Milliseconds to add to the local clock to read the server clock, measured
 * when a snapshot arrives. Pass `Date.now() + offset` as `now`.
 */
export function compServerClockOffset(serverTime: string, receivedAtMs: number): number {
  const serverMs = parseTime(serverTime);
  return serverMs === null ? 0 : serverMs - receivedAtMs;
}

/** Whether a call made at `atMs` is still in the band at `now` (both server clock). */
export function isCompCallVisible(atMs: number, now: number): boolean {
  const age = now - atMs;
  // A small negative age is clock skew on a call that just happened; a large
  // one is a bad timestamp and stays hidden like an expired call.
  return age < COMP_CALL_VISIBLE_MS && age > -COMP_CALL_VISIBLE_MS;
}

function rungPosition(index: CategoryIndex, rungUuid: string): number | null {
  return index.category.revealedRungs.find((rung) => rung.uuid === rungUuid)?.position ?? null;
}

export function resolveCompCall(
  lastCall: CompLastCall | null,
  indices: readonly CategoryIndex[],
  now: number,
): CompCall | null {
  if (lastCall === null) {
    return null;
  }
  const atMs = parseTime(lastCall.at);
  if (atMs === null || !isCompCallVisible(atMs, now)) {
    return null;
  }
  const index = findEntrantCategory(indices, lastCall.entrantUuid);
  const entrant = index?.entrantsByUuid.get(lastCall.entrantUuid);
  if (!index || !entrant) {
    return null;
  }
  const live = index.liveEntrantsByUuid.get(entrant.uuid);
  const standing = index.standingsByEntrantUuid.get(entrant.uuid);
  const total = index.category.lives;
  const lives = { left: Math.max(0, Math.min(total, live?.livesLeft ?? 0)), total };
  const base = {
    key: `${lastCall.kind}:${lastCall.entrantUuid}:${lastCall.rungUuid}:${lastCall.at}`,
    entrant: entrantLabel(entrant),
    expiresAt: atMs + COMP_CALL_VISIBLE_MS,
  };
  const gradeReached = gradeAtPosition(index.category, live?.highestToppedPosition ?? null);

  switch (lastCall.kind) {
    case 'sent': {
      const position = rungPosition(index, lastCall.rungUuid);
      const liveRung = index.live?.liveRung ?? null;
      // Topping the last climb on the ladder leads nowhere: no "through to climb 9".
      const lastOnLadder = liveRung !== null && liveRung.rungUuid === lastCall.rungUuid && !liveRung.hasNextRung;
      const nextClimbNumber = position === null || lastOnLadder ? null : position + 1;
      return { ...base, kind: 'sent', lives, nextClimbNumber };
    }
    case 'through_all':
      return {
        ...base,
        kind: 'through_all',
        gradeLabel: gradeAtPosition(index.category, rungPosition(index, lastCall.rungUuid)),
      };
    case 'life_lost':
      return { ...base, kind: 'life_lost', lives };
    case 'out':
      return {
        ...base,
        kind: 'out',
        place: standing?.place ?? null,
        sharedPlace: standing?.sharedPlace ?? false,
        gradeReached,
      };
    case 'winner':
      return {
        ...base,
        kind: 'winner',
        divisionName: index.divisionsByUuid.get(entrant.divisionUuid)?.name ?? null,
        gradeReached,
      };
    default:
      // A kind a newer server added: no call rather than a wrong one.
      return null;
  }
}
