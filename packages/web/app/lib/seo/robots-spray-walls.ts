import 'server-only';
import { and, eq, exists } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { getPool } from '@/app/lib/db/db';
import { withReadDeadline } from '@/app/lib/db/read-deadline';
import { boardClimbs, sprayWalls, userBoards } from '@/app/lib/db/schema';
import { discoverableSprayWall, listedSprayClimb } from './sitemap/spray-visibility';

const maxWalls = 2500;
async function readWalls() {
  const builder = new QueryBuilder();
  const query = builder
    .select({ slug: userBoards.slug })
    .from(sprayWalls)
    .innerJoin(userBoards, eq(userBoards.uuid, sprayWalls.boardUuid))
    .where(
      and(
        discoverableSprayWall(),
        exists(builder.select({ uuid: boardClimbs.uuid }).from(boardClimbs).where(listedSprayClimb())),
      ),
    )
    .limit(maxWalls + 1)
    .toSQL();
  const pool = getPool();
  const rows = await withReadDeadline(
    'robots-spray-walls',
    pool.unsafe(query.sql, query.params as Parameters<typeof pool.unsafe>[1]),
    1000,
  );
  if (rows.length > maxWalls) {
    throw new Error('Too many spray wall exceptions');
  }
  return rows.map(({ slug }) => {
    if (typeof slug !== 'string') {
      throw new Error('Missing spray wall slug');
    }
    return { sprayWallSlug: slug };
  });
}

// Coalesce concurrent requests without retaining slugs after a visibility change.
let pending: ReturnType<typeof readWalls> | undefined;
export function getRobotsSprayWalls() {
  pending ??= readWalls().finally(() => {
    pending = undefined;
  });
  return pending;
}
