// Where a board is, as the arrival rules compare it. Pure.

import type { UserBoard } from '@boardsesh/shared-schema';
import { haversineMeters } from '@boardsesh/gym-finder';
import { boardUuidOrNull } from '../boards/board-identity';

/** Two listings this close are one gym: duplicates of a gym are common, and a pin is often a door off. */
export const SAME_PLACE_METERS = 150;

/**
 * A gym, or the one wall a board without a gym hangs on (`gymUuid` null, then
 * `boardUuid` says which). The coordinates are the listing's own, never where
 * the phone is.
 */
export type ArrivalPlace = {
  gymUuid: string | null;
  gymName: string | null;
  boardUuid: string | null;
  latitude: number | null;
  longitude: number | null;
};

type PlacedBoard = Pick<UserBoard, 'uuid' | 'gymUuid' | 'gymName' | 'latitude' | 'longitude'>;

export function placeOfBoard(board: PlacedBoard): ArrivalPlace {
  const gymUuid = board.gymUuid ? board.gymUuid : null;
  return {
    gymUuid,
    gymName: board.gymName ? board.gymName : null,
    boardUuid: gymUuid === null ? boardUuidOrNull(board.uuid) : null,
    latitude: board.latitude ?? null,
    longitude: board.longitude ?? null,
  };
}

/**
 * The server shows a home wall's position to two decimals. This is the furthest
 * the wall can be from that pin (`ROUNDED_PIN_MAX_OFFSET_METERS` in the backend's
 * gym-home-wall-pin.ts).
 */
const ROUNDED_PIN_MAX_OFFSET_METERS = 800;

const hasTwoDecimals = (degrees: number): boolean => Math.abs(degrees * 100 - Math.round(degrees * 100)) < 1e-6;

/**
 * How far the real place can be from a pin: 0, or 800 m for one that may be a home
 * wall's rounded pin. An exact pin that happens to look like one is read as one too.
 */
export function pinOffsetMeters({ latitude, longitude }: { latitude: number; longitude: number }): number {
  return hasTwoDecimals(latitude) && hasTwoDecimals(longitude) ? ROUNDED_PIN_MAX_OFFSET_METERS : 0;
}

const offsetOfPlace = ({ latitude, longitude }: ArrivalPlace): number =>
  latitude === null || longitude === null ? 0 : pinOffsetMeters({ latitude, longitude });

/** Metres between two places, or null when either has no position. */
function metersBetween(first: ArrivalPlace, second: ArrivalPlace): number | null {
  if (first.latitude === null || first.longitude === null || second.latitude === null || second.longitude === null) {
    return null;
  }
  return haversineMeters(
    { lat: first.latitude, lng: first.longitude },
    { lat: second.latitude, lng: second.longitude },
  );
}

/**
 * The same gym, the same gymless wall, or within SAME_PLACE_METERS. With no
 * position to compare, two listings don't count as the same, nor as known to be
 * apart (`isKnownToBeApart`).
 */
export function isSamePlace(first: ArrivalPlace, second: ArrivalPlace): boolean {
  if (first.gymUuid !== null && first.gymUuid === second.gymUuid) {
    return true;
  }
  if (first.boardUuid !== null && first.boardUuid === second.boardUuid) {
    return true;
  }
  const meters = metersBetween(first, second);
  return meters !== null && meters <= SAME_PLACE_METERS;
}

/**
 * Both have a position, and the real places are more than SAME_PLACE_METERS from
 * each other wherever a rounded pin puts them. Changing a climber's board by itself
 * needs this: otherwise the other listing may be a duplicate of the gym they are on.
 */
export function isKnownToBeApart(first: ArrivalPlace, second: ArrivalPlace): boolean {
  const meters = metersBetween(first, second);
  return meters !== null && meters - offsetOfPlace(first) - offsetOfPlace(second) > SAME_PLACE_METERS;
}

/**
 * Where the climber's active board is, or null when not known. On a cold start
 * the board comes back from storage as a trimmed copy, with no name, gym or
 * position, until its own read fills them in: the climber's list of boards may
 * say already, and otherwise nobody knows.
 */
export function placeOfActiveBoard(
  activeBoard: UserBoard | null | undefined,
  knownBoards: readonly UserBoard[],
): ArrivalPlace | null {
  if (!activeBoard) {
    return null;
  }
  const own = placeOfBoard(activeBoard);
  const boardUuid = boardUuidOrNull(activeBoard.uuid);
  const listed = boardUuid === null ? undefined : knownBoards.find((board) => board.uuid === boardUuid);
  const known = listed ? placeOfBoard(listed) : null;
  if (own.gymUuid !== null || own.latitude !== null) {
    return known !== null && own.latitude === null && known.gymUuid === own.gymUuid
      ? { ...own, latitude: known.latitude, longitude: known.longitude }
      : own;
  }
  if (known !== null) {
    return known;
  }
  // A full copy with no gym is a wall at no gym. Only the trimmed one is nameless.
  return activeBoard.name ? own : null;
}
