// What the app does with a finding, for whoever needs it done: Home's Climb tile
// before it opens Climbs, the watcher on the way into Climbs by any other route,
// the card, and Undo. The work is the runtime's (use-arrival-actions.ts), which
// knows the session and the board link; with no runtime, nothing happens.

import type { UserBoard } from '@boardsesh/shared-schema';
import type { Arrival } from './arrival-store';

/** Where Climbs is being opened from, which is also the screen that opens the picker. */
export type ArrivalAskHost = 'home' | 'climbs';

export type ArrivalActed =
  /** The board has changed to this one. */
  | { kind: 'switched'; board: UserBoard }
  /** The board picker is open with the boards it can be. */
  | { kind: 'asked' }
  | { kind: 'nothing' };

/** Several boards it can be. */
export type ArrivalQuestion = Extract<Arrival, { outcome: 'ask' }>;

/** Opens the picker from a screen in front (ArrivalPickerHost). False when it could not. */
export type ArrivalAsker = (arrival: ArrivalQuestion) => boolean;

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

/** The route says Climbs is in front a moment before the screen does, and the first time before it is there at all. */
export const ASKER_WAIT_MS = 500;

const askers = new Map<ArrivalAskHost, ArrivalAsker>();
const onAskerThere = new Set<() => void>();

/** For as long as that screen is in front. */
export function registerArrivalAsker(host: ArrivalAskHost, ask: ArrivalAsker): () => void {
  askers.set(host, ask);
  onAskerThere.forEach((tell) => tell());
  return () => {
    if (askers.get(host) === ask) {
      askers.delete(host);
    }
  };
}

/** What asks on that screen, or null when the climber is somewhere else by now. */
export async function arrivalAskerOf(host: ArrivalAskHost): Promise<ArrivalAsker | null> {
  if (!askers.has(host)) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        onAskerThere.delete(check);
        resolve();
      };
      const check = () => {
        if (askers.has(host)) {
          done();
        }
      };
      const timer = setTimeout(done, ASKER_WAIT_MS);
      onAskerThere.add(check);
    });
  }
  return askers.get(host) ?? null;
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
