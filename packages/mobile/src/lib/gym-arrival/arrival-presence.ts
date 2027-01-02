// What proves that the climber is at one gym. Stricter than what starts a visit,
// because the access point of the gym's Wi-Fi is kept on the strength of it
// (gym-wifi-memory.ts): a wrong one would say "you are there" on every later visit.
// Two things do: a board's serial, and a usable position. A network's name, the
// Wi-Fi itself, a box known by its Bluetooth id and a rounded pin don't. Pure.

import type { QuickstartRow } from '../../components/board-discovery/quickstart-scan-rows';
import { boardUuidOrNull } from '../boards/board-identity';
import type { Coords } from '../use-device-location';
import type { ArrivalGpsEvidence } from './arrival-decision';
import { isOutOfReach, isSurelyInReach } from './arrival-gyms';
import { SAME_PLACE_METERS, type ArrivalPlace } from './arrival-place';

/** 'elsewhere' only by a position: silence, and another gym's board, leave it at 'unknown'. */
export type Presence = 'here' | 'elsewhere' | 'unknown';

/**
 * The gym a board's serial puts the climber at: one said it, no board of anywhere
 * else was named, and the position, when there is one, doesn't say otherwise.
 */
export function gymBySerial(rows: readonly QuickstartRow[], position: Coords | null): string | null {
  const named = rows.flatMap((row) => (row.kind === 'board' && boardUuidOrNull(row.board.uuid) !== null ? [row] : []));
  const gymUuid = named.find((row) => row.recognizedBy === 'serial')?.board.gymUuid;
  const isContradicted = named.some(
    ({ board }) => board.gymUuid !== gymUuid || (position !== null && isOutOfReach(position, board)),
  );
  return gymUuid && !isContradicted ? gymUuid : null;
}

export function presenceAt(
  place: ArrivalPlace,
  {
    serialGymUuid,
    gps,
    position,
  }: {
    /** `gymBySerial`, once no other board can still be heard. */
    serialGymUuid: string | null;
    gps: ArrivalGpsEvidence | null;
    position: Coords | null;
  },
): Presence {
  if (position !== null && isOutOfReach(position, place)) {
    return 'elsewhere';
  }
  const isHere =
    place.gymUuid !== null &&
    (place.gymUuid === serialGymUuid ||
      (position !== null && isSurelyInReach(position, place)) ||
      gps?.gyms.some(
        (gym) => gym.gymUuid === place.gymUuid && gym.isSurelyHere && gym.distanceMeters <= SAME_PLACE_METERS,
      ) === true);
  return isHere ? 'here' : 'unknown';
}
