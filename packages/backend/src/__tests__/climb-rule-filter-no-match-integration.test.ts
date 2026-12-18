import { afterAll, beforeAll, describe, expect, it } from 'vite-plus/test';
import { and, inArray, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { createClimbFilters, type BoardRouteParams } from '@boardsesh/db/queries';
import { isNoMatchClimb, resolveClimbNoMatch } from '@boardsesh/shared-schema';
import { db } from '../db/client';

// The No matching rule filter against real Postgres (#8831 review): an older
// Aurora climb with NULL characteristics and "No match" in its description shows
// as No matching through resolveClimbNoMatch, so the search filter must keep it.
// An explicit [] stays authoritative, and MoonBoard prose never counts.
//
// FIXTURE_RUN_ID keeps rows unique across parallel workers sharing the worker DB.

const FIXTURE_RUN_ID = crypto.randomUUID().slice(0, 8);
const id = (name: string) => `nm8831-${name}-${FIXTURE_RUN_ID}`;

const ROWS = [
  { uuid: id('prose'), board: 'kilter', layout: 1, characteristics: null, description: 'No match\nHigh start' },
  { uuid: id('trail'), board: 'kilter', layout: 1, characteristics: null, description: 'Kick board off. No matching.' },
  { uuid: id('empty'), board: 'kilter', layout: 1, characteristics: [], description: 'No match\nHigh start' },
  { uuid: id('struct'), board: 'kilter', layout: 1, characteristics: ['no_match'], description: '' },
  { uuid: id('plain'), board: 'kilter', layout: 1, characteristics: null, description: 'Crimpy start' },
  { uuid: id('moon'), board: 'moonboard', layout: 2, characteristics: null, description: 'No match\nHigh start' },
] as const;

const kilter: BoardRouteParams = { board_name: 'kilter', layout_id: 1, size_id: 10, set_ids: [1], angle: 40 };
const moonBoard: BoardRouteParams = { board_name: 'moonboard', layout_id: 2, size_id: 1, set_ids: [1], angle: 40 };

async function matching(params: BoardRouteParams, characteristicsAny: string[]): Promise<string[]> {
  const { climbRuleConditions } = createClimbFilters(params, { characteristicsAny });
  const rows = await db
    .select({ uuid: dbSchema.boardClimbs.uuid })
    .from(dbSchema.boardClimbs)
    .where(
      and(
        inArray(
          dbSchema.boardClimbs.uuid,
          ROWS.map((row) => row.uuid),
        ),
        sql`${dbSchema.boardClimbs.boardType} = ${params.board_name}`,
        ...climbRuleConditions,
      ),
    );
  return rows.map((row) => row.uuid).sort();
}

describe('climb rule filter: No matching description fallback', () => {
  beforeAll(async () => {
    for (const row of ROWS) {
      const characteristics =
        row.characteristics === null
          ? sql`NULL`
          : sql`ARRAY[${sql.join(
              row.characteristics.map((token) => sql`${token}`),
              sql`, `,
            )}]::text[]`;
      await db.execute(sql`
        INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, is_listed, description, characteristics)
        VALUES (${row.uuid}, ${row.board}, ${row.layout}, 'setter', ${row.uuid}, 'p1', true, ${row.description}, ${characteristics})
        ON CONFLICT (uuid) DO NOTHING
      `);
    }
  });

  afterAll(async () => {
    await db.delete(dbSchema.boardClimbs).where(
      inArray(
        dbSchema.boardClimbs.uuid,
        ROWS.map((row) => row.uuid),
      ),
    );
  });

  it('keeps Kilter prose-only no-match climbs and drops an explicit []', async () => {
    const result = await matching(kilter, ['no_match']);
    expect(result).toEqual([id('prose'), id('struct'), id('trail')].sort());
    for (const row of ROWS.filter((candidate) => candidate.board === 'kilter')) {
      expect(result.includes(row.uuid)).toBe(resolveClimbNoMatch('kilter', row.characteristics, row.description));
    }
  });

  it('never counts MoonBoard prose', async () => {
    expect(await matching(moonBoard, ['no_match'])).toEqual([]);
  });

  it('skips the fallback when No matching is not selected', async () => {
    expect(await matching(kilter, ['method_footless'])).toEqual([]);
  });

  it('agrees with isNoMatchClimb on the trailing forms', async () => {
    const probes = ['Low start - no match', 'Low start-no match', 'Sit start\n  no match ', 'Nomatcher'];
    for (const description of probes) {
      await db.execute(sql`UPDATE board_climbs SET description = ${description} WHERE uuid = ${id('plain')}`);
      const result = await matching(kilter, ['no_match']);
      expect(result.includes(id('plain')), description).toBe(isNoMatchClimb(description));
    }
  });
});
