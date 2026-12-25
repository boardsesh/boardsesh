import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { PgDialect } from 'drizzle-orm/pg-core';
import { boardBetaLinks } from '../../schema/boards/unified';
import {
  contributionBetaKey,
  contributionBetaKeySql,
  contributionClimbStateKey,
  contributionTickKey,
  parseContributionSourceKey,
} from '../contribution-dirty';

describe('contribution outbox source keys', () => {
  it('round-trips every source key through the parser', () => {
    assert.deepEqual(parseContributionSourceKey(contributionTickKey('tick-1')), { type: 'tick', tickUuid: 'tick-1' });
    assert.deepEqual(parseContributionSourceKey(contributionClimbStateKey('kilter', 'climb-1')), {
      type: 'climb_state',
      boardType: 'kilter',
      climbUuid: 'climb-1',
    });
    assert.deepEqual(parseContributionSourceKey(contributionBetaKey('tension', 'climb-2')), {
      type: 'beta',
      boardType: 'tension',
      climbUuid: 'climb-2',
    });
  });

  it('leaves group keys and malformed keys to the planner key parser', () => {
    for (const groupKey of [
      'climb:kilter:climb-1',
      'sender:user-1',
      'account:user-1',
      'tick:',
      'beta:kilter',
      'beta:kilter:climb:extra',
      'climb-state::climb-1',
    ]) {
      assert.equal(parseContributionSourceKey(groupKey), null, groupKey);
    }
  });

  it('builds the same beta key in SQL as in TypeScript', () => {
    const query = new PgDialect().sqlToQuery(
      contributionBetaKeySql(boardBetaLinks.boardType, boardBetaLinks.climbUuid),
    );
    assert.equal(query.sql, `$1 || "board_beta_links"."board_type" || ':' || "board_beta_links"."climb_uuid"`);
    assert.deepEqual(query.params, ['beta:']);
    assert.equal(contributionBetaKey('kilter', 'climb-1'), 'beta:kilter:climb-1');
  });
});
