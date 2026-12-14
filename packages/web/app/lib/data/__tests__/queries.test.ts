// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { HIDDEN_WITHDRAWN_CLIMB_BOARD_NAMES } from '@boardsesh/board-config';
import type { BoardName } from '@boardsesh/shared-schema';
import { getClimb, getClimbStatsForAllAngles } from '../queries';
import type { Climb } from '@/app/lib/types';

/** `getClimb` resolves `null` for a genuinely missing row; these cases all expect a hit. */
function assertClimb(climb: Climb | null): Climb {
  if (!climb) {
    throw new Error('expected getClimb to resolve a climb row');
  }
  return climb;
}

const { mockSqlTag, rowsFromResultMock, contentCache } = vi.hoisted(() => {
  const mockSqlTag = Object.assign(vi.fn(), { unsafe: vi.fn() });
  const rowsFromResultMock = <T>(result: unknown): T[] => {
    if (Array.isArray(result)) {
      return result as T[];
    }
    throw new TypeError('Expected postgres-js query result to be a row array');
  };
  const contentCache = { enabled: false, entries: new Map<string, unknown>() };
  return { mockSqlTag, rowsFromResultMock, contentCache };
});

vi.mock('server-only', () => ({}));

vi.mock('next/cache', () => ({
  unstable_cache:
    <T extends (...args: unknown[]) => unknown>(fn: T, keyParts: string[]) =>
    (...args: Parameters<T>) => {
      if (!contentCache.enabled) {
        return fn(...args);
      }
      const cacheKey = JSON.stringify([keyParts, args]);
      if (contentCache.entries.has(cacheKey)) {
        return contentCache.entries.get(cacheKey);
      }
      const response = fn(...args);
      contentCache.entries.set(cacheKey, response);
      return response;
    },
}));

vi.mock('@/app/lib/db/db', () => ({
  sql: mockSqlTag,
  rowsFromResult: rowsFromResultMock,
}));

/** A MoonBoard canonical climb that an older, delisted uuid aliases onto. */
const canonicalRow9 = {
  uuid: 'canonical-uuid-9',
  setter_username: 'setter9',
  userId: null,
  name: 'Merged Climb',
  description: '',
  layoutId: 3,
  boardType: 'moonboard',
  frames: 'p1r42',
  framesCount: 1,
  framesPace: 0,
  angle: 40,
  ascensionist_count: 5,
  difficulty_id: 20,
  quality_average: '3.50',
  difficulty_error: '0.00',
  benchmark_difficulty: null,
  is_draft: false,
  created_at: '2024-01-01T00:00:00.000Z',
  published_at: '2024-01-01T00:00:00.000Z',
  characteristics: null,
};

// Both the SQL predicate and the live guard read this capability-derived list.
// Extend it in a test to exercise a future board without copying either rule.
const hiddenWithdrawnBoardNames = HIDDEN_WITHDRAWN_CLIMB_BOARD_NAMES as BoardName[];
const originalHiddenWithdrawnBoardNames = [...hiddenWithdrawnBoardNames];

describe('getClimb', () => {
  beforeEach(() => {
    mockSqlTag.mockReset();
    mockSqlTag.unsafe.mockReset();
    mockSqlTag.unsafe.mockImplementation((queryText: string, params: unknown[]) => mockSqlTag(queryText, ...params));
    contentCache.enabled = false;
    contentCache.entries.clear();
  });

  afterEach(() => {
    hiddenWithdrawnBoardNames.splice(0, hiddenWithdrawnBoardNames.length, ...originalHiddenWithdrawnBoardNames);
  });

  it('maps layoutId, boardType, and derives difficulty/is_no_match from characteristics', async () => {
    mockSqlTag.mockResolvedValueOnce([
      {
        uuid: 'climb-uuid-1',
        setter_username: 'setter1',
        userId: 'user-1',
        name: 'Test Climb',
        description: null,
        layoutId: 8,
        boardType: 'kilter',
        frames: 'p1r12p2r13',
        framesCount: 1,
        framesPace: 0,
        angle: 40,
        ascensionist_count: 12,
        difficulty_id: 20,
        quality_average: '2.50',
        difficulty_error: '0.10',
        benchmark_difficulty: null,
        is_draft: false,
        created_at: '2024-01-01T00:00:00.000Z',
        published_at: '2024-01-02T00:00:00.000Z',
        characteristics: ['no_match'],
      },
    ]);

    const climb = assertClimb(
      await getClimb({
        board_name: 'kilter',
        layout_id: 8,
        size_id: 10,
        set_ids: [1, 2],
        angle: 40,
        climb_uuid: 'climb-uuid-1',
      }),
    );

    expect(mockSqlTag).toHaveBeenCalledTimes(1);
    expect(climb.uuid).toBe('climb-uuid-1');
    expect(climb.layoutId).toBe(8);
    expect(climb.boardType).toBe('kilter');
    expect(climb.difficulty).toBe('6c/V5');
    expect(climb.is_no_match).toBe(true);
    expect(climb.ascensionist_count).toBe(12);
  });

  it('derives is_no_match from the description prefix when characteristics is null', async () => {
    mockSqlTag.mockResolvedValueOnce([
      {
        uuid: 'climb-uuid-2',
        setter_username: 'setter2',
        userId: null,
        name: 'Legacy Climb',
        description: 'No match\nSome beta notes',
        layoutId: 1,
        boardType: 'kilter',
        frames: 'p1r12',
        framesCount: 1,
        framesPace: 0,
        angle: 40,
        ascensionist_count: 0,
        difficulty_id: null,
        quality_average: null,
        difficulty_error: null,
        benchmark_difficulty: null,
        is_draft: false,
        created_at: '2024-01-01T00:00:00.000Z',
        published_at: null,
        characteristics: null,
      },
    ]);

    const climb = assertClimb(
      await getClimb({
        board_name: 'kilter',
        layout_id: 1,
        size_id: 10,
        set_ids: [1, 2],
        angle: 40,
        climb_uuid: 'climb-uuid-2',
      }),
    );

    expect(climb.layoutId).toBe(1);
    expect(climb.boardType).toBe('kilter');
    expect(climb.difficulty).toBe('');
    expect(climb.is_no_match).toBe(true);
  });

  it('is_no_match is false when characteristics has no no_match token and the description does not start with "no match"', async () => {
    mockSqlTag.mockResolvedValueOnce([
      {
        uuid: 'climb-uuid-3',
        setter_username: 'setter3',
        userId: null,
        name: 'Normal Climb',
        description: 'Great warmup',
        layoutId: 1,
        boardType: 'tension',
        frames: 'p1r12',
        framesCount: 1,
        framesPace: 0,
        angle: 40,
        ascensionist_count: 3,
        difficulty_id: 22,
        quality_average: '3.00',
        difficulty_error: '0.00',
        benchmark_difficulty: null,
        is_draft: false,
        created_at: '2024-01-01T00:00:00.000Z',
        published_at: '2024-01-01T00:00:00.000Z',
        characteristics: ['method_footless'],
      },
    ]);

    const climb = assertClimb(
      await getClimb({
        board_name: 'tension',
        layout_id: 1,
        size_id: 10,
        set_ids: [1],
        angle: 40,
        climb_uuid: 'climb-uuid-3',
      }),
    );

    expect(climb.boardType).toBe('tension');
    expect(climb.difficulty).toBe('7a/V6');
    expect(climb.is_no_match).toBe(false);
  });

  it('resolves an old/merged climb link through board_climb_aliases to the canonical uuid', async () => {
    // First read: the alias URL, which Postgres resolves to the canonical row.
    // Second read: the canonical's own cache entry.
    mockSqlTag.mockResolvedValueOnce([canonicalRow9]).mockResolvedValueOnce([canonicalRow9]);

    const climb = assertClimb(
      await getClimb({
        board_name: 'moonboard',
        layout_id: 3,
        size_id: 1,
        set_ids: [1],
        angle: 40,
        climb_uuid: 'old-alias-uuid-9', // a bookmarked link to the now-delisted row
      }),
    );

    // The statement resolves the requested alias inside a CTE before it joins
    // board_climbs. The canonical UUID is returned by Postgres rather than
    // interpolated from JavaScript.
    const [queryStrings, ...climbQueryValues] = mockSqlTag.mock.calls[0];
    const climbQueryText = String(queryStrings);
    expect(climbQueryText).toContain('resolved_climb AS NOT MATERIALIZED');
    expect(climbQueryText).toContain('board_climb_aliases');
    expect(climbQueryValues).toContain('old-alias-uuid-9');
    expect(climb.uuid).toBe('canonical-uuid-9');

    // The row is then served from the canonical's own entry, so the
    // `climb-${canonical}` revalidate also clears what the alias URL shows.
    expect(mockSqlTag).toHaveBeenCalledTimes(2);
    const [, ...canonicalQueryValues] = mockSqlTag.mock.calls[1];
    expect(canonicalQueryValues).toContain('canonical-uuid-9');
    expect(canonicalQueryValues).not.toContain('old-alias-uuid-9');
  });

  it('skips the alias lookup for a listed row: the probe sits behind an is_listed check', async () => {
    mockSqlTag.mockResolvedValueOnce([{ ...canonicalRow9, uuid: 'listed-uuid' }]);

    await getClimb({
      board_name: 'moonboard',
      layout_id: 3,
      size_id: 1,
      set_ids: [1],
      angle: 40,
      climb_uuid: 'listed-uuid',
    });

    // One statement: the requested uuid matched, so there is no second hop.
    expect(mockSqlTag).toHaveBeenCalledTimes(1);
    const [queryStrings] = mockSqlTag.mock.calls[0];
    const climbQueryText = String(queryStrings);
    // The alias probe is the ELSE branch of a CASE whose WHEN is the listed-row
    // check, so Postgres never runs it for a listed climb. Reordering these
    // would put the alias read back on every crawl hit.
    const listedCheck = climbQueryText.indexOf('requested.is_listed');
    const elseBranch = climbQueryText.indexOf('ELSE');
    expect(listedCheck).toBeGreaterThan(-1);
    expect(elseBranch).toBeGreaterThan(listedCheck);
    expect(climbQueryText.indexOf('board_climb_aliases')).toBeGreaterThan(elseBranch);
  });

  it('resolves null when no row matches, instead of throwing on an undefined row', async () => {
    mockSqlTag.mockResolvedValueOnce([]); // no resolved climb row

    const climb = await getClimb({
      board_name: 'kilter',
      layout_id: 8,
      size_id: 10,
      set_ids: [1, 2],
      angle: 40,
      climb_uuid: 'does-not-exist',
    });

    // The distinction the pages depend on: null means "no such climb" (404), a
    // rejection means "could not read" (500). Before this, dereferencing the
    // undefined row threw, and the page turned that throw into a 404 as well.
    expect(climb).toBeNull();
  });

  it('never selects a draft: the read has no viewer, so no owner to return one to', async () => {
    mockSqlTag.mockResolvedValueOnce([{ ...canonicalRow9, uuid: 'published-uuid' }]);

    await getClimb({
      board_name: 'moonboard',
      layout_id: 3,
      size_id: 1,
      set_ids: [1],
      angle: 40,
      climb_uuid: 'published-uuid',
    });

    const [queryStrings] = mockSqlTag.mock.calls[0];
    const climbQueryText = String(queryStrings);
    // On the selected row, after the alias hop, so an alias cannot lead to a
    // draft either. NULL-safe: a NULL flag is not a draft and still resolves.
    const selectedRowScope = climbQueryText.slice(climbQueryText.indexOf('INNER JOIN board_climbs climbs'));
    expect(selectedRowScope).toContain('AND climbs.is_draft IS NOT TRUE');
  });

  it('excludes withdrawn supplier climbs and unreleased Quantum layouts before caching', async () => {
    mockSqlTag.mockResolvedValueOnce([]);
    expect(
      await getClimb({
        board_name: 'quantum',
        layout_id: 9101,
        size_id: 9201,
        set_ids: [1],
        angle: 40,
        climb_uuid: 'withdrawn-route',
      }),
    ).toBeNull();
    const [queryText, ...params] = mockSqlTag.mock.calls[0];
    const normalized = String(queryText).replace(/\s+/g, ' ');
    expect(normalized).toContain("climbs.board_type IS NOT DISTINCT FROM 'quantum' AND climbs.layout_id NOT IN");
    expect(normalized).toContain("climbs.board_type IN ('quantum')");
    expect(normalized).toContain('climbs.is_listed IS NOT TRUE');
    expect(normalized).toContain('climbs.is_boardsesh_authored IS FALSE');
    expect(normalized).toContain('climbs.controller_route_uuid IS NOT NULL');
    expect(normalized).toContain('AND climbs.is_draft IS NOT TRUE');
    expect(params).toContain(9101);
    expect(params).toContain(9104);
    expect(params).not.toContain(9105);
  });

  it.each([
    ['quantum', 'canonical'],
    ['quantum', 'alias'],
    ['tension', 'canonical'],
    ['tension', 'alias'],
  ] as const)('rechecks %s %s visibility after a cached public read', async (boardName, urlKind) => {
    if (boardName === 'tension') {
      hiddenWithdrawnBoardNames.push(boardName);
    }
    contentCache.enabled = true;
    const climbUuid = `${boardName}-canonical`;
    const aliasUuid = `${boardName}-alias`;
    const layoutId = boardName === 'quantum' ? 9101 : 1;
    const publishedClimb = { ...canonicalRow9, uuid: climbUuid, boardType: boardName, layoutId };
    const params = {
      board_name: boardName,
      layout_id: layoutId,
      size_id: boardName === 'quantum' ? 9201 : 1,
      set_ids: [1],
      angle: 40,
      climb_uuid: urlKind === 'alias' ? aliasUuid : climbUuid,
    };
    mockSqlTag.mockResolvedValueOnce([publishedClimb]);
    if (urlKind === 'alias') {
      mockSqlTag.mockResolvedValueOnce([publishedClimb]);
    }
    mockSqlTag.mockResolvedValueOnce([{ uuid: climbUuid }]);
    expect((await getClimb(params))?.name).toBe('Merged Climb');
    const readsBeforeWithdrawal = mockSqlTag.mock.calls.length;

    // The supplier withdraws the route. Its cached title/frames still exist,
    // but only the live eligibility read executes and the page gets no content.
    mockSqlTag.mockResolvedValueOnce([]);
    expect(await getClimb(params)).toBeNull();
    expect(mockSqlTag).toHaveBeenCalledTimes(readsBeforeWithdrawal + 1);
    const [visibilitySql, ...visibilityParams] = mockSqlTag.mock.calls.at(-1)!;
    expect(visibilitySql).toContain('is_listed IS NOT TRUE');
    expect(visibilitySql).toContain(boardName === 'tension' ? "IN ('quantum', 'tension')" : "IN ('quantum')");
    expect(visibilityParams).toContain(boardName);
    expect(visibilityParams).toContain(climbUuid);
    expect(visibilityParams).not.toContain(aliasUuid);

    mockSqlTag.mockRejectedValueOnce(new Error('Current eligibility unavailable'));
    await expect(getClimb(params)).rejects.toThrow('Current eligibility unavailable');
  });

  it('keeps checking Quantum model release when its withdrawal capability is readable', async () => {
    hiddenWithdrawnBoardNames.splice(hiddenWithdrawnBoardNames.indexOf('quantum'), 1);
    const climbUuid = 'quantum-model-gate';
    mockSqlTag
      .mockResolvedValueOnce([{ ...canonicalRow9, uuid: climbUuid, boardType: 'quantum', layoutId: 9101 }])
      .mockResolvedValueOnce([]);

    expect(
      await getClimb({
        board_name: 'quantum',
        layout_id: 9101,
        size_id: 9201,
        set_ids: [1],
        angle: 40,
        climb_uuid: climbUuid,
      }),
    ).toBeNull();
    expect(mockSqlTag).toHaveBeenCalledTimes(2);
    const [visibilitySql] = mockSqlTag.mock.calls[1];
    expect(visibilitySql).toContain("board_type IS NOT DISTINCT FROM 'quantum'");
    expect(visibilitySql).not.toContain("IN ('quantum')");
  });

  it.each(['kilter', 'moonboard'] as const)('keeps withdrawn %s climbs readable by cached link', async (boardName) => {
    contentCache.enabled = true;
    const climbUuid = `${boardName}-withdrawn-readable`;
    mockSqlTag.mockResolvedValueOnce([{ ...canonicalRow9, uuid: climbUuid, boardType: boardName }]);
    const params = {
      board_name: boardName,
      layout_id: 3,
      size_id: 1,
      set_ids: [1],
      angle: 40,
      climb_uuid: climbUuid,
    };

    expect((await getClimb(params))?.uuid).toBe(climbUuid);
    expect((await getClimb(params))?.uuid).toBe(climbUuid);
    expect(mockSqlTag).toHaveBeenCalledTimes(1);
  });

  it('never sends the author account id: the page has no viewer and a shared cache', async () => {
    mockSqlTag.mockResolvedValueOnce([{ ...canonicalRow9, uuid: 'published-uuid' }]);

    await getClimb({
      board_name: 'moonboard',
      layout_id: 3,
      size_id: 1,
      set_ids: [1],
      angle: 40,
      climb_uuid: 'published-uuid',
    });

    const [queryStrings] = mockSqlTag.mock.calls[0];
    const climbQueryText = String(queryStrings);
    expect(climbQueryText).toContain('NULL::text as "userId"');
    expect(climbQueryText.split('SELECT climbs.uuid')[1].split('FROM resolved_climb')[0]).not.toContain(
      'climbs.user_id',
    );
  });

  it('returns no benchmark grade for a NaN benchmark_difficulty, which passes "> 0" in Postgres', async () => {
    mockSqlTag.mockResolvedValueOnce([{ ...canonicalRow9, uuid: 'published-uuid' }]);

    await getClimb({
      board_name: 'moonboard',
      layout_id: 3,
      size_id: 1,
      set_ids: [1],
      angle: 40,
      climb_uuid: 'published-uuid',
    });

    const [queryStrings] = mockSqlTag.mock.calls[0];
    const climbQueryText = String(queryStrings).replace(/\s+/g, ' ');
    expect(climbQueryText).toContain(
      "CASE WHEN climb_stats.benchmark_difficulty > 0 AND climb_stats.benchmark_difficulty <> 'NaN'::double precision THEN",
    );
  });
});

describe('getClimbStatsForAllAngles', () => {
  beforeEach(() => {
    mockSqlTag.unsafe.mockReset();
  });

  async function renderedStatsQuery(): Promise<string> {
    mockSqlTag.unsafe.mockResolvedValueOnce([]);
    await getClimbStatsForAllAngles('kilter', 'some-climb-uuid');
    // Through the primary pool's postgres.js `unsafe`, whose pending query the
    // read deadline can cancel: the first ascent below is decided by tick
    // audiences, so it is not read from the replica.
    const [queryText, params] = mockSqlTag.unsafe.mock.calls[0] as [string, unknown[]];
    expect(params).toEqual(expect.arrayContaining(['kilter', 'some-climb-uuid']));
    return queryText.replace(/\s+/g, ' ');
  }

  it('returns no stats for a draft climb, and still returns a stats row that has no climb row', async () => {
    // NOT EXISTS rather than a join: only a climb row that IS a draft removes
    // the stats, so stats whose climb row is missing read as they did.
    expect(await renderedStatsQuery()).toContain(
      'AND NOT EXISTS ( SELECT 1 FROM board_climbs draft_climb WHERE draft_climb.board_type = climb_stats.board_type AND draft_climb.uuid = climb_stats.climb_uuid AND draft_climb.is_draft IS TRUE )',
    );
  });

  it('credits the first ascent through the tick projection, never the stored name or date alone', async () => {
    const query = await renderedStatsQuery();
    // A Boardsesh-authored climb is credited to the earliest send an anonymous
    // visitor may read, and dated by that same send. The stored values are the
    // ELSE branch, for manufacturer climbs only.
    expect(query).toContain('privacy_fa_tick');
    expect(query).toContain('ELSE climb_stats.fa_username END as fa_username');
    expect(query).toContain('ELSE climb_stats.fa_at END as fa_at');
    expect(query).toContain('SELECT privacy_fa_tick.climbed_at FROM boardsesh_ticks privacy_fa_tick');
    expect(query).not.toMatch(/climb_stats\.fa_username,/);
    expect(query).not.toMatch(/climb_stats\.fa_at,/);
  });
});
