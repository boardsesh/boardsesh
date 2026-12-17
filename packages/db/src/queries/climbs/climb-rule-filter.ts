import { sql, type SQL } from 'drizzle-orm';
import {
  CLIMB_RULE_FILTER_TOKENS,
  NO_MATCH_TRAILING_SQL_PATTERN,
  usesAuroraNoMatchDescription,
} from '@boardsesh/shared-schema';
import { boardClimbs } from '../../schema/index';

/**
 * The climb-rule filter (#5533): keep climbs whose `characteristics` carry ANY
 * of the requested tokens. One array-overlap test on the row itself, so it
 * needs no join and reads the same on the standard and stats-driven search
 * paths. No index serves it (migration 0250 dropped the unused GIN index): it
 * narrows rows the board/layout predicates already found. A NULL array
 * overlaps nothing, so a climb with no rules never matches on that test.
 *
 * The one exception is No matching on a board that still carries the rule in
 * its description (Kilter, Tension and the other Aurora boards). An older
 * catalog climb with NULL `characteristics` and "No match" in its prose shows
 * as No matching through `resolveClimbNoMatch`, so the filter keeps it too. An
 * explicit array, `[]` included, is authoritative and skips the fallback, and
 * MoonBoard, Woods and spray prose never counts.
 *
 * The offline mirror is `pushClimbRuleFilterLocal` in
 * packages/mobile/src/db/queries/climb-rule-filter-local.ts; the two must agree.
 */
export function climbRuleConditions(characteristicsAny: readonly string[] | undefined, boardName: string): SQL[] {
  if (!characteristicsAny || characteristicsAny.length === 0) {
    return [];
  }
  const overlap = sql`${boardClimbs.characteristics} && ARRAY[${sql.join(
    characteristicsAny.map((token) => sql`${token}`),
    sql`, `,
  )}]::text[]`;
  if (!characteristicsAny.includes('no_match') || !usesAuroraNoMatchDescription(boardName)) {
    return [overlap];
  }
  return [sql`(${overlap} OR (${boardClimbs.characteristics} IS NULL AND ${noMatchDescriptionSql()}))`];
}

/**
 * Both halves of `isNoMatchClimb` in Postgres: Aurora's leading "No match"
 * marker, and the declaration appended after the setter's prose.
 */
function noMatchDescriptionSql(): SQL {
  const description = sql`COALESCE(${boardClimbs.description}, '')`;
  return sql`(LOWER(${description}) LIKE 'no match%' OR ${description} ~* ${NO_MATCH_TRAILING_SQL_PATTERN})`;
}

const FILTERABLE_TOKENS: ReadonlySet<string> = new Set(CLIMB_RULE_FILTER_TOKENS);

/**
 * The tokens a search filters by: known rule tokens only, deduped and sorted, so
 * the same selection always builds the same predicate and search-cache key.
 * Undefined for none. The GraphQL validator already rejects unknown tokens; this
 * keeps a direct caller (the web search, a script) to the same set.
 */
export function normalizeCharacteristicsAny(raw: readonly string[] | null | undefined): string[] | undefined {
  if (!raw || raw.length === 0) {
    return undefined;
  }
  const tokens = Array.from(new Set(raw.filter((token) => FILTERABLE_TOKENS.has(token)))).sort();
  return tokens.length > 0 ? tokens : undefined;
}
