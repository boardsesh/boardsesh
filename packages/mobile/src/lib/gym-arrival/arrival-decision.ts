// What the app does about the boards around a climber who just opened it:
// nothing, a card, a switch, or a question. Pure: the evidence comes in, and
// every rule in docs/product/gym-arrival.md is a row in this file's tests.
//
// `switch` and `ask` also mean "show the card". They say what Climb, or opening
// Climbs any other way, does when the card is ignored: change to the board, or
// ask which one. `card` never leads to either.
//
// GPS and Wi-Fi evidence has a place here but nothing supplies it yet.

import type { GymArrivalEvidence } from '@boardsesh/analytics';
import type { BoardName, UserBoard } from '@boardsesh/shared-schema';
import { toBoardName } from '@boardsesh/board-config';
import type { QuickstartRow } from '../../components/board-discovery/quickstart-scan-rows';
import { gymMostHeard, isSameBoard } from '../../components/board-discovery/picker-top-view';
import { boardUuidOrNull } from '../boards/board-identity';
import { isKnownToBeApart, isSamePlace, placeOfBoard, SAME_PLACE_METERS, type ArrivalPlace } from './arrival-place';
import { isUndone, type UndonePair } from './arrival-record';
import type { ArrivalVisit } from './arrival-visit';

/** A position worse than this can't tell one gym from the next. */
export const GPS_MAX_ACCURACY_METERS = 100;
/** A position older than this may be from before the trip. */
export const GPS_MAX_AGE_MS = 60_000;

/** A gym found by position or by its Wi-Fi, with every board at it. */
export type ArrivalGym = {
  gymUuid: string;
  gymName: string | null;
  latitude: number | null;
  longitude: number | null;
  /** The gym's own full list: "the only board of its type here" is read from it. */
  boards: readonly UserBoard[];
};

export type ArrivalGpsEvidence = {
  /** Null when the platform gave none, which reads as too poor to use. */
  accuracyMeters: number | null;
  ageMs: number;
  gyms: readonly (ArrivalGym & { distanceMeters: number })[];
};

export type ArrivalEvidence = {
  /** Every box the scan heard, strongest first (`buildQuickstartRows`). */
  heard: readonly QuickstartRow[];
  gps: ArrivalGpsEvidence | null;
  wifi: ArrivalGym | null;
};

/** What named the boards. Never the serial, the box or the position itself. */
export type ArrivalEvidenceKind = GymArrivalEvidence;

export type ArrivalInputs = {
  /** 'unsettled': a stored session may still come back, or couldn't be checked. */
  session: 'none' | 'active' | 'unsettled';
  /** This phone's link to a board. */
  link: 'none' | 'connecting' | 'connected';
  /** Undefined while it is still read from storage. */
  activeBoard: UserBoard | null | undefined;
  /**
   * Where the active board is, or null when not known: a cold start reads a
   * trimmed copy of it with no gym. Nothing may conclude "another gym" then.
   */
  activePlace: ArrivalPlace | null;
  evidence: ArrivalEvidence;
  /** The visit still running (`currentVisit`), for what the climber already said there. */
  visit: ArrivalVisit | null;
  /** The switches the climber has undone, at any time: each gets a card at most. */
  undone: readonly UndonePair[];
  /** The climber picked a board themselves since the app opened. */
  pickedThisOpening: boolean;
  /** Climbs is open and the climber has scrolled or tapped it. */
  climbsListTouched: boolean;
};

export type ArrivalNoneReason =
  | 'session'
  | 'linked'
  | 'board_loading'
  | 'nothing_found'
  | 'active_board_heard'
  | 'at_active_gym'
  | 'silenced'
  | 'picked';

export type ArrivalDecision =
  /** `place` is where the climber was detected all the same, so the visit carries on. */
  | { outcome: 'none'; reason: ArrivalNoneReason; place: ArrivalPlace | null }
  /** Show the card. With several boards it asks which. */
  | { outcome: 'card'; boards: readonly UserBoard[]; evidence: ArrivalEvidenceKind; place: ArrivalPlace }
  | { outcome: 'switch'; board: UserBoard; evidence: ArrivalEvidenceKind; place: ArrivalPlace }
  | { outcome: 'ask'; boards: readonly UserBoard[]; evidence: ArrivalEvidenceKind; place: ArrivalPlace };

type BoardRow = Extract<QuickstartRow, { kind: 'board' }>;
type Found = { boards: readonly UserBoard[]; evidence: ArrivalEvidenceKind; place: ArrivalPlace };

function none(reason: ArrivalNoneReason, place: ArrivalPlace | null = null): ArrivalDecision {
  return { outcome: 'none', reason, place };
}

function placeOfGym(gym: ArrivalGym): ArrivalPlace {
  return {
    gymUuid: gym.gymUuid,
    gymName: gym.gymName,
    boardUuid: null,
    latitude: gym.latitude,
    longitude: gym.longitude,
  };
}

/** The gyms a position puts the climber at, nearest first. None when it is too old or too vague. */
function gymsByGps(gps: ArrivalGpsEvidence | null): readonly ArrivalGym[] {
  if (
    gps === null ||
    gps.accuracyMeters === null ||
    gps.accuracyMeters > GPS_MAX_ACCURACY_METERS ||
    gps.ageMs > GPS_MAX_AGE_MS
  ) {
    return [];
  }
  return gps.gyms
    .filter((gym) => gym.distanceMeters <= SAME_PLACE_METERS)
    .sort((first, second) => first.distanceMeters - second.distanceMeters);
}

function withoutRepeats(boards: readonly UserBoard[]): UserBoard[] {
  return boards.filter(
    (board, index) =>
      boardUuidOrNull(board.uuid) !== null && boards.findIndex((earlier) => isSameBoard(earlier, board)) === index,
  );
}

/** The types of the boxes heard that say no serial and that this phone can't name. */
function unnamedTypes(heard: readonly QuickstartRow[]): ReadonlySet<BoardName> {
  return new Set(heard.flatMap((row) => (row.kind === 'moonboard' || row.kind === 'bare_name' ? [row.boardType] : [])));
}

function boardsOfTypes(gyms: readonly ArrivalGym[], types: ReadonlySet<BoardName>): UserBoard[] {
  return gyms
    .flatMap((gym) => gym.boards)
    .filter((board) => {
      const boardType = toBoardName(board.boardType);
      return boardType !== null && types.has(boardType);
    });
}

/** The gym to speak of when the boards heard are at more than one. */
function placeOfNamed(named: readonly BoardRow[], strongest: BoardRow): ArrivalPlace {
  const gym = gymMostHeard(named, null);
  const row = gym === null ? strongest : (named.find((heard) => heard.board.gymUuid === gym.gymUuid) ?? strongest);
  return placeOfBoard(row.board);
}

/** What the evidence finds, and where, before what the climber is on or has said. */
function findBoards(evidence: ArrivalEvidence, activePlace: ArrivalPlace | null): Found | null {
  // A private board's stub has no uuid. It is nothing: not a board to offer,
  // and not a word about whose it is.
  const named = evidence.heard.filter(
    (row): row is BoardRow => row.kind === 'board' && boardUuidOrNull(row.board.uuid) !== null,
  );
  const gpsGyms = gymsByGps(evidence.gps);
  const types = unnamedTypes(evidence.heard);

  // One board heard at the active board's gym says the climber is there,
  // whatever else carries in from next door.
  const atActivePlace =
    activePlace === null ? [] : named.filter((row) => isSamePlace(placeOfBoard(row.board), activePlace));
  const relevant = atActivePlace.length > 0 ? atActivePlace : named;
  const [strongest] = relevant;
  if (strongest) {
    const place = placeOfNamed(relevant, strongest);
    // A box with no serial beside them may be one more of this gym's boards.
    const gymsHere = [...(evidence.wifi ? [evidence.wifi] : []), ...gpsGyms].filter((gym) =>
      isSamePlace(placeOfGym(gym), place),
    );
    return {
      boards: withoutRepeats([...relevant.map((row) => row.board), ...boardsOfTypes(gymsHere, types)]),
      evidence: relevant.some((row) => row.recognizedBy === 'serial') ? 'serial' : 'known_box',
      place,
    };
  }

  if (evidence.wifi) {
    const boxes = withoutRepeats(boardsOfTypes([evidence.wifi], types));
    return {
      boards: boxes.length > 0 ? boxes : withoutRepeats(evidence.wifi.boards),
      evidence: 'wifi',
      place: placeOfGym(evidence.wifi),
    };
  }

  const boxes = withoutRepeats(boardsOfTypes(gpsGyms, types));
  const gymWithBox = gpsGyms.find((gym) => boxes.some((board) => gym.boards.includes(board)));
  if (gymWithBox) {
    return { boards: boxes, evidence: 'box_and_gps', place: placeOfGym(gymWithBox) };
  }
  const [nearest] = gpsGyms;
  return nearest ? { boards: withoutRepeats(nearest.boards), evidence: 'gps', place: placeOfGym(nearest) } : null;
}

/** At the active board's own gym: another of its boards gets the card, never a switch. */
function decideAtActivePlace(found: Found, activeBoard: UserBoard, heard: readonly QuickstartRow[]): ArrivalDecision {
  // A box of the active board's own type that says no serial is most likely the
  // active board, and a gym found by position or Wi-Fi alone holds it anyway.
  const activeType = toBoardName(activeBoard.boardType);
  const mayBeOnIt =
    (activeType !== null && unnamedTypes(heard).has(activeType)) ||
    found.boards.some((board) => isSameBoard(board, activeBoard));
  if (mayBeOnIt || found.evidence === 'gps' || found.boards.length === 0) {
    return none('at_active_gym', found.place);
  }
  return { outcome: 'card', ...found };
}

export function decideArrival(inputs: ArrivalInputs): ArrivalDecision {
  const { activeBoard, activePlace, evidence, visit } = inputs;
  if (inputs.session !== 'none') {
    return none('session');
  }
  if (inputs.link !== 'none') {
    return none('linked');
  }
  if (activeBoard === undefined) {
    return none('board_loading');
  }
  if (
    activeBoard !== null &&
    evidence.heard.some((row) => row.kind === 'board' && isSameBoard(row.board, activeBoard))
  ) {
    return none('active_board_heard', activePlace);
  }

  const found = findBoards(evidence, activePlace);
  if (found === null) {
    return none('nothing_found');
  }
  const { place } = found;
  if (inputs.pickedThisOpening) {
    return none('picked', place);
  }
  if (visit !== null && visit.silencedBy !== null && isSamePlace(visit.place, place)) {
    return none('silenced', place);
  }
  if (activeBoard !== null && activePlace !== null && isSamePlace(activePlace, place)) {
    return decideAtActivePlace(found, activeBoard, evidence.heard);
  }
  const [onlyBoard] = found.boards;
  if (!onlyBoard) {
    return none('nothing_found', place);
  }

  // Changing the board by itself is for a climber who left one gym for another,
  // and both positions have to say so. The climber's own position alone never
  // does it (someone may live next to a gym), and neither does a wall at no gym.
  // A list already in use keeps its board, and a switch undone once at this gym
  // is never made again, nor asked about.
  const mayAct =
    activeBoard !== null &&
    activePlace !== null &&
    isKnownToBeApart(activePlace, place) &&
    found.evidence !== 'gps' &&
    place.gymUuid !== null &&
    !inputs.climbsListTouched &&
    !found.boards.some((board) => isUndone(inputs.undone, place, board));
  if (!mayAct) {
    return { outcome: 'card', ...found };
  }
  return found.boards.length === 1
    ? { outcome: 'switch', board: onlyBoard, evidence: found.evidence, place }
    : { outcome: 'ask', ...found };
}
