import { describe, it, expect, beforeAll } from 'vite-plus/test';
import { and, inArray, sql } from 'drizzle-orm';
import { boardClimbs, users } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { hydrateClimbsByRefs } from '../graphql/resolvers/playlists/helpers/hydrate-climbs';
import { logbookViewSource } from '../graphql/resolvers/playlists/queries/smart-playlists';

// Integration tests (real DB) for #8470: the hydrator and the logbook view read
// the shared playlist climb visibility rule. Each reads a published Kilter climb
// and a draft directly, so each filter is tested on its own even where the tick
// query upstream would already drop the draft. The seed matches k-1 and k-draft
// in smart-playlists-view.test.ts, in raw `sql` for the same reason.

const GUARDED_OWNER = 'visibility-callers-owner';
const STRANGER = 'visibility-callers-stranger';
const REFS = [
  { climbUuid: 'k-1', boardType: 'kilter' },
  { climbUuid: 'k-draft', boardType: 'kilter' },
];

// The owner reads both; a stranger and an anonymous reader read the published climb only.
const READERS: Array<[string, string | null | undefined, string[]]> = [
  ['the owner', GUARDED_OWNER, ['k-1', 'k-draft']],
  ['a stranger', STRANGER, ['k-1']],
  ['an anonymous reader (null)', null, ['k-1']],
  ['an anonymous reader (undefined)', undefined, ['k-1']],
];

describe('playlist climb visibility at its other call sites (real DB, #8470)', () => {
  beforeAll(async () => {
    await db
      .insert(users)
      .values([GUARDED_OWNER, STRANGER].map((id) => ({ id, email: `${id}@test.invalid` })))
      .onConflictDoNothing();
    await db.execute(sql`
      INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, description, frames, is_listed, is_draft, user_id, frames_count, compatible_size_ids, required_set_ids)
      VALUES ('k-1', 'kilter', 1, 'setter', 'Alpha', '', 'p1r12', true, false, NULL, 1, '{10}'::int[], '{1}'::int[]),
             ('k-draft', 'kilter', 1, 'setter', 'Hotel', '', 'p1r12', true, true, ${GUARDED_OWNER}, 1, '{10}'::int[], NULL)
    `);
  });

  it.each(READERS)('hydrateClimbsByRefs: %s', async (_reader, viewerUserId, expected) => {
    const climbs = await hydrateClimbsByRefs(REFS, { viewerUserId });
    expect(climbs.map((climb) => climb.uuid).sort()).toEqual(expected);
  });

  it.each(READERS)('logbookViewSource: %s', async (_reader, viewerUserId, expected) => {
    const { where } = logbookViewSource('MOST_REPEATED', { userId: GUARDED_OWNER }, viewerUserId);
    const uuids = REFS.map((ref) => ref.climbUuid);
    const rows = await db
      .select({ uuid: boardClimbs.uuid })
      .from(boardClimbs)
      .where(and(inArray(boardClimbs.uuid, uuids), where));
    expect(rows.map((row) => row.uuid).sort()).toEqual(expected);
  });
});
