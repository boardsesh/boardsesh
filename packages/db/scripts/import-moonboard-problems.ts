import { mergeCatalogCharacteristicsSql } from '../src/queries/climbs/catalog-characteristics.js';
import { CLIMB_CHARACTERISTICS, isMethodCharacteristic } from '@boardsesh/shared-schema/characteristics';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { sql, isNull } from 'drizzle-orm';
import { boardClimbs, boardClimbStats, boardClimbHolds } from '../src/schema/boards/unified.js';
import { blendedQualityAverageSql } from '../src/queries/climb-stats/quality-blend.js';
import {
  uuidv5,
  coordinateToHoldId,
  movesToFrames,
  moveToHoldState,
  MOONBOARD_UUID_NAMESPACE,
  moonBoardGradeToDifficultyId,
  moonBoardGradeConflictFields,
  moonBoardRatingToQuality,
  formatUnmappedMoonBoardGrades,
  recordUnmappedMoonBoardGrade,
  type MoonBoardMove,
} from '../src/moonboard-catalog/moonboard-helpers.js';
import { createScriptDb, getScriptDatabaseUrl, describeDatabaseHost } from './db-connection.js';
import { assertMoonBoardImportAllowed } from './moonboard-import-guard.js';
// Import the dependency-free `./characteristics` subpath (not the package root,
// which pulls in graphql) so this resolves in the isolated dev-db image build,
// where shared-schema is dropped into node_modules without its deps installed.
import { moonBoardMethodToCharacteristic } from '@boardsesh/shared-schema/characteristics';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// =============================================================================
// DEPRECATED for prod: superseded by import-moonboard-catalog.ts (full catalog
// dataset, all 7 boards, both angles, merge-in-place). Still used by the dev-db Docker
// bootstrap, which bakes in the 2023 community dump — leave it wired there.
//
// Refuses to run against anything but a local/dev-tooling database (see
// moonboard-import-guard.ts) — a re-run of this stale 2023 snapshot can
// regress newer grades/benchmarks (issue #3530). To deliberately run it
// against a restored snapshot or staging copy, set
// MOONBOARD_IMPORT_ALLOW_REMOTE=1.
// =============================================================================
// Data Source
// =============================================================================
// MoonBoard problem data comes from a community-provided dump:
//   GitHub issue: https://github.com/spookykat/MoonBoard/issues/6#issuecomment-1783515787
//   Direct download: https://github.com/spookykat/MoonBoard/files/13193317/problems_2023_01_30.zip
//   Date: 2023-01-30
//
// The ZIP contains these JSON files:
//   - problems MoonBoard 2016 .json
//   - problems MoonBoard Masters 2017 25.json
//   - problems MoonBoard Masters 2017 40.json
//   - problems MoonBoard Masters 2019 25.json
//   - problems MoonBoard Masters 2019 40.json
//   - problems Mini MoonBoard 2020 40.json
//
// The import is baked into the dev-db Docker image during build, and can also
// be run manually with `vp run db:import-moonboard [/path/to/dump]`.
// =============================================================================

// =============================================================================
// Types for the MoonBoard JSON dump
// =============================================================================

type MoonBoardProblem = {
  name: string;
  grade: string; // e.g., "7C", "6B+"
  userGrade: string | null;
  setbyId: string;
  setby: string;
  method: string;
  userRating: number | null; // 1-5 community stars; 0 = nobody has rated it yet
  repeats: number;
  holdsetup: {
    description: string;
    holdsets: unknown;
    apiId: number;
  };
  isBenchmark: boolean;
  isMaster: boolean;
  upgraded: boolean;
  downgraded: boolean;
  moves: MoonBoardMove[];
  holdsets: unknown[];
  hasBetaVideo: boolean;
  moonBoardConfigurationId: number;
  apiId: number;
  dateInserted: string;
  dateUpdated: string;
  dateDeleted: string | null;
};

type DumpFile = {
  total: number;
  data: MoonBoardProblem[];
};

// =============================================================================
// Mapping constants
// =============================================================================

// holdsetup.apiId → layout ID in our database
const HOLDSETUP_TO_LAYOUT: Record<number, number> = {
  1: 2, // MoonBoard 2016
  15: 4, // MoonBoard Masters 2017
  17: 5, // MoonBoard Masters 2019
  19: 6, // Mini MoonBoard 2020
};

// =============================================================================
// Files to import
// =============================================================================

type FileConfig = {
  filename: string;
  angle: number;
};

const FILES_TO_IMPORT: FileConfig[] = [
  { filename: 'problems MoonBoard 2016 .json', angle: 40 },
  { filename: 'problems MoonBoard Masters 2017 25.json', angle: 25 },
  { filename: 'problems MoonBoard Masters 2017 40.json', angle: 40 },
  { filename: 'problems MoonBoard Masters 2019 25.json', angle: 25 },
  { filename: 'problems MoonBoard Masters 2019 40.json', angle: 40 },
  { filename: 'problems Mini MoonBoard 2020 40.json', angle: 40 },
];

const BATCH_SIZE = 500;

// =============================================================================
// Main import function
// =============================================================================

async function importMoonBoardProblems() {
  const dumpPath = process.argv[2]
    ? path.resolve(process.cwd(), process.argv[2])
    : path.join(process.env.HOME || '~', 'Downloads', 'problems_2023_01_30');

  // Verify dump directory exists
  if (!fs.existsSync(dumpPath)) {
    console.error(`❌ Dump directory not found: ${dumpPath}`);
    console.error('   Usage: vp run db:import-moonboard [/path/to/dump]');
    process.exit(1);
  }

  const databaseUrl = getScriptDatabaseUrl();
  console.info(`🔄 Importing MoonBoard problems to: ${describeDatabaseHost(databaseUrl)}`);
  assertMoonBoardImportAllowed(databaseUrl, 'import-moonboard-problems');
  console.info(`📂 Reading dump from: ${dumpPath}`);

  const { db, close } = createScriptDb(databaseUrl);

  try {
    let totalClimbs = 0;
    let totalStats = 0;
    let totalHolds = 0;
    let totalSkipped = 0;

    for (const fileConfig of FILES_TO_IMPORT) {
      const filePath = path.join(dumpPath, fileConfig.filename);
      if (!fs.existsSync(filePath)) {
        console.warn(`⚠️  File not found, skipping: ${fileConfig.filename}`);
        continue;
      }

      console.info(`\n📖 Processing: ${fileConfig.filename}`);
      const raw = fs.readFileSync(filePath, 'utf-8');
      const dump: DumpFile = JSON.parse(raw);
      console.info(`   Total problems in file: ${dump.data.length}`);

      // Filter out deleted problems
      const problems = dump.data.filter((p) => p.dateDeleted === null);
      const deleted = dump.data.length - problems.length;
      if (deleted > 0) {
        console.info(`   Skipping ${deleted} deleted problems`);
        totalSkipped += deleted;
      }

      // Prepare records
      const climbRecords: (typeof boardClimbs.$inferInsert)[] = [];
      const statsRecords: (typeof boardClimbStats.$inferInsert)[] = [];
      const holdsRecords: (typeof boardClimbHolds.$inferInsert)[] = [];
      let skippedGrade = 0;
      let skippedLayout = 0;
      // Grade strings the shared map has no difficulty id for, kept so the next
      // grade MoonBoard adds (9A…) shows up in the run log instead of silently
      // dropping problems.
      const unmappedGrades = new Map<string, number>();

      for (const problem of problems) {
        const layoutId = HOLDSETUP_TO_LAYOUT[problem.holdsetup.apiId];
        if (!layoutId) {
          skippedLayout++;
          continue;
        }

        const difficultyId = moonBoardGradeToDifficultyId(problem.grade);
        if (difficultyId === undefined) {
          skippedGrade++;
          recordUnmappedMoonBoardGrade(unmappedGrades, problem.grade);
          continue;
        }

        const uuid = uuidv5(`moonboard:${problem.apiId}`, MOONBOARD_UUID_NAMESPACE);
        const frames = movesToFrames(problem.moves);
        // MoonBoard problem "method" (footless / footless+kickboard / no-kickboard)
        // becomes a structured characteristic; the default "feet follow hands"
        // maps to null (no token).
        const methodCharacteristic = moonBoardMethodToCharacteristic(problem.method);

        climbRecords.push({
          uuid,
          boardType: 'moonboard',
          layoutId,
          setterId: null,
          setterUsername: problem.setby,
          name: problem.name,
          description: '',
          hsm: null,
          edgeLeft: null,
          edgeRight: null,
          edgeBottom: null,
          edgeTop: null,
          angle: fileConfig.angle,
          framesCount: 1,
          framesPace: 0,
          frames,
          isDraft: false,
          isListed: true,
          createdAt: problem.dateInserted,
          synced: true,
          syncError: null,
          userId: null,
          characteristics: methodCharacteristic ? [methodCharacteristic] : null,
        });

        statsRecords.push({
          boardType: 'moonboard',
          climbUuid: uuid,
          angle: fileConfig.angle,
          displayDifficulty: difficultyId,
          benchmarkDifficulty: problem.isBenchmark ? difficultyId : null,
          // MoonBoard repeats are this board's upstream count; seed the total too.
          upstreamAscensionistCount: problem.repeats,
          ascensionistCount: problem.repeats,
          difficultyAverage: difficultyId,
          // MoonBoard userRating is already on the 1-5 scale — mark normalized
          // so the 1-3→1-5 backfill (0116) and future runs leave it untouched.
          // An unrated problem (userRating 0) stores NULL, never 0 stars (#4617).
          qualityAverage: moonBoardRatingToQuality(problem.userRating),
          // Seed upstream_quality_average with the same manufacturer average (the
          // blend's upstream term). On a fresh INSERT quality_average == this value
          // because no Boardsesh votes exist yet; on conflict it re-blends, and the
          // COALESCE below keeps a stored rating when this one maps to NULL.
          upstreamQualityAverage: moonBoardRatingToQuality(problem.userRating),
          qualityNormalized: true,
          faUsername: null,
          faAt: null,
          // MoonBoard catalog import is this board's upstream stats source.
          upstreamSyncedAt: new Date().toISOString(),
        });

        for (const move of problem.moves) {
          const holdId = coordinateToHoldId(move.description);
          holdsRecords.push({
            boardType: 'moonboard',
            climbUuid: uuid,
            holdId,
            frameNumber: 0,
            holdState: moveToHoldState(move),
          });
        }
      }

      if (skippedGrade > 0) {
        console.info(`   Skipped ${skippedGrade} problems with unknown grade`);
      }
      if (unmappedGrades.size > 0) {
        console.warn(
          `   ⚠️  Unmapped MoonBoard grades, problems skipped — add them to MOONBOARD_GRADE_TO_DIFFICULTY: ${formatUnmappedMoonBoardGrades(unmappedGrades)}`,
        );
      }
      if (skippedLayout > 0) {
        console.info(`   Skipped ${skippedLayout} problems with unknown holdsetup`);
      }

      // Batch insert climbs
      console.info(`   Inserting ${climbRecords.length} climbs...`);
      for (let i = 0; i < climbRecords.length; i += BATCH_SIZE) {
        const batch = climbRecords.slice(i, i + BATCH_SIZE);
        // Upsert only the characteristics column so a re-run backfills method
        // tags onto climbs imported before characteristics existed, without
        // disturbing any other field (name, frames, setter, etc.).
        await db
          .insert(boardClimbs)
          .values(batch)
          .onConflictDoUpdate({
            target: boardClimbs.uuid,
            setWhere: isNull(boardClimbs.userId),
            set: {
              characteristics: mergeCatalogCharacteristicsSql(
                boardClimbs.characteristics,
                sql`excluded.characteristics`,
                Object.values(CLIMB_CHARACTERISTICS).filter(isMethodCharacteristic),
              ),
            },
          });
        if ((i + BATCH_SIZE) % 5000 === 0 || i + BATCH_SIZE >= climbRecords.length) {
          process.stdout.write(`\r   Climbs: ${Math.min(i + BATCH_SIZE, climbRecords.length)}/${climbRecords.length}`);
        }
      }
      console.info('');
      totalClimbs += climbRecords.length;

      // Batch insert stats (upsert to refresh on re-run)
      console.info(`   Inserting ${statsRecords.length} stats...`);
      // The NEW upstream count this upsert resolves to: monotonic GREATEST of the
      // stored and incoming snapshot. Defined ONCE and reused for the count SET,
      // the total, AND the blend weight — a SET expression reads the OLD value of a
      // bare column, so the blend must weight by this NEW resolved count. Single
      // source keeps the three in lockstep if the count policy ever changes.
      const resolvedUpstreamAscensionistCount = sql`greatest(coalesce(excluded.upstream_ascensionist_count, 0), coalesce(${boardClimbStats.upstreamAscensionistCount}, 0))`;
      // COALESCE like the catalog importer (import-moonboard-catalog.ts): a
      // problem whose source userRating is NULL on a re-run must preserve the
      // stored last-known rating, not clobber it back to NULL. Defined ONCE and
      // reused by the SET and the blend so the written column and the blend's
      // upstream term can never disagree.
      const resolvedUpstreamQualityAverage = sql`coalesce(excluded.upstream_quality_average, ${boardClimbStats.upstreamQualityAverage})`;
      const blendedQuality = blendedQualityAverageSql({
        upstreamQualityAverage: resolvedUpstreamQualityAverage,
        upstreamAscensionistCount: resolvedUpstreamAscensionistCount,
        boardseshQualitySum: sql`${boardClimbStats.boardseshQualitySum}`,
        boardseshQualityCount: sql`${boardClimbStats.boardseshQualityCount}`,
      });
      for (let i = 0; i < statsRecords.length; i += BATCH_SIZE) {
        const batch = statsRecords.slice(i, i + BATCH_SIZE);
        await db
          .insert(boardClimbStats)
          .values(batch)
          .onConflictDoUpdate({
            target: [boardClimbStats.boardType, boardClimbStats.climbUuid, boardClimbStats.angle],
            set: {
              // COALESCEd (issue #3530): this script reads a fixed 2023
              // snapshot, so a re-run must never overwrite a newer stored
              // grade/benchmark flag with a stale-or-absent one.
              ...moonBoardGradeConflictFields(),
              // Upstream is monotonic; the total is rebuilt as upstream + existing
              // Boardsesh so a re-run never clobbers accrued tick counts.
              upstreamAscensionistCount: resolvedUpstreamAscensionistCount,
              ascensionistCount: sql`${resolvedUpstreamAscensionistCount} + coalesce(${boardClimbStats.boardseshAscensionistCount}, 0)`,
              // Manufacturer average lands in upstream_quality_average (COALESCEd:
              // an unrated source row preserves the stored last-known rating);
              // quality_average is the blend of it and Boardsesh's own votes.
              upstreamQualityAverage: resolvedUpstreamQualityAverage,
              qualityAverage: blendedQuality,
              qualityNormalized: sql`true`,
              upstreamSyncedAt: sql`excluded.upstream_synced_at`,
            },
          });
        if ((i + BATCH_SIZE) % 5000 === 0 || i + BATCH_SIZE >= statsRecords.length) {
          process.stdout.write(`\r   Stats: ${Math.min(i + BATCH_SIZE, statsRecords.length)}/${statsRecords.length}`);
        }
      }
      console.info('');
      totalStats += statsRecords.length;

      // Batch insert holds
      console.info(`   Inserting ${holdsRecords.length} holds...`);
      for (let i = 0; i < holdsRecords.length; i += BATCH_SIZE) {
        const batch = holdsRecords.slice(i, i + BATCH_SIZE);
        await db.insert(boardClimbHolds).values(batch).onConflictDoNothing();
        if ((i + BATCH_SIZE) % 5000 === 0 || i + BATCH_SIZE >= holdsRecords.length) {
          process.stdout.write(`\r   Holds: ${Math.min(i + BATCH_SIZE, holdsRecords.length)}/${holdsRecords.length}`);
        }
      }
      console.info('');
      totalHolds += holdsRecords.length;
    }

    console.info('\n✅ Import completed!');
    console.info(`   Total climbs: ${totalClimbs}`);
    console.info(`   Total stats: ${totalStats}`);
    console.info(`   Total holds: ${totalHolds}`);
    console.info(`   Total skipped (deleted): ${totalSkipped}`);

    await close();
    process.exit(0);
  } catch (error) {
    console.error('❌ Import failed:', error);
    process.exit(1);
  }
}

void importMoonBoardProblems();
