import { and, eq, sql } from 'drizzle-orm';
import { aliasedTable } from 'drizzle-orm/alias';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import * as dbSchema from '@boardsesh/db/schema';

const inputAlias = aliasedTable(dbSchema.boardClimbAliases, 'ascent_input_climb_alias');
const queryBuilder = new QueryBuilder();

/** Both the requested climb and the logged tick may predate a dedup merge. */
export function ascentClimbUuidCondition(climbUuid: string) {
  const canonicalInput = queryBuilder
    .select({ canonicalUuid: inputAlias.canonicalUuid })
    .from(inputAlias)
    .where(and(eq(inputAlias.aliasUuid, climbUuid), eq(inputAlias.boardType, dbSchema.boardseshTicks.boardType)))
    .limit(1);
  return eq(
    sql`COALESCE(${dbSchema.boardClimbAliases.canonicalUuid}, ${dbSchema.boardseshTicks.climbUuid})`,
    sql`COALESCE((${canonicalInput}), ${climbUuid})`,
  );
}
