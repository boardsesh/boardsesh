import { DEFAULT_THRESHOLD, lightRanking, type FrameRanking, type LightSignal } from '@boardsesh/active-holds';
import { effectiveStatsSql, type JoinAndWhere } from './search-climbs-local';

export type LitCandidate = {
  uuid: string;
  name?: string;
  frames: string;
  setAngle: number | null;
  fallback: number;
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
  {
    boardName,
    angleBound,
    frame,
    title,
  }: {
    boardName: string;
    angleBound: boolean;
    frame?: FrameRanking;
    title?: { left: string[]; right: string[]; exact: string[] };
  },
  evidence?: readonly LightSignal[],
  history?: ReadonlyMap<string, number>,
) {
  const popularity = effectiveStatsSql('ascensionist_count', angleBound, boardName);
  if (title && (selected.size || frame || evidence || history || !title.left.length || !title.right.length)) {
    throw new Error('A visible title needs a separate name search');
  }
  // Frame suggestions have no selected lights. The shortlist must still
  // contain two distinct positions from the strongest five in the frame.
  if (frame && (boardName !== 'moonboard' || selected.size || evidence || history)) {
    throw new Error('Frame suggestions require an unmarked MoonBoard');
  }
  const ranking = frame ?? (evidence && lightRanking(evidence));
  // A second, bounded lookup starts at the recorded UUIDs, then uses
  // the catalogue primary key. All visibility and kit filters still apply.
  const restricted = !!history && !!evidence;
  const required = ranking ? Math.max(2, selected.size - 2) : selected.size;
  // A busy scan can include several reflections. Only relax the catalogue
  // search when every mark has a strong reading in the retained evidence.
  // Keep these rows behind all normal results before applying the SQL limit.
  const fallbackMinimum = Math.max(5, Math.ceil(selected.size / 2));
  const allowFallback =
    !restricted &&
    required > fallbackMinimum &&
    evidence &&
    [...selected].every((id) => evidence.some(({ holdId, score }) => holdId === id && score >= DEFAULT_THRESHOLD));
  const strong = restricted
    ? evidence
        .slice(0, 5)
        .filter(({ score, holdId }) => score >= DEFAULT_THRESHOLD && selected.has(holdId))
        .map(({ holdId }) => holdId)
    : [];
  const anchors = restricted ? undefined : ranking?.anchors;
  // Reject unrelated climbs before splitting frames or checking the kit.
  // The complete p…r token keeps e.g. p1 distinct from p10.
  const overlaps = anchors?.map(() => '(instr(c.frames, ?) > 0)').join(' + ');
  // Check names before expanding any holds. Keep image text in local
  // parameters only, including when it contains SQL wildcard characters.
  const anchorFilter = anchors ? `(${overlaps || '0'}) >= ${frame ? 2 : 3} AND` : '';
  const prefilter = title
    ? `(substr(c.name, 1, 5) COLLATE NOCASE IN (SELECT value FROM json_each(?))
       OR substr(c.name, -5) COLLATE NOCASE IN (SELECT value FROM json_each(?))) AND`
    : anchorFilter;
  // On the short UUID list, count both sets of anchors after grouping positions.
  // A regular dim match still earns a bonus. Only strong picks loosen the minimum.
  const historyScores = restricted
    ? `, max(bonus) AS bonus,
        count(*) FILTER (WHERE placement IN (SELECT value FROM json_each(?))) AS anchors,
        count(*) FILTER (WHERE placement IN (SELECT value FROM json_each(?))) AS strong`
    : '';
  const matches = restricted ? '((anchors >= 3 AND shared >= ?) OR (strong >= 2 AND shared >= ?))' : 'shared >= ?';
  const sameHolds = frame ? '0' : '(shared = ? AND placements = shared)';
  const scores = ranking
    ? `${sameHolds} AS sameHolds,
        (support - 0.8 * placements + ${popularityBonus}${restricted ? ' + bonus' : ''}) AS supportScore`
    : '0 AS sameHolds, 0 AS supportScore';
  // Validate every placement and role before limiting the results. Group
  // by position first so repeated roles cannot inflate the match count.
  const sql = `WITH positions AS (
    SELECT c.uuid, ${title ? 'c.name,' : ''} c.frames, c.angle AS setAngle, ${popularity} AS popularity,
           CAST(token.value AS INTEGER) AS placement,
           min(substr(token.value, 1, instr(token.value, 'r') - 1) IN (SELECT value FROM json_each(?))
               AND substr(token.value, instr(token.value, 'r')) IN (SELECT value FROM json_each(?))) AS valid
           ${restricted ? ', hint.value AS bonus' : ''}
    FROM ${restricted ? 'json_each(?) AS hint CROSS JOIN ' : ''}board_climbs c
    ${joinSql}
    CROSS JOIN json_each('[' || replace(json_quote(substr(c.frames, 2)), 'p', '","') || ']') AS token
    WHERE ${restricted ? 'c.uuid = hint.key AND' : ''} ${prefilter} (${whereSql}) AND substr(c.frames, 1, 1) = 'p'
    GROUP BY c.uuid, CAST(token.value AS INTEGER)
  ), candidates AS (
    SELECT uuid, ${title ? 'name,' : ''} frames, setAngle, popularity, count(*) AS placements,
           count(*) FILTER (WHERE placement IN (SELECT value FROM json_each(?))) AS shared,
           sum(coalesce(json_extract(?, '$."' || placement || '"'), 0)) AS support
           ${historyScores}
    FROM positions
    GROUP BY uuid
    HAVING min(valid) AND ${matches}
  )
  SELECT uuid, ${title ? 'name,' : ''} frames, setAngle, ${allowFallback ? '(shared < ?)' : '0'} AS fallback, ${scores} FROM candidates
  ORDER BY ${
    title
      ? '(name COLLATE NOCASE IN (SELECT value FROM json_each(?))) DESC, popularity DESC, uuid DESC LIMIT 200'
      : 'fallback ASC, sameHolds DESC, supportScore DESC, placements ASC, popularity DESC, uuid DESC LIMIT 5'
  }`;
  const params = [
    JSON.stringify([...allowed].map(String)),
    JSON.stringify(roles.map((role) => `r${role}`)),
    ...(restricted ? [JSON.stringify(Object.fromEntries(history))] : []),
    ...joinBinds,
    ...(title ? [JSON.stringify(title.left), JSON.stringify(title.right)] : []),
    ...(anchors?.map((id) => `p${id}r`) ?? []),
    ...whereBinds,
    JSON.stringify(frame?.anchors ?? [...selected]),
    JSON.stringify(ranking?.weights ?? {}),
    ...(restricted ? [JSON.stringify(ranking?.anchors ?? []), JSON.stringify(strong)] : []),
    allowFallback ? fallbackMinimum : required,
    // Recording history can also qualify with two strong lights and at most three omissions.
    ...(restricted ? [Math.max(2, Math.ceil(selected.size / 2), selected.size - 3)] : []),
    ...(allowFallback ? [required] : []),
    ...(ranking && !frame ? [selected.size] : []),
    ...(title ? [JSON.stringify(title.exact)] : []),
  ];
  return { sql, params };
}
