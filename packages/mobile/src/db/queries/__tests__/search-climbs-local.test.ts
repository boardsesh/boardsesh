import { describe, it, expect, beforeEach } from 'vitest';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import { runMigrations } from '@boardsesh/offline-sync';
import { clearLocalUserId, ensureMutationQueueTable, stampLocalUserId } from '@boardsesh/offline-sync';
import type { OfflineDatabase, SqlExecutor, SqlRunResult, SqlValue } from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { canAddClimbToBoard, type BoardCompatibilityTarget } from '@boardsesh/board-config';
import { getGradeLabel } from '../../../lib/grade-label';
import { getClimbLocal } from '../get-climb-local';
import {
  searchClimbsLocal,
  countClimbsLocal,
  isOfflineSearchSupported,
  parseCompatibleSizeIds,
} from '../search-climbs-local';

// The climber whose rows this device holds — written into sync_meta by the
// offline-sync bridge on sign-in, and the value every tick predicate binds.
const LOCAL_OWNER = 'me';

// A minimal, well-formed search input; individual tests override the pieces they exercise.
function makeInput(overrides: Partial<ClimbSearchInput> = {}): ClimbSearchInput {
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

type ClimbFixture = {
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

type StatFixture = {
  climbUuid: string;
  boardType?: string;
  angle?: number;
  displayDifficulty?: number | null;
  difficultyAverage?: number | null;
  qualityAverage?: number | null;
  benchmarkDifficulty?: number | null;
  ascensionistCount?: number | null;
};

async function insertClimb(db: TestSqliteDb, fixture: ClimbFixture): Promise<void> {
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

async function insertStat(db: TestSqliteDb, fixture: StatFixture): Promise<void> {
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

type GradeFixture = {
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

async function insertGrade(db: TestSqliteDb, fixture: GradeFixture): Promise<void> {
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

async function insertTick(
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

const uuids = (result: { climbs: { uuid: string }[] }) => result.climbs.map((c) => c.uuid);

describe('searchClimbsLocal', () => {
  let db: TestSqliteDb;

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);
  });

  it('scopes to board + layout, only listed non-drafts', async () => {
    await insertClimb(db, { uuid: 'a' });
    await insertClimb(db, { uuid: 'wrong-layout', layoutId: 2 });
    await insertClimb(db, { uuid: 'wrong-board', boardType: 'tension' });
    await insertClimb(db, { uuid: 'unlisted', isListed: 0 });
    await insertClimb(db, { uuid: 'draft', isDraft: 1 });

    const result = await searchClimbsLocal(db, makeInput());
    expect(uuids(result)).toEqual(['a']);
    expect(result.hasMore).toBe(false);
    expect(await countClimbsLocal(db, makeInput())).toBe(1);
  });

  // Mirrors hiddenClimbCondition in packages/db/src/queries/climbs/create-climb-filters.ts:
  // an offline search that showed what the online one hides is the whole failure
  // mode this pair of predicates exists to prevent.
  it('hides community-hidden climbs from browsing', async () => {
    await insertClimb(db, { uuid: 'visible' });
    await insertClimb(db, { uuid: 'hidden', isHidden: 1 });

    const result = await searchClimbsLocal(db, makeInput());
    expect(uuids(result)).toEqual(['visible']);
    expect(await countClimbsLocal(db, makeInput())).toBe(1);
  });

  it('still finds a hidden climb by an explicit name search', async () => {
    await insertClimb(db, { uuid: 'hidden', name: 'Spiders Man', isHidden: 1 });

    const byName = makeInput({ name: 'spiders' });
    const result = await searchClimbsLocal(db, byName);
    expect(uuids(result)).toEqual(['hidden']);
    expect(result.climbs[0].is_hidden).toBe(true);
    // The count has to agree with the page, or the list renders a row it then
    // claims does not exist.
    expect(await countClimbsLocal(db, byName)).toBe(1);
  });

  it('treats a NULL is_hidden (a row pulled before migration v5) as visible', async () => {
    await insertClimb(db, { uuid: 'pre-v5', isHidden: null });

    const result = await searchClimbsLocal(db, makeInput());
    expect(uuids(result)).toEqual(['pre-v5']);
    expect(result.climbs[0].is_hidden).toBe(false);
    expect(await countClimbsLocal(db, makeInput())).toBe(1);
  });

  // #4494: the search read used to drop board_climbs.description on the floor,
  // so a climb opened from the Climbs list reached the play drawer with no
  // setter notes at all — and the offline path is the one most users hit.
  it('carries the setter description through to the mapped climb', async () => {
    await insertClimb(db, { uuid: 'with-notes', description: 'Match the rail, then\nbig move to the jug.' });

    const result = await searchClimbsLocal(db, makeInput());
    expect(result.climbs).toHaveLength(1);
    expect(result.climbs[0].description).toBe('Match the rail, then\nbig move to the jug.');
  });

  it('reports an empty description (not undefined) when the setter wrote none', async () => {
    await insertClimb(db, { uuid: 'no-notes' });

    const result = await searchClimbsLocal(db, makeInput());
    expect(result.climbs[0].description).toBe('');
  });

  it('filters by size via compatible_size_ids (contains), excluding NULL', async () => {
    await insertClimb(db, { uuid: 'fits', compatibleSizeIds: [5, 6] });
    await insertClimb(db, { uuid: 'other-size', compatibleSizeIds: [7] });
    await insertClimb(db, { uuid: 'null-sizes', compatibleSizeIds: null });

    const result = await searchClimbsLocal(db, makeInput({ sizeId: 5 }));
    expect(uuids(result)).toEqual(['fits']);
  });

  it('skips the size filter for moonboard and allows NULL required sets', async () => {
    await insertClimb(db, { uuid: 'm-null', boardType: 'moonboard', compatibleSizeIds: null, requiredSetIds: null });
    await insertClimb(db, { uuid: 'm-any', boardType: 'moonboard', compatibleSizeIds: [99], requiredSetIds: [1] });

    const result = await searchClimbsLocal(db, makeInput({ boardName: 'moonboard', sizeId: 5, setIds: '1,2' }));
    expect(uuids(result).sort()).toEqual(['m-any', 'm-null']);
  });

  it('applies set-subset semantics with the NULL trap (non-draft NULL excluded)', async () => {
    await insertClimb(db, { uuid: 'subset', requiredSetIds: [1] }); // ⊆ {1,2}
    await insertClimb(db, { uuid: 'exact', requiredSetIds: [1, 2] }); // ⊆ {1,2}
    await insertClimb(db, { uuid: 'superset', requiredSetIds: [1, 3] }); // 3 ∉ {1,2}
    await insertClimb(db, { uuid: 'empty', requiredSetIds: [] }); // ⊆ anything
    await insertClimb(db, { uuid: 'null-sets', requiredSetIds: null }); // excluded (non-draft)

    const result = await searchClimbsLocal(db, makeInput({ setIds: '1,2' }));
    expect(uuids(result).sort()).toEqual(['empty', 'exact', 'subset']);
  });

  it('filters by rounded grade range', async () => {
    await insertClimb(db, { uuid: 'v3' });
    await insertClimb(db, { uuid: 'v5' });
    await insertClimb(db, { uuid: 'v8' });
    await insertStat(db, { climbUuid: 'v3', displayDifficulty: 16.4, ascensionistCount: 1 }); // rounds to 16
    await insertStat(db, { climbUuid: 'v5', displayDifficulty: 20.5, ascensionistCount: 1 }); // rounds to 21
    await insertStat(db, { climbUuid: 'v8', displayDifficulty: 24.0, ascensionistCount: 1 }); // 24

    const result = await searchClimbsLocal(db, makeInput({ minGrade: 16, maxGrade: 21 }));
    expect(uuids(result).sort()).toEqual(['v3', 'v5']);
  });

  it('falls back to the Boardsesh grade for the range filter when there is no stats row at all', async () => {
    // A MoonBoard wide angle (or an unclimbed angle with a published cross-angle
    // estimate) has a board_climb_grades row but no board_climb_stats row —
    // display_difficulty is NULL there, so the range filter must fall back to
    // the joined Boardsesh grade instead of silently excluding the climb.
    await insertClimb(db, { uuid: 'wide-angle-only' });
    await insertGrade(db, { climbUuid: 'wide-angle-only', universalGrade: 18.0 });
    // A climb with real stats in range stays included; one with real stats out
    // of range stays excluded — the fallback must not loosen those.
    await insertClimb(db, { uuid: 'real-stats-in-range' });
    await insertStat(db, { climbUuid: 'real-stats-in-range', displayDifficulty: 17.0, ascensionistCount: 1 });
    await insertClimb(db, { uuid: 'real-stats-out-of-range' });
    await insertStat(db, { climbUuid: 'real-stats-out-of-range', displayDifficulty: 5.0, ascensionistCount: 1 });

    const result = await searchClimbsLocal(db, makeInput({ minGrade: 16, maxGrade: 21 }));
    expect(uuids(result).sort()).toEqual(['real-stats-in-range', 'wide-angle-only']);
  });

  // Issues #5643 / #5752 / #5753: with Boardsesh grades on, a row is labelled
  // with its Boardsesh grade, so the range filter has to key on that grade.
  describe('gradeSource', () => {
    beforeEach(async () => {
      // Upstream says 18, Boardsesh says 16.
      await insertClimb(db, { uuid: 'split' });
      await insertStat(db, { climbUuid: 'split', displayDifficulty: 18.0, ascensionistCount: 5 });
      await insertGrade(db, { climbUuid: 'split', universalGrade: 16.0 });
    });

    async function matches(input: ClimbSearchInput): Promise<string[]> {
      const result = await searchClimbsLocal(db, input);
      // The count badge must describe the same list.
      expect(await countClimbsLocal(db, input)).toBe(result.climbs.length);
      return uuids(result);
    }

    it('keys the range on the Boardsesh grade under BOARDSESH', async () => {
      expect(await matches(makeInput({ minGrade: 16, maxGrade: 16, gradeSource: 'BOARDSESH' }))).toEqual(['split']);
      expect(await matches(makeInput({ minGrade: 18, maxGrade: 18, gradeSource: 'BOARDSESH' }))).toEqual([]);
    });

    it('keys the range on display_difficulty under UPSTREAM and when omitted', async () => {
      expect(await matches(makeInput({ minGrade: 16, maxGrade: 16, gradeSource: 'UPSTREAM' }))).toEqual([]);
      expect(await matches(makeInput({ minGrade: 18, maxGrade: 18, gradeSource: 'UPSTREAM' }))).toEqual(['split']);
      expect(await matches(makeInput({ minGrade: 16, maxGrade: 16 }))).toEqual([]);
      expect(await matches(makeInput({ minGrade: 18, maxGrade: 18 }))).toEqual(['split']);
    });

    it('falls back to display_difficulty under BOARDSESH when there is no grade row', async () => {
      await insertClimb(db, { uuid: 'upstream-only' });
      await insertStat(db, { climbUuid: 'upstream-only', displayDifficulty: 16.0, ascensionistCount: 5 });

      expect((await matches(makeInput({ minGrade: 16, maxGrade: 16, gradeSource: 'BOARDSESH' }))).sort()).toEqual([
        'split',
        'upstream-only',
      ]);
    });

    it('skips a setter_only Boardsesh grade under BOARDSESH, as the row label does', async () => {
      await insertClimb(db, { uuid: 'setter-only' });
      await insertStat(db, { climbUuid: 'setter-only', displayDifficulty: 18.0, ascensionistCount: 5 });
      await insertGrade(db, { climbUuid: 'setter-only', universalGrade: 16.0, confidence: 'setter_only' });

      expect(await matches(makeInput({ minGrade: 18, maxGrade: 18, gradeSource: 'BOARDSESH' }))).toEqual([
        'setter-only',
      ]);
      expect(await matches(makeInput({ minGrade: 16, maxGrade: 16, gradeSource: 'BOARDSESH' }))).toEqual(['split']);
    });

    it('sorts by the Boardsesh grade under BOARDSESH', async () => {
      await insertClimb(db, { uuid: 'other' });
      await insertStat(db, { climbUuid: 'other', displayDifficulty: 17.0, ascensionistCount: 5 });
      await insertGrade(db, { climbUuid: 'other', universalGrade: 20.0 });

      const sorted = (gradeSource: ClimbSearchInput['gradeSource']) =>
        matches(makeInput({ sortBy: 'difficulty', sortOrder: 'desc', gradeSource }));
      expect(await sorted('BOARDSESH')).toEqual(['other', 'split']);
      expect(await sorted('UPSTREAM')).toEqual(['split', 'other']);
    });
  });

  it('orders by ascents desc with a uuid tiebreak and pages with hasMore', async () => {
    await insertClimb(db, { uuid: 'a' });
    await insertClimb(db, { uuid: 'b' });
    await insertClimb(db, { uuid: 'c' });
    await insertStat(db, { climbUuid: 'a', ascensionistCount: 100 });
    await insertStat(db, { climbUuid: 'b', ascensionistCount: 50 });
    await insertStat(db, { climbUuid: 'c', ascensionistCount: 50 });

    const page0 = await searchClimbsLocal(db, makeInput({ pageSize: 2 }));
    // a (100) first; then b/c tie at 50 broken by uuid DESC → c before b.
    expect(uuids(page0)).toEqual(['a', 'c']);
    expect(page0.hasMore).toBe(true);

    const page1 = await searchClimbsLocal(db, makeInput({ pageSize: 2, page: 1 }));
    expect(uuids(page1)).toEqual(['b']);
    expect(page1.hasMore).toBe(false);
  });

  it('supports name (case-insensitive), quality sort, and present-hold filters', async () => {
    await insertClimb(db, { uuid: 'crimpy', name: 'Crimpy Line', frames: 'p11r15p22r12' });
    await insertClimb(db, { uuid: 'juggy', name: 'JUGGY roof', frames: 'p33r15' });
    await insertStat(db, { climbUuid: 'crimpy', qualityAverage: 3.0, ascensionistCount: 5 });
    await insertStat(db, { climbUuid: 'juggy', qualityAverage: 4.9, ascensionistCount: 5 });

    expect(uuids(await searchClimbsLocal(db, makeInput({ name: 'crimp' })))).toEqual(['crimpy']);
    expect(uuids(await searchClimbsLocal(db, makeInput({ sortBy: 'quality' })))).toEqual(['juggy', 'crimpy']);
    expect(uuids(await searchClimbsLocal(db, makeInput({ holdsFilter: { hold_22: { ANY: 'include' } } })))).toEqual([
      'crimpy',
    ]);
  });

  // #5353: iOS Smart Punctuation types `’`, and the catalogue stores both
  // apostrophe forms, so either form has to find either name.
  it('finds a climb whatever apostrophe or dash the query uses', async () => {
    await insertClimb(db, { uuid: 'straight', name: "Joey's Gaston" });
    await insertClimb(db, { uuid: 'curly', name: 'Joey’s Gaston' });
    await insertClimb(db, { uuid: 'dashed', name: 'Spider-Man Roof' });
    await insertClimb(db, { uuid: 'plain', name: 'Perfect gaston' });
    await insertClimb(db, { uuid: 'percent', name: '50% crimp' });
    await insertClimb(db, { uuid: 'fifty', name: '500 crimp' });
    await insertClimb(db, { uuid: 'the-end', name: 'The End' });
    await insertClimb(db, { uuid: 'the-bitter-end', name: 'The Bitter End' });

    const found = async (name: string) => uuids(await searchClimbsLocal(db, makeInput({ name }))).sort();

    expect(await found('Joey’s Gaston')).toEqual(['curly', 'straight']);
    expect(await found("Joey's Gaston")).toEqual(['curly', 'straight']);
    expect(await found('spider–man roof')).toEqual(['dashed']);
    // A plain query matches exactly what it did before the folding.
    expect(await found('gaston')).toEqual(['curly', 'plain', 'straight']);
    // Spaces stay literal: "the end" must not reach "The Bitter End".
    expect(await found('the end')).toEqual(['the-end']);
    // The user's own `%` still matches literally, through the explicit ESCAPE.
    expect(await found('50%')).toEqual(['percent']);
    // A lone apostrophe keeps the old literal match instead of matching everything.
    expect(await found("'")).toEqual(['straight']);
  });

  // Woods numbers its holds from 0, so hold 0 is a real hold. It used to be
  // dropped by the key parser here and online both — boardsesh/boardsesh#4748.
  it('filters on hold id 0 without matching p10r/p20r', async () => {
    await insertClimb(db, { uuid: 'ground-up', name: 'Ground Up', frames: 'p0r4p18r2' });
    await insertClimb(db, { uuid: 'high-start', name: 'High Start', frames: 'p10r4p203r2' });
    await insertStat(db, { climbUuid: 'ground-up', ascensionistCount: 5 });
    await insertStat(db, { climbUuid: 'high-start', ascensionistCount: 5 });

    expect(uuids(await searchClimbsLocal(db, makeInput({ holdsFilter: { hold_0: { ANY: 'include' } } })))).toEqual([
      'ground-up',
    ]);
  });

  it('applies personal-progress filters against local ticks and surfaces user counts', async () => {
    await insertClimb(db, { uuid: 'sent' });
    await insertClimb(db, { uuid: 'tried' });
    await insertClimb(db, { uuid: 'fresh' });
    await insertStat(db, { climbUuid: 'sent', ascensionistCount: 3 });
    await insertStat(db, { climbUuid: 'tried', ascensionistCount: 3 });
    await insertStat(db, { climbUuid: 'fresh', ascensionistCount: 3 });
    await insertTick(db, { uuid: 't1', climbUuid: 'sent', status: 'send' });
    await insertTick(db, { uuid: 't2', climbUuid: 'tried', status: 'attempt' });

    expect(uuids(await searchClimbsLocal(db, makeInput({ hideCompleted: true })))).toEqual(
      expect.arrayContaining(['tried', 'fresh']),
    );
    expect(uuids(await searchClimbsLocal(db, makeInput({ hideCompleted: true })))).not.toContain('sent');
    expect(uuids(await searchClimbsLocal(db, makeInput({ showOnlyAttempted: true })))).toEqual(['tried']);

    const withCounts = await searchClimbsLocal(db, makeInput());
    const sent = withCounts.climbs.find((c) => c.uuid === 'sent');
    expect(sent?.userAscents).toBe(1);
    expect(sent?.userAttempts).toBe(0);
  });

  // Same three-case matrix the server test asserts (packages/backend
  // Cross-user leak guard. Sign-out's wipe is best-effort — a locked database
  // (#4314) or a crash mid-sign-out leaves the previous account's ticks behind —
  // and these reads used to carry no user predicate at all, so one failed wipe
  // showed user A's send and attempt glyphs to user B.
  describe('scopes ticks to the climber who owns the local rows', () => {
    it("ignores another account's leftover ticks in the counts and the filters", async () => {
      await insertClimb(db, { uuid: 'theirs' });
      await insertTick(db, { uuid: 'their-tick', climbUuid: 'theirs', status: 'send', userId: 'someone-else' });

      const result = await searchClimbsLocal(db, makeInput());
      expect(result.climbs.find((climb) => climb.uuid === 'theirs')?.userAscents).toBe(0);

      // The climb reads as unclimbed, so "hide completed" keeps it and
      // "show only completed" drops it.
      expect(uuids(await searchClimbsLocal(db, makeInput({ hideCompleted: true })))).toContain('theirs');
      expect(uuids(await searchClimbsLocal(db, makeInput({ showOnlyCompleted: true })))).toEqual([]);
    });

    it("still counts this device's own offline write, which has no user_id yet", async () => {
      // writeTickLocal now stamps the owner, but rows written before that (and
      // any written while unstamped) are NULL. Dropping them would hide a tick
      // the climber just logged with no signal.
      await insertClimb(db, { uuid: 'mine-offline' });
      await insertTick(db, { uuid: 'offline-tick', climbUuid: 'mine-offline', status: 'send', userId: null });

      const result = await searchClimbsLocal(db, makeInput());
      expect(result.climbs.find((climb) => climb.uuid === 'mine-offline')?.userAscents).toBe(1);
      expect(uuids(await searchClimbsLocal(db, makeInput({ showOnlyCompleted: true })))).toEqual(['mine-offline']);
    });

    it("excludes another account's ratings from the personal-rating filters", async () => {
      await insertClimb(db, { uuid: 'rated-by-them' });
      await insertTick(db, {
        uuid: 'their-rating',
        climbUuid: 'rated-by-them',
        status: 'send',
        quality: 1,
        userId: 'someone-else',
      });

      // Neither "I rated this" nor "drop what I rated below 3" may consult it.
      expect(uuids(await searchClimbsLocal(db, makeInput({ onlyRatedByMe: true })))).toEqual([]);
      expect(uuids(await searchClimbsLocal(db, makeInput({ minUserRating: 3 })))).toEqual(['rated-by-them']);
    });

    it('counts nothing but its own unsynced writes on a device with no owner stamp', async () => {
      // A fresh or pre-upgrade database. Degrading to "this device's own writes"
      // is the safe direction: never another account's rows.
      await db.runAsync('DELETE FROM sync_meta WHERE key = ?', ['local_user_id']);
      await insertClimb(db, { uuid: 'synced' });
      await insertClimb(db, { uuid: 'written-here' });
      await insertTick(db, { uuid: 'synced-tick', climbUuid: 'synced', status: 'send', userId: 'me' });
      await insertTick(db, { uuid: 'local-tick', climbUuid: 'written-here', status: 'send', userId: null });

      expect(uuids(await searchClimbsLocal(db, makeInput({ showOnlyCompleted: true })))).toEqual(['written-here']);
    });

    it('keeps countClimbsLocal in step with the scoped search', async () => {
      await insertClimb(db, { uuid: 'theirs' });
      await insertTick(db, { uuid: 'their-tick', climbUuid: 'theirs', status: 'send', userId: 'someone-else' });

      await expect(countClimbsLocal(db, makeInput({ showOnlyCompleted: true }))).resolves.toBe(0);
      await expect(countClimbsLocal(db, makeInput({ hideCompleted: true }))).resolves.toBe(1);
    });
  });

  // src/__tests__/climb-queries.test.ts), so an offline search returns the same
  // rows as an online one.
  describe('personal rating filters (#2645)', () => {
    beforeEach(async () => {
      for (const uuid of ['rated5', 'rated2', 'reratedUp', 'reratedDown', 'sentUnrated', 'untouched', 'otherAngle']) {
        await insertClimb(db, { uuid });
        await insertStat(db, { climbUuid: uuid, ascensionistCount: 3 });
      }
      await insertTick(db, { uuid: 'r5', climbUuid: 'rated5', status: 'send', quality: 5 });
      await insertTick(db, { uuid: 'r2', climbUuid: 'rated2', status: 'send', quality: 2 });
      // Re-rated in both directions: the later climbed_at is the opinion that counts.
      await insertTick(db, {
        uuid: 'up-old',
        climbUuid: 'reratedUp',
        status: 'send',
        quality: 2,
        climbedAt: '2026-01-01T00:00:00Z',
      });
      await insertTick(db, {
        uuid: 'up-new',
        climbUuid: 'reratedUp',
        status: 'send',
        quality: 5,
        climbedAt: '2026-03-01T00:00:00Z',
      });
      await insertTick(db, {
        uuid: 'down-old',
        climbUuid: 'reratedDown',
        status: 'send',
        quality: 5,
        climbedAt: '2026-01-01T00:00:00Z',
      });
      await insertTick(db, {
        uuid: 'down-new',
        climbUuid: 'reratedDown',
        status: 'send',
        quality: 2,
        climbedAt: '2026-03-01T00:00:00Z',
      });
      await insertTick(db, { uuid: 'unrated', climbUuid: 'sentUnrated', status: 'send', quality: null });
      await insertTick(db, { uuid: 'other', climbUuid: 'otherAngle', status: 'send', quality: 5, angle: 20 });
    });

    it('minUserRating keeps unrated climbs and drops only the ones rated below it', async () => {
      const result = await searchClimbsLocal(db, makeInput({ minUserRating: 4, pageSize: 50 }));

      expect(uuids(result).sort()).toEqual(['otherAngle', 'rated5', 'reratedUp', 'sentUnrated', 'untouched']);
      expect(await countClimbsLocal(db, makeInput({ minUserRating: 4 }))).toBe(5);
    });

    it('onlyRatedByMe keeps every climb rated at this angle, whatever the stars', async () => {
      const result = await searchClimbsLocal(db, makeInput({ onlyRatedByMe: true, pageSize: 50 }));

      expect(uuids(result).sort()).toEqual(['rated2', 'rated5', 'reratedDown', 'reratedUp']);
    });

    it('both together drop the unrated climbs too', async () => {
      const result = await searchClimbsLocal(db, makeInput({ minUserRating: 4, onlyRatedByMe: true, pageSize: 50 }));

      expect(uuids(result).sort()).toEqual(['rated5', 'reratedUp']);
      expect(await countClimbsLocal(db, makeInput({ minUserRating: 4, onlyRatedByMe: true }))).toBe(2);
    });

    it('stays offline-expressible so the search does not fall back to the network', () => {
      expect(isOfflineSearchSupported(makeInput({ minUserRating: 4, onlyRatedByMe: true }))).toBe(true);
    });
  });

  it('maps difficulty label, stars, and is_no_match from local columns', async () => {
    await insertClimb(db, { uuid: 'x', characteristics: ['no_match'] });
    await insertStat(db, {
      climbUuid: 'x',
      displayDifficulty: 16.0,
      difficultyAverage: 16.3,
      qualityAverage: 4.4,
      ascensionistCount: 10,
    });

    const [climb] = (await searchClimbsLocal(db, makeInput())).climbs;
    expect(climb.difficulty).toBe('6a/V3'); // grade id 16
    expect(climb.stars).toBe(4);
    expect(climb.is_no_match).toBe(true);
    expect(climb.boardType).toBe('kilter');
    expect(climb.angle).toBe(40);
  });

  // #5127. A null characteristics column means "this row predates the backfill",
  // not "no rule" — so the local read falls back to Aurora's description
  // convention exactly like the server's Climb.is_no_match resolver. Without it
  // a downloaded board silently drops the glyph, because these reads serve
  // local-first even while online.
  it('falls back to the description when the characteristics column is null', async () => {
    await insertClimb(db, { uuid: 'trailing', description: 'Kick board is off. No matching.' });
    await insertClimb(db, { uuid: 'leading', description: 'No match\nCrimpy' });
    await insertClimb(db, { uuid: 'prose', description: 'Campus, no match' });
    // An array that is present is authoritative: `noMatch: false` has to stick
    // even when the prose still declares the rule.
    await insertClimb(db, {
      uuid: 'explicit-off',
      description: 'Kick board is off. No matching.',
      characteristics: [],
    });
    for (const uuid of ['trailing', 'leading', 'prose', 'explicit-off']) {
      await insertStat(db, { climbUuid: uuid, ascensionistCount: 1 });
    }

    const byUuid = new Map(
      (await searchClimbsLocal(db, makeInput())).climbs.map((climb) => [climb.uuid, climb.is_no_match]),
    );
    expect(byUuid.get('trailing')).toBe(true);
    expect(byUuid.get('leading')).toBe(true);
    expect(byUuid.get('prose')).toBe(false);
    expect(byUuid.get('explicit-off')).toBe(false);
  });

  it('never reads the description on the code-driven boards', async () => {
    await insertClimb(db, { uuid: 'moon', boardType: 'moonboard', description: 'Crimpy. No matching.' });
    await insertStat(db, { climbUuid: 'moon', boardType: 'moonboard', ascensionistCount: 1 });

    const [climb] = (await searchClimbsLocal(db, makeInput({ boardName: 'moonboard' }))).climbs;
    expect(climb.uuid).toBe('moon');
    expect(climb.is_no_match).toBe(false);
  });

  it('joins the Boardsesh grade + confidence, preferring universal over local', async () => {
    await insertClimb(db, { uuid: 'graded' });
    await insertStat(db, { climbUuid: 'graded', ascensionistCount: 30 });
    await insertGrade(db, {
      climbUuid: 'graded',
      localGrade: 21.4,
      universalGrade: 20.2,
      confidence: 'confirmed',
    });

    const [climb] = (await searchClimbsLocal(db, makeInput())).climbs;
    // COALESCE(universal, local) → universal wins when present.
    expect(climb.boardseshDifficulty).toBe(20.2);
    expect(climb.boardseshConfidence).toBe('confirmed');
  });

  it('falls back to local_grade when universal_grade is null (unanchored board)', async () => {
    await insertClimb(db, { uuid: 'local-only' });
    await insertStat(db, { climbUuid: 'local-only', ascensionistCount: 30 });
    await insertGrade(db, {
      climbUuid: 'local-only',
      localGrade: 18.7,
      universalGrade: null,
      confidence: 'provisional',
    });

    const [climb] = (await searchClimbsLocal(db, makeInput())).climbs;
    expect(climb.boardseshDifficulty).toBe(18.7);
    expect(climb.boardseshConfidence).toBe('provisional');
  });

  it('reads null grade + confidence when no board_climb_grades row is joined', async () => {
    await insertClimb(db, { uuid: 'ungraded' });
    await insertStat(db, { climbUuid: 'ungraded', ascensionistCount: 30 });
    // No insertGrade — the LEFT JOIN misses.

    const [climb] = (await searchClimbsLocal(db, makeInput())).climbs;
    expect(climb.boardseshDifficulty).toBeNull();
    expect(climb.boardseshConfidence).toBeNull();
  });

  it('joins the grade for the requested angle only (a different-angle grade does not leak)', async () => {
    await insertClimb(db, { uuid: 'multi' });
    await insertStat(db, { climbUuid: 'multi', ascensionistCount: 30 });
    // Grade exists only at angle 25; the search runs at angle 40.
    await insertGrade(db, { climbUuid: 'multi', angle: 25, universalGrade: 15.0 });

    const [climb] = (await searchClimbsLocal(db, makeInput({ angle: 40 }))).climbs;
    expect(climb.boardseshDifficulty).toBeNull();
    expect(climb.boardseshConfidence).toBeNull();
  });
});

describe('searchClimbsLocal: tall/wide (Kilter Homewall size grid)', () => {
  let db: TestSqliteDb;

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    // Active size 25 (10x12): shorter sizes = {17,18,19,21,22,29}, narrower = {17,18,19,23,24}.
    // Each climb is compatible with 25 so it passes the base size filter.
    await insertClimb(db, { uuid: 'tall-wide', layoutId: 8, compatibleSizeIds: [25, 26] });
    await insertClimb(db, { uuid: 'tall-only', layoutId: 8, compatibleSizeIds: [23, 24, 25, 26] });
    await insertClimb(db, { uuid: 'wide-only', layoutId: 8, compatibleSizeIds: [21, 22, 25, 26] });
    await insertClimb(db, { uuid: 'neither', layoutId: 8, compatibleSizeIds: [21, 24, 25] });
  });

  const homewall = (overrides: Partial<ClimbSearchInput> = {}) => makeInput({ layoutId: 8, sizeId: 25, ...overrides });

  it('tall = climbs compatible with no shorter Homewall size', async () => {
    const result = await searchClimbsLocal(db, homewall({ onlyTallClimbs: true }));
    expect(uuids(result).sort()).toEqual(['tall-only', 'tall-wide']);
  });

  it('wide = climbs compatible with no narrower Homewall size', async () => {
    const result = await searchClimbsLocal(db, homewall({ onlyWideClimbs: true }));
    expect(uuids(result).sort()).toEqual(['tall-wide', 'wide-only']);
  });

  it('tall AND wide narrows to climbs that need the largest size', async () => {
    const result = await searchClimbsLocal(db, homewall({ onlyTallClimbs: true, onlyWideClimbs: true }));
    expect(uuids(result)).toEqual(['tall-wide']);
  });

  it('count mirrors the tall/wide search', async () => {
    expect(await countClimbsLocal(db, homewall({ onlyTallClimbs: true }))).toBe(2);
    expect(await countClimbsLocal(db, homewall({ onlyWideClimbs: true }))).toBe(2);
  });

  it('fails closed on the shortest/narrowest size (the filter has no option there)', async () => {
    // A climb that fits the 7x10 size 17 (both shortest and narrowest).
    await insertClimb(db, { uuid: 'small', layoutId: 8, compatibleSizeIds: [17, 18, 19, 21, 25] });
    const base = await searchClimbsLocal(db, makeInput({ layoutId: 8, sizeId: 17 }));
    expect(uuids(base)).toContain('small');
    const tall = await searchClimbsLocal(db, makeInput({ layoutId: 8, sizeId: 17, onlyTallClimbs: true }));
    const wide = await searchClimbsLocal(db, makeInput({ layoutId: 8, sizeId: 17, onlyWideClimbs: true }));
    expect(tall.climbs).toHaveLength(0);
    expect(wide.climbs).toHaveLength(0);
  });
});

// The server's onlyBenchmarks rule (#6232): a real number above zero. SQLite
// turns a bound NaN into NULL, so the leak to guard here is TEXT, which SQLite
// ranks above every number.
describe('searchClimbsLocal: Benchmarks only', () => {
  let db: TestSqliteDb;

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    const benchmarks: Array<[string, number | null]> = [
      ['real', 22],
      ['zero', 0],
      ['none', null],
      ['nan', Number.NaN],
    ];
    for (const [uuid, benchmarkDifficulty] of benchmarks) {
      await insertClimb(db, { uuid });
      await insertStat(db, { climbUuid: uuid, displayDifficulty: 20, ascensionistCount: 10, benchmarkDifficulty });
    }
    await insertClimb(db, { uuid: 'text' });
    await db.runAsync(
      `INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty, ascensionist_count, benchmark_difficulty, updated_at)
       VALUES ('kilter', 'text', 40, 20, 10, 'NaN', '2026-01-01T00:00:00Z')`,
    );
  });

  it('keeps only the climb with a real benchmark difficulty, and counts the same', async () => {
    const input = makeInput({ onlyBenchmarks: true });
    const result = await searchClimbsLocal(db, input);
    expect(uuids(result)).toEqual(['real']);
    expect(result.climbs[0].benchmark_difficulty).toBe('22');
    expect(await countClimbsLocal(db, input)).toBe(1);
  });

  it('keeps every climb with the switch off', async () => {
    expect(uuids(await searchClimbsLocal(db, makeInput())).sort()).toEqual(['nan', 'none', 'real', 'text', 'zero']);
  });
});

describe('isOfflineSearchSupported', () => {
  it('supports the core filters', () => {
    expect(isOfflineSearchSupported(makeInput({ minGrade: 16, name: 'x', boulders: true }))).toBe(true);
    expect(isOfflineSearchSupported(makeInput({ holdsFilter: { hold_5: { ANY: 'include' } } }))).toBe(true);
    // Tall/wide are expressible against the synced compatible_size_ids.
    expect(isOfflineSearchSupported(makeInput({ onlyTallClimbs: true }))).toBe(true);
    expect(isOfflineSearchSupported(makeInput({ onlyWideClimbs: true }))).toBe(true);
    // Personal grades read the synced ticks, which carry both `difficulty` and
    // `uuid` — so the local SQL implements the same latest-graded-tick rule the
    // server does and this search may be answered on-device (#4828).
    expect(isOfflineSearchSupported(makeInput({ useMyGrades: true, minGrade: 26, maxGrade: 28 }))).toBe(true);
    // Liked climbs read the synced user_favorites (#6002).
    expect(isOfflineSearchSupported(makeInput({ onlyFavorited: true }))).toBe(true);
  });

  it('falls back for filters that need un-synced tables or the drafts path', () => {
    expect(isOfflineSearchSupported(makeInput({ onlyDrafts: true }))).toBe(false);
    expect(isOfflineSearchSupported(makeInput({ onlyWithBetaVideos: true }))).toBe(false);
    expect(
      isOfflineSearchSupported(makeInput({ zoneBox: { edgeLeft: 0, edgeRight: 10, edgeBottom: 0, edgeTop: 10 } })),
    ).toBe(false);
    expect(isOfflineSearchSupported(makeInput({ holdsFilter: { hold_5: { STARTING: 'include' } } }))).toBe(false);
  });

  // Random needs no un-synced tables, so it stays offline-supported.
  it('supports the random sort offline', () => {
    expect(isOfflineSearchSupported(makeInput({ sortBy: 'random', sortSeed: '42' }))).toBe(true);
  });
});

// A spray climb that lost a hold is listed like any other, with its count on
// the row for the badge. Only a climb a full in-place reset retired leaves the
// default list, as on the server (`retiredByResetCondition`). A downloaded wall
// reads here even while online, so the two must agree.
describe('searchClimbsLocal: spray climbs that lost a hold', () => {
  let db: TestSqliteDb;
  const sprayInput = (overrides: Partial<ClimbSearchInput> = {}) =>
    makeInput({ boardName: 'spray', layoutId: 7, sizeId: 5, ...overrides } as Partial<ClimbSearchInput>);

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);
    await insertClimb(db, { uuid: 'whole', boardType: 'spray', layoutId: 7, missingHoldCount: 0 });
    await insertClimb(db, { uuid: 'lost', name: 'Old blue', boardType: 'spray', layoutId: 7, missingHoldCount: 2 });
    await insertClimb(db, { uuid: 'retired', name: 'Gone line', boardType: 'spray', layoutId: 7, missingHoldCount: 5 });
    await db.runAsync("UPDATE board_climbs SET retired_by_reset = 1 WHERE uuid = 'retired'");
    // NULL: a spray climb written before the server kept the count, or a row
    // pulled before migration v7. Read as whole.
    await insertClimb(db, { uuid: 'unknown', boardType: 'spray', layoutId: 7 });
    for (const uuid of ['whole', 'lost', 'retired', 'unknown']) {
      await insertStat(db, { climbUuid: uuid, boardType: 'spray', ascensionistCount: 3 });
    }
  });

  const names = async (overrides: Partial<ClimbSearchInput> = {}) => {
    const result = await searchClimbsLocal(db, sprayInput(overrides));
    return result.climbs.map((climb) => climb.uuid).sort();
  };

  it('lists a climb that lost a hold, and leaves out only a retired one', async () => {
    expect(await names()).toEqual(['lost', 'unknown', 'whole']);
    expect(await countClimbsLocal(db, sprayInput())).toBe(3);
  });

  it('finds both on a name search, as the server does', async () => {
    expect(await names({ name: 'Old blue' })).toEqual(['lost']);
    expect(await names({ name: 'Gone line' })).toEqual(['retired']);
  });

  it('ignores a hold-integrity value an older caller still sends', async () => {
    expect(await names({ holdIntegrity: 'INTACT' })).toEqual(['lost', 'unknown', 'whole']);
    expect(await names({ holdIntegrity: 'BROKEN' })).toEqual(['lost', 'unknown', 'whole']);
  });

  it('serves the spray drafts list offline', () => {
    expect(isOfflineSearchSupported(sprayInput({ onlyDrafts: true }))).toBe(true);
  });

  it('carries the count on the rows it lists, for the badge', async () => {
    const result = await searchClimbsLocal(db, sprayInput());
    const byUuid = new Map(result.climbs.map((climb) => [climb.uuid, climb.missingHoldCount]));
    expect(byUuid.get('lost')).toBe(2);
    expect(byUuid.get('whole')).toBe(0);
    expect(byUuid.get('unknown')).toBeNull();
  });

  it('leaves a catalogue board alone', async () => {
    await insertClimb(db, { uuid: 'kilter-climb', missingHoldCount: 3 });
    await insertStat(db, { climbUuid: 'kilter-climb', ascensionistCount: 3 });
    const result = await searchClimbsLocal(db, makeInput());
    expect(result.climbs.map((climb) => climb.uuid)).toEqual(['kilter-climb']);
  });
});

describe('searchClimbsLocal: random sort', () => {
  let db: TestSqliteDb;

  // 24 climbs with varied 32-char hex-ish uuids. The two low/high index nibbles
  // land on positions the mixer samples (1 and 7), so every uuid is unique AND
  // hashes to a distinct key (a plain period-16 fill would collide i with i+16).
  const HEX = '0123456789abcdef';
  const climbUuids = Array.from({ length: 24 }, (_unused, climbIndex) => {
    const chars = Array.from({ length: 32 }, (_char, position) => HEX[(climbIndex * 7 + position * 13) % 16]);
    chars[0] = HEX[climbIndex % 16];
    chars[6] = HEX[Math.floor(climbIndex / 16) % 16];
    return chars.join('');
  });

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    for (const uuid of climbUuids) {
      await insertClimb(db, { uuid });
      await insertStat(db, { climbUuid: uuid, ascensionistCount: 1 });
    }
  });

  const orderFor = async (sortSeed: string): Promise<string[]> => {
    // Two pages drain the full set; concatenation is the flat shuffle order.
    const page0 = await searchClimbsLocal(db, makeInput({ sortBy: 'random', sortSeed, pageSize: 12 }));
    const page1 = await searchClimbsLocal(db, makeInput({ sortBy: 'random', sortSeed, pageSize: 12, page: 1 }));
    return [...uuids(page0), ...uuids(page1)];
  };

  it('is deterministic for a fixed seed and paginates without gaps or dupes', async () => {
    const first = await orderFor('12345');
    const second = await orderFor('12345');
    expect(second).toEqual(first);
    // Every climb appears exactly once across the two pages.
    expect(new Set(first).size).toBe(climbUuids.length);
    expect([...first].sort()).toEqual([...climbUuids].sort());
  });

  it('falls back to a stable order for an empty/absent seed (Number("") === 0 guard)', async () => {
    // An empty-string seed must not throw or pin to seed 0 differently than absent —
    // both take the fallback seed, so the two orders match.
    const emptySeed = await searchClimbsLocal(db, makeInput({ sortBy: 'random', sortSeed: '', pageSize: 24 }));
    const noSeed = await searchClimbsLocal(db, makeInput({ sortBy: 'random', pageSize: 24 }));
    expect(uuids(emptySeed)).toEqual(uuids(noSeed));
    expect(uuids(emptySeed).length).toBe(climbUuids.length);
  });

  it('reshuffles across seeds (more than one distinct order)', async () => {
    const orders = await Promise.all(['1', '7', '99', '2026', '31337'].map((seed) => orderFor(seed)));
    const distinct = new Set(orders.map((order) => order.join(',')));
    expect(distinct.size).toBeGreaterThan(1);
    // A shuffle is not the default ascents/uuid order (uuid DESC tiebreak).
    const ascentsOrder = uuids(await searchClimbsLocal(db, makeInput({ pageSize: 24 })));
    expect(orders.every((order) => order.join(',') === ascentsOrder.join(','))).toBe(false);
  });
});

/**
 * The offline read is where `compatibleSizeIds` has to survive a JSON-in-TEXT
 * round-trip, and it is the read that feeds the queue when a phone is on a wall
 * with no signal. Woods is the board that needs it: its 8x10 numbers holds
 * 0-484 and its 12x12 numbers its own 0-893, so an 8x10 climb's hold ids all
 * exist on a 12x12 as different holds. Without this field on the mapped climb,
 * `canAddClimbToBoard` waves it through and the wall lights the wrong holds.
 */
describe('searchClimbsLocal: compatibleSizeIds survives the row -> Climb mapping', () => {
  let db: TestSqliteDb;

  const WOODS_12X12_HOLDS = Array.from({ length: 894 }, (_, index) => ({ id: index }));

  function woodsWall(sizeId: number): BoardCompatibilityTarget {
    return { board_name: 'woods', layout_id: 1, size_id: sizeId, set_ids: [1], holdsData: WOODS_12X12_HOLDS };
  }

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);
  });

  it('decodes the stored JSON array onto the mapped climb', async () => {
    await insertClimb(db, { uuid: 'both-sizes', compatibleSizeIds: [5, 6] });

    const [climb] = (await searchClimbsLocal(db, makeInput({ sizeId: 5 }))).climbs;
    expect(climb.compatibleSizeIds).toEqual([5, 6]);
  });

  it('reports anything that is not a usable array as null, so it reads as "no constraint"', () => {
    // A size-scoped search never returns a NULL-sizes row (the filter excludes
    // them), so the decode itself is the unit under test here. Empty and
    // malformed both have to land on null rather than on `[]`, which a stricter
    // consumer would read as "fits nothing".
    expect(parseCompatibleSizeIds(null)).toBeNull();
    expect(parseCompatibleSizeIds('')).toBeNull();
    expect(parseCompatibleSizeIds('[]')).toBeNull();
    expect(parseCompatibleSizeIds('not json')).toBeNull();
    expect(parseCompatibleSizeIds('{"1":true}')).toBeNull();
    expect(parseCompatibleSizeIds('[1, "two", 3]')).toEqual([1, 3]);
  });

  it('lets the size rule reject a Woods 8x10 climb on a 12x12 wall, and accept it on an 8x10', async () => {
    // Hold ids well inside the 8x10's 0-484 range, so hold-id containment alone
    // cannot separate the two walls — only compatibleSizeIds can.
    await insertClimb(db, {
      uuid: 'woods-8x10-climb',
      boardType: 'woods',
      layoutId: 1,
      frames: 'p12r4p207r2p418r3',
      compatibleSizeIds: [1],
      // Woods ships one synthetic hold set; the search's subset predicate
      // excludes a NULL required_set_ids row on every non-MoonBoard board.
      requiredSetIds: [],
    });

    const [climb] = (
      await searchClimbsLocal(db, makeInput({ boardName: 'woods', layoutId: 1, sizeId: 1, setIds: '1' }))
    ).climbs;

    expect(climb.compatibleSizeIds).toEqual([1]);
    expect(canAddClimbToBoard(climb, woodsWall(2))).toEqual({ ok: false, reason: 'size' });
    expect(canAddClimbToBoard(climb, woodsWall(1))).toEqual({ ok: true });
  });
});

/**
 * Personal grades on-device (#4796 / #4828).
 *
 * A downloaded board reads locally even while ONLINE, so this SQL is not a
 * degraded offline fallback — it is what a user with a downloaded board sees
 * every time. If it answered the grade filter differently from the server, the
 * same search would return different climbs depending on whether the board
 * happened to be downloaded, with no error anywhere.
 *
 * The cases mirror packages/backend/src/__tests__/climb-queries.test.ts one for
 * one, against the same crowd grade on every fixture so any difference can only
 * have come from the personal grade.
 */
describe('searchClimbsLocal: personal grades (#4828)', () => {
  let db: TestSqliteDb;

  // The crowd's grade on every fixture.
  const CROWD_GRADE = 16;

  const gradeInput = (overrides: Partial<ClimbSearchInput> = {}): ClimbSearchInput =>
    makeInput({ useMyGrades: true, sortBy: 'creation', sortOrder: 'desc', ...overrides });

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);

    for (const uuid of [
      'ungraded',
      'graded-hard',
      'graded-easy',
      'regraded-up',
      'regraded-down',
      'graded-zero',
      'over-scale',
      'other-angle',
      'other-user',
    ]) {
      await insertClimb(db, { uuid });
      await insertStat(db, { climbUuid: uuid, displayDifficulty: CROWD_GRADE, difficultyAverage: CROWD_GRADE });
    }

    await insertTick(db, { uuid: 't-hard', climbUuid: 'graded-hard', status: 'send', difficulty: 27 });
    await insertTick(db, { uuid: 't-easy', climbUuid: 'graded-easy', status: 'send', difficulty: 13 });
    // Re-graded UP: the stale 13 must not keep it out of the band.
    await insertTick(db, {
      uuid: 't-up-old',
      climbUuid: 'regraded-up',
      status: 'send',
      difficulty: 13,
      climbedAt: '2026-01-01T00:00:00Z',
    });
    await insertTick(db, {
      uuid: 't-up-new',
      climbUuid: 'regraded-up',
      status: 'send',
      difficulty: 27,
      climbedAt: '2026-03-01T00:00:00Z',
    });
    // Re-graded DOWN: the stale 27 must not keep it IN. A MAX(difficulty)
    // implementation passes every other case here and fails this one.
    await insertTick(db, {
      uuid: 't-down-old',
      climbUuid: 'regraded-down',
      status: 'send',
      difficulty: 27,
      climbedAt: '2026-01-01T00:00:00Z',
    });
    await insertTick(db, {
      uuid: 't-down-new',
      climbUuid: 'regraded-down',
      status: 'send',
      difficulty: 13,
      climbedAt: '2026-03-01T00:00:00Z',
    });
    // 0 is a real difficulty id, not an absence.
    await insertTick(db, { uuid: 't-zero', climbUuid: 'graded-zero', status: 'send', difficulty: 0 });
    // Above the top of the scale — clamped, not dropped.
    await insertTick(db, { uuid: 't-over', climbUuid: 'over-scale', status: 'send', difficulty: 99 });
    // Graded 27 at 20 degrees; the browsed angle is 40.
    await insertTick(db, {
      uuid: 't-other-angle',
      climbUuid: 'other-angle',
      status: 'send',
      difficulty: 27,
      angle: 20,
    });
    // Someone else's grade, left behind by a failed sign-out wipe.
    await insertTick(db, {
      uuid: 't-other-user',
      climbUuid: 'other-user',
      status: 'send',
      difficulty: 27,
      userId: 'someone-else',
    });
  });

  it('filters the band on my own grade, falling back to the crowd grade', async () => {
    const input = gradeInput({ minGrade: 26, maxGrade: 28 });
    const result = await searchClimbsLocal(db, input);

    expect(uuids(result).sort()).toEqual(['graded-hard', 'regraded-up']);
    expect(await countClimbsLocal(db, input)).toBe(2);
  });

  it('clamps an out-of-scale grade rather than dropping the climb', async () => {
    expect(uuids(await searchClimbsLocal(db, gradeInput({ minGrade: 33, maxGrade: 33 })))).toContain('over-scale');
    expect(uuids(await searchClimbsLocal(db, gradeInput({ minGrade: 99, maxGrade: 99 })))).not.toContain('over-scale');
  });

  it('treats difficulty 0 as a real grade, not as ungraded', async () => {
    expect(uuids(await searchClimbsLocal(db, gradeInput({ minGrade: 10, maxGrade: 10 })))).toContain('graded-zero');
    expect(
      uuids(await searchClimbsLocal(db, gradeInput({ minGrade: CROWD_GRADE, maxGrade: CROWD_GRADE }))),
    ).not.toContain('graded-zero');
  });

  it('keeps a graded tick at another angle out of this angle answer', async () => {
    const atCrowdGrade = uuids(
      await searchClimbsLocal(db, gradeInput({ minGrade: CROWD_GRADE, maxGrade: CROWD_GRADE })),
    );
    expect(atCrowdGrade).toContain('other-angle');

    const inPersonalBand = uuids(await searchClimbsLocal(db, gradeInput({ minGrade: 26, maxGrade: 28 })));
    expect(inPersonalBand).not.toContain('other-angle');
  });

  it('reads only my ticks, so a stale row from another account cannot re-grade a climb', async () => {
    const inPersonalBand = uuids(await searchClimbsLocal(db, gradeInput({ minGrade: 26, maxGrade: 28 })));
    expect(inPersonalBand).not.toContain('other-user');
  });

  it('sorts on the effective grade, so a re-graded climb lands among the hard ones', async () => {
    const order = uuids(await searchClimbsLocal(db, gradeInput({ sortBy: 'difficulty', sortOrder: 'desc' })));
    const rank = (uuid: string) => order.indexOf(uuid);

    expect(rank('over-scale')).toBeLessThan(rank('ungraded'));
    expect(rank('graded-hard')).toBeLessThan(rank('ungraded'));
    expect(rank('regraded-up')).toBeLessThan(rank('ungraded'));
    expect(rank('graded-easy')).toBeGreaterThan(rank('ungraded'));
    expect(rank('regraded-down')).toBeGreaterThan(rank('ungraded'));
    expect(rank('graded-zero')).toBeGreaterThan(rank('graded-easy'));
    // Nothing is dropped: an ungraded climb keeps its crowd position.
    expect(order).toHaveLength(9);
  });

  it('projects myDifficulty so a row cannot disagree with its own position', async () => {
    const result = await searchClimbsLocal(db, gradeInput({ sortBy: 'difficulty', sortOrder: 'desc' }));
    const byUuid = new Map(result.climbs.map((climb) => [climb.uuid, climb]));

    expect(byUuid.get('graded-hard')?.myDifficulty).toBe(27);
    expect(byUuid.get('regraded-down')?.myDifficulty).toBe(13);
    expect(byUuid.get('graded-zero')?.myDifficulty).toBe(10);
    expect(byUuid.get('over-scale')?.myDifficulty).toBe(33);
    expect(byUuid.get('ungraded')?.myDifficulty).toBeNull();
    expect(byUuid.get('other-angle')?.myDifficulty).toBeNull();
    expect(byUuid.get('other-user')?.myDifficulty).toBeNull();
  });

  it('omits myDifficulty entirely when the search did not ask for personal grades', async () => {
    const result = await searchClimbsLocal(db, makeInput());
    const row = result.climbs.find((climb) => climb.uuid === 'graded-hard');

    expect(row).toBeDefined();
    expect('myDifficulty' in row!).toBe(false);
  });

  it('keeps the crowd grade filter when personal grades are off', async () => {
    const crowdOnly = makeInput({ minGrade: 26, maxGrade: 28 });
    expect(uuids(await searchClimbsLocal(db, crowdOnly))).toEqual([]);
    expect(await countClimbsLocal(db, crowdOnly)).toBe(0);
  });
});

/**
 * The plan shape behind the personal grade (#4828).
 *
 * SQLite has no LATERAL, so the local path cannot copy the server's single
 * `LEFT JOIN (SELECT DISTINCT ON (climb_uuid) ...)`; it resolves the climber's
 * own grade with correlated scalar subqueries over `boardsesh_ticks` instead —
 * once per candidate climb, in the projection, the ORDER BY and the count's
 * WHERE. That is only cheap while every one of those probes is served by
 * `idx_ticks_climb (climb_uuid, board_type, angle)`.
 *
 * The server's first attempt at the same rule is why this is asserted rather
 * than assumed: an OR of EXISTS halves that Postgres could not unnest measured
 * 198 ms → 1,400 ms on a 220k-climb replica, and nobody noticed until someone
 * ran EXPLAIN. The equivalent cliff here, measured on this harness with 3,000
 * climbs and 21,000 ticks (node:sqlite, 5-run mean):
 *
 *   idx_ticks_climb present   search 14.9 ms   count (band 26..28) 13.1 ms
 *   idx_ticks_climb dropped   search 4,564 ms  count (band 26..28) 16,205 ms
 *
 * — 306x on the list and 1,237x on the count. Neither number changes a single
 * row, so no behavioural test in this file can see it.
 */
describe('searchClimbsLocal: personal-grade probe plan (#4828)', () => {
  /** One statement the query layer sent, with the binds it sent alongside. */
  type CapturedQuery = { sql: string; binds: SqlValue[] };

  /**
   * Delegates to a real database while recording what it was asked to read, so
   * the plan below explains the EXACT text `searchClimbsLocal` built. Copying
   * the SQL into the test by hand would let the two drift, and a plan guard
   * over stale SQL guards nothing.
   */
  class RecordingDatabase implements OfflineDatabase {
    readonly captured: CapturedQuery[] = [];

    constructor(private readonly inner: TestSqliteDb) {}

    private record(source: string, params: (SqlValue | SqlValue[])[]): void {
      const binds = params.length === 1 && Array.isArray(params[0]) ? params[0] : (params as SqlValue[]);
      this.captured.push({ sql: source, binds });
    }

    execAsync(source: string): Promise<void> {
      return this.inner.execAsync(source);
    }

    runAsync(source: string, ...params: (SqlValue | SqlValue[])[]): Promise<SqlRunResult> {
      return this.inner.runAsync(source, ...(params as SqlValue[]));
    }

    getFirstAsync<T>(source: string, ...params: (SqlValue | SqlValue[])[]): Promise<T | null> {
      this.record(source, params);
      return this.inner.getFirstAsync<T>(source, ...(params as SqlValue[]));
    }

    getAllAsync<T>(source: string, ...params: (SqlValue | SqlValue[])[]): Promise<T[]> {
      this.record(source, params);
      return this.inner.getAllAsync<T>(source, ...(params as SqlValue[]));
    }

    withExclusiveTransactionAsync(task: (txn: SqlExecutor) => Promise<void>): Promise<void> {
      return this.inner.withExclusiveTransactionAsync(task);
    }
  }

  /** The catalogue read, not the `sync_meta` owner lookup that precedes it. */
  function catalogueQuery(recorder: RecordingDatabase): CapturedQuery {
    const climbReads = recorder.captured.filter((query) => query.sql.includes('FROM board_climbs c'));
    expect(climbReads).toHaveLength(1);
    return climbReads[0];
  }

  type PlanRow = { detail: string };

  async function planRows(db: TestSqliteDb, query: CapturedQuery): Promise<string[]> {
    const rows = await db.getAllAsync<PlanRow>(`EXPLAIN QUERY PLAN ${query.sql}`, query.binds);
    return rows.map((row) => row.detail);
  }

  /** Every name the query gives `boardsesh_ticks`, read off the SQL itself so a
   *  renamed subquery alias cannot quietly drop out of the assertion below. */
  function tickAliases(sql: string): Set<string> {
    return new Set([...sql.matchAll(/FROM\s+boardsesh_ticks\s+(\w+)/g)].map((match) => match[1]));
  }

  /**
   * Asserts the one plan fact that decides the cost: every time SQLite touches
   * the ticks table, it does so through the full `idx_ticks_climb` key.
   *
   * Both halves are load-bearing, and each has caught a different break:
   *  - anything other than SEARCH-by-index means the probe reads the table per
   *    candidate climb, the shape that cost the server 198 ms -> 1,400 ms;
   *  - the index NAME and its full (climb_uuid, board_type, angle) key matter
   *    because the fallback is not a SCAN. Make the correlation non-sargable and
   *    SQLite happily reports `SEARCH mg USING INDEX idx_ticks_board_climbed_at
   *    (board_type=?)` — still a SEARCH, still an index, and it walks every tick
   *    on the board once per candidate climb.
   *
   * The plan is matched by alias rather than by whole-plan text, so join order,
   * node ids and the unrelated `json_each` membership scan can churn freely.
   */
  function expectTicksProbesAreIndexServed(sql: string, plan: string[]): void {
    const aliases = tickAliases(sql);
    expect(aliases.size).toBeGreaterThan(0);

    const tickAccesses = plan.filter((detail) => {
      const alias = /^(?:SEARCH|SCAN)\s+(\w+)\b/.exec(detail)?.[1];
      return alias !== undefined && aliases.has(alias);
    });

    expect(tickAccesses.length).toBeGreaterThan(0);
    for (const access of tickAccesses) {
      expect(access).toMatch(
        /^SEARCH \w+ USING (?:COVERING )?INDEX idx_ticks_climb \(climb_uuid=\? AND board_type=\? AND angle=\?\)$/,
      );
    }
  }

  let db: TestSqliteDb;

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);

    // A candidate set big enough that a per-row probe has something to multiply
    // against, and a climber who graded every one of them.
    for (let index = 0; index < 200; index += 1) {
      const uuid = `plan-${index}`;
      await insertClimb(db, { uuid });
      await insertStat(db, { climbUuid: uuid, displayDifficulty: 16, difficultyAverage: 16 });
      await insertTick(db, { uuid: `plan-tick-${index}`, climbUuid: uuid, status: 'send', difficulty: 20 });
    }
  });

  const planInput = (overrides: Partial<ClimbSearchInput> = {}): ClimbSearchInput =>
    makeInput({ useMyGrades: true, sortBy: 'difficulty', sortOrder: 'desc', ...overrides });

  it('serves the list probe from idx_ticks_climb, in the projection and the sort', async () => {
    const recorder = new RecordingDatabase(db);
    await searchClimbsLocal(recorder, planInput());

    const query = catalogueQuery(recorder);
    expectTicksProbesAreIndexServed(query.sql, await planRows(db, query));
  });

  it('serves the count probe from idx_ticks_climb, including the latest-tick half', async () => {
    // The count's filter is the OR of "never graded it" against "the latest
    // graded tick is in the band" — three separate reads of the ticks table,
    // the innermost nested inside another. All three have to be index-served.
    const recorder = new RecordingDatabase(db);
    await countClimbsLocal(recorder, planInput({ minGrade: 26, maxGrade: 28 }));

    const query = catalogueQuery(recorder);
    expectTicksProbesAreIndexServed(query.sql, await planRows(db, query));
  });

  // Wall-clock, so it is the one assertion here a contended CI runner could
  // flake — and on a real regression it would ALSO make the suite crawl before
  // failing. Skipped on CI: the two plan assertions above catch the same three
  // breaks deterministically and instantly. This stays for local use, where the
  // question "is the shape worth having" is actually worth asking.
  it.skipIf(!!process.env.CI)(
    'stays fast with a big logbook on a densely populated board',
    async () => {
      // The plan assertions above say the shape is right; this says the shape is
      // worth having. 3,000 climbs and 7 graded ticks on each — a power user who
      // has logged a board out. Measured on this harness: 15 ms with the index,
      // 4,564 ms without it, so a 1.5 s ceiling clears the healthy number by 100x
      // and still fails long before the regression finishes one query.
      for (let index = 200; index < 3000; index += 1) {
        const uuid = `plan-${index}`;
        await insertClimb(db, { uuid });
        await insertStat(db, { climbUuid: uuid, displayDifficulty: 10 + (index % 20), difficultyAverage: 16 });
        for (let tick = 0; tick < 7; tick += 1) {
          await insertTick(db, {
            uuid: `plan-tick-${index}-${tick}`,
            climbUuid: uuid,
            status: 'send',
            difficulty: 10 + ((index + tick) % 20),
            climbedAt: `2026-02-${String((tick % 27) + 1).padStart(2, '0')}T00:00:00Z`,
          });
        }
      }

      const startedAt = performance.now();
      const result = await searchClimbsLocal(db, planInput());
      const elapsedMs = performance.now() - startedAt;

      expect(result.climbs).toHaveLength(20);
      expect(elapsedMs).toBeLessThan(1500);
    },
    60_000,
  );
});

// Issue #5405. A Woods climb carries exactly one stats row, at the angle it was
// set at, so pinning the read to the browsed angle made the list at 30° contain
// only the 653 climbs set at 30° out of 5,392 — and rank a 0-ascent 30° climb
// above a 500-ascent 40° one, because a stats row beats no stats row. Since #5642
// that resolution is the climber's opt-in (`crossAngleStats: true`); the default
// is the browsed-angle restriction in the suite after this one.
describe('cross-angle stats resolution', () => {
  let db: TestSqliteDb;

  // `setAt30` has its stats where the climber is standing; `setAt40` does not, and
  // is the popular one.
  async function seedWoodsPair(): Promise<void> {
    await insertClimb(db, { uuid: 'set-at-30', boardType: 'woods', angle: 30, compatibleSizeIds: [1] });
    await insertStat(db, {
      climbUuid: 'set-at-30',
      boardType: 'woods',
      angle: 30,
      displayDifficulty: 12,
      ascensionistCount: 0,
      qualityAverage: 3,
    });
    await insertClimb(db, { uuid: 'set-at-40', boardType: 'woods', angle: 40, compatibleSizeIds: [1] });
    await insertStat(db, {
      climbUuid: 'set-at-40',
      boardType: 'woods',
      angle: 40,
      displayDifficulty: 20,
      ascensionistCount: 500,
      qualityAverage: 5,
    });
  }

  // Opted in, as the Woods "other angles" toggle does.
  function woodsAt30(overrides: Partial<ClimbSearchInput> = {}): ClimbSearchInput {
    return makeInput({
      boardName: 'woods',
      layoutId: 1,
      sizeId: 1,
      setIds: '',
      angle: 30,
      crossAngleStats: true,
      ...overrides,
    });
  }

  beforeEach(async () => {
    db = createTestDatabase();
    await runMigrations(db);
    await ensureMutationQueueTable(db);
    await stampLocalUserId(db, LOCAL_OWNER);
    await seedWoodsPair();
  });

  it('returns the climb set at another angle, ranked on its real send count', async () => {
    const { climbs } = await searchClimbsLocal(db, woodsAt30());
    expect(climbs.map((climb) => climb.uuid)).toEqual(['set-at-40', 'set-at-30']);
    expect(climbs[0].ascensionist_count).toBe(500);
  });

  it('reads the grade from the angle the stats came from and says which angle that was', async () => {
    const { climbs } = await searchClimbsLocal(db, woodsAt30());
    const [crossAngleClimb, browsedAngleClimb] = climbs;

    expect(crossAngleClimb.statsAngle).toBe(40);
    // The grade is the 40° one, not blank — a blank grade plus a "Project"
    // subtitle on a 500-send climb is what the reporter was looking at.
    expect(crossAngleClimb.difficulty).not.toBe('');
    // `angle` stays the BROWSED angle: ticks, the queue and the BLE spill guard
    // all key on it, so it must not follow the stats.
    expect(crossAngleClimb.angle).toBe(30);

    expect(browsedAngleClimb.statsAngle).toBe(30);
    expect(browsedAngleClimb.angle).toBe(30);
  });

  it('counts the same universe the list shows', async () => {
    expect(await countClimbsLocal(db, woodsAt30())).toBe(2);
  });

  it('applies a grade filter to the effective row, not to the browsed angle only', async () => {
    // Grade 20 exists only on the 40° row. Filtering to it must find that climb
    // rather than the empty set the browsed-angle read would return.
    const { climbs } = await searchClimbsLocal(db, woodsAt30({ minGrade: 19, maxGrade: 21 }));
    expect(climbs.map((climb) => climb.uuid)).toEqual(['set-at-40']);
  });

  it('excludes a cross-angle climb from projectsOnly when it has sends elsewhere', async () => {
    const { climbs } = await searchClimbsLocal(db, woodsAt30({ projectsOnly: true }));
    expect(climbs.map((climb) => climb.uuid)).toEqual(['set-at-30']);
  });

  it('leaves a climb with no set angle and no row at the browsed angle unresolved', async () => {
    await insertClimb(db, { uuid: 'no-set-angle', boardType: 'woods', angle: null, compatibleSizeIds: [1] });
    await insertStat(db, { climbUuid: 'no-set-angle', boardType: 'woods', angle: 55, ascensionistCount: 99 });

    const found = (await searchClimbsLocal(db, woodsAt30())).climbs.find((climb) => climb.uuid === 'no-set-angle');
    // Still listed — it just has nothing to show. Closing this gap needs a third
    // tier (the climb's most-ascended row at any angle); see effective-stats.ts.
    expect(found?.statsAngle).toBeNull();
    expect(found?.ascensionist_count).toBe(0);
  });

  it('leaves an Aurora board pinned to the browsed angle unless the flag opts in', async () => {
    await insertClimb(db, { uuid: 'kilter-40', boardType: 'kilter', angle: 40, compatibleSizeIds: [5] });
    await insertStat(db, { climbUuid: 'kilter-40', boardType: 'kilter', angle: 40, ascensionistCount: 300 });

    const kilterAt30 = makeInput({ angle: 30 });
    const withoutFlag = (await searchClimbsLocal(db, kilterAt30)).climbs;
    expect(withoutFlag.find((climb) => climb.uuid === 'kilter-40')?.statsAngle).toBeNull();

    const withFlag = (await searchClimbsLocal(db, { ...kilterAt30, crossAngleStats: true })).climbs;
    expect(withFlag.find((climb) => climb.uuid === 'kilter-40')?.statsAngle).toBe(40);
  });
});

// Issue #5642. Without the opt-in a Woods search keeps only the climbs that belong
// to the browsed angle: set there, with no set angle recorded, or with a stats row
// there. A by-name search reaches every angle, graded at the set angle. Mirrors
// `browsedAngleRestrictionSql` / `resolveCrossAngleStats` in
// packages/db/src/queries/climbs/effective-stats.ts.
describe('browsed-angle restriction (default on Woods)', () => {
  let db: TestSqliteDb;

  function woodsAt30(overrides: Partial<ClimbSearchInput> = {}): ClimbSearchInput {
    return makeInput({ boardName: 'woods', layoutId: 1, sizeId: 1, setIds: '', angle: 30, ...overrides });
  }

  beforeEach(async () => {
    db = createTestDatabase();
    await runMigrations(db);
    await ensureMutationQueueTable(db);
    await stampLocalUserId(db, LOCAL_OWNER);

    await insertClimb(db, {
      uuid: 'set-at-30',
      name: 'Crimp thirty',
      boardType: 'woods',
      angle: 30,
      compatibleSizeIds: [1],
    });
    await insertStat(db, {
      climbUuid: 'set-at-30',
      boardType: 'woods',
      angle: 30,
      ascensionistCount: 5,
      displayDifficulty: 12,
    });
    await insertClimb(db, { uuid: 'set-at-30-unclimbed', boardType: 'woods', angle: 30, compatibleSizeIds: [1] });
    await insertClimb(db, { uuid: 'no-set-angle', boardType: 'woods', angle: null, compatibleSizeIds: [1] });
    // Set at 40° but climbed at 30° too — it has a row where the climber is standing.
    await insertClimb(db, { uuid: 'set-at-40-climbed-at-30', boardType: 'woods', angle: 40, compatibleSizeIds: [1] });
    await insertStat(db, { climbUuid: 'set-at-40-climbed-at-30', boardType: 'woods', angle: 30, ascensionistCount: 2 });
    await insertStat(db, {
      climbUuid: 'set-at-40-climbed-at-30',
      boardType: 'woods',
      angle: 40,
      ascensionistCount: 50,
    });
    await insertClimb(db, {
      uuid: 'set-at-40',
      name: 'Crimp forty',
      boardType: 'woods',
      angle: 40,
      compatibleSizeIds: [1],
    });
    await insertStat(db, {
      climbUuid: 'set-at-40',
      boardType: 'woods',
      angle: 40,
      ascensionistCount: 500,
      displayDifficulty: 20,
    });
    await insertClimb(db, { uuid: 'set-at-40-unclimbed', boardType: 'woods', angle: 40, compatibleSizeIds: [1] });
  });

  const AT_30 = ['set-at-30', 'set-at-40-climbed-at-30', 'set-at-30-unclimbed', 'no-set-angle'];

  it('keeps climbs set here, with no set angle, or with stats here', async () => {
    const { climbs } = await searchClimbsLocal(db, woodsAt30());
    // Stats-having by ascents, then the stats-less ones by uuid DESC — the same
    // order the server's stats-driven page and its fallback produce.
    expect(climbs.map((climb) => climb.uuid)).toEqual(AT_30);
  });

  it('reads an explicit false as the default', async () => {
    const { climbs } = await searchClimbsLocal(db, woodsAt30({ crossAngleStats: false }));
    expect(climbs.map((climb) => climb.uuid)).toEqual(AT_30);
  });

  it('counts the same list it shows', async () => {
    expect(await countClimbsLocal(db, woodsAt30())).toBe(AT_30.length);
    expect(await countClimbsLocal(db, woodsAt30({ crossAngleStats: false }))).toBe(AT_30.length);
  });

  it('reads a climb it keeps at the browsed angle, not its set angle', async () => {
    const { climbs } = await searchClimbsLocal(db, woodsAt30());
    const climbedAt30 = climbs.find((climb) => climb.uuid === 'set-at-40-climbed-at-30');
    expect(climbedAt30?.statsAngle).toBe(30);
    expect(climbedAt30?.ascensionist_count).toBe(2);
  });

  it('reaches every angle with the opt-in', async () => {
    const input = woodsAt30({ crossAngleStats: true });
    const { climbs } = await searchClimbsLocal(db, input);
    expect(climbs).toHaveLength(6);
    expect(climbs[0].uuid).toBe('set-at-40');
    expect(await countClimbsLocal(db, input)).toBe(6);
  });

  it('finds a climb set at another angle by name, graded at that angle', async () => {
    const input = woodsAt30({ name: 'Crimp' });
    const { climbs } = await searchClimbsLocal(db, input);
    expect(climbs.map((climb) => climb.uuid)).toEqual(['set-at-40', 'set-at-30']);
    expect(climbs[0].statsAngle).toBe(40);
    expect(climbs[0].ascensionist_count).toBe(500);
    expect(await countClimbsLocal(db, input)).toBe(2);
  });

  it('leaves Kilter unrestricted, with the field omitted or false', async () => {
    await insertClimb(db, { uuid: 'kilter-set-50', boardType: 'kilter', angle: 50, compatibleSizeIds: [5] });
    const kilterAt40 = makeInput({ angle: 40 });

    for (const input of [kilterAt40, { ...kilterAt40, crossAngleStats: false }]) {
      const { climbs } = await searchClimbsLocal(db, input);
      expect(climbs.map((climb) => climb.uuid)).toContain('kilter-set-50');
      expect(await countClimbsLocal(db, input)).toBe(1);
    }
  });
});

// #6023: a tick counts toward "sent / tried / rated" only when it was logged on
// the holds the climb has now. The server states the rule in
// packages/db/src/queries/climb-stats/holds-epoch.ts; this is the on-device
// copy, where BOTH columns can be NULL (rows pulled before migration v11).
describe('searchClimbsLocal: ticks on the climb’s current holds (#6023)', () => {
  let db: TestSqliteDb;

  async function setClimbRevisions(uuid: string, revisionNumber: number | null, holdsRevisionNumber: number | null) {
    await db.runAsync('UPDATE board_climbs SET revision_number = ?, holds_revision_number = ? WHERE uuid = ?', [
      revisionNumber,
      holdsRevisionNumber,
      uuid,
    ]);
  }

  async function setTickRevision(uuid: string, climbRevision: number | null) {
    await db.runAsync('UPDATE boardsesh_ticks SET climb_revision = ? WHERE uuid = ?', [climbRevision, uuid]);
  }

  const find = (result: Awaited<ReturnType<typeof searchClimbsLocal>>, uuid: string) =>
    result.climbs.find((climb) => climb.uuid === uuid);

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);
  });

  it('reads a send on old holds as not sent, and a send on the current holds as sent', async () => {
    // Holds last moved at version 3. One climb was sent before that, one after.
    await insertClimb(db, { uuid: 'sent-before-move' });
    await insertClimb(db, { uuid: 'sent-after-move' });
    await setClimbRevisions('sent-before-move', 4, 3);
    await setClimbRevisions('sent-after-move', 4, 3);
    await insertTick(db, { uuid: 't-old', climbUuid: 'sent-before-move', status: 'send' });
    await insertTick(db, { uuid: 't-new', climbUuid: 'sent-after-move', status: 'send' });
    await setTickRevision('t-old', 2);
    await setTickRevision('t-new', 3);

    const all = await searchClimbsLocal(db, makeInput());
    expect(find(all, 'sent-before-move')?.userAscents).toBe(0);
    expect(find(all, 'sent-after-move')?.userAscents).toBe(1);

    expect(uuids(await searchClimbsLocal(db, makeInput({ showOnlyCompleted: true })))).toEqual(['sent-after-move']);
    expect(uuids(await searchClimbsLocal(db, makeInput({ hideCompleted: true })))).toEqual(['sent-before-move']);
    expect(await countClimbsLocal(db, makeInput({ showOnlyCompleted: true }))).toBe(1);
    expect(await countClimbsLocal(db, makeInput({ hideCompleted: true }))).toBe(1);
  });

  it('applies the same rule to attempts', async () => {
    await insertClimb(db, { uuid: 'tried-before-move' });
    await insertClimb(db, { uuid: 'tried-after-move' });
    await setClimbRevisions('tried-before-move', 2, 2);
    await setClimbRevisions('tried-after-move', 2, 2);
    await insertTick(db, { uuid: 'a-old', climbUuid: 'tried-before-move', status: 'attempt' });
    await insertTick(db, { uuid: 'a-new', climbUuid: 'tried-after-move', status: 'attempt' });
    await setTickRevision('a-old', 1);
    await setTickRevision('a-new', 2);

    const all = await searchClimbsLocal(db, makeInput());
    expect(find(all, 'tried-before-move')?.userAttempts).toBe(0);
    expect(find(all, 'tried-after-move')?.userAttempts).toBe(1);
    expect(uuids(await searchClimbsLocal(db, makeInput({ showOnlyAttempted: true })))).toEqual(['tried-after-move']);
    expect(uuids(await searchClimbsLocal(db, makeInput({ hideAttempted: true })))).toEqual(['tried-before-move']);
  });

  it('reads a tick with no version as version 1', async () => {
    // NULL is an import or a tick older than the column. It counts on a climb
    // whose holds never moved and does not on one whose holds moved at 2.
    await insertClimb(db, { uuid: 'never-edited' });
    await insertClimb(db, { uuid: 'holds-moved' });
    await setClimbRevisions('never-edited', 1, 1);
    await setClimbRevisions('holds-moved', 2, 2);
    await insertTick(db, { uuid: 'n-1', climbUuid: 'never-edited', status: 'send' });
    await insertTick(db, { uuid: 'n-2', climbUuid: 'holds-moved', status: 'send' });

    expect(uuids(await searchClimbsLocal(db, makeInput({ showOnlyCompleted: true })))).toEqual(['never-edited']);
  });

  it('reads a climb with no holds version as version 1, so every tick on it counts', async () => {
    // A board_climbs row pulled before migration v11: both columns NULL. A bare
    // `>=` against NULL would drop every tick on the climb.
    await insertClimb(db, { uuid: 'pre-v11' });
    await insertTick(db, { uuid: 'p-null', climbUuid: 'pre-v11', status: 'send' });
    await insertTick(db, { uuid: 'p-stamped', climbUuid: 'pre-v11', status: 'attempt' });
    await setTickRevision('p-stamped', 5);

    const result = await searchClimbsLocal(db, makeInput());
    expect(find(result, 'pre-v11')?.userAscents).toBe(1);
    expect(find(result, 'pre-v11')?.userAttempts).toBe(1);
    expect(find(result, 'pre-v11')?.holdsRevisionNumber).toBeNull();
    expect(uuids(await searchClimbsLocal(db, makeInput({ showOnlyCompleted: true })))).toEqual(['pre-v11']);
  });

  it('leaves a rename alone: the version moves, the holds version does not', async () => {
    await insertClimb(db, { uuid: 'renamed' });
    await setClimbRevisions('renamed', 6, 1);
    await insertTick(db, { uuid: 'r-1', climbUuid: 'renamed', status: 'send' });
    await setTickRevision('r-1', 1);

    expect(uuids(await searchClimbsLocal(db, makeInput({ showOnlyCompleted: true })))).toEqual(['renamed']);
  });

  it('ignores a rating given before the holds moved', async () => {
    await insertClimb(db, { uuid: 'rated-on-old-holds' });
    await insertClimb(db, { uuid: 'rated-on-current-holds' });
    await setClimbRevisions('rated-on-old-holds', 3, 3);
    await setClimbRevisions('rated-on-current-holds', 3, 3);
    await insertTick(db, { uuid: 'q-old', climbUuid: 'rated-on-old-holds', status: 'send', quality: 1 });
    await insertTick(db, { uuid: 'q-new', climbUuid: 'rated-on-current-holds', status: 'send', quality: 1 });
    await setTickRevision('q-old', 2);
    await setTickRevision('q-new', 3);

    expect(uuids(await searchClimbsLocal(db, makeInput({ onlyRatedByMe: true })))).toEqual(['rated-on-current-holds']);
    // A 1-star rating of the old holds no longer hides the climb from "4 stars
    // and up": that climb is unrated now. The current-holds rating still does.
    expect(uuids(await searchClimbsLocal(db, makeInput({ minUserRating: 4 })))).toEqual(['rated-on-old-holds']);
  });

  it('picks the latest rating among ticks on the current holds only', async () => {
    // The newest rating overall is a 1 from before the holds moved. On the
    // current holds the only rating is a 5, so the climb passes "4 and up".
    await insertClimb(db, { uuid: 'rerated' });
    await setClimbRevisions('rerated', 3, 2);
    await insertTick(db, {
      uuid: 'low-newer-old-holds',
      climbUuid: 'rerated',
      status: 'send',
      quality: 1,
      climbedAt: '2026-03-01T00:00:00Z',
    });
    await insertTick(db, {
      uuid: 'high-older-current-holds',
      climbUuid: 'rerated',
      status: 'send',
      quality: 5,
      climbedAt: '2026-02-01T00:00:00Z',
    });
    await setTickRevision('low-newer-old-holds', 1);
    await setTickRevision('high-older-current-holds', 2);

    expect(uuids(await searchClimbsLocal(db, makeInput({ minUserRating: 4 })))).toEqual(['rerated']);
  });

  it('does not filter the personal grade: a grade given to an older version still counts', async () => {
    await insertClimb(db, { uuid: 'graded-on-old-holds' });
    await setClimbRevisions('graded-on-old-holds', 2, 2);
    await insertTick(db, { uuid: 'g-old', climbUuid: 'graded-on-old-holds', status: 'send', difficulty: 20 });
    await setTickRevision('g-old', 1);

    const result = await searchClimbsLocal(db, makeInput({ useMyGrades: true }));
    expect(find(result, 'graded-on-old-holds')?.myDifficulty).toBe(20);
    // The send itself no longer counts.
    expect(find(result, 'graded-on-old-holds')?.userAscents).toBe(0);
  });

  it('puts the climb’s holds version on the row', async () => {
    await insertClimb(db, { uuid: 'versioned' });
    await setClimbRevisions('versioned', 5, 3);

    const result = await searchClimbsLocal(db, makeInput());
    expect(find(result, 'versioned')?.holdsRevisionNumber).toBe(3);
  });
});

// Climbs → Collection → Liked (#6002), mirroring `onlyFavorited` in
// packages/db/src/queries/climbs/create-climb-filters.ts.
describe('searchClimbsLocal: liked climbs', () => {
  let db: TestSqliteDb;

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);
  });

  async function insertFavorite(opts: {
    climbUuid: string;
    boardName?: string;
    angle?: number;
    userId?: string | null;
  }): Promise<void> {
    await db.runAsync(
      'INSERT INTO user_favorites (board_name, climb_uuid, angle, user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [
        opts.boardName ?? 'kilter',
        opts.climbUuid,
        opts.angle ?? 40,
        opts.userId === undefined ? LOCAL_OWNER : opts.userId,
        '2026-10-01T00:00:00Z',
        '2026-10-01T00:00:00Z',
      ],
    );
  }

  const liked = makeInput({ onlyFavorited: true });

  it('lists only the hearted climbs on a downloaded board, not the whole catalogue', async () => {
    await insertClimb(db, { uuid: 'hearted' });
    await insertClimb(db, { uuid: 'not-hearted' });
    await insertClimb(db, { uuid: 'also-not-hearted' });
    await insertFavorite({ climbUuid: 'hearted' });

    expect(uuids(await searchClimbsLocal(db, liked))).toEqual(['hearted']);
    expect(await countClimbsLocal(db, liked)).toBe(1);
    // Without the flag the same board answers every climb.
    expect(await countClimbsLocal(db, makeInput())).toBe(3);
  });

  it('ignores the angle the heart was given at, as the server does', async () => {
    await insertClimb(db, { uuid: 'hearted-at-25' });
    await insertFavorite({ climbUuid: 'hearted-at-25', angle: 25 });

    expect(uuids(await searchClimbsLocal(db, liked))).toEqual(['hearted-at-25']);
  });

  it('does not match a heart on another board with the same climb uuid', async () => {
    await insertClimb(db, { uuid: 'shared-uuid' });
    await insertFavorite({ climbUuid: 'shared-uuid', boardName: 'tension' });

    expect(uuids(await searchClimbsLocal(db, liked))).toEqual([]);
  });

  it("keeps this device's own unsynced hearts and drops another account's leftovers", async () => {
    await insertClimb(db, { uuid: 'mine' });
    await insertClimb(db, { uuid: 'queued' });
    await insertClimb(db, { uuid: 'theirs' });
    await insertFavorite({ climbUuid: 'mine' });
    await insertFavorite({ climbUuid: 'queued', userId: null });
    await insertFavorite({ climbUuid: 'theirs', userId: 'someone-else' });

    expect(
      uuids(await searchClimbsLocal(db, makeInput({ onlyFavorited: true, sortBy: 'name', sortOrder: 'asc' }))),
    ).toEqual(['mine', 'queued']);
  });

  it('drops hearted climbs that are hidden, unlisted or drafts, like the server search', async () => {
    await insertClimb(db, { uuid: 'visible' });
    await insertClimb(db, { uuid: 'hidden', isHidden: 1 });
    await insertClimb(db, { uuid: 'unlisted', isListed: 0 });
    await insertClimb(db, { uuid: 'draft', isDraft: 1 });
    for (const climbUuid of ['visible', 'hidden', 'unlisted', 'draft']) {
      await insertFavorite({ climbUuid });
    }

    expect(uuids(await searchClimbsLocal(db, liked))).toEqual(['visible']);
  });

  it('matches nothing with no signed-in owner', async () => {
    await insertClimb(db, { uuid: 'hearted' });
    await insertFavorite({ climbUuid: 'hearted', userId: null });
    await clearLocalUserId(db);

    expect(uuids(await searchClimbsLocal(db, liked))).toEqual([]);
    expect(await countClimbsLocal(db, liked)).toBe(0);
  });
});

describe('spray first-ascent grades before pagination', () => {
  let db: TestSqliteDb;
  const search = (overrides: Partial<ClimbSearchInput> = {}) =>
    makeInput({
      boardName: 'spray',
      layoutId: 7,
      sizeId: 5,
      sortBy: 'difficulty',
      ...overrides,
    });
  const addClimb = (uuid: string) => insertClimb(db, { uuid, boardType: 'spray', layoutId: 7, angle: 40 });
  const addSend = (climbUuid: string, difficulty: number) =>
    insertTick(db, {
      uuid: `${climbUuid}-tick`,
      climbUuid,
      boardType: 'spray',
      status: 'send',
      difficulty,
    });

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);
  });

  it('filters, counts, sorts and paginates new climbs by their first local ascent', async () => {
    for (const [uuid, grade] of [
      ['low', 16],
      ['middle', 20],
      ['high', 24],
    ] as const) {
      await addClimb(uuid);
      await addSend(uuid, grade);
    }
    await insertTick(db, {
      uuid: 'later',
      climbUuid: 'middle',
      boardType: 'spray',
      status: 'flash',
      difficulty: 30,
      climbedAt: '2026-03-01T00:00:00Z',
    });
    const input = search({ minGrade: 16, maxGrade: 24, pageSize: 1 });
    expect(await countClimbsLocal(db, input)).toBe(3);
    for (const [page, uuid, grade] of [
      [0, 'high', 24],
      [1, 'middle', 20],
      [2, 'low', 16],
    ] as const) {
      const result = await searchClimbsLocal(db, { ...input, page });
      expect(uuids(result)).toEqual([uuid]);
      expect(result.hasMore).toBe(page < 2);
      expect(result.climbs[0].difficulty).toBe(getGradeLabel(grade, 'spray'));
    }
    expect(uuids(await searchClimbsLocal(db, search({ sortOrder: 'asc' })))).toEqual(['low', 'middle', 'high']);
    expect(await countClimbsLocal(db, search({ minGrade: 30 }))).toBe(0);
  });

  it('preserves canonical stats and Boardsesh grade precedence in search, count and detail', async () => {
    await addClimb('stats');
    await addSend('stats', 30);
    await insertStat(db, { climbUuid: 'stats', boardType: 'spray', displayDifficulty: 16 });
    await insertGrade(db, { climbUuid: 'stats', boardType: 'spray', universalGrade: 24 });
    await addClimb('estimate');
    await addSend('estimate', 30);
    await insertGrade(db, { climbUuid: 'estimate', boardType: 'spray', localGrade: 18, universalGrade: 22 });
    expect(uuids(await searchClimbsLocal(db, search({ minGrade: 16, maxGrade: 16 })))).toEqual(['stats']);
    expect(uuids(await searchClimbsLocal(db, search({ minGrade: 22, maxGrade: 22 })))).toEqual(['estimate']);
    expect(await countClimbsLocal(db, search({ minGrade: 30 }))).toBe(0);
    expect(await countClimbsLocal(db, search({ gradeSource: 'BOARDSESH', minGrade: 24, maxGrade: 24 }))).toBe(1);
    expect(uuids(await searchClimbsLocal(db, search()))).toEqual(['estimate', 'stats']);
    expect(uuids(await searchClimbsLocal(db, search({ gradeSource: 'BOARDSESH' })))).toEqual(['stats', 'estimate']);
    const detail = await getClimbLocal(db, {
      boardName: 'spray',
      layoutId: 7,
      angle: 40,
      climbUuid: 'estimate',
      viewerId: LOCAL_OWNER,
    });
    expect(detail?.boardseshDifficulty).toBe(22);
    expect(detail?.difficulty).not.toBe(getGradeLabel(30, 'spray'));
  });

  it('ignores attempts, other accounts, anonymous ticks, other angles and other boards', async () => {
    await addClimb('ungraded');
    for (const tick of [
      { uuid: 'attempt', status: 'attempt' },
      { uuid: 'other-user', status: 'send', userId: 'someone-else' },
      { uuid: 'anonymous', status: 'send', userId: null },
      { uuid: 'other-angle', status: 'send', angle: 35 },
      { uuid: 'other-board', status: 'send', boardType: 'kilter' },
    ]) {
      await insertTick(db, { climbUuid: 'ungraded', boardType: 'spray', difficulty: 20, ...tick });
    }
    expect(await countClimbsLocal(db, search({ minGrade: 20, maxGrade: 20 }))).toBe(0);
    expect(uuids(await searchClimbsLocal(db, search({ minGrade: 20, maxGrade: 20 })))).toEqual([]);
    await insertTick(db, {
      uuid: 'first-flash',
      climbUuid: 'ungraded',
      boardType: 'spray',
      status: 'flash',
      difficulty: 20,
    });
    expect(await countClimbsLocal(db, search({ minGrade: 20, maxGrade: 20 }))).toBe(1);
    await clearLocalUserId(db);
    expect(await countClimbsLocal(db, search({ minGrade: 20, maxGrade: 20 }))).toBe(0);
  });

  it('uses the same fallback on the indexed ascent-ranking path', async () => {
    for (const uuid of ['popular-a', 'popular-b', 'popular-c']) {
      await addClimb(uuid);
      await addSend(uuid, 20);
      await insertStat(db, { climbUuid: uuid, boardType: 'spray', ascensionistCount: 10 });
    }
    const input = search({ sortBy: 'ascents', minGrade: 20, maxGrade: 20, pageSize: 1 });
    expect(await countClimbsLocal(db, input)).toBe(3);
    const result = await searchClimbsLocal(db, input);
    expect(uuids(result)).toEqual(['popular-c']);
    expect(result.hasMore).toBe(true);
    expect(result.climbs[0].difficulty).toBe(getGradeLabel(20, 'spray'));
  });
});

describe('searchClimbsLocal: Quantum occupied-layer overlap', () => {
  let db: TestSqliteDb;

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);
    await insertClimb(db, {
      uuid: 'zero-overlap',
      boardType: 'quantum',
      layoutId: 9101,
      frames: 'p4r13p5r13',
      compatibleSizeIds: [9201],
      requiredSetIds: [],
    });
    await insertClimb(db, {
      uuid: 'one-overlap',
      boardType: 'quantum',
      layoutId: 9101,
      frames: 'p2r13p6r13',
      compatibleSizeIds: [9201],
      requiredSetIds: [],
    });
    await insertClimb(db, {
      uuid: 'two-overlaps',
      boardType: 'quantum',
      layoutId: 9101,
      frames: 'p1r12p2r13p7r14',
      compatibleSizeIds: [9201],
      requiredSetIds: [],
    });
  });

  const quantumInput = (overrides: Partial<ClimbSearchInput>): ClimbSearchInput =>
    makeInput({
      boardName: 'quantum',
      layoutId: 9101,
      sizeId: 9201,
      setIds: '1',
      angle: 0,
      pageSize: 20,
      ...overrides,
    });

  it('applies none and at-most-one before both rows and count', async () => {
    const none = quantumInput({ occupiedPlacementIds: [1, 2], maxOccupiedOverlap: 0 });
    expect((await searchClimbsLocal(db, none)).climbs.map((climb) => climb.uuid)).toEqual(['zero-overlap']);
    expect(await countClimbsLocal(db, none)).toBe(1);

    const atMostOne = quantumInput({ occupiedPlacementIds: [1, 2], maxOccupiedOverlap: 1 });
    expect((await searchClimbsLocal(db, atMostOne)).climbs.map((climb) => climb.uuid).sort()).toEqual([
      'one-overlap',
      'zero-overlap',
    ]);
    expect(await countClimbsLocal(db, atMostOne)).toBe(2);
  });

  it('disables the filter when confirmed geometry is absent', async () => {
    const input = quantumInput({ maxOccupiedOverlap: 0 });
    expect((await searchClimbsLocal(db, input)).climbs).toHaveLength(3);
  });
});

describe('MoonBoard difficulty sort fills a missing grade with the estimate', () => {
  let db: TestSqliteDb;
  // Browsing 25°: Moon only has a grade here for the problems set at 25°.
  const search = (sortOrder: 'asc' | 'desc', overrides: Partial<ClimbSearchInput> = {}) =>
    makeInput({ boardName: 'moonboard', angle: 25, sortBy: 'difficulty', sortOrder, ...overrides });

  beforeEach(async () => {
    db = createTestDatabase();
    await ensureMutationQueueTable(db);
    await runMigrations(db);
    await stampLocalUserId(db, LOCAL_OWNER);

    const moon = (uuid: string) => insertClimb(db, { uuid, boardType: 'moonboard', compatibleSizeIds: null });
    // A real Moon V4 at 25°.
    await moon('real-v4');
    await insertStat(db, { climbUuid: 'real-v4', boardType: 'moonboard', angle: 25, displayDifficulty: 18 });
    // A real Moon grade beats any grade row the climb also carries.
    await moon('real-v3-with-grade-row');
    await insertStat(db, {
      climbUuid: 'real-v3-with-grade-row',
      boardType: 'moonboard',
      angle: 25,
      displayDifficulty: 17,
    });
    await insertGrade(db, {
      climbUuid: 'real-v3-with-grade-row',
      boardType: 'moonboard',
      angle: 25,
      localGrade: 30,
      confidence: 'confirmed',
    });
    // Set at 40°: no Moon grade at 25°, only the transposed estimate (≈V8).
    await moon('estimate-v8');
    await insertGrade(db, {
      climbUuid: 'estimate-v8',
      boardType: 'moonboard',
      angle: 25,
      localGrade: 24.2,
      confidence: 'moonboard_angle_estimate',
    });
    // A setter_only grade is never shown, so it never sorts either.
    await moon('setter-only');
    await insertGrade(db, {
      climbUuid: 'setter-only',
      boardType: 'moonboard',
      angle: 25,
      localGrade: 30,
      confidence: 'setter_only',
    });
    await moon('no-grade');
  });

  it('sorts the estimate among the real grades, easiest first', async () => {
    const order = uuids(await searchClimbsLocal(db, search('asc')));
    expect(order.slice(-3)).toEqual(['real-v3-with-grade-row', 'real-v4', 'estimate-v8']);
    expect(order.slice(0, 2).sort()).toEqual(['no-grade', 'setter-only']);
  });

  it('sorts the estimate among the real grades, hardest first', async () => {
    const order = uuids(await searchClimbsLocal(db, search('desc')));
    expect(order.slice(0, 3)).toEqual(['estimate-v8', 'real-v4', 'real-v3-with-grade-row']);
    expect(order.slice(3).sort()).toEqual(['no-grade', 'setter-only']);
  });

  it('keeps my own grade ahead of the estimate', async () => {
    await insertTick(db, {
      uuid: 'my-tick',
      climbUuid: 'estimate-v8',
      boardType: 'moonboard',
      angle: 25,
      status: 'send',
      difficulty: 12,
    });
    const order = uuids(await searchClimbsLocal(db, search('asc', { useMyGrades: true })));
    expect(order.indexOf('estimate-v8')).toBeLessThan(order.indexOf('real-v3-with-grade-row'));
  });

  it('leaves a stats-less Kilter climb unsorted, estimate or not', async () => {
    await insertClimb(db, { uuid: 'kilter-real' });
    await insertStat(db, { climbUuid: 'kilter-real', angle: 25, displayDifficulty: 18 });
    await insertClimb(db, { uuid: 'kilter-estimate' });
    await insertGrade(db, {
      climbUuid: 'kilter-estimate',
      angle: 25,
      localGrade: 24,
      confidence: 'cross_angle_estimate',
    });

    const order = uuids(await searchClimbsLocal(db, search('desc', { boardName: 'kilter' })));
    expect(order).toEqual(['kilter-real', 'kilter-estimate']);
  });
});
