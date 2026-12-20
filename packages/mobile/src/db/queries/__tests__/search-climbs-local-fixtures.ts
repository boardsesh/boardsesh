// Fixture helpers shared by the on-device climb search suites. Each writes one
// row in the shape the offline-sync migrations create.
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import type { TestSqliteDb } from '@boardsesh/offline-sync/testing';

// The climber whose rows this device holds — written into sync_meta by the
// offline-sync bridge on sign-in, and the value every tick predicate binds.
export const LOCAL_OWNER = 'me';

// A minimal, well-formed search input; individual tests override the pieces they exercise.
export function makeInput(overrides: Partial<ClimbSearchInput> = {}): ClimbSearchInput {
  return {
    boardName: 'kilter',
    layoutId: 1,
    sizeId: 5,
    setIds: '',
    angle: 40,
    page: 0,
    pageSize: 20,
    sortBy: 'ascents',
    sortOrder: 'desc',
    ...overrides,
  } as ClimbSearchInput;
}

export type ClimbFixture = {
  uuid: string;
  boardType?: string;
  layoutId?: number;
  name?: string;
  isListed?: number;
  isDraft?: number;
  /** Nullable on purpose: rows pulled before migration v5 added the column have
   *  no value, and the search must read that as visible. */
  isHidden?: number | null;
  /** `board_climbs.missing_hold_count` (migration v7). Undefined leaves it NULL,
   *  which is what every catalogue-board climb and every pre-v7 row carries. */
  missingHoldCount?: number | null;
  framesCount?: number | null;
  frames?: string;
  compatibleSizeIds?: number[] | null;
  requiredSetIds?: number[] | null;
  characteristics?: string[] | null;
  setterUsername?: string | null;
  createdAt?: string | null;
  description?: string | null;
  /** The angle the climb was SET at (`board_climbs.angle`). Null on most Aurora
   *  rows; always present on Woods and MoonBoard, where it is the only angle the
   *  climb has stats at. Drives the cross-angle fallback join (#5405). */
  angle?: number | null;
};

export type StatFixture = {
  climbUuid: string;
  boardType?: string;
  angle?: number;
  displayDifficulty?: number | null;
  difficultyAverage?: number | null;
  qualityAverage?: number | null;
  benchmarkDifficulty?: number | null;
  ascensionistCount?: number | null;
};

export async function insertClimb(db: TestSqliteDb, fixture: ClimbFixture): Promise<void> {
  const serializeCompatibleSizeIds = () => {
    if (fixture.compatibleSizeIds === undefined) {
      return '[5]' as const;
    }
    if (fixture.compatibleSizeIds === null) {
      return null;
    }
    return JSON.stringify(fixture.compatibleSizeIds);
  };
  const serializeRequiredSetIds = () => {
    if (fixture.requiredSetIds === undefined) {
      return null;
    }
    if (fixture.requiredSetIds === null) {
      return null;
    }
    return JSON.stringify(fixture.requiredSetIds);
  };
  await db.runAsync(
    `INSERT INTO board_climbs
      (uuid, board_type, layout_id, name, description, is_listed, is_draft, is_hidden, missing_hold_count,
       frames_count, frames,
       compatible_size_ids, required_set_ids, characteristics, setter_username, angle, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      fixture.uuid,
      fixture.boardType ?? 'kilter',
      fixture.layoutId ?? 1,
      fixture.name ?? `Climb ${fixture.uuid}`,
      fixture.description ?? null,
      fixture.isListed ?? 1,
      fixture.isDraft ?? 0,
      fixture.isHidden === undefined ? 0 : fixture.isHidden,
      fixture.missingHoldCount === undefined ? null : fixture.missingHoldCount,
      fixture.framesCount ?? 1,
      fixture.frames ?? '',
      serializeCompatibleSizeIds(),
      serializeRequiredSetIds(),
      fixture.characteristics === undefined || fixture.characteristics === null
        ? null
        : JSON.stringify(fixture.characteristics),
      fixture.setterUsername ?? 'setter',
      fixture.angle ?? null,
      fixture.createdAt ?? '2026-01-01T00:00:00Z',
      '2026-01-01T00:00:00Z',
    ],
  );
}

export async function insertStat(db: TestSqliteDb, fixture: StatFixture): Promise<void> {
  await db.runAsync(
    `INSERT INTO board_climb_stats
      (board_type, climb_uuid, angle, display_difficulty, difficulty_average, quality_average, benchmark_difficulty, ascensionist_count, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      fixture.boardType ?? 'kilter',
      fixture.climbUuid,
      fixture.angle ?? 40,
      fixture.displayDifficulty ?? null,
      fixture.difficultyAverage ?? null,
      fixture.qualityAverage ?? null,
      fixture.benchmarkDifficulty ?? null,
      fixture.ascensionistCount ?? null,
      '2026-01-01T00:00:00Z',
    ],
  );
}

export type GradeFixture = {
  climbUuid: string;
  boardType?: string;
  angle?: number;
  localGrade?: number | null;
  universalGrade?: number | null;
  gradeLow?: number | null;
  gradeHigh?: number | null;
  confidence?: string | null;
  ascensionistCount?: number | null;
};

export async function insertGrade(db: TestSqliteDb, fixture: GradeFixture): Promise<void> {
  await db.runAsync(
    `INSERT INTO board_climb_grades
      (board_type, climb_uuid, angle, local_grade, universal_grade, grade_low, grade_high, confidence, ascensionist_count, computed_at, sync_seq)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      fixture.boardType ?? 'kilter',
      fixture.climbUuid,
      fixture.angle ?? 40,
      fixture.localGrade ?? null,
      fixture.universalGrade ?? null,
      fixture.gradeLow ?? null,
      fixture.gradeHigh ?? null,
      fixture.confidence ?? 'confirmed',
      fixture.ascensionistCount ?? null,
      '2026-01-01T00:00:00Z',
      1,
    ],
  );
}

export async function insertTick(
  db: TestSqliteDb,
  opts: {
    uuid: string;
    climbUuid: string;
    boardType?: string;
    angle?: number;
    status: string;
    // Star rating and when it was given — the personal-rating filter reads both
    // (latest rating wins).
    quality?: number | null;
    // The climber's own grade for the climb, on the Aurora difficulty scale.
    // NULL means "they gave no grade" — 0 is a real difficulty id (#4828).
    difficulty?: number | null;
    climbedAt?: string;
    // Whose tick. Defaults to the stamped device owner; pass something else to
    // stand in for rows a failed sign-out wipe left behind, or `null` for a row
    // the offline dual-write inserted before it had a server user id.
    userId?: string | null;
  },
): Promise<void> {
  const timestamp = opts.climbedAt ?? '2026-02-01T00:00:00Z';
  await db.runAsync(
    `INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, is_mirror, status, attempt_count, quality, difficulty, is_benchmark, climbed_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, ?, 1, ?, ?, 0, ?, ?, ?)`,
    [
      opts.uuid,
      opts.userId === undefined ? LOCAL_OWNER : opts.userId,
      opts.boardType ?? 'kilter',
      opts.climbUuid,
      opts.angle ?? 40,
      opts.status,
      opts.quality ?? null,
      opts.difficulty ?? null,
      timestamp,
      timestamp,
      timestamp,
    ],
  );
}

export const uuids = (result: { climbs: { uuid: string }[] }) => result.climbs.map((c) => c.uuid);
