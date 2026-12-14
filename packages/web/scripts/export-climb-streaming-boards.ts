/** Read-only by default; optional insertion is restricted to the attested isolated CI fixture. */
import { writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { closePool, createDb } from '@boardsesh/db/client';
import { userBoards, users } from '@boardsesh/db/schema';
import {
  assertFixtureContainer,
  assertIsolatedFixtureEnvironment,
  type FixtureContainer,
} from './climb-streaming-fixture-guard';

async function main() {
  const output = process.argv[2];
  if (!output) {
    throw new Error('Pass the output JSON path');
  }
  if (!process.env.DATABASE_URL) {
    throw new Error('Set DATABASE_URL to the isolated fixture');
  }
  for (const variable of ['DATABASE_URL', 'WEB_DATABASE_URL', 'READ_REPLICA_URL']) {
    const configured = process.env[variable];
    if (configured && !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(configured).hostname)) {
      throw new Error(`${variable} must point to a loopback fixture`);
    }
  }
  try {
    const database = createDb();
    if (process.argv.includes('--ensure-isolated-fixture')) {
      const expected = assertIsolatedFixtureEnvironment(process.env);
      const containers = JSON.parse(
        execFileSync('docker', ['inspect', expected.containerId], { encoding: 'utf8' }),
      ) as FixtureContainer[];
      if (containers.length !== 1) {
        throw new Error('Expected one harness database container');
      }
      assertFixtureContainer(containers[0], expected);
      const [owner] = await database
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, 'test@boardsesh.com'))
        .limit(1);
      if (!owner) {
        throw new Error('Missing existing seeded test user for public-climb fixture');
      }
      const slug = 'ci-climb-streaming-8335';
      await database
        .insert(userBoards)
        .values({
          uuid: '83350000-0000-4000-8000-000000008335',
          slug,
          ownerId: owner.id,
          name: 'CI climb streaming board',
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          angle: 40,
          isPublic: true,
          isUnlisted: false,
          gymId: null,
        })
        .onConflictDoNothing();
      const [fixture] = await database.select().from(userBoards).where(eq(userBoards.slug, slug)).limit(1);
      if (
        !fixture ||
        fixture.uuid !== '83350000-0000-4000-8000-000000008335' ||
        fixture.ownerId !== owner.id ||
        fixture.boardType !== 'kilter' ||
        fixture.layoutId !== 1 ||
        fixture.sizeId !== 10 ||
        fixture.setIds !== '1,20' ||
        fixture.angle !== 40 ||
        !fixture.isPublic ||
        fixture.isUnlisted ||
        fixture.gymId !== null ||
        fixture.deletedAt !== null
      ) {
        throw new Error('Existing CI fixture conflicts with the required public Kilter configuration; no rows changed');
      }
      await writeFile(output, JSON.stringify([`/b/${slug}/40/list`]));
      return;
    }
    const boards = await database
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
    if (boards.length === 0) {
      throw new Error('Missing seeded public Kilter 12x12 named board for streaming guard');
    }
    await writeFile(output, JSON.stringify(boards.map(({ slug }) => `/b/${encodeURIComponent(slug)}/40/list`)));
  } finally {
    await closePool();
  }
}
void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
