// What the app does with a finding, for whoever needs it done: Home's Climb tile
// before it opens Climbs, the watcher on the way into Climbs by any other route,
// the card, and Undo. The work is the runtime's (use-arrival-actions.ts), which
// knows the session and the board link; with no runtime, nothing happens.

import type { UserBoard } from '@boardsesh/shared-schema';
import type { Arrival } from './arrival-store';

/** Where Climbs is being opened from, which is also the screen that hosts the sheet. */
export type ArrivalAskHost = 'home' | 'climbs';

export type ArrivalActed =
  /** The board has changed to this one. */
  | { kind: 'switched'; board: UserBoard }
  /** The sheet with the boards it can be is open. */
  | { kind: 'asked' }
  | { kind: 'nothing' };

export type ArrivalPerformer = {
  /** What may be acted on by itself this moment, or null. Read at the tap: a finding can stop being settled. */
  findingToActOn: () => Arrival | null;
  act: (arrival: Arrival, host: ArrivalAskHost) => Promise<ArrivalActed>;
  /** A tap on the card. False when the board did not change. */
  take: (arrival: Arrival, board: UserBoard) => Promise<boolean>;
};

let performer: ArrivalPerformer | null = null;
let underWay: Promise<ArrivalActed> | null = null;

export function registerArrivalPerformer(next: ArrivalPerformer): () => void {
  performer = next;
  return () => {
    if (performer === next) {
      performer = null;
    }
  };
}

/**
 * Right before Climbs opens, or once it has. Null when there is nothing to do, and
 * then nobody waits: an answer that is still coming is handled once Climbs is open.
 */
export function actOnArrival(host: ArrivalAskHost): Promise<ArrivalActed> | null {
  if (underWay !== null) {
    return underWay;
  }
  const arrival = performer?.findingToActOn() ?? null;
  if (performer === null || arrival === null) {
    return null;
  }
  underWay = performer.act(arrival, host).finally(() => {
    underWay = null;
  });
  return underWay;
}

/** Switch on the card, or a tap on one of its boards. */
export async function takeArrivalBoard(arrival: Arrival, board: UserBoard): Promise<boolean> {
  const acted = await underWay;
  if (acted?.kind === 'switched' && acted.board.uuid === board.uuid) {
    return true;
  }
  return performer === null ? false : performer.take(arrival, board);
}
