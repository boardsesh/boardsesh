import { describe, expect, it, vi } from 'vite-plus/test';
import { sql } from 'drizzle-orm';
import {
  buildRecommendationCountSql,
  buildRecommendationLoggedOverlapSql,
  RECOMMENDATION_TYPES,
  rowsOf,
  type RecommendationQueryParams,
  type SerialPlanDb,
} from '@boardsesh/db/queries';
import { db } from '../db/client';
import {
  countRecommendationCardClimbs,
  countRecommendationClimbRefs,
  selectRecommendationClimbRefs,
} from '../graphql/resolvers/playlists/helpers/recommendation-refs';

// Keep the real SQL and backend helpers; only replace the external cache.
const { cachedCounts } = vi.hoisted(() => ({ cachedCounts: new Map<string, number>() }));
vi.mock('../utils/redis-read-through', () => ({
  readThroughRedis: async ({ key, load }: { key: string; load: () => Promise<number> }) => {
    if (!cachedCounts.has(key)) {
      cachedCounts.set(key, await load());
    }
    return cachedCounts.get(key);
  },
}));

const USER = 'discovery-owner';
const TARGET = { boardType: 'kilter', layoutId: 1, sizeId: 10, angle: 40, setIds: [1] };
const UNLOGGED = ['new-a', 'new-b', 'other-board', 'other-user'];
const CANDIDATES = [
  ...UNLOGGED,
  'attempt',
  'cross-angle-send',
  'cross-angle-flash',
  'imported-attempt',
  'imported-send',
];

/** Transaction-local fixture tables run the production queries without changing
 * shared test fixtures. LIKE preserves column types/defaults; temporary tables
 * shadow public tables only on this connection and disappear at commit.
 */
async function withFixture(body: (executor: SerialPlanDb) => Promise<void>) {
  cachedCounts.clear();
  await db.transaction(async (tx) => {
    for (const table of [
      'board_climbs',
      'board_climb_stats',
      'board_climb_grades',
      'board_setter_stats',
      'board_climb_send_stats',
      'board_climb_aliases',
      'boardsesh_ticks',
    ]) {
      await tx.execute(sql`CREATE TEMP TABLE ${sql.identifier(table)}
        (LIKE ${sql.identifier('public')}.${sql.identifier(table)} INCLUDING DEFAULTS) ON COMMIT DROP`);
    }
    for (const uuid of CANDIDATES) {
      await tx.execute(sql`
        INSERT INTO board_climbs (uuid, board_type, layout_id, name, setter_username,
          is_listed, is_draft, is_hidden, compatible_size_ids, required_set_ids, published_at)
        VALUES (${uuid}, 'kilter', 1, ${uuid}, 'setter', true, false, false, ARRAY[10], ARRAY[1],
          ${new Date().toISOString()})
      `);
      await tx.execute(sql`
        INSERT INTO board_climb_stats (board_type, climb_uuid, angle, display_difficulty,
          quality_average, ascensionist_count)
        VALUES ('kilter', ${uuid}, 40, 20, 4.8, 30)
      `);
    }
    // What gives the climber a level on this board. Unlisted, so it is no candidate itself.
    await tx.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, name, is_listed)
      VALUES ('grade-anchor', 'kilter', 1, 'grade-anchor', false)
    `);
    await tx.execute(sql`
      INSERT INTO board_climb_grades (board_type, climb_uuid, angle, local_grade, confidence, model_version, coeff_version)
      VALUES ('kilter', 'grade-anchor', 40, 20, 'confirmed', 'test', 'test')
    `);
    await tx.execute(sql`
      INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source) VALUES
        ('kilter', 'alias-attempt', 'imported-attempt', 'discovery-test'),
        ('kilter', 'alias-send', 'imported-send', 'discovery-test'),
        ('kilter', 'alias-send-two', 'imported-send', 'discovery-test'),
        ('tension', 'alias-attempt', 'other-board', 'discovery-test')
    `);
    await tx.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status,
        difficulty, attempt_count, origin, climbed_at) VALUES
        ('anchor', ${USER}, 'kilter', 'grade-anchor', 40, 'send', 20, 2, 'native', now()),
        ('attempt', ${USER}, 'kilter', 'attempt', 40, 'attempt', null, 3, 'native', now()),
        ('send', ${USER}, 'kilter', 'cross-angle-send', 45, 'send', 20, 2, 'native', now()),
        ('flash', ${USER}, 'kilter', 'cross-angle-flash', 35, 'flash', 20, 1, 'aurora_pull', now()),
        ('import-attempt', ${USER}, 'kilter', 'alias-attempt', 45, 'attempt', null, 4, 'aurora_pull', now()),
        ('import-send', ${USER}, 'kilter', 'alias-send', 40, 'send', 20, 2, 'json_import', now()),
        ('duplicate-send', ${USER}, 'kilter', 'alias-send-two', 35, 'attempt', null, 2, 'kilter_pull', now()),
        ('canonical-send', ${USER}, 'kilter', 'imported-send', 45, 'send', 20, 2, 'native', now()),
        ('other-user', 'somebody-else', 'kilter', 'other-user', 40, 'attempt', null, 1, 'native', now()),
        ('other-board', ${USER}, 'tension', 'other-board', 40, 'attempt', null, 1, 'native', now())
    `);
    await body(tx);
  });
}

describe('personal recommendation discovery (real PostgreSQL)', () => {
  it.each(RECOMMENDATION_TYPES)('%s excludes every logged canonical climb from every page and count', async (type) => {
    await withFixture(async (tx) => {
      const first = await selectRecommendationClimbRefs(type, TARGET, USER, 0, 2, tx);
      const next = await selectRecommendationClimbRefs(type, TARGET, USER, 1, 2, tx);
      const pastEnd = await selectRecommendationClimbRefs(type, TARGET, USER, 2, 2, tx);
      expect([...first, ...next].map((ref) => ref.climbUuid).sort()).toEqual(UNLOGGED);
      expect(first).toHaveLength(2);
      expect(next).toHaveLength(2);
      expect(pastEnd).toEqual([]);
      expect(await countRecommendationClimbRefs(type, TARGET, USER, tx)).toBe(4);
      expect(await countRecommendationCardClimbs(type, TARGET, USER, tx)).toBe(4);

      // Public generation keeps the full candidate universe. Duplicate aliases
      // and logs subtract each canonical candidate once, never once per tick.
      const params: RecommendationQueryParams = {
        type,
        target: TARGET,
        shorterSizeIds: [],
        narrowerSameHeightSizeIds: [],
        gradeBand: type === 'RECOMMENDED_AT_LEVEL' ? { minDifficultyId: 15, maxDifficultyId: 24 } : null,
        excludeUserId: null,
        freshWindowDays: 365,
      };
      const catalog = rowsOf<{ count: number }>(await tx.execute(buildRecommendationCountSql(params)))[0].count;
      const logged = rowsOf<{ count: number }>(await tx.execute(buildRecommendationLoggedOverlapSql(params, USER)))[0]
        .count;
      expect(catalog).toBe(CANDIDATES.length);
      expect(logged).toBe(5);
      expect(catalog - logged).toBe(4);
    });
  });

  it.each(RECOMMENDATION_TYPES)(
    '%s subtracts a new imported attempt immediately from its warm card cache',
    async (type) => {
      await withFixture(async (tx) => {
        expect(await countRecommendationCardClimbs(type, TARGET, USER, tx)).toBe(4);
        const cacheBefore = [...cachedCounts.entries()];
        await tx.execute(sql`
        INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
        VALUES ('kilter', 'new-alias', 'new-a', 'discovery-test')
      `);
        await tx.execute(sql`
        INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status,
          attempt_count, origin, climbed_at)
        VALUES ('new-log', ${USER}, 'kilter', 'new-alias', 50, 'attempt', 1, 'aurora_pull', now())
      `);
        expect(await countRecommendationCardClimbs(type, TARGET, USER, tx)).toBe(3);
        expect([...cachedCounts.entries()]).toEqual(cacheBefore);
        expect(await countRecommendationClimbRefs(type, TARGET, USER, tx)).toBe(3);
        expect(
          (await selectRecommendationClimbRefs(type, TARGET, USER, 0, 20, tx)).map((ref) => ref.climbUuid).sort(),
        ).toEqual(UNLOGGED.filter((uuid) => uuid !== 'new-a'));
      });
    },
  );
});
