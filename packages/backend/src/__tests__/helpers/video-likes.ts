import { readFileSync } from 'node:fs';
import { sql } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import { socialVoteMutations } from '../../graphql/resolvers/social/votes';

/** Likes a video, or takes the like back. */
export const like = (videoId: string, ctx: ConnectionContext, value = 1) =>
  socialVoteMutations.vote(null, { input: { entityType: 'climb_video', entityId: videoId, value } }, ctx);

/**
 * Tests get their tables from the Drizzle schema, which has no triggers. This is the one
 * from the migrations that keeps `vote_counts`. Returns what takes it away again.
 */
export async function keepVoteCounts() {
  const migration = new URL('../../../../db/drizzle/0130_vote_count_skip_guard.sql', import.meta.url);
  const drop = () => db.execute(sql`DROP TRIGGER IF EXISTS votes_count_trigger ON votes`);
  await db.execute(sql.raw(readFileSync(migration, 'utf8')));
  await drop();
  await db.execute(sql`CREATE TRIGGER votes_count_trigger AFTER INSERT OR UPDATE OR DELETE ON votes
    FOR EACH ROW EXECUTE FUNCTION update_vote_counts()`);
  return drop;
}
