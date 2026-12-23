import { sql, type SQL } from 'drizzle-orm';

/**
 * Materialize the same 70% Boardsesh, 30% manufacturer star rating on a tick
 * recompute or an upstream import. A single known average stands on its own,
 * including a manufacturer rating published before the first ascent.
 *
 * Pass the new averages or totals being written. Postgres SET expressions see
 * the old row. Each operand occurs twice, so use simple column expressions.
 */
export function blendedQualityAverageSql(args: {
  upstreamQualityAverage: SQL;
  boardseshQualitySum: SQL;
  boardseshQualityCount: SQL;
}): SQL {
  const { upstreamQualityAverage, boardseshQualitySum, boardseshQualityCount } = args;
  const nativeAverage = sql`((${boardseshQualitySum})::double precision / NULLIF(${boardseshQualityCount}, 0))`;
  // Legacy MoonBoard snapshots used zero for unrated. Keep the raw source intact.
  const manufacturerAverage = sql`NULLIF(${upstreamQualityAverage}, 0)`;
  return sql`COALESCE(
    (7 * ${nativeAverage} + 3 * ${manufacturerAverage}) / 10,
    ${nativeAverage},
    ${manufacturerAverage}
  )`;
}

/**
 * Count the inputs to a public rating. Manufacturers publish a single average
 * without a vote count, so count it once, even before the first recorded send.
 * This count only gates display. It never determines the blend.
 */
export function qualityInputCountSql(args: { upstreamQualityAverage: SQL; boardseshQualityCount: SQL }): SQL {
  return sql`COALESCE(${args.boardseshQualityCount}, 0)
    + CASE WHEN ${args.upstreamQualityAverage} > 0 THEN 1 ELSE 0 END`;
}
