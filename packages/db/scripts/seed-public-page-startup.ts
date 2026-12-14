/// <reference types="node" />

import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { pathToFileURL } from 'node:url';
import { gyms } from '../src/schema/app/gyms.js';
import { userBoards } from '../src/schema/app/boards.js';
import { users } from '../src/schema/auth/users.js';

export const STARTUP_GYM_SLUG = 'public-page-startup-fixture';
const GYM_UUID = '83340000-0000-4000-8000-000000000001';
const BOARD_UUID = '83340000-0000-4000-8000-000000000002';
const BOARD_SLUG = 'public-page-startup-kilter';
const FIXTURE_DATE = new Date('2026-12-02T00:00:00.000Z');

/** Never load a dotenv file, choose fallback credentials or permit remote targets. */
export function assertStartupSeedTarget(databaseUrl: string | undefined, optIn: string | undefined): string {
  if (optIn !== '1') {
    throw new Error('Set PUBLIC_PAGE_STARTUP_SEED=1 to create the local measurement fixture');
  }
  if (!databaseUrl) {
    throw new Error('An explicit loopback DATABASE_URL is required');
  }
  let target: URL;
  try {
    target = new URL(databaseUrl);
  } catch {
    throw new Error('An explicit loopback PostgreSQL DATABASE_URL is required');
  }
  if (
    !['postgres:', 'postgresql:'].includes(target.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname) ||
    !target.pathname ||
    target.pathname === '/' ||
    target.search ||
    target.hash
  ) {
    throw new Error('Startup fixture seeding requires a loopback PostgreSQL URL without query overrides');
  }
  return databaseUrl;
}

export async function seedPublicPageStartup(databaseUrl: string | undefined, optIn: string | undefined): Promise<void> {
  const target = assertStartupSeedTarget(databaseUrl, optIn);
  const connection = postgres(target, { max: 1, connect_timeout: 10 });
  const database = drizzle(connection);
  try {
    await database.transaction(async (transaction) => {
      const [owner] = await transaction
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, 'test@boardsesh.com'))
        .limit(1);
      if (!owner) {
        throw new Error('The local seed database must already contain its canonical test user');
      }
      await transaction
        .insert(gyms)
        .values({
          uuid: GYM_UUID,
          slug: STARTUP_GYM_SLUG,
          name: 'Startup Climbing Gym',
          ownerId: owner.id,
          address: '1 Startup Lane, Sydney NSW, Australia',
          latitude: -33.86,
          longitude: 151.2,
          description: 'A deterministic public gym used only for isolated browser startup measurements.',
          isPublic: true,
          isListed: true,
          reportingTimeZone: 'Australia/Sydney',
          createdAt: FIXTURE_DATE,
          updatedAt: FIXTURE_DATE,
          syncFrozenAt: FIXTURE_DATE,
        })
        .onConflictDoNothing();
      const [gym] = await transaction.select().from(gyms).where(eq(gyms.uuid, GYM_UUID)).limit(1);
      if (
        !gym ||
        gym.slug !== STARTUP_GYM_SLUG ||
        gym.ownerId !== owner.id ||
        !gym.isPublic ||
        !gym.isListed ||
        gym.deletedAt
      ) {
        throw new Error('The deterministic startup gym identity conflicts with an existing local row');
      }
      await transaction
        .insert(userBoards)
        .values({
          uuid: BOARD_UUID,
          slug: BOARD_SLUG,
          name: 'Startup Kilter Board',
          ownerId: owner.id,
          gymId: gym.id,
          boardType: 'kilter',
          layoutId: 1,
          sizeId: 10,
          setIds: '1,20',
          angle: 40,
          isPublic: true,
          isUnlisted: false,
          latitude: -33.86,
          longitude: 151.2,
          createdAt: FIXTURE_DATE,
          updatedAt: FIXTURE_DATE,
          syncFrozenAt: FIXTURE_DATE,
        })
        .onConflictDoNothing();
      const [board] = await transaction.select().from(userBoards).where(eq(userBoards.uuid, BOARD_UUID)).limit(1);
      if (
        !board ||
        board.slug !== BOARD_SLUG ||
        board.ownerId !== owner.id ||
        board.gymId !== gym.id ||
        board.boardType !== 'kilter' ||
        board.layoutId !== 1 ||
        board.sizeId !== 10 ||
        board.setIds !== '1,20' ||
        board.angle !== 40 ||
        !board.isPublic ||
        board.isUnlisted ||
        board.deletedAt
      ) {
        throw new Error('The deterministic startup board identity conflicts with an existing local row');
      }
    });
  } finally {
    await connection.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  seedPublicPageStartup(process.env.DATABASE_URL, process.env.PUBLIC_PAGE_STARTUP_SEED)
    .then(() => {
      console.log(`Prepared local startup fixture /gym/${STARTUP_GYM_SLUG}`);
    })
    .catch(() => {
      // Connection strings and driver details must not expose credentials in CI logs.
      console.error(
        'Startup fixture seeding failed; verify the explicit local database, schema and existing test user',
      );
      process.exitCode = 1;
    });
}
