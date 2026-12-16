import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import { CLIMB_RULE_FILTER_TOKENS } from '@boardsesh/shared-schema';

type Bind = string | number | null;
type PushCondition = (clause: string, ...binds: Bind[]) => void;

const FILTERABLE_TOKENS: ReadonlySet<string> = new Set(CLIMB_RULE_FILTER_TOKENS);

/**
 * The climb-rule filter (#5533) over the synced `characteristics` column,
 * mirroring `climbRuleConditions` in packages/db/src/queries/climbs/climb-rule-filter.ts:
 * keep a climb carrying ANY of the requested tokens. The column is JSON text on
 * the device (the pull client JSON.stringifies the text[]), so the overlap is a
 * json_each EXISTS. NULL or malformed JSON yields no rows, so a climb without
 * rules never matches, like the server's `NULL && …`.
 *
 * Tokens are cut to the known rule set, as the server's mapper does, so a stale
 * stored filter cannot make the two disagree. A request whose tokens are all
 * unknown applies no filter, the same as the server.
 */
export function pushClimbRuleFilterLocal(
  input: Pick<ClimbSearchInput, 'characteristicsAny'>,
  push: PushCondition,
): void {
  const tokens = Array.from(new Set((input.characteristicsAny ?? []).filter((token) => FILTERABLE_TOKENS.has(token))));
  if (tokens.length === 0) {
    return;
  }
  const placeholders = tokens.map(() => '?').join(', ');
  push(
    `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(c.characteristics) THEN c.characteristics END) rule WHERE rule.value IN (${placeholders}))`,
    ...tokens,
  );
}
