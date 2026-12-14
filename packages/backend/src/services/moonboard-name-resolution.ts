import { sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { rowsOf } from '@boardsesh/db/queries';
import type { MoonBoardClimbMatchMethod } from '@boardsesh/shared-schema';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

type MoonBoardNameMatchRow = {
  lookupKey: string;
  canonicalUuid: string;
  exactName: boolean;
  setterUsername: string | null;
  displayDifficulty: number | string | null;
};

export type MoonBoardNameCandidate = {
  climbUuid: string;
  /** False when only the `?` wildcard pattern matched this climb's name. */
  exactName: boolean;
  setter: string | null;
  difficultyId: number | null;
};

export type MoonBoardClimbMatch = {
  climbUuid: string;
  method: MoonBoardClimbMatchMethod;
};

export type MoonBoardNameLookup = {
  lookupKey: string;
  name: string;
  layoutId: number | null;
  angle: number;
};

// Applied to both the export's names and the catalogue's, so case, padding and
// curly-vs-straight apostrophes don't stop a match.
function normalizeProblemName(name: string): string {
  return name
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .toLowerCase();
}

// translate() swaps each curly quote for a straight one ('''''' is two straight
// apostrophes inside a SQL literal); \\s survives the template literal as \s.
const NORMALIZED_CLIMB_NAME_SQL = sql`lower(regexp_replace(translate(btrim(board_climbs.name), '\u2018\u2019', ''''''), '\\s+', ' ', 'g'))`;

export function nameLookupKey(name: string, layoutId: number | null, angle: number): string {
  return `${layoutId ?? '*'}:${angle}:${normalizeProblemName(name)}`;
}

// Moon's export writes every character Windows-1252 can't hold as "?", so
// "紙一重 -KAMI HITOE-" arrives as "??? -KAMI HITOE-" and "鏡花水月" as "????".
// Each "?" therefore stands for exactly one character that Windows-1252 can't
// encode (or a literal "?"), never an ordinary letter: "????" can match "鏡花水月"
// but not "WU 2". Windows-1252 holds ASCII, U+00A0-U+00FF and these 27 extras.
const WINDOWS_1252_EXTRA_CHARACTERS = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
const LOST_CHARACTER_PATTERN = `(\\?|[^\u0001-\u007F\u00A0-\u00FF${WINDOWS_1252_EXTRA_CHARACTERS}])`;

/**
 * Anchored Postgres regex for a name with "?" placeholders, or null when it has
 * none. Every other character must match literally.
 */
export function lossyNamePattern(normalizedName: string): string | null {
  if (!normalizedName.includes('?')) {
    return null;
  }
  const slots = [...normalizedName].map((character) =>
    character === '?' ? LOST_CHARACTER_PATTERN : character.replace(/[.^$*+?()[\]{}|\\]/g, '\\$&'),
  );
  return `^${slots.join('')}$`;
}

async function queryNameCandidates(
  db: DrizzleDb,
  lookups: MoonBoardNameLookup[],
  mode: 'exact' | 'pattern',
): Promise<MoonBoardNameMatchRow[]> {
  if (lookups.length === 0) {
    return [];
  }

  const lookupSql = sql.join(
    lookups.map((lookup) => {
      const normalizedName = normalizeProblemName(lookup.name);
      const lookupValue = mode === 'pattern' ? lossyNamePattern(normalizedName) : normalizedName;
      return sql`(${lookup.lookupKey}::text, ${normalizedName}::text, ${lookupValue}::text, ${lookup.layoutId}::integer, ${lookup.angle}::integer)`;
    }),
    sql`, `,
  );
  // Kept as two queries so the exact batch can hash-join on the name; a regex
  // in the same join would force a nested loop over every row in the file.
  const nameCondition =
    mode === 'exact'
      ? sql`${NORMALIZED_CLIMB_NAME_SQL} = name_input.lookup_value`
      : sql`${NORMALIZED_CLIMB_NAME_SQL} ~ name_input.lookup_value`;
  const matchResult = await db.execute<MoonBoardNameMatchRow>(sql`
    WITH name_input(lookup_key, lookup_name, lookup_value, layout_id, angle) AS (
      VALUES ${lookupSql}
    )
    SELECT DISTINCT
      name_input.lookup_key AS "lookupKey",
      COALESCE(board_climb_aliases.canonical_uuid, board_climbs.uuid) AS "canonicalUuid",
      ${NORMALIZED_CLIMB_NAME_SQL} = name_input.lookup_name AS "exactName",
      board_climbs.setter_username AS "setterUsername",
      board_climb_stats.display_difficulty AS "displayDifficulty"
    FROM name_input
    JOIN board_climbs
      ON board_climbs.board_type = 'moonboard'
     AND ${nameCondition}
     AND (name_input.layout_id IS NULL OR board_climbs.layout_id = name_input.layout_id)
     AND (board_climbs.angle IS NULL OR board_climbs.angle = name_input.angle)
    LEFT JOIN board_climb_aliases
      ON board_climb_aliases.board_type = 'moonboard'
     AND board_climb_aliases.alias_uuid = board_climbs.uuid
    LEFT JOIN board_climb_stats
      ON board_climb_stats.board_type = 'moonboard'
     AND board_climb_stats.climb_uuid = COALESCE(board_climb_aliases.canonical_uuid, board_climbs.uuid)
     AND board_climb_stats.angle = name_input.angle
  `);
  return rowsOf<MoonBoardNameMatchRow>(matchResult);
}

/**
 * Loads every catalogue climb that shares a row's name, at the row's angle and
 * within its layout when the export names one.
 */
export async function findNameCandidates(
  db: DrizzleDb,
  lookups: MoonBoardNameLookup[],
): Promise<Map<string, MoonBoardNameCandidate[]>> {
  const lossyLookups = lookups.filter((lookup) => lossyNamePattern(normalizeProblemName(lookup.name)) != null);
  const lossyKeys = new Set(lossyLookups.map((lookup) => lookup.lookupKey));
  const exactLookups = lookups.filter((lookup) => !lossyLookups.includes(lookup));
  const matches = [
    ...(await queryNameCandidates(db, exactLookups, 'exact')),
    ...(await queryNameCandidates(db, lossyLookups, 'pattern')),
  ];

  const candidatesByKey = new Map<string, MoonBoardNameCandidate[]>();
  for (const match of matches) {
    const candidates = candidatesByKey.get(match.lookupKey) ?? [];
    candidates.push({
      climbUuid: match.canonicalUuid,
      // A name with "?" may be one the export mangled, so even a literal match
      // (a catalogue climb really named "????") isn't trusted on name alone.
      exactName: match.exactName && !lossyKeys.has(match.lookupKey),
      setter: match.setterUsername,
      difficultyId: match.displayDifficulty == null ? null : Number(match.displayDifficulty),
    });
    candidatesByKey.set(match.lookupKey, candidates);
  }
  return candidatesByKey;
}

function normalizeSetterName(setter: string): string {
  return setter.trim().replace(/\s+/g, ' ').toLowerCase();
}

type NameMatchStrategy = {
  method: Exclude<MoonBoardClimbMatchMethod, 'id'>;
  /** Null when the row lacks the data this strategy needs. */
  accepts: (row: { setter?: string; difficultyId: number }) => ((candidate: MoonBoardNameCandidate) => boolean) | null;
};

// Most specific first. A strategy only wins when exactly one climb passes it, so
// "12 Monkeys" set twice by the same setter still needs the grade to pick one.
// The name-only fallback never trusts a wildcard match: without the grade,
// "wu ??" would happily pick "WU #1".
const NAME_MATCH_STRATEGIES: readonly NameMatchStrategy[] = [
  {
    method: 'nameSetterGrade',
    accepts: ({ setter, difficultyId }) => {
      if (!setter) {
        return null;
      }
      const normalizedSetter = normalizeSetterName(setter);
      return (candidate) =>
        candidate.difficultyId === difficultyId &&
        candidate.setter != null &&
        normalizeSetterName(candidate.setter) === normalizedSetter;
    },
  },
  {
    method: 'nameGrade',
    accepts:
      ({ difficultyId }) =>
      (candidate) =>
        candidate.difficultyId === difficultyId,
  },
  {
    method: 'name',
    accepts: () => (candidate) => candidate.exactName,
  },
];

/** Picks the climb a name-matched row refers to, or null when it stays ambiguous. */
export function pickClimbByName(
  candidates: readonly MoonBoardNameCandidate[],
  row: { setter?: string; difficultyId: number },
): MoonBoardClimbMatch | null {
  for (const strategy of NAME_MATCH_STRATEGIES) {
    const accepts = strategy.accepts(row);
    if (!accepts) {
      continue;
    }
    const climbUuids = new Set(candidates.filter(accepts).map((candidate) => candidate.climbUuid));
    if (climbUuids.size === 1) {
      return { climbUuid: [...climbUuids][0], method: strategy.method };
    }
  }
  return null;
}
