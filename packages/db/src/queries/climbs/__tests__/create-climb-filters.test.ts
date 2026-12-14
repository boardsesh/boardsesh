import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { woodsHoldIdsInZone } from '@boardsesh/board-config';
import {
  createClimbFilters,
  hiddenClimbCondition,
  holdIntegrityCondition,
  retiredByResetCondition,
} from '../create-climb-filters';
import {
  mapSearchInputToParams,
  normalizeGradeSource,
  normalizeHoldIntegrity,
  type BoardRouteParams,
  type ClimbSearchParams,
} from '../types';

const params: BoardRouteParams = {
  board_name: 'kilter',
  layout_id: 1,
  size_id: 10,
  set_ids: [1, 20],
  angle: 40,
};

const baseSearch: ClimbSearchParams = {};

/**
 * Flatten a Drizzle SQL fragment into a single inspectable string so tests can
 * assert on the actual SQL produced, not just that *some* condition exists.
 *
 * queryChunks is a mix of:
 *   - { value: ['literal sql'] }
 *   - { name: 'column_name' } (Column/Table instances)
 *   - nested SQL fragments with their own queryChunks
 *   - param markers ({ value: <runtime val> })
 */
function sqlToString<T>(fragment: SQL<T>): string {
  const chunks = (fragment as unknown as { queryChunks?: unknown[] }).queryChunks ?? [];
  return chunks
    .map((chunk) => {
      if (typeof chunk === 'string' || typeof chunk === 'number' || typeof chunk === 'boolean') {
        return String(chunk);
      }
      if (chunk && typeof chunk === 'object' && 'queryChunks' in chunk) {
        return sqlToString(chunk as SQL);
      }
      if (chunk && typeof chunk === 'object' && 'value' in chunk) {
        const value = (chunk as { value: unknown }).value;
        if (Array.isArray(value)) {
          return value.join('');
        }
        return String(value);
      }
      if (chunk && typeof chunk === 'object' && 'name' in chunk) {
        return String((chunk as { name: unknown }).name);
      }
      return '';
    })
    .join('');
}

void describe('createClimbFilters: projectsOnly', () => {
  void it('produces no projectsOnly condition by default', () => {
    const f = createClimbFilters(params, baseSearch);
    assert.equal(f.projectsOnlyConditions.length, 0);
  });

  void it('emits a COALESCE(ascensionist_count, 0) = 0 condition when projectsOnly is on', () => {
    const f = createClimbFilters(params, { projectsOnly: true });
    assert.equal(f.projectsOnlyConditions.length, 1);
    const rendered = sqlToString(f.projectsOnlyConditions[0]);
    // Match both the column reference and the zero-equality shape so a future
    // refactor that swaps the condition fails the test.
    assert.match(rendered, /COALESCE/i);
    assert.match(rendered, /ascensionist_count/);
    assert.match(rendered, /= 0/);
  });

  void it('adds the projectsOnly condition to the climb WHERE array', () => {
    const baseline = createClimbFilters(params, baseSearch).getClimbWhereConditions();
    const withProjects = createClimbFilters(params, {
      projectsOnly: true,
    }).getClimbWhereConditions();
    assert.equal(withProjects.length, baseline.length + 1);
    // The new entry must be the COALESCE zero-ascents condition.
    const rendered = withProjects.map(sqlToString).join(' || ');
    assert.match(rendered, /COALESCE[^|]*ascensionist_count[^|]*= 0/i);
  });

  void it('skips the minAscents stats condition when projectsOnly is on (prevents contradictory SQL)', () => {
    const f = createClimbFilters(params, { projectsOnly: true, minAscents: 10 });
    // No stats condition should reference ascensionist_count >= 10 when projectsOnly is on.
    const rendered = f.climbStatsConditions.map(sqlToString).join(' || ');
    assert.doesNotMatch(rendered, /ascensionist_count/);
  });

  void it('emits ascensionist_count >= N when projectsOnly is off and minAscents is set', () => {
    const f = createClimbFilters(params, { projectsOnly: false, minAscents: 10 });
    assert.equal(f.climbStatsConditions.length, 1);
    const rendered = sqlToString(f.climbStatsConditions[0]);
    assert.match(rendered, /ascensionist_count/);
    // Drizzle's gte renders as "... >= $param"; the literal operator is enough
    // to confirm we're asserting on the comparison, not some unrelated predicate.
    assert.match(rendered, />=/);
  });

  void it('keeps stats conditions empty so the stats-driven INNER JOIN path is not selected by projectsOnly alone', () => {
    // search-climbs uses climbStatsConditions.length > 0 to pick the INNER JOIN
    // fast path. projectsOnly must live outside climbStatsConditions so climbs
    // with no stats row are not dropped by the INNER JOIN.
    const f = createClimbFilters(params, { projectsOnly: true });
    assert.equal(f.climbStatsConditions.length, 0);
  });
});

void describe('createClimbFilters: size filter', () => {
  void it('uses array containment so the compatible_size_ids GIN index can support the predicate', () => {
    const filters = createClimbFilters(params, baseSearch);
    assert.equal(filters.sizeConditions.length, 1);

    const rendered = sqlToString(filters.sizeConditions[0]);
    assert.match(rendered, /compatible_size_ids/);
    assert.match(rendered, /@>/);
    assert.match(rendered, /ARRAY\[/);
    assert.match(rendered, /::int\[\]/);
  });

  void it('omits size filtering for MoonBoard', () => {
    const filters = createClimbFilters({ ...params, board_name: 'moonboard', size_id: 1, set_ids: [] }, baseSearch);

    assert.equal(filters.sizeConditions.length, 0);
  });
});

void describe('createClimbFilters: minRating', () => {
  // quality_average is the canonical 1-5 scale, so minRating (1-5 whole stars) is
  // compared directly. The old code divided by 5 (assuming a dead 0-1 scale), which
  // made the filter a near no-op — these cases guard against that regression.
  for (const minRating of [1, 4, 5]) {
    void it(`compares minRating ${minRating} directly against quality_average (1-5 scale)`, () => {
      const filters = createClimbFilters(params, { minRating });
      assert.equal(filters.climbStatsConditions.length, 1);

      const rendered = sqlToString(filters.climbStatsConditions[0]);
      assert.match(rendered, /quality_average/);
      assert.match(rendered, new RegExp(`>=\\s*${minRating}(?:\\D|$)`));
      // Must NOT divide by 5 anymore (old 0-1-scale threshold).
      assert.doesNotMatch(rendered, new RegExp(`>=\\s*${minRating / 5}(?:\\D|$)`));
    });
  }

  void it('does not append a rating filter when minRating is 0', () => {
    const filters = createClimbFilters(params, { minRating: 0 });
    assert.equal(filters.climbStatsConditions.length, 0);
  });

  void it('does not append a rating filter when minRating is undefined', () => {
    const filters = createClimbFilters(params, {});
    assert.equal(filters.climbStatsConditions.length, 0);
  });
});

void describe('createClimbFilters: zone modes', () => {
  const zoneBox = { edgeLeft: 10, edgeRight: 80, edgeBottom: 20, edgeTop: 120 };

  void it('defaults to all-holds containment using board_climbs edge columns', () => {
    const filters = createClimbFilters(params, { zoneBox });

    assert.equal(filters.zoneConditions.length, 4);
    const rendered = filters.zoneConditions.map(sqlToString).join(' && ');
    assert.match(rendered, /edge_left/);
    assert.match(rendered, /edge_right/);
    assert.match(rendered, /edge_bottom/);
    assert.match(rendered, /edge_top/);
    assert.doesNotMatch(rendered, /board_climb_holds/);
  });

  void it('uses an individual-hold EXISTS predicate for anyHold mode', () => {
    const filters = createClimbFilters(params, { zoneBox, zoneMode: 'anyHold' });

    assert.equal(filters.zoneConditions.length, 1);
    const rendered = sqlToString(filters.zoneConditions[0]);
    assert.match(rendered, /EXISTS/);
    assert.match(rendered, /FROM\s+zone_ch/);
    assert.match(rendered, /JOIN\s+zone_bp/);
    assert.match(rendered, /zone_bp\.id\s*=\s*zone_ch\.hold_id/);
    assert.match(rendered, /JOIN\s+.*zone_bh/);
    assert.match(rendered, /zone_bp\.set_id IN \(1, 20\)/);
    assert.match(rendered, /zone_bh\.x\s*>?=/);
    assert.match(rendered, /zone_bh\.y\s*>?=/);
  });

  void it('uses anyHold zones on MoonBoard without set membership predicates', () => {
    const filters = createClimbFilters(
      { board_name: 'moonboard', layout_id: 1, size_id: 1, set_ids: [], angle: 40 },
      { zoneBox, zoneMode: 'anyHold' },
    );

    assert.equal(filters.zoneConditions.length, 1);
    const rendered = sqlToString(filters.zoneConditions[0]);
    assert.match(rendered, /EXISTS/);
    assert.match(rendered, /JOIN\s+zone_bp/);
    assert.match(rendered, /zone_bp\.hole_id\s*=\s*zone_ch\.hold_id/);
    assert.match(rendered, /MOD\(\(zone_bp\.hole_id - 1\), 11\)/);
    assert.match(rendered, /1\.1 \+/);
    // Loose on the trailing digits: the vertical origin is computed in floating
    // point (18 * 0.94 renders as 16.919999999999998), so pinning it exactly
    // asserts the formatter rather than the calibration.
    assert.match(rendered, /16\.9\d* -/);
    assert.doesNotMatch(rendered, /zone_bh\.x\s*>?=/);
    assert.doesNotMatch(rendered, /zone_bh\.y\s*>?=/);
    assert.doesNotMatch(rendered, /zone_bp\.set_id IN/);
  });

  void it('uses Mini MoonBoard calibration for Mini anyHold zones', () => {
    const filters = createClimbFilters(
      { board_name: 'moonboard', layout_id: 6, size_id: 1, set_ids: [], angle: 40 },
      { zoneBox, zoneMode: 'anyHold' },
    );

    const rendered = sqlToString(filters.zoneConditions[0]);
    assert.match(rendered, /1\.1517 \+/);
    assert.match(rendered, /11\.04\d* -/);
    assert.match(rendered, /12 - \(FLOOR/);
  });

  void it('uses calibrated placement containment for MoonBoard allHolds zones', () => {
    const filters = createClimbFilters(
      { board_name: 'moonboard', layout_id: 1, size_id: 1, set_ids: [], angle: 40 },
      { zoneBox },
    );

    assert.equal(filters.zoneConditions.length, 2);
    const rendered = filters.zoneConditions.map(sqlToString).join(' AND ');
    assert.match(rendered, /EXISTS/);
    assert.match(rendered, /NOT EXISTS/);
    assert.match(rendered, /contained_bp\.hole_id\s*=\s*contained_ch\.hold_id/);
    assert.match(rendered, /MOD\(\(contained_bp\.hole_id - 1\), 11\)/);
    assert.doesNotMatch(rendered, /edge_left/);
    assert.doesNotMatch(rendered, /edge_right/);
    assert.doesNotMatch(rendered, /edge_bottom/);
    assert.doesNotMatch(rendered, /edge_top/);
  });

  void it('omits the set membership predicate for anyHold when non-MoonBoard set_ids are empty', () => {
    const filters = createClimbFilters({ ...params, set_ids: [] }, { zoneBox, zoneMode: 'anyHold' });

    assert.equal(filters.zoneConditions.length, 1);
    const rendered = sqlToString(filters.zoneConditions[0]);
    assert.match(rendered, /EXISTS/);
    assert.match(rendered, /JOIN\s+zone_bp/);
    assert.doesNotMatch(rendered, /zone_bp\.set_id IN/);
  });

  void it('fails closed when a requested zone box is inverted or empty', () => {
    const filters = createClimbFilters(params, {
      zoneBox: { edgeLeft: 80, edgeRight: 10, edgeBottom: 20, edgeTop: 120 },
      zoneMode: 'anyHold',
    });

    // A requested-but-degenerate box must not return every climb — it fails closed
    // (single `false` predicate), matching the tall/wide filters.
    assert.equal(filters.zoneConditions.length, 1);
    assert.match(sqlToString(filters.zoneConditions[0]), /false/i);
  });

  void it('adds no zone predicate when no zone box is requested', () => {
    const filters = createClimbFilters(params, { zoneMode: 'anyHold' });
    assert.equal(filters.zoneConditions.length, 0);
  });
});

// Woods has no `board_placements` / `board_holes` rows and no denormalized
// `edge_*` on its climbs, so neither of the paths above can answer a region box
// for it (boardsesh/boardsesh#4748). Its holds are resolved against the box in
// TypeScript and the query filters on hold ids instead.
void describe('createClimbFilters: Woods zone modes', () => {
  // 8x10 = size id 1, a 21-column x 25-row edge box. The lower-left quarter.
  const woodsParams = { board_name: 'woods' as const, layout_id: 1, size_id: 1, set_ids: [1], angle: 40 };
  const zoneBox = { edgeLeft: 0, edgeRight: 10, edgeBottom: 0, edgeTop: 12 };

  void it('matches allHolds by rejecting any hold outside the box', () => {
    const filters = createClimbFilters(woodsParams, { zoneBox });

    assert.equal(filters.zoneConditions.length, 2);
    const rendered = filters.zoneConditions.map(sqlToString).join(' && ');
    // A climb must have holds, and none of them may fall outside the box.
    assert.match(rendered, /EXISTS/);
    assert.match(rendered, /NOT EXISTS/);
    assert.match(rendered, /AND NOT \(zone_ch\.hold_id = ANY\(ARRAY\[/);
    // No placement bridge, and no reliance on the NULL edge columns.
    assert.doesNotMatch(rendered, /board_placements/);
    assert.doesNotMatch(rendered, /board_holes/);
    assert.doesNotMatch(rendered, /edge_left/);
  });

  void it('filters on exactly the hold ids the shared geometry puts inside the box', () => {
    const filters = createClimbFilters(woodsParams, { zoneBox, zoneMode: 'anyHold' });
    const rendered = sqlToString(filters.zoneConditions[0]);
    const holdIds = woodsHoldIdsInZone(woodsParams.size_id, zoneBox)!;

    // Read the ids back off the rendered ARRAY[...] literal rather than restating
    // the geometry here — the point is that the query and the picker agree.
    const renderedIds = rendered
      .slice(rendered.indexOf('ARRAY[') + 'ARRAY['.length, rendered.indexOf(']::int[]'))
      .split(',')
      .map((value) => Number(value.trim()));
    assert.ok(holdIds.length > 0);
    assert.deepEqual(renderedIds, holdIds);
  });

  void it('matches anyHold with a single EXISTS over the holds inside the box', () => {
    const filters = createClimbFilters(woodsParams, { zoneBox, zoneMode: 'anyHold' });

    assert.equal(filters.zoneConditions.length, 1);
    const rendered = sqlToString(filters.zoneConditions[0]);
    assert.match(rendered, /EXISTS/);
    assert.doesNotMatch(rendered, /NOT EXISTS/);
    assert.match(rendered, /zone_ch\.hold_id = ANY\(ARRAY\[/);
    assert.doesNotMatch(rendered, /board_placements/);
  });

  void it('selects different holds for the two board sizes', () => {
    const smallBoard = createClimbFilters(woodsParams, { zoneBox, zoneMode: 'anyHold' });
    const largeBoard = createClimbFilters({ ...woodsParams, size_id: 2 }, { zoneBox, zoneMode: 'anyHold' });

    assert.notEqual(sqlToString(smallBoard.zoneConditions[0]), sqlToString(largeBoard.zoneConditions[0]));
  });

  void it('fails closed on a box that covers no hold', () => {
    const filters = createClimbFilters(woodsParams, {
      zoneBox: { edgeLeft: 0, edgeRight: 1, edgeBottom: 0, edgeTop: 1 },
      zoneMode: 'anyHold',
    });

    assert.equal(filters.zoneConditions.length, 1);
    assert.match(sqlToString(filters.zoneConditions[0]), /false/i);
  });

  void it('fails closed on a size id that is not a Woods board', () => {
    const filters = createClimbFilters({ ...woodsParams, size_id: 99 }, { zoneBox });

    assert.equal(filters.zoneConditions.length, 1);
    assert.match(sqlToString(filters.zoneConditions[0]), /false/i);
  });
});

// `baseHoldLocation` is 0-based on Woods, so the hold-key parser can't reject
// non-positive ids the way it did — hold 0 is the first hold of every Woods board.
void describe('createClimbFilters: hold keys', () => {
  void it('keeps hold id 0', () => {
    const filters = createClimbFilters(params, { holdsFilter: { '0': { ANY: 'include' } } });

    assert.deepEqual(filters.anyHolds, [0]);
    assert.match(sqlToString(filters.holdConditions[0]), /frames like %p0r%/i);
  });

  void it('keeps hold id 0 behind the hold_ prefix, and in a state filter', () => {
    const filters = createClimbFilters(params, { holdsFilter: { hold_0: { HAND: 'include' } } });

    assert.deepEqual(filters.holdStateFilters, [{ holdId: 0, state: 'HAND', mode: 'include' }]);
  });

  void it('still drops keys that are not a hold number', () => {
    const filters = createClimbFilters(params, {
      holdsFilter: {
        hold_: { ANY: 'include' },
        'hold_-1': { ANY: 'include' },
        'hold_1.5': { ANY: 'include' },
        hold_red: { ANY: 'include' },
        '': { ANY: 'include' },
      },
    });

    assert.deepEqual(filters.anyHolds, []);
    assert.equal(filters.holdConditions.length, 0);
  });
});

void describe('createClimbFilters: MoonBoard hold search', () => {
  const moonBoardParams: BoardRouteParams = {
    board_name: 'moonboard',
    layout_id: 2,
    size_id: 1,
    set_ids: [],
    angle: 40,
  };

  void it('matches ANY hold filters against the MoonBoard frame cell id', () => {
    const filters = createClimbFilters(moonBoardParams, {
      holdsFilter: { hold_56: { ANY: 'include' } },
    });

    assert.equal(filters.holdConditions.length, 1);
    assert.match(sqlToString(filters.holdConditions[0]), /frames like %p56r%/i);
  });

  void it('matches role-specific filters against MoonBoard climb-hold cell ids', () => {
    const filters = createClimbFilters(moonBoardParams, {
      holdsFilter: { hold_56: { STARTING: 'include' } },
    });

    assert.equal(filters.holdStateConditions.length, 1);
    const rendered = sqlToString(filters.holdStateConditions[0]);
    assert.match(rendered, /ch\.board_type = moonboard/);
    assert.match(rendered, /ch\.hold_id = 56/);
    assert.match(rendered, /ch\.hold_state IN \(STARTING\)/);
  });
});

void describe('createClimbFilters: tall climbs', () => {
  const homewallTallParams: BoardRouteParams = {
    board_name: 'kilter',
    layout_id: 8,
    size_id: 25,
    set_ids: [26, 27, 28, 29],
    angle: 40,
  };

  void it('excludes climbs compatible with any shorter Homewall size via compatible_size_ids', () => {
    const filters = createClimbFilters(homewallTallParams, { onlyTallClimbs: true });

    assert.equal(filters.tallClimbsConditions.length, 1);
    const rendered = sqlToString(filters.tallClimbsConditions[0]);
    // NOT (compatible_size_ids && ARRAY[<shorter size ids>]::int[])
    assert.match(rendered, /NOT/);
    assert.match(rendered, /compatible_size_ids/);
    assert.match(rendered, /&&/);
    assert.match(rendered, /ARRAY\[/);
    assert.match(rendered, /::int\[\]/);
    // The shorter (10-high) Homewall sizes: 7x10 (17,18,19) + 10x10 (21,22,29).
    for (const shorterSizeId of [17, 18, 19, 21, 22, 29]) {
      assert.match(rendered, new RegExp(`(^|\\D)${shorterSizeId}(\\D|$)`));
    }
    // No longer the old climb-bottom-edge subquery.
    assert.doesNotMatch(rendered, /edge_bottom/);
  });

  void it('supports tall climbs on 8x12 Kilter Homewall sizes', () => {
    for (const sizeId of [23, 24]) {
      const filters = createClimbFilters({ ...homewallTallParams, size_id: sizeId }, { onlyTallClimbs: true });
      assert.equal(filters.tallClimbsConditions.length, 1);
      assert.notEqual(sqlToString(filters.tallClimbsConditions[0]), 'false');
      assert.match(sqlToString(filters.tallClimbsConditions[0]), /compatible_size_ids/);
    }
  });

  void it('generalizes tall climbs to other boards with a size grid (Tension Board 2)', () => {
    // Tension Board 2 layout 11 -> product 5; size 6 = "12 high x 12 wide".
    const filters = createClimbFilters(
      { board_name: 'tension', layout_id: 11, size_id: 6, set_ids: [], angle: 40 },
      { onlyTallClimbs: true },
    );
    assert.equal(filters.tallClimbsConditions.length, 1);
    const rendered = sqlToString(filters.tallClimbsConditions[0]);
    assert.notEqual(rendered, 'false');
    assert.match(rendered, /compatible_size_ids/);
    // The shorter (10-high) product-5 sizes are 7 and 9.
    for (const shorterSizeId of [7, 9]) {
      assert.match(rendered, new RegExp(`(^|\\D)${shorterSizeId}(\\D|$)`));
    }
  });

  void it('returns no results for tall climbs on the shortest size, mismatched, or unknown boards', () => {
    const unsupportedCases = [
      { ...homewallTallParams, size_id: 21 }, // 10x10 is the shortest — no shorter size exists
      { ...homewallTallParams, layout_id: 1 }, // size 25 (product 7) doesn't belong to layout 1 (product 1)
      { ...homewallTallParams, board_name: 'tension' as const }, // size 25 isn't a Tension size
    ];

    for (const unsupportedParams of unsupportedCases) {
      const filters = createClimbFilters(unsupportedParams, { onlyTallClimbs: true });
      assert.equal(filters.tallClimbsConditions.length, 1);
      assert.equal(sqlToString(filters.tallClimbsConditions[0]), 'false');
    }
  });
});

void describe('createClimbFilters: wide climbs', () => {
  const homewallWideParams: BoardRouteParams = {
    board_name: 'kilter',
    layout_id: 8,
    size_id: 25,
    set_ids: [26, 27, 28, 29],
    angle: 40,
  };

  void it('does not add a wide climbs predicate when the filter is off', () => {
    const filters = createClimbFilters(homewallWideParams, {});

    assert.equal(filters.wideClimbsConditions.length, 0);
  });

  void it('excludes climbs compatible with any narrower Homewall size via compatible_size_ids', () => {
    const filters = createClimbFilters(homewallWideParams, { onlyWideClimbs: true });

    assert.equal(filters.wideClimbsConditions.length, 1);
    const rendered = sqlToString(filters.wideClimbsConditions[0]);
    assert.match(rendered, /NOT/);
    assert.match(rendered, /compatible_size_ids/);
    assert.match(rendered, /&&/);
    assert.match(rendered, /ARRAY\[/);
    // The narrower (8-wide) Homewall sizes: 7x10 (17,18,19) + 8x12 (23,24).
    for (const narrowerSizeId of [17, 18, 19, 23, 24]) {
      assert.match(rendered, new RegExp(`(^|\\D)${narrowerSizeId}(\\D|$)`));
    }
    // No longer the old hold-membership machinery.
    assert.doesNotMatch(rendered, /wide_ch/);
    assert.doesNotMatch(rendered, /hold_id/);
  });

  void it('is independent of selected route sets (compatible_size_ids is precomputed)', () => {
    // The old hold-based path narrowed by set_ids; the size-grid path does not.
    const withSets = sqlToString(
      createClimbFilters({ ...homewallWideParams, set_ids: [26] }, { onlyWideClimbs: true }).wideClimbsConditions[0],
    );
    const withoutSets = sqlToString(
      createClimbFilters({ ...homewallWideParams, set_ids: [] }, { onlyWideClimbs: true }).wideClimbsConditions[0],
    );
    assert.equal(withSets, withoutSets);
    assert.notEqual(withSets, 'false');
  });

  void it('generalizes wide climbs to other boards with a size grid (Tension Board 2)', () => {
    // Tension Board 2 layout 11 -> product 5; size 6 = "12 high x 12 wide".
    const filters = createClimbFilters(
      { board_name: 'tension', layout_id: 11, size_id: 6, set_ids: [], angle: 40 },
      { onlyWideClimbs: true },
    );
    assert.equal(filters.wideClimbsConditions.length, 1);
    const rendered = sqlToString(filters.wideClimbsConditions[0]);
    assert.notEqual(rendered, 'false');
    assert.match(rendered, /compatible_size_ids/);
    // The narrower (8-wide) product-5 sizes are 8 and 9.
    for (const narrowerSizeId of [8, 9]) {
      assert.match(rendered, new RegExp(`(^|\\D)${narrowerSizeId}(\\D|$)`));
    }
  });

  void it('returns no results for wide climbs on the narrowest size, mismatched, or unknown boards', () => {
    const unsupportedCases = [
      { ...homewallWideParams, size_id: 17 }, // 7x10 is the narrowest — no narrower size exists
      { ...homewallWideParams, layout_id: 1 }, // size 25 (product 7) doesn't belong to layout 1 (product 1)
      { ...homewallWideParams, board_name: 'tension' as const }, // size 25 isn't a Tension size
    ];

    for (const unsupportedParams of unsupportedCases) {
      const filters = createClimbFilters(unsupportedParams, { onlyWideClimbs: true });
      assert.equal(filters.wideClimbsConditions.length, 1);
      assert.equal(sqlToString(filters.wideClimbsConditions[0]), 'false');
    }
  });

  void it('can combine tall and wide filters on 10x12 Kilter Homewall', () => {
    const filters = createClimbFilters(homewallWideParams, { onlyTallClimbs: true, onlyWideClimbs: true });

    assert.equal(filters.tallClimbsConditions.length, 1);
    assert.equal(filters.wideClimbsConditions.length, 1);
  });
});

void describe('createClimbFilters: beta videos', () => {
  const params: BoardRouteParams = {
    board_name: 'kilter',
    layout_id: 8,
    size_id: 25,
    set_ids: [26, 27, 28, 29],
    angle: 40,
  };

  void it('does not add a beta-videos predicate when the filter is off', () => {
    const filters = createClimbFilters(params, {});

    assert.equal(filters.betaVideosConditions.length, 0);
  });

  void it('adds an EXISTS predicate over visible beta links when enabled', () => {
    const filters = createClimbFilters(params, { onlyWithBetaVideos: true });

    assert.equal(filters.betaVideosConditions.length, 1);
    const rendered = sqlToString(filters.betaVideosConditions[0]);
    assert.match(rendered, /EXISTS/);
    assert.match(rendered, /bl\.board_type = kilter/);
    assert.match(rendered, /bl\.climb_uuid = uuid/);
    // Visible links are is_listed true or NULL — explicitly hidden links excluded.
    assert.match(rendered, /bl\.is_listed IS NOT FALSE/);
  });

  void it('applies on non-Kilter boards too — it is not size-gated', () => {
    const filters = createClimbFilters(
      { ...params, board_name: 'tension', layout_id: 1, size_id: 7 },
      { onlyWithBetaVideos: true },
    );

    assert.equal(filters.betaVideosConditions.length, 1);
    const rendered = sqlToString(filters.betaVideosConditions[0]);
    assert.notEqual(rendered, 'false');
    assert.match(rendered, /EXISTS/);
    assert.match(rendered, /bl\.board_type = tension/);
  });
});

void describe('createClimbFilters: personal progress filters are scoped to the current angle', () => {
  // Locks in the angle-scoping contract — a send at one angle must not leak
  // into hide/show filters at a different angle. Each filter renders a
  // (NOT) EXISTS subquery against boardsesh_ticks that must restrict by
  // the `angle` column.
  const userId = 'user-abc';
  const angleParams: BoardRouteParams = { ...params, angle: 50 };

  function progressSql(searchParams: ClimbSearchParams): string {
    const f = createClimbFilters(angleParams, searchParams, userId);
    return f.personalProgressConditions.map(sqlToString).join(' && ');
  }

  void it('emits exactly one progress condition per active filter', () => {
    const f = createClimbFilters(angleParams, { hideCompleted: true }, userId);
    assert.equal(f.personalProgressConditions.length, 1);
  });

  void it('hideCompleted is a NOT EXISTS subquery scoped to the angle column', () => {
    const sql = progressSql({ hideCompleted: true });
    assert.match(sql, /NOT EXISTS/);
    assert.match(sql, /angle\s*=/);
    // Sanity: targets completions (flash/send), not attempts.
    assert.match(sql, /'flash'.*'send'/);
    assert.doesNotMatch(sql, /'attempt'/);
  });

  void it('hideAttempted is a NOT EXISTS subquery scoped to the angle column', () => {
    const sql = progressSql({ hideAttempted: true });
    assert.match(sql, /NOT EXISTS/);
    assert.match(sql, /angle\s*=/);
    assert.match(sql, /'attempt'/);
  });

  void it('showOnlyCompleted is a positive EXISTS subquery scoped to the angle column', () => {
    const sql = progressSql({ showOnlyCompleted: true });
    assert.match(sql, /EXISTS/);
    assert.doesNotMatch(sql, /NOT EXISTS/);
    assert.match(sql, /angle\s*=/);
    assert.match(sql, /'flash'.*'send'/);
  });

  void it('showOnlyAttempted is a positive EXISTS subquery scoped to the angle column', () => {
    const sql = progressSql({ showOnlyAttempted: true });
    assert.match(sql, /EXISTS/);
    assert.doesNotMatch(sql, /NOT EXISTS/);
    assert.match(sql, /angle\s*=/);
    assert.match(sql, /'attempt'/);
  });

  void it('scopes the personal rating filters to the angle column too', () => {
    const rated = progressSql({ onlyRatedByMe: true });
    assert.match(rated, /EXISTS/);
    assert.doesNotMatch(rated, /NOT EXISTS/);
    assert.match(rated, /angle\s*=/);
    // Both ticks of the latest-rating anti-join: the offending rating at the
    // browsed angle, and the newer one that supersedes it at the same angle.
    const minRating = progressSql({ minUserRating: 3 });
    assert.match(minRating, /rating_below\.angle\s*=/);
    assert.match(minRating, /rating_newer\.angle = rating_below\.angle/);
  });

  void it('reads no climb or tick revision in any personal check', () => {
    // The holds-epoch rule (#6023) was removed: every tick counts.
    for (const filter of [
      'hideCompleted',
      'hideAttempted',
      'showOnlyCompleted',
      'showOnlyAttempted',
      'onlyRatedByMe',
    ]) {
      assert.doesNotMatch(progressSql({ [filter]: true }), /climb_revision|holds_revision_number/, filter);
    }
    assert.doesNotMatch(progressSql({ minUserRating: 3 }), /climb_revision|holds_revision_number/);
  });

  void it('skips personal progress conditions entirely when no userId is supplied', () => {
    const f = createClimbFilters(angleParams, { hideCompleted: true });
    assert.equal(f.personalProgressConditions.length, 0);
  });
});

void describe('createClimbFilters: onlyFavorited', () => {
  // A heart belongs to the climb, not to an angle (#6077), so this filter is the
  // one personal check that must NOT restrict by angle.
  const userId = 'user-abc';
  const angleParams: BoardRouteParams = { ...params, angle: 50 };

  void it('is one EXISTS on user_favorites scoped to the user, the board and the climb', () => {
    const f = createClimbFilters(angleParams, { onlyFavorited: true }, userId);
    assert.equal(f.personalProgressConditions.length, 1);
    const rendered = sqlToString(f.personalProgressConditions[0]);
    assert.match(rendered, /EXISTS/);
    assert.doesNotMatch(rendered, /NOT EXISTS/);
    assert.match(new PgDialect().sqlToQuery(f.personalProgressConditions[0]).sql, /FROM "user_favorites"/);
    assert.match(rendered, /user_id = user-abc/);
    assert.match(rendered, /board_name = kilter/);
    assert.match(rendered, /climb_uuid = uuid/);
  });

  void it('ignores the angle the heart was given at', () => {
    const rendered = sqlToString(
      createClimbFilters(angleParams, { onlyFavorited: true }, userId).personalProgressConditions[0],
    );
    assert.doesNotMatch(rendered, /angle/);
    assert.doesNotMatch(rendered, /50/);
  });

  void it('matches nothing without a userId rather than dropping the filter', () => {
    const f = createClimbFilters(angleParams, { onlyFavorited: true });
    assert.equal(f.personalProgressConditions.length, 1);
    assert.equal(sqlToString(f.personalProgressConditions[0]).trim(), 'false');
    assert.ok(f.getClimbWhereConditions().includes(f.personalProgressConditions[0]));
  });

  void it('adds nothing when the flag is off', () => {
    assert.equal(createClimbFilters(angleParams, {}, userId).personalProgressConditions.length, 0);
    assert.equal(createClimbFilters(angleParams, { onlyFavorited: false }).personalProgressConditions.length, 0);
  });

  void it('collapses false to undefined in the mapper so cache keys stay put', () => {
    assert.equal(mapSearchInputToParams({ onlyFavorited: true }).onlyFavorited, true);
    assert.equal(mapSearchInputToParams({ onlyFavorited: false }).onlyFavorited, undefined);
    assert.equal(mapSearchInputToParams({ onlyFavorited: null }).onlyFavorited, undefined);
  });
});

void describe('createClimbFilters: onlyBenchmarks', () => {
  void it('produces no benchmark condition by default', () => {
    const f = createClimbFilters(params, baseSearch);
    assert.equal(f.climbStatsConditions.length, 0);
  });

  void it('emits a positive benchmark_difficulty stats condition when onlyBenchmarks is on', () => {
    const f = createClimbFilters(params, { onlyBenchmarks: true });
    assert.equal(f.climbStatsConditions.length, 1);
    const rendered = sqlToString(f.climbStatsConditions[0]);
    assert.match(rendered, /benchmark_difficulty/);
    assert.match(rendered, /> 0/);
  });

  void it('leaves out a NaN benchmark_difficulty, which passes > 0 in Postgres (#6232)', () => {
    const rendered = sqlToString(createClimbFilters(params, { onlyBenchmarks: true }).climbStatsConditions[0]);
    assert.match(rendered, /<> 'NaN'::double precision/);
  });
});

void describe('createClimbFilters: grade range', () => {
  void it('produces no grade-range condition by default', () => {
    const f = createClimbFilters(params, baseSearch);
    assert.equal(f.gradeRangeConditions.length, 0);
  });

  void it('keeps grade range out of climbStatsConditions, so it never forces the INNER JOIN path', () => {
    // A climb at a MoonBoard wide angle (or an unclimbed angle with a published
    // cross-angle estimate) has a board_climb_grades row but no board_climb_stats
    // row — hasRequiredStatsFilters() must stay false so search-climbs.ts doesn't
    // route through the stats-driven INNER JOIN and drop it before the WHERE
    // clause's Boardsesh-grade fallback ever runs.
    const f = createClimbFilters(params, { minGrade: 10, maxGrade: 20 });
    assert.equal(f.climbStatsConditions.length, 0);
    assert.equal(f.hasRequiredStatsFilters(), false);
    assert.equal(f.gradeRangeConditions.length, 1);
  });

  void it('falls back to the Boardsesh grade when display_difficulty is NULL', () => {
    const f = createClimbFilters(params, { minGrade: 10, maxGrade: 20 });
    const rendered = sqlToString(f.gradeRangeConditions[0]);
    assert.match(rendered, /display_difficulty/);
    assert.match(rendered, /COALESCE/i);
    assert.match(rendered, /universal_grade/);
    assert.match(rendered, /local_grade/);
    assert.match(rendered, /BETWEEN/);
  });

  void it('emits >= only when just minGrade is set', () => {
    const f = createClimbFilters(params, { minGrade: 15 });
    assert.equal(f.gradeRangeConditions.length, 1);
    const rendered = sqlToString(f.gradeRangeConditions[0]);
    assert.match(rendered, />=/);
    assert.doesNotMatch(rendered, /BETWEEN/);
  });

  void it('emits <= only when just maxGrade is set', () => {
    const f = createClimbFilters(params, { maxGrade: 15 });
    assert.equal(f.gradeRangeConditions.length, 1);
    const rendered = sqlToString(f.gradeRangeConditions[0]);
    assert.match(rendered, /<=/);
    assert.doesNotMatch(rendered, /BETWEEN/);
  });

  // Issues #5643 / #5752 / #5753: which grade the range reads first.
  void it('reads display_difficulty first by default and under upstream', () => {
    const dialect = new PgDialect();
    for (const gradeSource of [undefined, 'upstream'] as const) {
      const f = createClimbFilters(params, { minGrade: 16, maxGrade: 16, gradeSource });
      const rendered = dialect.sqlToQuery(f.gradeRangeConditions[0]).sql;
      assert.ok(rendered.indexOf('display_difficulty') < rendered.indexOf('universal_grade'), rendered);
      assert.match(
        rendered,
        /^COALESCE\(ROUND\("board_climb_stats"\."display_difficulty"::numeric, 0\), ROUND\(COALESCE/,
      );
    }
  });

  void it('reads the Boardsesh grade first under boardsesh, falling back to display_difficulty', () => {
    const dialect = new PgDialect();
    const f = createClimbFilters(params, { minGrade: 16, maxGrade: 16, gradeSource: 'boardsesh' });
    const query = dialect.sqlToQuery(f.gradeRangeConditions[0]);
    assert.equal(
      query.sql,
      `COALESCE(CASE WHEN "board_climb_grades"."confidence" = 'setter_only' THEN NULL ELSE ROUND(COALESCE("board_climb_grades"."universal_grade", "board_climb_grades"."local_grade")::numeric, 0) END, ROUND("board_climb_stats"."display_difficulty"::numeric, 0)) BETWEEN $1 AND $2`,
    );
    assert.deepEqual(query.params, [16, 16]);
    // Still a grade-range condition: it must not force the stats-driven INNER JOIN.
    assert.equal(f.hasRequiredStatsFilters(), false);
  });

  void it('normalizes the wire gradeSource: only BOARDSESH survives', () => {
    assert.equal(normalizeGradeSource('BOARDSESH'), 'boardsesh');
    assert.equal(normalizeGradeSource('UPSTREAM'), undefined);
    assert.equal(normalizeGradeSource(undefined), undefined);
    assert.equal(normalizeGradeSource('nonsense'), undefined);
    assert.equal(mapSearchInputToParams({ gradeSource: 'BOARDSESH', minGrade: 16 }).gradeSource, 'boardsesh');
    assert.equal(mapSearchInputToParams({ gradeSource: 'UPSTREAM', minGrade: 16 }).gradeSource, undefined);
  });

  void it('keeps gradeSource only when a grade bound or the difficulty sort can read it', () => {
    const withSource = (input: Parameters<typeof mapSearchInputToParams>[0]) =>
      mapSearchInputToParams({ gradeSource: 'BOARDSESH', ...input }).gradeSource;
    assert.equal(withSource({ maxGrade: 20 }), 'boardsesh');
    assert.equal(withSource({ sortBy: 'difficulty' }), 'boardsesh');
    // Nothing reads it: dropped, so the search-cache key does not split.
    assert.equal(withSource({}), undefined);
    assert.equal(withSource({ sortBy: 'ascents' }), undefined);
    // 0 is the unset grade bound.
    assert.equal(withSource({ minGrade: 0, maxGrade: 0 }), undefined);
  });

  void it('skips a setter_only Boardsesh grade under boardsesh, and leaves upstream untouched', () => {
    const dialect = new PgDialect();
    const boardsesh = dialect.sqlToQuery(
      createClimbFilters(params, { minGrade: 16, gradeSource: 'boardsesh' }).gradeRangeConditions[0],
    ).sql;
    assert.match(boardsesh, /CASE WHEN "board_climb_grades"\."confidence" = 'setter_only' THEN NULL ELSE/);
    const upstream = dialect.sqlToQuery(createClimbFilters(params, { minGrade: 16 }).gradeRangeConditions[0]).sql;
    assert.doesNotMatch(upstream, /setter_only/);
  });

  void it('getClimbStatsConditions() still includes the grade-range condition for the WHERE clause', () => {
    const f = createClimbFilters(params, { minGrade: 10, maxGrade: 20, minAscents: 5 });
    // Both buckets show up in the combined WHERE list...
    assert.equal(f.getClimbStatsConditions().length, 2);
    // ...but only the real-stats one counts toward the INNER JOIN routing decision.
    assert.equal(f.hasRequiredStatsFilters(), true);
    assert.equal(f.climbStatsConditions.length, 1);
  });

  void it('exposes ON conditions for a board_climb_grades join keyed on board/climb/angle', () => {
    const f = createClimbFilters(params, baseSearch);
    const rendered = f.getClimbGradesJoinConditions().map(sqlToString).join(' && ');
    assert.match(rendered, /board_type/);
    assert.match(rendered, /climb_uuid/);
    assert.match(rendered, /angle/);
  });
});

// The stats-driven list reads the grade range without a board_climb_grades join
// (see statsRowGradeRangeSql). The exact text is pinned because two parts of it
// are plan choices, not style: each was measured on the production replica, and
// the obvious alternative spelling regressed a real search by 100x or more.
void describe('createClimbFilters: grade range for the stats-driven list', () => {
  const dialect = new PgDialect();
  const render = (conditions: SQL[] | null) => (conditions ?? []).map((condition) => dialect.sqlToQuery(condition));
  const splitBetween =
    '(ROUND("board_climb_stats"."display_difficulty"::numeric, 0) BETWEEN $1 AND $2 OR ' +
    '(ROUND("board_climb_stats"."display_difficulty"::numeric, 0) IS NULL AND EXISTS (\n' +
    '    SELECT 1 FROM "board_climb_grades" AS "grade_fallback"\n' +
    '    WHERE "grade_fallback"."board_type" = $3\n' +
    '    AND "grade_fallback"."climb_uuid" = "board_climbs"."uuid"\n' +
    '    AND "grade_fallback"."angle" = $4\n' +
    '    AND ROUND(COALESCE("grade_fallback"."universal_grade", "grade_fallback"."local_grade")::numeric, 0) BETWEEN $5 AND $6\n' +
    '  )))';

  void it('splits BETWEEN into the stats grade, then the Boardsesh grade when the stats grade is missing', () => {
    const [query] = render(
      createClimbFilters(params, { minGrade: 26, maxGrade: 28 }).getStatsRowClimbStatsConditions(),
    );
    assert.equal(query.sql, splitBetween);
    assert.deepEqual(query.params, [26, 28, 'kilter', 40, 26, 28]);
  });

  // A climb with no stats row can't reach this query (it INNER JOINs stats), but
  // one whose stats row carries no difficulty can, and its Boardsesh grade must
  // still admit it — the same answer the COALESCE form gives.
  void it('reads the NULL through the same ROUND as the index, and correlates the probe to board_climbs', () => {
    const [query] = render(
      createClimbFilters(params, { minGrade: 26, maxGrade: 28 }).getStatsRowClimbStatsConditions(),
    );
    // Matches board_climb_stats_difficulty_rounded_idx, so a narrow band can
    // BitmapOr out of it (Kilter Original V14-V16: 1.6 s -> 19 ms).
    assert.match(query.sql, /ROUND\("board_climb_stats"\."display_difficulty"::numeric, 0\) IS NULL/);
    assert.doesNotMatch(query.sql, /"board_climb_stats"\."display_difficulty" IS NULL/);
    // Join-level, so the planner does not drive from board_climbs and probe the
    // stats row of every climb on the layout (Kilter Original V3-V4: 1.9 s -> 1 ms).
    assert.match(query.sql, /"grade_fallback"\."climb_uuid" = "board_climbs"\."uuid"/);
  });

  void it('splits a min-only and a max-only range the same way', () => {
    const [minOnly] = render(createClimbFilters(params, { minGrade: 16 }).getStatsRowClimbStatsConditions());
    assert.match(minOnly.sql, /^\(ROUND\("board_climb_stats"\."display_difficulty"::numeric, 0\) >= \$1 OR/);
    assert.match(minOnly.sql, /local_grade"\)::numeric, 0\) >= \$4\n/);
    assert.doesNotMatch(minOnly.sql, /BETWEEN|<=/);
    const [maxOnly] = render(createClimbFilters(params, { maxGrade: 16 }).getStatsRowClimbStatsConditions());
    assert.match(maxOnly.sql, /^\(ROUND\("board_climb_stats"\."display_difficulty"::numeric, 0\) <= \$1 OR/);
    assert.match(maxOnly.sql, /local_grade"\)::numeric, 0\) <= \$4\n/);
    assert.doesNotMatch(maxOnly.sql, /BETWEEN|>=/);
  });

  void it('treats the upstream source like no source', () => {
    const upstream = render(
      createClimbFilters(params, {
        minGrade: 26,
        maxGrade: 28,
        gradeSource: 'upstream',
      }).getStatsRowClimbStatsConditions(),
    );
    assert.equal(upstream[0].sql, splitBetween);
  });

  void it('carries the required-stats predicates alongside the split range', () => {
    const conditions = createClimbFilters(params, {
      minGrade: 26,
      maxGrade: 28,
      minAscents: 5,
    }).getStatsRowClimbStatsConditions();
    const rendered = render(conditions).map((query) => query.sql);
    assert.equal(rendered.length, 2);
    assert.match(rendered[0], /"board_climb_stats"\."ascensionist_count" >= \$1/);
    assert.match(rendered[1], /grade_fallback/);
  });

  void it('is an empty list, not null, when there is no grade filter', () => {
    assert.deepEqual(createClimbFilters(params, {}).getStatsRowClimbStatsConditions(), []);
    // Only bounds make a filter; a source alone does not.
    assert.deepEqual(createClimbFilters(params, { gradeSource: 'boardsesh' }).getStatsRowClimbStatsConditions(), []);
  });

  void it('is null whenever the range has to read the joined grades row', () => {
    const band = { minGrade: 26, maxGrade: 28 };
    // The Boardsesh source reads the Boardsesh grade first.
    assert.equal(
      createClimbFilters(params, { ...band, gradeSource: 'boardsesh' }).getStatsRowClimbStatsConditions(),
      null,
    );
    // Personal grades wrap the joined value.
    assert.equal(
      createClimbFilters(params, { ...band, useMyGrades: true }, 'user-1').getStatsRowClimbStatsConditions(),
      null,
    );
    // Cross-angle resolves the grade at another angle.
    assert.equal(
      createClimbFilters(params, band, undefined, { crossAngleStats: true }).getStatsRowClimbStatsConditions(),
      null,
    );
    // Cross-angle with no band too: its stats predicates read the effective-stats join.
    assert.equal(
      createClimbFilters(params, {}, undefined, { crossAngleStats: true }).getStatsRowClimbStatsConditions(),
      null,
    );
  });

  void it('leaves getClimbStatsConditions on the COALESCE form for the LEFT JOIN queries', () => {
    const [query] = render(createClimbFilters(params, { minGrade: 26, maxGrade: 28 }).getClimbStatsConditions());
    assert.match(
      query.sql,
      /^COALESCE\(ROUND\("board_climb_stats"\."display_difficulty"::numeric, 0\), ROUND\(COALESCE/,
    );
    assert.doesNotMatch(query.sql, /grade_fallback/);
  });
});

void describe('createClimbFilters: community-hidden climbs', () => {
  // Rendered through the same sqlToString the rest of this file uses, so the
  // assertions read the SQL the builder actually emits rather than restating it.
  const hiddenSql = (search: ClimbSearchParams) => hiddenClimbCondition(search).map(sqlToString).join(' || ');

  void it('excludes hidden climbs from a plain browse query', () => {
    const conditions = hiddenClimbCondition(baseSearch);
    assert.equal(conditions.length, 1);
    assert.match(sqlToString(conditions[0]), /is_hidden/);
  });

  void it('drops the filter for an explicit name search, so a hidden climb is still findable', () => {
    assert.deepEqual(hiddenClimbCondition({ name: 'Spiders Man' }), []);
    assert.equal(hiddenSql({ name: 'Spiders Man' }), '');
  });

  void it('keeps the filter when the name is empty or absent (not a real name search)', () => {
    assert.equal(hiddenClimbCondition({ name: '' }).length, 1);
    assert.equal(hiddenClimbCondition({ name: undefined }).length, 1);
  });

  void it('puts the filter in the climb WHERE array a browse query runs', () => {
    const rendered = createClimbFilters(params, baseSearch).getClimbWhereConditions().map(sqlToString).join(' || ');
    assert.match(rendered, /is_hidden/);
  });

  void it('leaves the WHERE array without it for a name search', () => {
    const rendered = createClimbFilters(params, { name: 'Spiders Man' })
      .getClimbWhereConditions()
      .map(sqlToString)
      .join(' || ');
    assert.doesNotMatch(rendered, /is_hidden/);
    // ...and the name predicate really is what replaced it.
    assert.match(rendered, /ILIKE/i);
  });

  void it('still hides them from a setter-filtered or drafts browse — only `name` opts out', () => {
    const setterFiltered = createClimbFilters(params, { settername: ['asherwang777'] })
      .getClimbWhereConditions()
      .map(sqlToString)
      .join(' || ');
    assert.match(setterFiltered, /is_hidden/);

    const drafts = createClimbFilters(params, { onlyDrafts: true }, 'user-1')
      .getClimbWhereConditions()
      .map(sqlToString)
      .join(' || ');
    assert.match(drafts, /is_hidden/);
  });
});

// A draft is returned to its owner alone, and the owner is the Boardsesh
// `user_id` on the row. The drafts list used to also match the caller's linked
// manufacturer account against `setter_id`, which listed an imported draft with
// no owner that then opened for nobody (by uuid, or in the board sync).
void describe('the drafts list', () => {
  const draftConditions = (userId?: string) =>
    createClimbFilters(params, { onlyDrafts: true }, userId).getClimbWhereConditions().map(sqlToString).join(' || ');

  void it('lists drafts by the row owner and nothing else', () => {
    const drafts = draftConditions('user-1');
    assert.match(drafts, /\(is_draft = true and user_id = user-1\)/);
    assert.doesNotMatch(drafts, /setter_id/);
    assert.doesNotMatch(drafts, /user_board_mappings/);
  });

  void it('is the published list for a caller with no account: no draft at all', () => {
    const anonymous = draftConditions();
    assert.match(anonymous, /is_draft = false/);
    assert.doesNotMatch(anonymous, /is_draft = true/);
    assert.match(anonymous, /is_listed = true/);
  });
});

// Issue #5405. Under cross-angle every stats predicate reads the EFFECTIVE row
// (the browsed-angle row when there is one, else the climb's own set-angle row)
// instead of the browsed-angle row alone.
void describe('cross-angle stats conditions', () => {
  const woodsParams: BoardRouteParams = { ...params, board_name: 'woods' };
  const crossAngle = { crossAngleStats: true };

  // `sqlToString` above renders a column chunk as its bare name, which cannot tell
  // the two stats aliases apart. These assertions are about exactly that
  // distinction, so they go through the real dialect and read qualified SQL.
  const dialect = new PgDialect();
  const render = (fragments: SQL[]) => fragments.map((fragment) => dialect.sqlToQuery(fragment).sql).join(' AND ');

  function renderStatsConditions(search: ClimbSearchParams, options?: { crossAngleStats?: boolean }): string {
    return render(createClimbFilters(woodsParams, search, undefined, options).getClimbStatsConditions());
  }

  void it('reads each stats predicate through the effective row', () => {
    const search: ClimbSearchParams = {
      minAscents: 5,
      minGrade: 10,
      maxGrade: 20,
      minRating: 4,
      onlyBenchmarks: true,
    };
    const rendered = renderStatsConditions(search, crossAngle);
    assert.match(rendered, /stats_set_angle/);
    assert.match(rendered, /CASE WHEN/);
  });

  void it('leaves the predicates untouched without the opt-in', () => {
    const search: ClimbSearchParams = { minAscents: 5, minGrade: 10, maxGrade: 20, minRating: 4 };
    const rendered = renderStatsConditions(search);
    assert.doesNotMatch(rendered, /stats_set_angle/);
    assert.doesNotMatch(rendered, /CASE WHEN/);
  });

  // The guard for the correctness trap the design review caught: gradeAccuracy
  // compares display_difficulty against difficulty_average in ONE predicate. Both
  // must be selected by the same row-presence probe, or a browsed-angle row with a
  // NULL average would silently borrow the set-angle row's average and compare it
  // against the browsed angle's display difficulty.
  void it('picks both grade-accuracy columns with one identical probe', () => {
    const rendered = renderStatsConditions({ gradeAccuracy: 1 }, crossAngle);
    const probes = rendered.match(/CASE WHEN .*? THEN/g) ?? [];
    assert.equal(probes.length, 2, 'expected one probe per column');
    assert.equal(probes[0], probes[1], 'the two columns must be selected by the same probe');
  });

  void it('resolves projectsOnly through the effective row so a climb with sends elsewhere is excluded', () => {
    const rendered = render(
      createClimbFilters(woodsParams, { projectsOnly: true }, undefined, crossAngle).getClimbWhereConditions(),
    );
    assert.match(rendered, /stats_set_angle/);
  });

  // The holds heatmap reuses these arrays from a query whose FROM is
  // board_climb_holds, with no board_climbs to resolve a set angle against. It
  // passes no options, so nothing it reads may ever mention the alias.
  void it('emits no set-angle reference for a caller that passes no options', () => {
    const filters = createClimbFilters(woodsParams, { minAscents: 5, projectsOnly: false });
    const rendered = render([...filters.getClimbStatsConditions(), ...filters.getClimbWhereConditions()]);
    assert.doesNotMatch(rendered, /stats_set_angle/);
    assert.equal(filters.isCrossAngleStats, false);
  });

  // The builder never derives cross-angle on the board's behalf — not even for an
  // angle-bound one. The decision is `resolveCrossAngleStats`'s, made once and
  // passed in by searchClimbs and countClimbs alike.
  void it('reports exactly the option it was given, on any board', () => {
    assert.equal(createClimbFilters(woodsParams, {}, undefined, { crossAngleStats: true }).isCrossAngleStats, true);
    assert.equal(createClimbFilters(woodsParams, {}, undefined, { crossAngleStats: false }).isCrossAngleStats, false);
    assert.equal(createClimbFilters(woodsParams, {}).isCrossAngleStats, false);
    assert.equal(createClimbFilters(params, {}, undefined, { crossAngleStats: false }).isCrossAngleStats, false);
  });

  // count-climbs.ts and search-climbs.ts's runStandardSearch must resolve a
  // climb's Boardsesh grade at the SAME angle under cross-angle, or a climb
  // whose grade only exists at its set angle (not the browsed one) could be
  // found by one query and missed by the other.
  void it('resolves the grades join at the effective (COALESCE) angle under cross-angle', () => {
    const rendered = render(createClimbFilters(woodsParams, {}, undefined, crossAngle).getClimbGradesJoinConditions());
    assert.match(rendered, /COALESCE/i);
    assert.match(rendered, /stats_set_angle/);
  });

  void it('resolves the grades join at the literal browsed angle without the opt-in', () => {
    const rendered = render(createClimbFilters(woodsParams, {}).getClimbGradesJoinConditions());
    assert.doesNotMatch(rendered, /COALESCE/i);
    assert.doesNotMatch(rendered, /stats_set_angle/);
  });
});

// Issue #5642. Without the opt-in an angle-bound search keeps only the climbs that
// belong to the browsed angle. The builder carries the predicate in
// getClimbWhereConditions — the one array both searchClimbs and countClimbs build
// their WHERE from — and only when asked.
void describe('createClimbFilters: browsed-angle restriction', () => {
  const woodsParams: BoardRouteParams = { ...params, board_name: 'woods', size_id: 1, angle: 30 };
  const restricted = { restrictToBrowsedAngle: true };
  const dialect = new PgDialect();
  const renderWhere = (filters: ReturnType<typeof createClimbFilters>) =>
    filters
      .getClimbWhereConditions()
      .map((fragment) => dialect.sqlToQuery(fragment))
      .map((query) => ({ sql: query.sql, params: query.params }));
  const restrictionPattern =
    /\("board_climbs"\."angle" = \$\d+ or "board_climbs"\."angle" is null or "board_climb_stats"\."climb_uuid" is not null\)/i;

  void it('adds set-here, no-set-angle and stats-here arms, bound to the browsed angle', () => {
    const filters = createClimbFilters(woodsParams, {}, undefined, restricted);
    assert.equal(filters.isBrowsedAngleRestricted, true);
    const restriction = renderWhere(filters).find((query) => restrictionPattern.test(query.sql));
    assert.ok(restriction, 'expected the restriction in getClimbWhereConditions');
    assert.deepEqual(restriction.params, [30]);
    // The stats arm is on the UNALIASED browsed-angle join, never the set-angle one.
    assert.doesNotMatch(restriction.sql, /stats_set_angle/);
  });

  // The holds heatmap reuses getClimbWhereConditions from a FROM with no
  // board_climbs and no board_climb_stats; it passes no options.
  void it('stays out of the WHERE for a caller that passes no options', () => {
    const filters = createClimbFilters(woodsParams, {});
    assert.equal(filters.isBrowsedAngleRestricted, false);
    assert.ok(renderWhere(filters).every((query) => !restrictionPattern.test(query.sql)));
  });

  void it("exempts a user's own drafts list", () => {
    const filters = createClimbFilters(woodsParams, { onlyDrafts: true }, 'user-1', restricted);
    assert.equal(filters.isOnlyDrafts, true);
    assert.equal(filters.isBrowsedAngleRestricted, false);
    assert.ok(renderWhere(filters).every((query) => !restrictionPattern.test(query.sql)));
  });

  void it('keeps it for onlyDrafts without a user, which is not a drafts query', () => {
    const filters = createClimbFilters(woodsParams, { onlyDrafts: true }, undefined, restricted);
    assert.equal(filters.isBrowsedAngleRestricted, true);
  });

  void it('gives cross-angle precedence when a caller passes both', () => {
    const filters = createClimbFilters(woodsParams, {}, undefined, { ...restricted, crossAngleStats: true });
    assert.equal(filters.isCrossAngleStats, true);
    assert.equal(filters.isBrowsedAngleRestricted, false);
    assert.ok(renderWhere(filters).every((query) => !restrictionPattern.test(query.sql)));
  });
});

void describe('createClimbFilters: spray-wall hold integrity', () => {
  const integritySql = (search: ClimbSearchParams) => holdIntegrityCondition(search).map(sqlToString).join(' || ');

  void it('adds nothing at all for ANY, which is what an absent value means', () => {
    assert.deepEqual(holdIntegrityCondition(baseSearch), []);
    assert.deepEqual(holdIntegrityCondition({ holdIntegrity: undefined }), []);
  });

  void it('keeps climbs that have lost nothing for INTACT', () => {
    const rendered = integritySql({ holdIntegrity: 'intact' });
    assert.match(rendered, /missing_hold_count/);
    assert.match(rendered, /= 0/);
  });

  void it('keeps only climbs that have lost something for BROKEN', () => {
    const rendered = integritySql({ holdIntegrity: 'broken' });
    assert.match(rendered, /missing_hold_count/);
    assert.match(rendered, /> 0/);
  });

  void it('COALESCEs NULL, so an un-backfilled row reads as INTACT rather than broken', () => {
    // Every non-spray climb carries NULL — holds do not come off a catalogue
    // board. Reversed, one NULL would badge every Kilter climb as broken.
    assert.match(integritySql({ holdIntegrity: 'intact' }), /coalesce/i);
    assert.match(integritySql({ holdIntegrity: 'broken' }), /coalesce/i);
  });

  void it('puts the predicate in the climb WHERE array the browse query runs', () => {
    const rendered = createClimbFilters(params, { holdIntegrity: 'broken' })
      .getClimbWhereConditions()
      .map(sqlToString)
      .join(' || ');
    assert.match(rendered, /missing_hold_count/);
  });

  void it('leaves the WHERE array untouched for an unfiltered browse', () => {
    const rendered = createClimbFilters(params, baseSearch).getClimbWhereConditions().map(sqlToString).join(' || ');
    assert.doesNotMatch(rendered, /missing_hold_count/);
  });
});

// #6024: a full reset retires the old set's climbs. They leave the wall's
// default list and come back under "All", "Lost holds" and a name search.
void describe('createClimbFilters: climbs retired by a full reset', () => {
  const sprayParams: BoardRouteParams = {
    board_name: 'spray',
    layout_id: 9001,
    size_id: 9001,
    set_ids: [1],
    angle: 25,
  };
  const whereSql = (boardParams: BoardRouteParams, search: ClimbSearchParams) =>
    createClimbFilters(boardParams, search).getClimbWhereConditions().map(sqlToString).join(' || ');

  void it('hides retired climbs from the default spray list, reading NULL as not retired', () => {
    const rendered = whereSql(sprayParams, baseSearch);
    assert.match(rendered, /retired_by_reset/);
    assert.match(rendered, /coalesce\(retired_by_reset, false\) = false/i);
  });

  void it('shows them for an explicit ANY ("All")', () => {
    assert.deepEqual(retiredByResetCondition('spray', { holdIntegrity: 'any' }), []);
    assert.doesNotMatch(whereSql(sprayParams, { holdIntegrity: 'any' }), /retired_by_reset/);
  });

  void it('shows them under BROKEN ("Lost holds"), since a retired climb always lost a hold', () => {
    assert.deepEqual(retiredByResetCondition('spray', { holdIntegrity: 'broken' }), []);
  });

  void it('shows them to a name search, like a community-hidden climb', () => {
    assert.deepEqual(retiredByResetCondition('spray', { name: 'Old blue' }), []);
  });

  void it('renders nothing on a catalogue board', () => {
    assert.deepEqual(retiredByResetCondition('kilter', baseSearch), []);
    assert.doesNotMatch(whereSql(params, baseSearch), /retired_by_reset/);
  });

  void it('keeps an explicit ANY on the wire instead of collapsing it into the default view', () => {
    assert.equal(normalizeHoldIntegrity('ANY'), 'any');
    assert.equal(normalizeHoldIntegrity(undefined), undefined);
    assert.equal(mapSearchInputToParams({ holdIntegrity: 'ANY' }).holdIntegrity, 'any');
  });
});

void describe('createClimbFilters: Quantum occupied-layer overlap', () => {
  const quantumParams: BoardRouteParams = {
    board_name: 'quantum',
    layout_id: 9101,
    size_id: 9201,
    set_ids: [1],
    angle: 0,
  };

  void it('adds one correlated hold-count condition before every query path consumes the WHERE array', () => {
    const baseline = createClimbFilters(quantumParams, {}).getClimbWhereConditions();
    const filtered = createClimbFilters(quantumParams, {
      occupiedPlacementIds: [0, 12, 91],
      maxOccupiedOverlap: 1,
    }).getClimbWhereConditions();

    assert.equal(filtered.length, baseline.length + 1);
    const rendered = filtered.map(sqlToString).join(' || ');
    assert.match(rendered, /COUNT\(DISTINCT/i);
    assert.match(rendered, /FROM/);
    assert.match(rendered, /hold_id/);
    assert.match(rendered, /<=/);
  });

  void it('fails open when geometry is unknown and ignores the option on non-Quantum boards', () => {
    const baseline = createClimbFilters(quantumParams, {}).getClimbWhereConditions().length;
    assert.equal(
      createClimbFilters(quantumParams, { maxOccupiedOverlap: 0 }).getClimbWhereConditions().length,
      baseline,
    );
    assert.equal(
      createClimbFilters(params, { occupiedPlacementIds: [1], maxOccupiedOverlap: 0 }).getClimbWhereConditions().length,
      createClimbFilters(params, {}).getClimbWhereConditions().length,
    );
  });
});
