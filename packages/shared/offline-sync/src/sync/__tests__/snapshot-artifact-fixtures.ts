import { DatabaseSync } from 'node:sqlite';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../db/migrations';
import { SNAPSHOT_MANIFEST_FORMAT_VERSION } from '../snapshot-manifest';

const SNAPSHOT_META_DDL = `
CREATE TABLE IF NOT EXISTS snapshot_meta (
  table_name TEXT PRIMARY KEY,
  watermark_updated_at TEXT,
  watermark_sync_seq TEXT,
  row_count INTEGER,
  built_at TEXT,
  schema_version INTEGER,
  format_version INTEGER
);`;

export type Cursor = { updatedAt: string; syncSeq: string };

type ClimbInput = {
  uuid: string;
  boardType?: string;
  layoutId?: number;
  compatibleSizeIds: number[] | null;
  name?: string;
  updatedAt?: string;
  syncSeq?: number;
};

type StatInput = {
  climbUuid: string;
  boardType?: string;
  angle?: number;
  displayDifficulty?: number | null;
  updatedAt?: string;
  syncSeq?: number;
};

type ArtifactSpec = {
  filePath: string;
  climbs: ClimbInput[];
  stats: StatInput[];
  climbsWatermark: Cursor;
  statsWatermark: Cursor;
  formatVersion?: number;
  schemaVersion?: number;
  climbsRowCountOverride?: number;
  statsRowCountOverride?: number;
  climbsDdl?: string;
  statsDdl?: string;
  builtAt?: string;
  /** Optional metadata-only replay boundary; omitted to model an old artifact. */
  deletionsReplayFrom?: string;
};

/** Builds a gzip-free SQLite artifact carrying board_climbs + stats + meta. */
export function buildArtifact(spec: ArtifactSpec): void {
  const db = new DatabaseSync(spec.filePath);
  try {
    if (spec.climbsDdl || spec.statsDdl) {
      // Custom DDL for the schema-drift fixtures.
      db.exec(spec.climbsDdl ?? '');
      db.exec(spec.statsDdl ?? '');
    } else {
      for (const migration of MIGRATIONS) {
        for (const statement of migration.statements) {
          db.exec(statement);
        }
      }
    }
    db.exec(SNAPSHOT_META_DDL);

    for (const climb of spec.climbs) {
      db.prepare(
        `INSERT OR REPLACE INTO board_climbs
          (uuid, board_type, layout_id, name, is_draft, is_listed, compatible_size_ids, updated_at, sync_seq)
         VALUES (?, ?, ?, ?, 0, 1, ?, ?, ?)`,
      ).run(
        climb.uuid,
        climb.boardType ?? 'kilter',
        climb.layoutId ?? 1,
        climb.name ?? `name-${climb.uuid}`,
        climb.compatibleSizeIds === null ? null : JSON.stringify(climb.compatibleSizeIds),
        climb.updatedAt ?? spec.climbsWatermark.updatedAt,
        climb.syncSeq ?? Number(spec.climbsWatermark.syncSeq),
      );
    }
    for (const stat of spec.stats) {
      db.prepare(
        `INSERT OR REPLACE INTO board_climb_stats
          (board_type, climb_uuid, angle, display_difficulty, updated_at, sync_seq)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        stat.boardType ?? 'kilter',
        stat.climbUuid,
        stat.angle ?? 40,
        stat.displayDifficulty ?? 20.0,
        stat.updatedAt ?? spec.statsWatermark.updatedAt,
        stat.syncSeq ?? Number(spec.statsWatermark.syncSeq),
      );
    }

    const meta = db.prepare(
      `INSERT OR REPLACE INTO snapshot_meta
        (table_name, watermark_updated_at, watermark_sync_seq, row_count, built_at, schema_version, format_version)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const formatVersion = spec.formatVersion ?? SNAPSHOT_MANIFEST_FORMAT_VERSION;
    const schemaVersion = spec.schemaVersion ?? LATEST_SCHEMA_VERSION;
    const builtAt = spec.builtAt ?? '2026-06-01T00:00:00.000Z';
    meta.run(
      'board_climbs',
      spec.climbsWatermark.updatedAt,
      spec.climbsWatermark.syncSeq,
      spec.climbsRowCountOverride ?? spec.climbs.length,
      builtAt,
      schemaVersion,
      formatVersion,
    );
    meta.run(
      'board_climb_stats',
      spec.statsWatermark.updatedAt,
      spec.statsWatermark.syncSeq,
      spec.statsRowCountOverride ?? spec.stats.length,
      builtAt,
      schemaVersion,
      formatVersion,
    );
    if (spec.deletionsReplayFrom) {
      meta.run('sync_deletions', spec.deletionsReplayFrom, '0', 0, builtAt, schemaVersion, formatVersion);
    }
  } finally {
    db.close();
  }
}

type GradeInput = {
  climbUuid: string;
  boardType?: string;
  angle?: number;
  localGrade?: number | null;
  computedAt?: string;
  syncSeq?: number;
};

/** Builds a standalone grades artifact: one data table, one snapshot_meta row. */
export function buildGradesArtifact(spec: {
  filePath: string;
  grades: GradeInput[];
  watermark: Cursor;
  rowCountOverride?: number;
  schemaVersion?: number;
}): void {
  const artifactDb = new DatabaseSync(spec.filePath);
  try {
    // board_climb_grades arrives in a later MIGRATION, not in the v1
    // SCHEMA_STATEMENTS — the same source the export's DDL builder reads.
    for (const migration of [...MIGRATIONS].sort((left, right) => left.version - right.version)) {
      for (const statement of migration.statements) {
        if (statement.includes('board_climb_grades')) {
          artifactDb.exec(statement);
        }
      }
    }
    artifactDb.exec(SNAPSHOT_META_DDL);
    artifactDb.exec('BEGIN');
    for (const grade of spec.grades) {
      artifactDb
        .prepare(
          `INSERT OR REPLACE INTO board_climb_grades
            (board_type, climb_uuid, angle, local_grade, computed_at, sync_seq)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .run(
          grade.boardType ?? 'kilter',
          grade.climbUuid,
          grade.angle ?? 40,
          grade.localGrade ?? 20,
          grade.computedAt ?? spec.watermark.updatedAt,
          grade.syncSeq ?? Number(spec.watermark.syncSeq),
        );
    }
    artifactDb
      .prepare(
        `INSERT OR REPLACE INTO snapshot_meta
          (table_name, watermark_updated_at, watermark_sync_seq, row_count, built_at, schema_version, format_version)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        'board_climb_grades',
        spec.watermark.updatedAt,
        spec.watermark.syncSeq,
        spec.rowCountOverride ?? spec.grades.length,
        '2026-06-01T00:00:00.000Z',
        spec.schemaVersion ?? LATEST_SCHEMA_VERSION,
        SNAPSHOT_MANIFEST_FORMAT_VERSION,
      );
    artifactDb.exec('COMMIT');
  } finally {
    artifactDb.close();
  }
}
