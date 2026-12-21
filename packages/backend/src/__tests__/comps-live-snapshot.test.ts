import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { pubsub } from '../pubsub/index';
import { redisClientManager } from '../redis/client';
import { compQueries, compSubscriptions } from '../graphql/resolvers/comps';
import {
  COMP_USERS,
  anonCtx,
  authCtx,
  createCompWithCategory,
  restoreGymCompsFlag,
  seedCompWorld,
  setGymCompsFlag,
  type CompSeed,
} from './helpers/comps-fixtures';
import { control, fall, judge, liveWorld, owner, score, top } from './helpers/comps-live-fixtures';

/**
 * The live snapshot (docs/product/gym-comps.md, "Live snapshot"): who may read
 * `boardComp`, what never appears in it, the staff stream, the upcoming comp
 * and the `gym-comps` kill switch.
 */

let seed: CompSeed;

// The streams run over Redis wherever it is configured (CI sets REDIS_URL), as
// the server does after pubsub.initialize(); without it they stay in-process.
beforeAll(async () => {
  await pubsub.initialize();
  if (process.env.REDIS_URL) {
    expect(pubsub.isRedisConnected()).toBe(true);
  }
});

afterAll(async () => {
  if (pubsub.isRedisConnected()) {
    await redisClientManager.disconnect().catch(() => {});
  }
});

beforeEach(async () => {
  seed = await seedCompWorld();
});

afterEach(() => {
  restoreGymCompsFlag();
});

const boardComp = (ctx: ConnectionContext = anonCtx()) =>
  compQueries.boardComp(null, { boardUuid: seed.board.uuid }, ctx);

type Stream = AsyncIterator<Record<string, unknown>> & { return?: (value?: unknown) => Promise<unknown> };

function boardStream(ctx: ConnectionContext = anonCtx()): Stream {
  return compSubscriptions.boardComp.subscribe(null, { boardUuid: seed.board.uuid }, ctx) as Stream;
}

function staffStream(compUuid: string, ctx: ConnectionContext): Stream {
  return compSubscriptions.compLive.subscribe(null, { compUuid }, ctx) as Stream;
}

async function makeBoardPrivate(): Promise<void> {
  await db.update(dbSchema.userBoards).set({ isPublic: false }).where(eq(dbSchema.userBoards.id, seed.board.id));
}

describe('who reads boardComp', () => {
  it('shows a live comp to anyone on a public board, and nothing on a private one', async () => {
    const world = await liveWorld(seed, { start: true });
    const shown = await boardComp();
    expect(shown?.comp.uuid).toBe(world.compUuid);
    expect(shown?.phase).toBe('live');

    await makeBoardPrivate();
    expect(await boardComp()).toBeNull();
    expect(await boardComp(authCtx(COMP_USERS.stranger))).toBeNull();
    expect(await compQueries.boardUpcomingComp(null, { boardUuid: seed.board.uuid }, anonCtx())).toBeNull();
  });

  it('never shows a draft, and shows a scheduled comp as upcoming', async () => {
    const startsAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
    const { comp } = await createCompWithCategory(seed, { startsAt });
    expect(await boardComp()).toBeNull();
    expect(await compQueries.boardUpcomingComp(null, { boardUuid: seed.board.uuid }, anonCtx())).toBeNull();

    await liveWorld(seed);
    const shown = await boardComp();
    expect(shown?.phase).toBe('upcoming');
    expect(shown?.comp.uuid).not.toBe(comp.uuid);
    const upcoming = await compQueries.boardUpcomingComp(null, { boardUuid: seed.board.uuid }, anonCtx());
    expect(upcoming).toMatchObject({ uuid: shown?.comp.uuid, boardUuid: seed.board.uuid, categoryCount: 1 });
  });
});

describe('what never appears', () => {
  it('keeps pending climbs and names without consent out of every public snapshot', async () => {
    const world = await liveWorld(seed, { consenting: ['Ana'], private: ['Zed Secret'], sparesAt: [1] });
    await control('startCompCategory', world.categoryUuid);
    const zed = world.entrants['Zed Secret'];
    const goes = [fall(zed, world.rungs[0]), top(zed, world.rungs[0]), top(world.entrants.Ana, world.rungs[0])];
    await score(world.categoryUuid, goes);
    const unrevealed = [world.rungs[1], world.rungs[2], world.spares[1][0]];
    const stream = boardStream();
    try {
      const seeded = JSON.stringify((await stream.next()).value);
      const queried = JSON.stringify(await boardComp(authCtx(COMP_USERS.owner)));
      for (const json of [seeded, queried]) {
        expect(json).toContain(world.rungs[0]);
        expect(json).toContain(zed);
        expect(json).toContain('"Ana"');
        expect(json).not.toContain('Zed Secret');
        expect(json).not.toMatch(/R2|R3|S1/);
        for (const rungUuid of unrevealed) {
          expect(json).not.toContain(rungUuid);
        }
        // The host's controls stay off the public stream: no prompt, no event id.
        expect(json).toContain('"hostPrompt":null');
        expect(json).toContain('"lastUndoableEventId":null');
        for (const go of goes) {
          expect(json).not.toContain(go.id);
        }
      }

      // The staff stream names everyone, so the check above could see a leak.
      const staff = staffStream(world.compUuid, judge());
      try {
        const staffSnapshot = (await staff.next()).value as {
          compLive: { categories: Array<{ hostPrompt: string | null; lastUndoableEventId: string | null }> };
        };
        expect(JSON.stringify(staffSnapshot)).toContain('Zed Secret');
        expect(staffSnapshot.compLive.categories[0]).toMatchObject({
          hostPrompt: 'next_rung',
          lastUndoableEventId: goes[2].id,
        });
      } finally {
        await staff.return?.();
      }

      await control('advanceCompRung', world.categoryUuid);
      const next = JSON.stringify((await stream.next()).value);
      expect(next).toContain(world.rungs[1]);
      expect(next).not.toContain(world.rungs[2]);
      expect(next).not.toContain('Zed Secret');
    } finally {
      await stream.return?.();
    }
  });
});

describe('streams', () => {
  it('seeds the board stream, then sends a fresh snapshot after every score batch', async () => {
    const world = await liveWorld(seed, { start: true });
    const stream = boardStream();
    try {
      const seeded = (await stream.next()).value as { boardComp: { lastSeq: number | null; serverTime: string } };
      expect(seeded.boardComp.lastSeq).toBeNull();
      await score(world.categoryUuid, [top(world.entrants.Ana, world.rungs[0])]);
      const after = (await stream.next()).value as { boardComp: { lastSeq: number | null } };
      expect(after.boardComp.lastSeq).toBe(1);
    } finally {
      await stream.return?.();
    }
  });

  it('gives the staff stream to hosts and judges only', async () => {
    const world = await liveWorld(seed, { start: true });
    for (const userId of [COMP_USERS.member, COMP_USERS.stranger]) {
      const denied = staffStream(world.compUuid, authCtx(userId));
      expect((await denied.next()).value).toEqual({ compLive: null });
      expect((await denied.next()).done).toBe(true);
    }
    const anonymous = staffStream(world.compUuid, anonCtx());
    expect((await anonymous.next()).value).toEqual({ compLive: null });

    const stream = staffStream(world.compUuid, owner());
    try {
      const seeded = (await stream.next()).value as { compLive: { comp: { uuid: string } } };
      expect(seeded.compLive.comp.uuid).toBe(world.compUuid);
    } finally {
      await stream.return?.();
    }
  });

  it('ends the board stream with null when the board goes private', async () => {
    const world = await liveWorld(seed, { start: true });
    const stream = boardStream();
    try {
      await stream.next();
      await makeBoardPrivate();
      await score(world.categoryUuid, [top(world.entrants.Ana, world.rungs[0])]);
      expect((await stream.next()).value).toEqual({ boardComp: null });
      expect((await stream.next()).done).toBe(true);
    } finally {
      await stream.return?.();
    }
  });
});

describe('the gym-comps flag', () => {
  it('answers null and refuses writes while off', async () => {
    const world = await liveWorld(seed, { start: true });
    setGymCompsFlag(false);

    expect(await boardComp()).toBeNull();
    expect(await compQueries.boardUpcomingComp(null, { boardUuid: seed.board.uuid }, anonCtx())).toBeNull();
    const board = boardStream();
    expect((await board.next()).value).toEqual({ boardComp: null });
    expect((await board.next()).done).toBe(true);
    const staff = staffStream(world.compUuid, owner());
    expect((await staff.next()).value).toEqual({ compLive: null });

    await expect(control('pauseCompCategory', world.categoryUuid)).rejects.toMatchObject({
      extensions: { code: 'FEATURE_DISABLED' },
    });
    await expect(score(world.categoryUuid, [top(world.entrants.Ana, world.rungs[0])])).rejects.toMatchObject({
      extensions: { code: 'FEATURE_DISABLED' },
    });
  });
});
