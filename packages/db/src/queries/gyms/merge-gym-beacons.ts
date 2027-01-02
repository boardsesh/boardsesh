import { sql, type SQLWrapper } from 'drizzle-orm';
import { executeRows } from '../../client/index';

/**
 * A merge's hand-off of the duplicates' beacons (docs/product/gym-beacons.md) to
 * the gym that is left. A device both gyms registered stays once, and the
 * canonical gym's own row wins. Gives back the ids that moved.
 */
export async function repointGymBeacons(
  commandDb: { execute(query: SQLWrapper | string): PromiseLike<unknown> },
  canonicalGymId: number,
  duplicateGymIdList: SQLWrapper,
): Promise<string[]> {
  await commandDb.execute(sql`
    DELETE FROM gym_beacons
     WHERE id IN (
       SELECT id
         FROM (
           SELECT id, row_number() OVER (
                    PARTITION BY kind, identity
                    ORDER BY (gym_id = ${canonicalGymId}) DESC, created_at, id
                  ) AS place
             FROM gym_beacons
            WHERE gym_id = ${canonicalGymId} OR gym_id IN (${duplicateGymIdList})
         ) ranked
        WHERE place > 1
     )
  `);
  const moved = await executeRows<{ id: string }>(
    commandDb,
    sql`
      UPDATE gym_beacons
         SET gym_id = ${canonicalGymId}
       WHERE gym_id IN (${duplicateGymIdList})
       RETURNING id
    `,
  );
  return moved.map(({ id }) => id);
}
