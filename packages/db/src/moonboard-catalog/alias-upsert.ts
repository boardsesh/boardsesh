import { sql } from 'drizzle-orm';
import { MOONBOARD_VARIANT_ALIAS_SOURCE_PATTERN } from '../moonboard/variant-alias.js';
import { boardClimbAliases } from '../schema/boards/unified.js';

/**
 * Update fields used when a catalog rerun repairs an existing alias target.
 *
 * `source` normally keeps the alias's first origin. A variant alias is the one
 * exception: it carries the variant's method, which the logbook import reads
 * to note which version a climber logged. An alias the variant rule repoints
 * (an old self-alias, or an id alias an earlier import wrote) takes the
 * variant source, and a variant alias rewritten as an ordinary one drops it,
 * so no tick is noted as a variant it no longer is.
 */
export function catalogAliasConflictUpdate() {
  return {
    canonicalUuid: sql`excluded.canonical_uuid`,
    lastSeenAt: sql`now()`,
    source: sql`CASE
      WHEN excluded.source LIKE ${MOONBOARD_VARIANT_ALIAS_SOURCE_PATTERN}
        OR ${boardClimbAliases.source} LIKE ${MOONBOARD_VARIANT_ALIAS_SOURCE_PATTERN}
      THEN excluded.source
      ELSE ${boardClimbAliases.source}
    END`,
  };
}
