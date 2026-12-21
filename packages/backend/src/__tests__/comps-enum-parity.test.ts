import { describe, it, expect } from 'vite-plus/test';
import { Kind, parse } from 'graphql';
import { sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { typeDefs } from '@boardsesh/shared-schema';
import {
  CATEGORY_FORMATS,
  CATEGORY_STATUSES,
  COMP_STATUSES,
  ENTRANT_REGISTRATION_STATUSES,
  RUNG_STATES,
  SCORE_EVENT_KINDS,
  STAFF_ROLES,
} from '@boardsesh/comp-scoring';
import { db } from '../db/client';

/**
 * The comp status and kind unions are spelled three times: Postgres enums
 * (packages/db), GraphQL enums (packages/shared-schema) and the scoring
 * package's arrays (@boardsesh/comp-scoring), which the epic's contracts name
 * as the source. This pins all three to the package, values and order alike.
 */

const UNIONS = [
  { pgEnum: dbSchema.compStatusEnum, contract: COMP_STATUSES, graphqlEnum: 'CompStatus' },
  { pgEnum: dbSchema.compCategoryStatusEnum, contract: CATEGORY_STATUSES, graphqlEnum: 'CompCategoryStatus' },
  { pgEnum: dbSchema.compCategoryFormatEnum, contract: CATEGORY_FORMATS, graphqlEnum: 'CompCategoryFormat' },
  { pgEnum: dbSchema.compRungStateEnum, contract: RUNG_STATES, graphqlEnum: 'CompRungState' },
  {
    pgEnum: dbSchema.compEntrantStatusEnum,
    contract: ENTRANT_REGISTRATION_STATUSES,
    graphqlEnum: 'CompEntrantStatus',
  },
  { pgEnum: dbSchema.compStaffRoleEnum, contract: STAFF_ROLES, graphqlEnum: 'CompStaffRole' },
  // Score events have no GraphQL enum until slice 3 adds the events API.
  { pgEnum: dbSchema.compScoreEventKindEnum, contract: SCORE_EVENT_KINDS, graphqlEnum: null },
] as const;

function graphqlEnumValues(): Map<string, string[]> {
  const document = parse(typeDefs.join('\n'));
  const valuesByEnum = new Map<string, string[]>();
  for (const definition of document.definitions) {
    if (definition.kind === Kind.ENUM_TYPE_DEFINITION) {
      valuesByEnum.set(
        definition.name.value,
        (definition.values ?? []).map((value) => value.name.value),
      );
    }
  }
  return valuesByEnum;
}

describe('comp unions match @boardsesh/comp-scoring', () => {
  it.each(UNIONS)('$pgEnum.enumName in the Drizzle schema', ({ pgEnum, contract }) => {
    expect(pgEnum.enumValues).toEqual([...contract]);
  });

  it.each(UNIONS)('$pgEnum.enumName in the migrated database', async ({ pgEnum, contract }) => {
    const rows = await db.execute<{ label: string }>(sql`
      SELECT enum_value.enumlabel AS label
      FROM pg_enum AS enum_value
      JOIN pg_type AS enum_type ON enum_type.oid = enum_value.enumtypid
      WHERE enum_type.typname = ${pgEnum.enumName}
      ORDER BY enum_value.enumsortorder
    `);
    expect(rows.map((row) => row.label)).toEqual([...contract]);
  });

  it.each(UNIONS.filter((union) => union.graphqlEnum !== null))(
    '$graphqlEnum in the GraphQL schema',
    ({ graphqlEnum, contract }) => {
      expect(graphqlEnumValues().get(graphqlEnum ?? '')).toEqual([...contract]);
    },
  );
});
