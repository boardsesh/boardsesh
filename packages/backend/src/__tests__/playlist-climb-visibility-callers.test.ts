import { describe, it, expect, vi } from 'vite-plus/test';
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';

const { mockDb } = vi.hoisted(() => ({ mockDb: { select: vi.fn() } }));

vi.mock('../db/client', () => ({ db: mockDb }));

import { hydrateClimbsByRefs } from '../graphql/resolvers/playlists/helpers/hydrate-climbs';
import { logbookViewSource } from '../graphql/resolvers/playlists/queries/smart-playlists';

// The draft rule as `playlistClimbVisibilityConditions` renders it: a draft
// passes only on a spray wall or for the climber who owns it.
const DRAFT_RULE =
  /"board_climbs"\."is_draft" IS NOT TRUE OR COALESCE\("board_climbs"\."board_type" = 'spray', false\) OR COALESCE\("board_climbs"\."user_id" = \$(\d+), false\)/;

/** The climber the rendered draft rule compares a draft's owner with. */
function draftRuleViewer(where: unknown): unknown {
  const query = new PgDialect().sqlToQuery(where as SQL);
  const match = DRAFT_RULE.exec(query.sql);
  expect(match, query.sql).not.toBeNull();
  return query.params[Number(match?.[1]) - 1];
}

/** The WHERE `hydrateClimbsByRefs` runs for one ref, read off a mocked query builder. */
async function hydrateWhere(viewerUserId: string | null | undefined): Promise<unknown> {
  const where = vi.fn((_condition: unknown) => Promise.resolve([]));
  const chain: Record<string, unknown> = { where };
  for (const method of ['from', 'leftJoin']) {
    chain[method] = () => chain;
  }
  mockDb.select.mockReturnValue(chain);
  await hydrateClimbsByRefs([{ climbUuid: 'climb-1', boardType: 'kilter' }], { viewerUserId });
  return where.mock.calls[0][0];
}

describe('playlist climb visibility at its other call sites (#8470)', () => {
  it('hydrateClimbsByRefs reads a draft only for the climber who owns it', async () => {
    expect(draftRuleViewer(await hydrateWhere('viewer-1'))).toBe('viewer-1');
    expect(draftRuleViewer(await hydrateWhere(null))).toBeNull();
    expect(draftRuleViewer(await hydrateWhere(undefined))).toBeNull();
  });

  it('logbookViewSource reads a draft only for the climber who owns it', () => {
    const where = (viewerUserId: string | null | undefined) =>
      logbookViewSource('MOST_REPEATED', { userId: 'owner-1' }, viewerUserId).where;
    expect(draftRuleViewer(where('viewer-1'))).toBe('viewer-1');
    expect(draftRuleViewer(where(null))).toBeNull();
    expect(draftRuleViewer(where(undefined))).toBeNull();
  });
});
