/** Read-only discovery against the isolated CI fixture, never a deployment database. */
import { writeFile } from 'node:fs/promises';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { closePool, createDb } from '@boardsesh/db/client';
import { userBoards } from '@boardsesh/db/schema';

async function main() {
  const output = process.argv[2];
  if (!output) throw new Error('Pass the output JSON path');
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL to the isolated fixture');
  for (const variable of ['DATABASE_URL', 'WEB_DATABASE_URL', 'READ_REPLICA_URL']) {
    const configured = process.env[variable];
    if (configured && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(configured).hostname)) {
      throw new Error(`${variable} must point to a loopback fixture`);
    }
  }
  try {
    const boards = await createDb()
      .select({ slug: userBoards.slug })
      .from(userBoards)
      .where(
        and(
          eq(userBoards.boardType, 'kilter'),
          eq(userBoards.layoutId, 1),
          eq(userBoards.sizeId, 10),
          eq(userBoards.isPublic, true),
          eq(userBoards.isUnlisted, false),
          isNull(userBoards.deletedAt),
          isNull(userBoards.gymId),
        ),
      )
      .orderBy(asc(userBoards.slug))
      .limit(12);
    if (boards.length === 0) throw new Error('Missing seeded public Kilter 12x12 named board for streaming guard');
    await writeFile(output, JSON.stringify(boards.map(({ slug }) => `/b/${encodeURIComponent(slug)}/40/list`)));
  } finally {
    await closePool();
  }
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
