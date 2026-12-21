import type { CompCategory } from '@boardsesh/graphql/operations/comp-live';
import type { CompTap, CompTapKind, CompTapRecord } from './comp-score-outbox';

// Which taps the server turned down that the judge still has to hear about
// (epic #8916, slice 6). A refused Sent, Fell or Withdraw means the pad and
// the room disagree; a refused Undo leaves a life on the TV the judge meant to
// give back. Both read from the outbox history, which is saved, so the line is
// still there after a relaunch.

export type PadRefusal = {
  /** The refused tap's id: the key, and what Dismiss names. */
  id: string;
  kind: CompTapKind;
  /**
   * Who the tap was for. For an Undo, the climber of the go it named; null
   * when that go is no longer on this phone.
   */
  entrantUuid: string | null;
  name: string | null;
  runningOrder: number | null;
  /** The server's reason (`already_topped`, `unknown_target`, ...), or null. */
  reason: string | null;
};

/** The climber a tap was about: its own entrant, or for an Undo the entrant of the go it voids. */
function climberOf(tap: CompTap, tapsById: ReadonlyMap<string, CompTap>): string | null {
  if (tap.kind !== 'void') {
    return tap.entrantUuid;
  }
  return tap.targetEventId ? (tapsById.get(tap.targetEventId)?.entrantUuid ?? null) : null;
}

/**
 * The refusals to show, newest first. One stays until the judge dismisses it
 * or the server counts a later tap for the same climber (Sent, Fell, Withdraw
 * or an Undo of one of their goes): by then the judge has dealt with that
 * climber again, and the pad agrees with the room.
 */
export function padRefusals(
  setup: Pick<CompCategory, 'entrants'>,
  waiting: readonly CompTap[],
  history: readonly CompTapRecord[],
): PadRefusal[] {
  const tapsById = new Map<string, CompTap>();
  for (const tap of [...history, ...waiting]) {
    tapsById.set(tap.id, tap);
  }
  const registrationByUuid = new Map(setup.entrants.map((entrant) => [entrant.uuid, entrant]));
  let open: PadRefusal[] = [];
  for (const record of history) {
    const entrantUuid = climberOf(record, tapsById);
    if (record.outcome === 'counted' && entrantUuid !== null) {
      open = open.filter((refusal) => refusal.entrantUuid !== entrantUuid);
    } else if (record.outcome === 'refused' && record.dismissed !== true) {
      const registration = entrantUuid ? registrationByUuid.get(entrantUuid) : undefined;
      open.push({
        id: record.id,
        kind: record.kind,
        entrantUuid,
        name: registration?.screenName ?? null,
        runningOrder: registration?.runningOrder ?? null,
        reason: record.reason,
      });
    }
  }
  return open.reverse();
}

/**
 * Per go on this phone, the latest Undo of it the server refused, so the go's
 * row in the history can say the Undo didn't apply.
 */
export function refusedUndos(history: readonly CompTapRecord[]): Map<string, { reason: string | null }> {
  const byTarget = new Map<string, { reason: string | null }>();
  for (const record of history) {
    if (record.kind === 'void' && record.outcome === 'refused' && record.targetEventId) {
      byTarget.set(record.targetEventId, { reason: record.reason });
    }
  }
  return byTarget;
}
