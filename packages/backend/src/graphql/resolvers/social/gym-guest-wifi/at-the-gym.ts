import { and, eq, isNull, or } from 'drizzle-orm';
import { distanceMeters } from '@boardsesh/db/queries';
import { userBoards, type gyms } from '@boardsesh/db/schema';
import { z } from 'zod';
import { db } from '../../../../db/client';
import { withoutQueryValues } from '../../../../utils/query-errors';
import { BoardNameSchema, normalizeSerial } from '../../../../validation/schemas';
import { PROXIMITY_MATCH_RADIUS_METERS } from '../gym-matching';

/** One match is enough, and hardly any gym has more boards. More would only make guessing serials cheaper. */
const MAX_HEARD_BOARDS = 10;

/**
 * What a phone says about where it is. The server can't check any of it: a serial
 * can be copied from anywhere and a position typed in. It keeps the password from
 * whoever only browses, and `guest-wifi-reveal-budget.ts` slows down whoever lies.
 * See "A speed bump, not a lock" in docs/product/gym-guest-wifi.md.
 */
export const WhereaboutsSchema = z.object({
  heardBoards: z
    .array(
      z.object({
        boardType: BoardNameSchema,
        observedSerialNumber: z.string().trim().min(1).max(64).transform(normalizeSerial),
      }),
    )
    .max(MAX_HEARD_BOARDS)
    .nullish(),
  position: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).nullish(),
});

type Whereabouts = z.infer<typeof WhereaboutsSchema>;
type Gym = Pick<typeof gyms.$inferSelect, 'id' | 'latitude' | 'longitude'>;

export const saysWhere = ({ heardBoards, position }: Whereabouts): boolean =>
  Boolean(position) || Boolean(heardBoards?.length);

/** Near the gym's own pin. Only a gym that its staff run gets here, and everybody is shown the exact pin of one. */
function isNear({ latitude, longitude }: Gym, position: Whereabouts['position']): boolean {
  return (
    position != null &&
    latitude !== null &&
    longitude !== null &&
    distanceMeters(position, { latitude, longitude }) <= PROXIMITY_MATCH_RADIUS_METERS
  );
}

/**
 * Whether one of these is a live board linked to this gym now. Makers reuse serials, within
 * a board type and across gyms, so a board elsewhere with the same serial says nothing, and
 * neither does one of another type at this gym.
 */
async function hearsBoardOf(gymId: number, heardBoards: Whereabouts['heardBoards']): Promise<boolean> {
  if (!heardBoards?.length) {
    return false;
  }
  const [board] = await withoutQueryValues(
    db
      .select({ id: userBoards.id })
      .from(userBoards)
      .where(
        and(
          eq(userBoards.gymId, gymId),
          isNull(userBoards.deletedAt),
          or(
            ...heardBoards.map(({ boardType, observedSerialNumber }) =>
              and(eq(userBoards.boardType, boardType), eq(userBoards.serialNumber, observedSerialNumber)),
            ),
          ),
        ),
      )
      .limit(1),
  );
  return board !== undefined;
}

export async function isAtGym(gym: Gym, { heardBoards, position }: Whereabouts): Promise<boolean> {
  return isNear(gym, position) || hearsBoardOf(gym.id, heardBoards);
}
