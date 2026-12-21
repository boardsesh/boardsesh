import { DatabaseSync } from 'node:sqlite';
import {
  requireCondition,
  snapshotClimbExists,
  timestampMicros,
  verifyArtifact,
} from '../../packages/db/scripts/load-board-snapshots-verify';
import { ARTIFACT_SCHEMA_VERSION } from '../../packages/shared/offline-sync/src/db/migrations';
import { type SnapshotTableStats } from '../../packages/shared/offline-sync/src/sync/snapshot-manifest';

export { requireCondition, timestampMicros };

const CURSOR_COLUMNS = {
  board_climbs: 'updated_at',
  board_climb_stats: 'updated_at',
  board_climb_grades: 'computed_at',
} as const;

export type ArtifactToVerify = {
  privacyVersion?: number;
  key: string;
  url: string;
  bytes: number;
  uncompressedBytes?: number;
  contentEncoding: 'gzip' | 'identity';
  builtAt: string;
  schemaVersion: number;
  tables: Record<string, { rowCount: number } | SnapshotTableStats>;
  boardType?: string;
  layoutId?: number;
  /** Grades are checked against this verified main artifact, without loading UUIDs into memory. */
  mainArtifactKey?: string;
};

/** Required tables come only from code-owned allowlists; no remote table name enters SQL. */
export function verifySqlite(
  filePath: string,
  artifact: ArtifactToVerify,
  catalog: boolean,
  mainArtifactPath?: string,
): void {
  const database = new DatabaseSync(filePath, { readOnly: true });
  try {
    if (catalog) {
      verifyArtifact(database, artifact, { kind: 'catalog' });
      return;
    }
    const { boardType, layoutId } = artifact;
    requireCondition(boardType !== undefined && layoutId !== undefined, `${artifact.key}: missing layout scope`);
    requireCondition(artifact.schemaVersion >= ARTIFACT_SCHEMA_VERSION, `${artifact.key}: stale artifact schema`);
    const grades = artifact.key.endsWith('-grades.db');
    const { allowedTables, metaRows, replay } = verifyArtifact(
      database,
      artifact,
      grades
        ? { kind: 'grades', boardType, layoutId, mainArtifactPath: mainArtifactPath ?? '' }
        : { kind: 'layout', boardType, layoutId },
    );
    const child = grades ? 'board_climb_grades' : 'board_climb_stats';
    const missingClimbs = database
      .prepare(`SELECT count(*) AS count FROM ${child} WHERE NOT ${snapshotClimbExists(child)}`)
      .get()?.count;
    requireCondition(
      missingClimbs === 0,
      `${artifact.key}: ${grades ? 'grades' : 'stats'} reference climbs outside this layout`,
    );
    for (const tableName of allowedTables) {
      const meta = metaRows.find((row) => row.table_name === tableName)!;
      const expected = artifact.tables[tableName];
      requireCondition('watermarkUpdatedAt' in expected, `${artifact.key}: missing table watermark`);
      const expectedMicros = timestampMicros(expected.watermarkUpdatedAt);
      requireCondition(
        timestampMicros(String(meta.watermark_updated_at)) === expectedMicros &&
          String(meta.watermark_sync_seq) === expected.watermarkSyncSeq,
        `${artifact.key}: manifest/meta watermark mismatch for ${tableName}`,
      );
      const cursorColumn = CURSOR_COLUMNS[tableName as keyof typeof CURSOR_COLUMNS];
      let maximumMicros = 0n;
      let maximumSeq = 0n;
      for (const row of database
        .prepare(`SELECT ${cursorColumn} AS cursor, CAST(sync_seq AS TEXT) AS seq FROM ${tableName}`)
        .iterate()) {
        const micros = timestampMicros(String(row.cursor));
        requireCondition(/^\d+$/.test(String(row.seq)), `${artifact.key}: invalid sync sequence`);
        const syncSeq = BigInt(String(row.seq));
        if (micros > maximumMicros || (micros === maximumMicros && syncSeq > maximumSeq)) {
          maximumMicros = micros;
          maximumSeq = syncSeq;
        }
      }
      requireCondition(
        maximumMicros === expectedMicros && maximumSeq === BigInt(expected.watermarkSyncSeq),
        `${artifact.key}: watermark does not match actual ${tableName} rows`,
      );
    }
    const liveMain = artifact.key.startsWith('board-snapshots/v1-gzip/') && !grades;
    requireCondition(!liveMain || replay, `${artifact.key}: missing live deletion replay boundary`);
    if (replay) {
      requireCondition(
        String(replay.watermark_sync_seq) === '0' &&
          timestampMicros(String(replay.watermark_updated_at)) <= timestampMicros(artifact.builtAt),
        `${artifact.key}: invalid deletion replay boundary`,
      );
    }
  } finally {
    database.close();
  }
}
