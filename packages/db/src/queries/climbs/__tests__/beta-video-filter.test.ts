import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PgDialect } from 'drizzle-orm/pg-core';
import { createClimbFilters } from '../create-climb-filters';
import type { BoardRouteParams, ClimbSearchParams } from '../types';

const params: BoardRouteParams = {
  board_name: 'kilter',
  layout_id: 1,
  size_id: 10,
  set_ids: [1, 20],
  angle: 40,
};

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
    const query = new PgDialect().sqlToQuery(filters.betaVideosConditions[0]);
    const rendered = query.sql;
    assert.match(rendered, /exists/i);
    assert.match(rendered, /"bl"\."board_type" = \$\d+/);
    assert.match(rendered, /"bl"\."climb_uuid" = "board_climbs"\."uuid"/);
    assert.ok(query.params.includes('kilter'));
    // Visible links are is_listed true or NULL — explicitly hidden links excluded.
    assert.match(rendered, /"bl"\."is_listed" IS NOT FALSE/);
  });

  void it('applies on non-Kilter boards too — it is not size-gated', () => {
    const filters = createClimbFilters(
      { ...params, board_name: 'tension', layout_id: 1, size_id: 7 },
      { onlyWithBetaVideos: true },
    );

    assert.equal(filters.betaVideosConditions.length, 1);
    const query = new PgDialect().sqlToQuery(filters.betaVideosConditions[0]);
    const rendered = query.sql;
    assert.notEqual(rendered, 'false');
    assert.ok(query.params.includes('tension'));
    assert.match(rendered, /exists/i);
    assert.match(rendered, /"bl"\."board_type" = \$\d+/);
  });
});

void describe('createClimbFilters: beta availability modes', () => {
  const dialect = new PgDialect();
  const betaQuery = (search: ClimbSearchParams, userId?: string) => {
    const fragment = createClimbFilters(params, search, userId).betaVideosConditions[0];
    return fragment ? dialect.sqlToQuery(fragment) : null;
  };

  void it('uses one privacy-aware anti-existence predicate for missing beta', () => {
    const query = betaQuery({ betaVideoFilter: 'without_beta' }, 'viewer')!;
    assert.match(query.sql, /^not exists/i);
    assert.match(query.sql, /"bl"\."is_listed" IS NOT FALSE/);
    assert.match(query.sql, /content_privacy/);
    assert.match(query.sql, /privacy_beta_tick/);
    assert.doesNotMatch(query.sql, /"bl"\."angle"/);
    assert.doesNotMatch(query.sql, /thumbnail/);
    assert.ok(query.params.includes('viewer'));
  });

  void it('attributes personal beta to the uploader or one non-correlated Instagram profile lookup', () => {
    const query = betaQuery({ betaVideoFilter: 'without_my_beta' }, 'viewer')!;
    assert.match(query.sql, /^not exists/i);
    assert.match(query.sql, /"bl"\."created_by_user_id" = \$\d+ or "bl"\."foreign_username" =/);
    assert.match(query.sql, /substring\(trim\("instagram_url"\)/);
    assert.equal((query.sql.match(/from "user_profiles"/g) ?? []).length, 1);
  });

  void it('fails closed for personal beta without a viewer', () => {
    assert.equal(betaQuery({ betaVideoFilter: 'without_my_beta' })?.sql, 'false');
  });

  void it('lets explicit Any or a negative mode override the old positive toggle', () => {
    assert.equal(betaQuery({ betaVideoFilter: 'any', onlyWithBetaVideos: true }), null);
    assert.match(betaQuery({ betaVideoFilter: 'without_beta', onlyWithBetaVideos: true })!.sql, /^not exists/i);
  });
});
