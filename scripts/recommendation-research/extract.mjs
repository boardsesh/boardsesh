/** Bounded, read-only research extract; raw rows stay in an ignored private folder. */
import { createHmac, randomBytes } from 'node:crypto';
import { readFile, open, chmod } from 'node:fs/promises';
import path from 'node:path';
import { withReplica } from './replica.mjs';

const outputPath = process.argv[2];
const privateRoot = path.resolve('.boardsesh/research-private');
const relativeOutput = outputPath ? path.relative(privateRoot, path.resolve(outputPath)) : '..';
if (!outputPath || relativeOutput === '..' || relativeOutput.startsWith('../') || path.isAbsolute(relativeOutput)) {
  throw new Error('Output must be inside ignored .boardsesh/research-private/');
}
const cohorts = JSON.parse(await readFile('.boardsesh/research-private/cohorts.json', 'utf8'));
const cutoffs = ['2026-10-30T00:00:00Z', '2026-11-13T00:00:00Z', '2026-11-27T00:00:00Z'];
const pseudonymKey = randomBytes(32);
const extract = await withReplica(async (transaction, guard) => {
  const boardTypes = [...new Set(cohorts.map((cohort) => cohort.board_type))];
  const angles = [...new Set(cohorts.map((cohort) => cohort.angle))];
  const catalog = await transaction`
    SELECT uuid, board_type, layout_id, setter_username, compatible_size_ids, required_set_ids,
      published_at, hold_fingerprint, angle
    FROM board_climbs
    WHERE board_type IN ${transaction(boardTypes)} AND is_listed AND NOT is_draft AND NOT is_hidden`;
  console.log(JSON.stringify({ stage: 'catalog', rows: catalog.length }));
  const stats = await transaction`
    SELECT climb_uuid,board_type,angle,display_difficulty,quality_average,ascensionist_count
    FROM board_climb_stats WHERE board_type IN ${transaction(boardTypes)} AND angle IN ${transaction(angles)}`;
  console.log(JSON.stringify({ stage: 'stats', rows: stats.length }));
  const setters = await transaction`SELECT board_type,setter_username,setter_score,updated_at
    FROM board_setter_stats WHERE board_type IN ${transaction(boardTypes)}`;
  const lights = await transaction`SELECT board_type,climb_uuid,send_count_30d,sender_count_30d,updated_at
    FROM board_climb_send_stats`;
  const ticks = await transaction`
    SELECT user_id, t.board_type, COALESCE(a.canonical_uuid,t.climb_uuid) AS climb_uuid,
      t.angle,t.status,t.difficulty,t.quality,t.climbed_at,t.created_at,t.updated_at,t.origin
    FROM boardsesh_ticks t LEFT JOIN board_climb_aliases a
      ON a.board_type=t.board_type AND a.alias_uuid=t.climb_uuid
    WHERE t.board_type IN ${transaction(boardTypes)} AND t.angle IN ${transaction(angles)}
      AND t.climbed_at < '2026-12-11'
      AND t.created_at < '2026-12-11'`;
  for (const tick of ticks) {
    tick.user_key = createHmac('sha256', pseudonymKey).update(tick.user_id).digest('hex').slice(0, 24);
    delete tick.user_id;
  }
  console.log(JSON.stringify({ stage: 'ticks', rows: ticks.length }));
  const history = [];
  const seenSnapshots = new Set();
  // Keep only latest as-of rows per cutoff, never a present-day feature fallback.
  // 28-day lookback bounds scans and explicitly excludes stale history.
  for (const cutoff of cutoffs) {
    for (const boardType of boardTypes) {
      const snapshots = await transaction`
        SELECT DISTINCT ON (climb_uuid,angle) climb_uuid,board_type,angle,
          display_difficulty,quality_average,ascensionist_count,created_at
        FROM board_climb_stats_history
        WHERE board_type=${boardType} AND angle IN ${transaction(angles)}
          AND created_at < ${cutoff}::timestamptz
          AND created_at >= ${cutoff}::timestamptz - INTERVAL '28 days'
        ORDER BY climb_uuid,angle,created_at DESC,id DESC`;
      for (const snapshot of snapshots) {
        const key = [snapshot.board_type, snapshot.climb_uuid, snapshot.angle, snapshot.created_at.toISOString()].join(
          '|',
        );
        if (!seenSnapshots.has(key)) {
          history.push(snapshot);
          seenSnapshots.add(key);
        }
      }
      console.log(JSON.stringify({ stage: 'history', boardType, cutoff, rows: snapshots.length }));
    }
  }
  return {
    snapshotAt: guard.snapshot_at,
    guard,
    cutoffs,
    cohorts,
    catalog,
    stats,
    setters,
    lights,
    ticks,
    history,
    extraction: {
      tickStart: null,
      tickEnd: '2026-12-11',
      historyLookbackDays: 28,
      pseudonymization: 'ephemeral keyed HMAC; key discarded',
      catalogEligibility: 'current public listed non-draft non-hidden; current aliases',
      angles,
      boardTypes,
    },
  };
});
// Serialize sections in bounded chunks rather than constructing a >512MB string.
const output = await open(outputPath, 'w', 0o600);
try {
  await output.write('{');
  let first = true;
  for (const [name, section] of Object.entries(extract)) {
    await output.write((first ? '' : ',') + JSON.stringify(name) + ':');
    first = false;
    if (Array.isArray(section)) {
      await output.write('[');
      for (let offset = 0; offset < section.length; offset += 5000) {
        const chunk = section
          .slice(offset, offset + 5000)
          .map((row) => JSON.stringify(row))
          .join(',');
        await output.write((offset ? ',' : '') + chunk);
      }
      await output.write(']');
    } else {
      await output.write(JSON.stringify(section));
    }
  }
  await output.write('}');
  console.log(JSON.stringify({ outputPath, bytes: (await output.stat()).size }));
} finally {
  await output.close();
}
await chmod(outputPath, 0o600);
