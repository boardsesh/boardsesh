import { lightRanking, type LightSignal } from '@boardsesh/active-holds';
import { effectiveStatsSql, type JoinAndWhere } from './search-climbs-local';

export type LitCandidate = {
  uuid: string;
  frames: string;
  setAngle: number | null;
  sameHolds: number;
  supportScore: number;
};

// Reward well-travelled climbs. Use log-sized bands so this also
// works on SQLite builds without the optional math extension.
const popularityBonus =
  'CASE ' +
  Array.from(
    { length: 16 },
    (_, index) => `WHEN popularity >= ${2 ** (16 - index) - 1} THEN ${(16 - index) * 0.76}`,
  ).join(' ') +
  ' ELSE 0 END';

export function litHoldCandidates(
  { joinSql, joinBinds, whereSql, whereBinds }: JoinAndWhere,
  selected: ReadonlySet<number>,
  allowed: ReadonlySet<number>,
  roles: readonly string[],
  { boardName, angleBound }: { boardName: string; angleBound: boolean },
  evidence?: readonly LightSignal[],
) {
  const popularity = effectiveStatsSql('ascensionist_count', angleBound, boardName);
  const ranking = evidence && lightRanking(evidence);
  // Reject unrelated climbs before splitting frames or checking the kit.
  // The complete p…r token keeps e.g. p1 distinct from p10.
  const overlaps = ranking?.anchors.map(() => '(instr(c.frames, ?) > 0)').join(' + ');
  const prefilter = overlaps ? `(${overlaps}) >= 3 AND` : '';
  const scores = ranking
    ? `(shared = ? AND placements = shared) AS sameHolds,
        (support - 0.8 * placements + ${popularityBonus}) AS supportScore`
    : '0 AS sameHolds, 0 AS supportScore';
  // Validate every placement and role before limiting the results. Group
  // by position first so repeated roles cannot inflate the match count.
  const sql = `WITH positions AS (
    SELECT c.uuid, c.frames, c.angle AS setAngle, ${popularity} AS popularity,
           CAST(token.value AS INTEGER) AS placement,
           min(substr(token.value, 1, instr(token.value, 'r') - 1) IN (SELECT value FROM json_each(?))
               AND substr(token.value, instr(token.value, 'r')) IN (SELECT value FROM json_each(?))) AS valid
    FROM board_climbs c
    ${joinSql}
    CROSS JOIN json_each('[' || replace(json_quote(substr(c.frames, 2)), 'p', '","') || ']') AS token
    WHERE ${prefilter} (${whereSql}) AND substr(c.frames, 1, 1) = 'p'
    GROUP BY c.uuid, CAST(token.value AS INTEGER)
  ), candidates AS (
    SELECT uuid, frames, setAngle, popularity, count(*) AS placements,
           count(*) FILTER (WHERE placement IN (SELECT value FROM json_each(?))) AS shared,
           sum(coalesce(json_extract(?, '$."' || placement || '"'), 0)) AS support
    FROM positions
    GROUP BY uuid
    HAVING min(valid) AND shared >= ?
  )
  SELECT uuid, frames, setAngle, ${scores} FROM candidates
  ORDER BY sameHolds DESC, supportScore DESC, placements ASC, popularity DESC, uuid DESC
  LIMIT 5`;
  const params = [
    JSON.stringify([...allowed].map(String)),
    JSON.stringify(roles.map((role) => `r${role}`)),
    ...joinBinds,
    ...(ranking?.anchors.map((id) => `p${id}r`) ?? []),
    ...whereBinds,
    JSON.stringify([...selected]),
    JSON.stringify(ranking?.weights ?? {}),
    // Even a three-pick scan needs two visible rings plus a third
    // supporting light. Never suggest a climb from just one marked hold.
    ranking ? Math.max(2, selected.size - 2) : selected.size,
    ...(ranking ? [selected.size] : []),
  ];
  return { sql, params };
}
