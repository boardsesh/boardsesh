import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PgDialect } from 'drizzle-orm/pg-core';
import { and } from 'drizzle-orm';
import { climbRuleConditions, normalizeCharacteristicsAny } from '../climb-rule-filter';
import { createClimbFilters } from '../create-climb-filters';
import { createPlaylistClimbFilters } from '../playlist-climb-filters';
import { mapSearchInputToParams, type BoardRouteParams } from '../types';

const dialect = new PgDialect();

const moonBoard: BoardRouteParams = { board_name: 'moonboard', layout_id: 2, size_id: 1, set_ids: [1], angle: 40 };

void describe('climbRuleConditions', () => {
  void it('adds nothing without tokens', () => {
    assert.deepEqual(climbRuleConditions(undefined, 'kilter'), []);
    assert.deepEqual(climbRuleConditions([], 'kilter'), []);
  });

  void it('is one array overlap over the requested tokens', () => {
    const [condition] = climbRuleConditions(['method_footless', 'no_match'], 'moonboard');
    const query = dialect.sqlToQuery(condition);
    assert.match(query.sql, /"board_climbs"\."characteristics" && ARRAY\[\$1, \$2\]::text\[\]/);
    assert.doesNotMatch(query.sql, /description/);
    assert.deepEqual(query.params, ['method_footless', 'no_match']);
  });

  void it('falls back to the description for No matching on an Aurora board, only when the array is NULL', () => {
    const [condition] = climbRuleConditions(['no_match'], 'kilter');
    const query = dialect.sqlToQuery(condition);
    assert.match(query.sql, /"board_climbs"\."characteristics" IS NULL AND/);
    assert.match(query.sql, /LOWER\(COALESCE\("board_climbs"\."description", ''\)\) LIKE 'no match%'/);
    assert.match(query.sql, /~\*/);
  });

  void it('leaves the description out when No matching is not selected', () => {
    const [condition] = climbRuleConditions(['method_footless'], 'kilter');
    assert.doesNotMatch(dialect.sqlToQuery(condition).sql, /description/);
  });
});

void describe('normalizeCharacteristicsAny', () => {
  void it('dedupes, sorts and drops tokens a rule filter never sends', () => {
    assert.deepEqual(normalizeCharacteristicsAny(['no_match', 'campus', 'no_match', 'quantum_edge', 'x']), [
      'campus',
      'no_match',
    ]);
  });

  void it('reads empty and unknown-only as no filter', () => {
    assert.equal(normalizeCharacteristicsAny(null), undefined);
    assert.equal(normalizeCharacteristicsAny([]), undefined);
    assert.equal(normalizeCharacteristicsAny(['quantum_edge']), undefined);
  });

  void it('leaves the mapped params without the key when the input has none, so cache keys do not move', () => {
    assert.equal('characteristicsAny' in JSON.parse(JSON.stringify(mapSearchInputToParams({}))), false);
    assert.deepEqual(mapSearchInputToParams({ characteristicsAny: ['method_footless'] }).characteristicsAny, [
      'method_footless',
    ]);
  });
});

void describe('createClimbFilters with a rule filter', () => {
  void it('puts the Footless overlap (method_footless or campus) into the WHERE every search path shares', () => {
    const characteristicsAny = mapSearchInputToParams({
      characteristicsAny: ['method_footless', 'campus'],
    }).characteristicsAny;
    const filters = createClimbFilters(moonBoard, { characteristicsAny });
    assert.equal(filters.climbRuleConditions.length, 1);
    const where = dialect.sqlToQuery(and(...filters.getClimbWhereConditions())!);
    assert.match(where.sql, /"board_climbs"\."characteristics" && ARRAY\[\$\d+, \$\d+\]::text\[\]/);
    assert.ok(where.params.includes('method_footless'));
    assert.ok(where.params.includes('campus'));
    assert.ok(!where.params.includes('method_footless_kickboard'));
  });

  void it('is not a stats filter, so the stats-less fallback stays on', () => {
    const filters = createClimbFilters(moonBoard, { characteristicsAny: ['method_footless'] });
    assert.equal(filters.hasRequiredStatsFilters(), false);
  });

  void it('is ignored on a playlist view', () => {
    const playlist = createPlaylistClimbFilters(null, { characteristicsAny: ['method_footless'] });
    assert.equal(playlist.hasFilters, false);
  });
});
