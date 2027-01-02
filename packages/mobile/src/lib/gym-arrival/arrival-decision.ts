// What the app does about the boards around a climber who just opened it:
// nothing, a card, a switch, or a question. Pure: the evidence comes in, and
// every rule in docs/product/gym-arrival.md is a row in this file's tests.
//
// `switch` and `ask` also mean "show the card". They say what Climb, or opening
// Climbs any other way, does when the card is ignored: change to the board, or
// ask which one. `card` never leads to either.
//
// Wi-Fi is evidence on an iPhone only. An access point seen at the gym before says
// that the climber is there. A network's name alone says no more than a position
// alone does (gym-wifi-memory.ts).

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
  /** The gym's own list, as far as this climber may see it. */
  boards: readonly UserBoard[];
};

export type NearbyGym = ArrivalGym & {
  distanceMeters: number;
  /**
   * False when the list couldn't be read whole: then no board is "the only one of
   * its type". True still means what this climber may see: nobody but a gym's own
   * staff is told that it has a private or unlisted board too.
   */
  isFullList: boolean;
  /**
   * False when only a rounded pin puts the gym here: a home wall's, which may be
   * 800 m from the real one. Then it is a place to offer, and no proof of being there.
   */
  isSurelyHere: boolean;
};

export type ArrivalGpsEvidence = {
  /** Null when the platform gave none, which reads as too poor to use. */
  accuracyMeters: number | null;
  ageMs: number;
  gyms: readonly NearbyGym[];
  /**
   * Boards within the same reach that are at none of these gyms: a home wall, the
   * climber's own among them. A box with no serial may be one of theirs.
   */
  otherBoards: readonly UserBoard[];
  /**
   * More boards the box may be, and that nobody is offered: one of the climber's
   * own or followed whose position doesn't rule it out, and one a flag hides.
   */
  possibleBoards: readonly UserBoard[];
};

/** The gym whose guest Wi-Fi the phone is on. */
export type ArrivalWifiGym = ArrivalGym & {
  /** The phone is on an access point seen at this gym before. False when only the name is the same. */
  isSurelyHere: boolean;
  /** False when the gym lists nothing to this climber: then no board is its only one. */
  isFullList: boolean;
  /** More boards a box may be, as for a position: the climber's own, unless known to be elsewhere, and hidden ones. */
  possibleBoards: readonly UserBoard[];
  /** A position that was read anyway says the climber is more than 150 m from this gym. */
  isOutOfReach: boolean;
};

export type ArrivalEvidence = {
  /** Every box the scan heard, strongest first (`buildQuickstartRows`). */
  heard: readonly QuickstartRow[];
  gps: ArrivalGpsEvidence | null;
  wifi: ArrivalWifiGym | null;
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

/** Whether a position says which gym the climber is at. One that doesn't is never sent anywhere either. */
export function isUsablePosition({
  accuracyMeters,
  ageMs,
}: Pick<ArrivalGpsEvidence, 'accuracyMeters' | 'ageMs'>): boolean {
  return accuracyMeters !== null && accuracyMeters <= GPS_MAX_ACCURACY_METERS && ageMs <= GPS_MAX_AGE_MS;
}

type Surroundings = Pick<ArrivalGpsEvidence, 'gyms' | 'otherBoards' | 'possibleBoards'>;

const NOWHERE: Surroundings = { gyms: [], otherBoards: [], possibleBoards: [] };

/** What a position puts the climber at, gyms nearest first. Nothing when it is too old or too vague. */
function surroundings(gps: ArrivalGpsEvidence | null): Surroundings {
  if (gps === null || !isUsablePosition(gps)) {
    return NOWHERE;
  }
  return {
    gyms: gps.gyms
      .filter((gym) => gym.distanceMeters <= SAME_PLACE_METERS)
      .sort((first, second) => first.distanceMeters - second.distanceMeters),
    otherBoards: gps.otherBoards,
    possibleBoards: gps.possibleBoards,
  };
}

/** Nothing when a position says that the climber is somewhere else: another gym has a network of that name. */
function wifiGymInReach({ wifi }: ArrivalEvidence): ArrivalWifiGym | null {
  return wifi !== null && !wifi.isOutOfReach ? wifi : null;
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

function boardsOfTypes(
  holders: readonly { boards: readonly UserBoard[] }[],
  types: ReadonlySet<BoardName>,
): UserBoard[] {
  return holders
    .flatMap(({ boards }) => boards)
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

/** The gym's boards: those the box heard may be, or all of them. */
function foundByWifi(wifi: ArrivalWifiGym, gpsGyms: readonly NearbyGym[], types: ReadonlySet<BoardName>): Found {
  const isBoxHere = boardsOfTypes([wifi], types).length > 0;
  return {
    boards: withoutRepeats(isBoxHere ? boardsOfTypes([wifi, ...gpsGyms], types) : wifi.boards),
    evidence: 'wifi',
    place: placeOfGym(wifi),
  };
}

/** What the evidence finds, and where, before what the climber is on or has said. */
function findBoards(evidence: ArrivalEvidence, activePlace: ArrivalPlace | null): Found | null {
  // A private board's stub has no uuid. It is nothing: not a board to offer,
  // and not a word about whose it is.
  const named = evidence.heard.filter(
    (row): row is BoardRow => row.kind === 'board' && boardUuidOrNull(row.board.uuid) !== null,
  );
  const { gyms: gpsGyms } = surroundings(evidence.gps);
  const wifi = wifiGymInReach(evidence);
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
    const gymsHere = [...(wifi ? [wifi] : []), ...gpsGyms].filter((gym) => isSamePlace(placeOfGym(gym), place));
    return {
      boards: withoutRepeats([...relevant.map((row) => row.board), ...boardsOfTypes(gymsHere, types)]),
      evidence: relevant.some((row) => row.recognizedBy === 'serial') ? 'serial' : 'known_box',
      place,
    };
  }

  if (wifi?.isSurelyHere) {
    return foundByWifi(wifi, gpsGyms, types);
  }

  const boxes = withoutRepeats(boardsOfTypes(gpsGyms, types));
  const placesWithBox = gpsGyms
    .filter((gym) => boxes.some((board) => gym.boards.includes(board)))
    .map((gym) => placeOfGym(gym));
  const placeWithBox = placesWithBox.find((place) => activePlace !== null && isSamePlace(place, activePlace));
  const boxPlace = placeWithBox ?? placesWithBox[0];
  if (boxPlace) {
    return { boards: boxes, evidence: 'box_and_gps', place: boxPlace };
  }
  // A name that fits a gym in reach picks it out. With no gym in reach, and its own
  // place not known, the name is all there is.
  if (wifi && (gpsGyms.length === 0 || gpsGyms.some((gym) => isSamePlace(placeOfGym(gym), placeOfGym(wifi))))) {
    return foundByWifi(wifi, [], types);
  }
  // A position alone can't tell one gym from the next.
  const [onlyGym, anotherGym] = gpsGyms;
  return onlyGym && !anotherGym
    ? { boards: withoutRepeats(onlyGym.boards), evidence: 'gps', place: placeOfGym(onlyGym) }
    : null;
}

/** The position is within reach of the active board: of its gym, or of the wall itself. */
function isNearActiveBoard(
  gps: ArrivalGpsEvidence | null,
  activeBoard: UserBoard | null,
  activePlace: ArrivalPlace | null,
): boolean {
  const { gyms, otherBoards } = surroundings(gps);
  return (
    (activePlace !== null && gyms.some((gym) => isSamePlace(placeOfGym(gym), activePlace))) ||
    (activeBoard !== null && otherBoards.some((board) => isSameBoard(board, activeBoard)))
  );
}

/**
 * Whether the box with no serial can only be one of the boards found: every gym
 * in reach gave its whole list, no other board that may be here has the type, and
 * the gyms with such a board are really here.
 */
function isEveryBoxAccountedFor({ gps, heard }: ArrivalEvidence): boolean {
  const { gyms, otherBoards, possibleBoards } = surroundings(gps);
  const types = unnamedTypes(heard);
  const others = [{ boards: otherBoards }, { boards: possibleBoards }];
  return (
    boardsOfTypes(others, types).length === 0 &&
    gyms.every((gym) => gym.isFullList && (gym.isSurelyHere || boardsOfTypes([gym], types).length === 0))
  );
}

/**
 * Whether the gym's Wi-Fi is enough to act on: on an access point seen there, with
 * the gym's own list read, and no box that may be something else.
 */
function isWifiEnough(evidence: ArrivalEvidence): boolean {
  const wifi = wifiGymInReach(evidence);
  const types = unnamedTypes(evidence.heard);
  return (
    wifi !== null &&
    wifi.isSurelyHere &&
    wifi.isFullList &&
    (types.size === 0 ||
      ([...types].every((boardType) => boardsOfTypes([wifi], new Set([boardType])).length > 0) &&
        boardsOfTypes([{ boards: wifi.possibleBoards }], types).length === 0 &&
        isEveryBoxAccountedFor(evidence)))
  );
}

/** The phone is on an access point of a gym that isn't where the boards heard are. One of the two is wrong. */
function isWifiElsewhere(place: ArrivalPlace, evidence: ArrivalEvidence): boolean {
  const wifi = wifiGymInReach(evidence);
  return wifi !== null && wifi.isSurelyHere && !isSamePlace(placeOfGym(wifi), place);
}

/** Whether what was found is enough to change the board, or to ask, by itself. */
function isEnoughToAct(found: Found, evidence: ArrivalEvidence): boolean {
  switch (found.evidence) {
    case 'serial':
    case 'known_box':
      return true;
    case 'box_and_gps':
      return isEveryBoxAccountedFor(evidence);
    case 'wifi':
      return isWifiEnough(evidence);
    case 'gps':
      return false;
  }
}

/** The gym found by its Wi-Fi lists the active board: that is where it is, whatever else is known of its place. */
function isActiveBoardListedAt(place: ArrivalPlace, evidence: ArrivalEvidence, activeBoard: UserBoard): boolean {
  const wifi = wifiGymInReach(evidence);
  return (
    wifi !== null &&
    wifi.boards.some((board) => isSameBoard(board, activeBoard)) &&
    isSamePlace(placeOfGym(wifi), place)
  );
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
  const isNearActive = isNearActiveBoard(evidence.gps, activeBoard, activePlace);
  const isPlaceOnlyLikely =
    found?.evidence === 'gps' || (found?.evidence === 'wifi' && evidence.wifi?.isSurelyHere !== true);
  if (isNearActive && (found === null || isPlaceOnlyLikely)) {
    return none('at_active_gym', activePlace);
  }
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
  if (
    activeBoard !== null &&
    ((activePlace !== null && isSamePlace(activePlace, place)) || isActiveBoardListedAt(place, evidence, activeBoard))
  ) {
    return decideAtActivePlace(found, activeBoard, evidence.heard);
  }
  const [onlyBoard] = found.boards;
  if (!onlyBoard) {
    return none('nothing_found', place);
  }

  // Changing the board by itself is for a climber who left one gym for another,
  // and both positions have to say so. The climber's own position alone never
  // does it (someone may live next to a gym), nor does a network's name, and
  // neither does a wall at no gym.
  // A box with no serial has to be the only board it can be, and a position still
  // in reach of the active board leaves the climber on it. An access point seen at
  // another gym than the board heard leaves it to the climber.
  // A list already in use keeps its board, and a switch undone once at this gym
  // is never made again, nor asked about.
  const mayAct =
    activeBoard !== null &&
    activePlace !== null &&
    isKnownToBeApart(activePlace, place) &&
    isEnoughToAct(found, evidence) &&
    !isWifiElsewhere(place, evidence) &&
    !isNearActive &&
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
