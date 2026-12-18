import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import { CLIMB_RULE_FILTER_TOKENS, usesAuroraNoMatchDescription } from '@boardsesh/shared-schema';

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
 * No matching on an Aurora board also keeps a climb whose `characteristics` is
 * NULL and whose description declares the rule, as the server and
 * `resolveClimbNoMatch` do. An explicit array, `[]` included, skips that.
 *
 * Tokens are cut to the known rule set, as the server's mapper does, so a stale
 * stored filter cannot make the two disagree. A request whose tokens are all
 * unknown applies no filter, the same as the server.
 */
export function pushClimbRuleFilterLocal(
  input: Pick<ClimbSearchInput, 'characteristicsAny'>,
  boardType: string,
  push: PushCondition,
): void {
  const tokens = Array.from(new Set((input.characteristicsAny ?? []).filter((token) => FILTERABLE_TOKENS.has(token))));
  if (tokens.length === 0) {
    return;
  }
  const placeholders = tokens.map(() => '?').join(', ');
  const overlap = `EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(c.characteristics) THEN c.characteristics END) rule WHERE rule.value IN (${placeholders}))`;
  if (!tokens.includes('no_match') || !usesAuroraNoMatchDescription(boardType)) {
    push(overlap, ...tokens);
    return;
  }
  push(`(${overlap} OR (c.characteristics IS NULL AND ${NO_MATCH_DESCRIPTION_SQL}))`, ...tokens);
}

/** Whitespace SQLite's trim functions should strip: space, tab, newline, carriage return. */
const SPACE = `' ' || char(9, 10, 13)`;

/**
 * `isNoMatchClimb` without a regex engine (SQLite has no REGEXP by default).
 *
 * Leading form: the description starts with "no match" (LIKE is
 * case-insensitive for ASCII). Trailing form, mirroring NO_MATCH_TRAILING:
 * strip trailing `[.!?;,\s]`, require the text to end in one of the nine
 * spellings `no match` / `no-match` / `nomatch` + `` / `ing` / `es`, and require
 * what precedes it, once spaces, tabs and CRs are trimmed, to be empty, to end in
 * a sentence opener (`\n . ! ? ; ) ]`) or to end in whitespace then `-`.
 * Known gap: JS allows a tab or newline inside "no match"; this does not.
 */
const NO_MATCH_DESCRIPTION_SQL = `(
  LOWER(COALESCE(c.description, '')) LIKE 'no match%'
  OR EXISTS (
    SELECT 1
    FROM (
      SELECT RTRIM(substr(tail.text, 1, length(tail.text) - length(spelling.column1)), ' ' || char(9, 13)) AS head
      FROM (SELECT LOWER(RTRIM(COALESCE(c.description, ''), '.!?;,' || ${SPACE})) AS text) tail,
        (VALUES ('no match'), ('no-match'), ('nomatch'), ('no matching'), ('no-matching'), ('nomatching'),
          ('no matches'), ('no-matches'), ('nomatches')) spelling
      WHERE length(tail.text) >= length(spelling.column1)
        AND substr(tail.text, -length(spelling.column1)) = spelling.column1
    ) before
    WHERE RTRIM(before.head, ${SPACE}) = ''
      OR substr(before.head, -1) IN (char(10), '.', '!', '?', ';', ')', ']')
      OR (substr(before.head, -1) = '-' AND substr(before.head, -2, 1) IN (' ', char(9), char(10), char(13)))
  )
)`;
