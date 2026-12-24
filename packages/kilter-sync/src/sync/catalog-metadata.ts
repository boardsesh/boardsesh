import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { boardClimbs } from '@boardsesh/db/schema';
import { mergeCatalogCharacteristicsSql } from '@boardsesh/db/queries';
import { CLIMB_CHARACTERISTICS, isNoMatchClimb } from '@boardsesh/shared-schema';

import type { KilterCatalogClimb } from '../api/kilter-rest';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** A changed climb, with the uuid of its own board_climbs row exactly as stored. */
export type CatalogMetadataUpdate = { storedUuid: string; climb: KilterCatalogClimb };

/**
 * Carry an edited name, description, setter or pace onto a climb Kilter owns.
 * Never touches holds, visibility or a climb authored in Boardsesh.
 *
 * Only for climbs a change request returned, except the few tagged with the wrong layout.
 * A full import leaves stored text alone: every row it rewrote would be sent to
 * every offline client, and we have not measured how many of the 441k differ.
 */
export async function refreshImportedMetadata(db: DrizzleDb, updates: CatalogMetadataUpdate[]): Promise<void> {
  if (updates.length === 0) {
    return;
  }
  // One value per row needs UPDATE … FROM a relation, which Drizzle's update()
  // cannot express for a bulk list.
  const incoming = updates.map(({ storedUuid, climb }) => ({
    uuid: storedUuid,
    name: climb.name,
    description: climb.description ?? '',
    setter_username: climb.username,
    frames_pace: climb.framesPace,
    characteristics: isNoMatchClimb(climb.description) ? [CLIMB_CHARACTERISTICS.NO_MATCH] : null,
  }));
  const characteristics = mergeCatalogCharacteristicsSql(boardClimbs.characteristics, sql`incoming.characteristics`, [
    CLIMB_CHARACTERISTICS.NO_MATCH,
  ]);
  const setterUsername = sql`COALESCE(incoming.setter_username, ${boardClimbs.setterUsername})`;
  await db.execute(sql`
    UPDATE ${boardClimbs}
       SET name = incoming.name, description = incoming.description,
           setter_username = ${setterUsername}, frames_pace = incoming.frames_pace,
           characteristics = ${characteristics}
      FROM jsonb_to_recordset(${JSON.stringify(incoming)}::jsonb)
        AS incoming(uuid text, name text, description text, setter_username text,
                    frames_pace integer, characteristics text[])
     WHERE ${boardClimbs.uuid} = incoming.uuid
       AND ${boardClimbs.boardType} = 'kilter'
       AND ${boardClimbs.userId} IS NULL AND ${boardClimbs.isBoardseshAuthored} = false
       AND ${boardClimbs.synced} = true
       AND (${boardClimbs.name}, COALESCE(${boardClimbs.description}, ''), ${boardClimbs.setterUsername},
            COALESCE(${boardClimbs.framesPace}, 0), ${boardClimbs.characteristics}) IS DISTINCT FROM
           (incoming.name, incoming.description, ${setterUsername}, incoming.frames_pace, ${characteristics})
  `);
}
