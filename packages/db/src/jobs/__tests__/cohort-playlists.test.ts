import assert from 'node:assert/strict';
import test from 'node:test';
import { PgDialect } from 'drizzle-orm/pg-core';
import { ANGLES, getLayoutById, MOONBOARD_ANGLES, MOONBOARD_CELL_SETS, MOONBOARD_SIZE } from '@boardsesh/board-config';
import { getLayout, getSetsForLayoutAndSize, getSizesForLayoutId } from '@boardsesh/board-constants/product-sizes';
import { parseGeneratedRecommendationKey } from '../../queries/playlists/generated-recommendation-key';
import { buildRecommendationRefsSql, type RecommendationType } from '../../queries/recommendations';
import {
  COHORT_VARIANTS,
  COHORTS,
  cohortKey,
  cohortPlaylistName,
  cohortSetIds,
  cohortTarget,
  type Cohort,
} from '../cohort-playlists';

/**
 * The cohort table behind the Boardsesh-made playlists. Every row has to name a
 * board setup that exists in the board catalogue, or the nightly job publishes
 * a playlist for a board nobody can pick; and the original nine Kilter and
 * Tension rows must keep their keys and names, because the job upserts by key
 * and a renamed list reads as a different playlist to anyone who saved it.
 */

const everyPlaylist = COHORTS.flatMap((cohort) => cohort.variants.map((slug) => ({ cohort, slug })));

void test('no cohort is a spray wall', () => {
  for (const cohort of COHORTS) {
    assert.notEqual(cohort.boardType as string, 'spray');
  }
});

void test('every cohort names a layout, size, hold sets and angle the catalogue has', () => {
  for (const cohort of COHORTS) {
    const label = `${cohort.boardType} ${cohort.layoutId}/${cohort.sizeId} @ ${cohort.angle}`;
    assert.ok(ANGLES[cohort.boardType].includes(cohort.angle), `${label}: angle`);
    const setIds = cohortSetIds(cohort);
    assert.ok(setIds.length > 0, `${label}: hold sets`);

    if (cohort.boardType === 'moonboard') {
      const layout = getLayoutById(cohort.layoutId);
      assert.ok(layout, `${label}: layout`);
      assert.equal(cohort.sizeId, MOONBOARD_SIZE.id, `${label}: size`);
      assert.ok((MOONBOARD_ANGLES as readonly number[]).includes(cohort.angle), `${label}: graded angle`);
      // Every set a problem on this layout can require (from the grid cell -> set
      // map that fills required_set_ids) must be in the cohort, or a problem
      // using that set would never qualify.
      const cellSets = new Set(Object.values(MOONBOARD_CELL_SETS[cohort.layoutId] ?? {}));
      assert.ok(cellSets.size > 0, `${label}: the layout has a cell -> set map`);
      for (const setId of cellSets) {
        assert.ok(setIds.includes(setId), `${label}: set ${setId} is in the cohort`);
      }
      assert.equal(cohort.setAngleOnly, true, `${label}: MoonBoard problems belong to their set angle`);
      continue;
    }

    assert.ok(getLayout(cohort.boardType, cohort.layoutId), `${label}: layout`);
    assert.ok(
      getSizesForLayoutId(cohort.boardType, cohort.layoutId).some((size) => size.id === cohort.sizeId),
      `${label}: size belongs to the layout`,
    );
    assert.deepEqual(
      setIds,
      getSetsForLayoutAndSize(cohort.boardType, cohort.layoutId, cohort.sizeId).map((set) => set.id),
      `${label}: every hold set of the layout at that size`,
    );
  }
});

void test('one setup publishes Fresh at one angle at most', () => {
  // Fresh has no stats bounds, so its climbs do not depend on the angle: two
  // angles of one setup would publish the same list twice. The original
  // Kilter Homewall 10x12 rows predate this and keep their 45° Fresh list.
  const seen = new Set<string>();
  for (const cohort of COHORTS) {
    if (!cohort.variants.includes('fresh')) {
      continue;
    }
    const setup = `${cohort.boardType}:${cohort.layoutId}:${cohort.sizeId}`;
    if (setup === 'kilter:8:25') {
      continue;
    }
    assert.ok(!seen.has(setup), `${setup}: Fresh at a second angle`);
    seen.add(setup);
  }
});

void test('every cohort publishes at least one variant, each once, under a unique key', () => {
  for (const cohort of COHORTS) {
    assert.ok(cohort.variants.length > 0);
    assert.equal(new Set(cohort.variants).size, cohort.variants.length);
  }
  const keys = everyPlaylist.map(({ cohort, slug }) => cohortKey(cohort, COHORT_VARIANTS[slug]));
  assert.equal(new Set(keys).size, keys.length);
});

void test('every cohort key reads back as its own board setup and kind', () => {
  // Discover's generatedKind filter and the playlist page parse these keys, so a
  // new cohort must produce the same five-part shape as the original nine.
  for (const { cohort, slug } of everyPlaylist) {
    const key = cohortKey(cohort, COHORT_VARIANTS[slug]);
    assert.deepEqual(parseGeneratedRecommendationKey(key), {
      boardType: cohort.boardType,
      layoutId: cohort.layoutId,
      sizeId: cohort.sizeId,
      angle: cohort.angle,
      kind: slug,
    });
  }
});

void test('the original nine cohorts keep their keys and names', () => {
  // As published in production on 2026-12-05.
  const published: Record<string, string> = {
    'kilter:1:10:40:crowd-favorites': 'Crowd Favorites · Kilter Board Original 12 x 12 with kickboard @ 40°',
    'kilter:1:10:40:fresh': 'Fresh · Kilter Board Original 12 x 12 with kickboard @ 40°',
    'kilter:1:10:40:hidden-gems': 'Hidden Gems · Kilter Board Original 12 x 12 with kickboard @ 40°',
    'kilter:1:7:40:crowd-favorites': 'Crowd Favorites · Kilter Board Original 12 x 14 @ 40°',
    'kilter:1:7:40:fresh': 'Fresh · Kilter Board Original 12 x 14 @ 40°',
    'kilter:1:7:40:hidden-gems': 'Hidden Gems · Kilter Board Original 12 x 14 @ 40°',
    'kilter:8:17:40:crowd-favorites': 'Crowd Favorites · Kilter Board Homewall 7x10 @ 40°',
    'kilter:8:17:40:fresh': 'Fresh · Kilter Board Homewall 7x10 @ 40°',
    'kilter:8:17:40:hidden-gems': 'Hidden Gems · Kilter Board Homewall 7x10 @ 40°',
    'kilter:8:21:40:crowd-favorites': 'Crowd Favorites · Kilter Board Homewall 10x10 @ 40°',
    'kilter:8:21:40:fresh': 'Fresh · Kilter Board Homewall 10x10 @ 40°',
    'kilter:8:21:40:hidden-gems': 'Hidden Gems · Kilter Board Homewall 10x10 @ 40°',
    'kilter:8:25:40:crowd-favorites': 'Crowd Favorites · Kilter Board Homewall 10x12 @ 40°',
    'kilter:8:25:40:fresh': 'Fresh · Kilter Board Homewall 10x12 @ 40°',
    'kilter:8:25:40:hidden-gems': 'Hidden Gems · Kilter Board Homewall 10x12 @ 40°',
    'kilter:8:25:45:crowd-favorites': 'Crowd Favorites · Kilter Board Homewall 10x12 @ 45°',
    'kilter:8:25:45:fresh': 'Fresh · Kilter Board Homewall 10x12 @ 45°',
    'kilter:8:25:45:hidden-gems': 'Hidden Gems · Kilter Board Homewall 10x12 @ 45°',
    'tension:10:6:40:crowd-favorites': 'Crowd Favorites · Tension Board 2 Mirror 12 high x 12 wide @ 40°',
    'tension:10:6:40:fresh': 'Fresh · Tension Board 2 Mirror 12 high x 12 wide @ 40°',
    'tension:10:6:40:hidden-gems': 'Hidden Gems · Tension Board 2 Mirror 12 high x 12 wide @ 40°',
    'tension:11:6:40:crowd-favorites': 'Crowd Favorites · Tension Board 2 Spray 12 high x 12 wide @ 40°',
    'tension:11:6:40:fresh': 'Fresh · Tension Board 2 Spray 12 high x 12 wide @ 40°',
    'tension:11:6:40:hidden-gems': 'Hidden Gems · Tension Board 2 Spray 12 high x 12 wide @ 40°',
    'tension:9:1:40:crowd-favorites': 'Crowd Favorites · Tension Original Layout Full Wall @ 40°',
    'tension:9:1:40:fresh': 'Fresh · Tension Original Layout Full Wall @ 40°',
    'tension:9:1:40:hidden-gems': 'Hidden Gems · Tension Original Layout Full Wall @ 40°',
  };
  const current = Object.fromEntries(
    everyPlaylist
      .filter(({ cohort }) => cohort.boardType === 'kilter' || cohort.boardType === 'tension')
      .map(({ cohort, slug }) => [
        cohortKey(cohort, COHORT_VARIANTS[slug]),
        cohortPlaylistName(COHORT_VARIANTS[slug].label, cohort),
      ]),
  );
  assert.deepEqual(current, published);
});

void test('new boards get readable names without a lone size word', () => {
  const name = (boardType: Cohort['boardType'], layoutId: number, sizeId: number, angle: number, label: string) =>
    cohortPlaylistName(label, { boardType, layoutId, sizeId, angle, variants: [] });
  assert.equal(name('moonboard', 2, 1, 40, 'Crowd Favorites'), 'Crowd Favorites · MoonBoard 2016 @ 40°');
  assert.equal(name('moonboard', 5, 1, 25, 'Hidden Gems'), 'Hidden Gems · MoonBoard Masters 2019 @ 25°');
  assert.equal(name('moonboard', 7, 1, 40, 'Crowd Favorites'), 'Crowd Favorites · Mini MoonBoard 2025 @ 40°');
  assert.equal(name('touchstone', 1, 1, 35, 'Hidden Gems'), 'Hidden Gems · Touchstone Winter 2020 @ 35°');
  // Grasshopper 2020 has two sizes named "Master": every size there carries its description.
  assert.equal(
    name('grasshopper', 1, 4, 30, 'Crowd Favorites'),
    'Crowd Favorites · Grasshopper 2020 GrandMaster 12 x 12 with Tweeners @ 30°',
  );
  assert.equal(name('grasshopper', 1, 2, 40, 'Hidden Gems'), 'Hidden Gems · Grasshopper 2020 Master 8 x 12 @ 40°');
  assert.equal(name('decoy', 2, 2, 40, 'Crowd Favorites'), 'Crowd Favorites · Decoy Dungeon Trainer 8 x 12 @ 40°');
  assert.equal(name('soill', 1, 2, 30, 'Crowd Favorites'), 'Crowd Favorites · So iLL Summer 2024 12 x 12 @ 30°');
});

const dialect = new PgDialect();
function refsQuery(cohort: Cohort, type: RecommendationType) {
  return dialect.sqlToQuery(
    buildRecommendationRefsSql(
      {
        type,
        target: cohortTarget(cohort),
        shorterSizeIds: [],
        narrowerSameHeightSizeIds: [],
        gradeBand: null,
        excludeUserId: null,
        freshWindowDays: 365,
      },
      0,
      50,
    ),
  );
}

void test('a MoonBoard cohort scopes by layout, hold sets and set angle, not by size', () => {
  const cohort = COHORTS.find((row) => row.boardType === 'moonboard' && row.layoutId === 2 && row.angle === 25);
  assert.ok(cohort);
  const { sql: text, params } = refsQuery(cohort, 'RECOMMENDED_CROWD_FAVORITES');
  // compatible_size_ids is NULL on every MoonBoard climb; a size test would drop them all.
  assert.doesNotMatch(text, /compatible_size_ids @>/);
  assert.match(text, /bc\.required_set_ids <@ ARRAY\[\$\d+, \$\d+, \$\d+\]::int\[\]/);
  assert.match(text, /\(bc\.angle = \$\d+ OR bc\.angle IS NULL\)/);
  assert.ok(params.includes('moonboard') && params.includes(2) && params.includes(25));
});

void test('an Aurora cohort keeps its size test and does not restrict to the set angle', () => {
  const cohort = COHORTS.find((row) => row.boardType === 'grasshopper' && row.sizeId === 2);
  assert.ok(cohort);
  const { sql: text } = refsQuery(cohort, 'RECOMMENDED_HIDDEN_GEMS');
  assert.match(text, /bc\.compatible_size_ids @> ARRAY\[\$\d+\]::int\[\]/);
  assert.doesNotMatch(text, /bc\.angle = /);
});
