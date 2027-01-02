import type Redis from 'ioredis';
import { inspect } from 'node:util';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { redisClientManager } from '../redis/client';
import {
  claimGuestWifiReveal,
  WIFI_GYMS_PER_30_DAYS,
  WIFI_GYMS_PER_DAY,
  WIFI_GYMS_PER_HOUR,
  WIFI_TRIES_PER_HOUR,
} from '../utils/guest-wifi-reveal-budget';
import { logger } from '../utils/logger';
import { resetAllRateLimits } from '../utils/rate-limiter';
import {
  addBoard,
  addGymOnMap,
  addStaff,
  connectRedis,
  heard,
  metresAway,
  PASSWORD,
  PIN,
  remove,
  reveal,
  save,
  setUp,
  SSID,
  tearDown,
  turn,
  useRedis,
} from './helpers/gym-guest-wifi-world';
import { addAdmin, addPerson } from './helpers/gym-notice-world';

// Real Postgres, because which board counts is SQL, and real Redis, because the allowance lives only there.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ANSWER = { ssid: SSID, password: PASSWORD };

let redis: Redis;
let owner: string;
let climber: string;
let gym: Awaited<ReturnType<typeof addGymOnMap>>;

beforeAll(async () => {
  redis = await connectRedis();
});
afterAll(() => redis.quit());

beforeEach(async () => {
  resetAllRateLimits();
  setUp();
  useRedis(redis);
  owner = await addPerson('owner');
  climber = await addPerson('climber');
  gym = await addGymOnMap(owner);
  await save(gym.uuid, owner);
});
afterEach(tearDown);

function at(time: number) {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(time);
}

describe('a phone that hears a board of the gym', () => {
  it('reads the password, with whatever else it hears', async () => {
    const board = await addBoard(owner, gym.id);
    expect(await reveal(gym.uuid, climber, heard(board))).toEqual({ gymUuid: gym.uuid, ...ANSWER });
    const among = { heardBoards: [{ boardType: 'tension', observedSerialNumber: 'X1' }, ...heard(board).heardBoards] };
    expect(await reveal(gym.uuid, climber, among)).toMatchObject(ANSWER);
  });

  it('reads nothing with the serial of a board that is not at this gym now', async () => {
    const here = await addBoard(owner, gym.id);
    const otherGym = await addGymOnMap(owner);
    const elsewhere = await addBoard(owner, otherGym.id);
    const nowhere = await addBoard(owner, null);
    const unlinked = await addBoard(owner, gym.id);
    await db.update(schema.userBoards).set({ gymId: null }).where(eq(schema.userBoards.id, unlinked.id));
    const deleted = await addBoard(owner, gym.id);
    await db.update(schema.userBoards).set({ deletedAt: new Date() }).where(eq(schema.userBoards.id, deleted.id));
    for (const board of [elsewhere, nowhere, unlinked, deleted, { ...here, boardType: 'tension' }]) {
      expect(await reveal(gym.uuid, climber, heard(board))).toBeNull();
    }
    expect(await reveal(gym.uuid, climber, heard(here))).toMatchObject(ANSWER);
  });

  it('is not helped by a maker that reused the serial at another gym', async () => {
    const otherGym = await addGymOnMap(owner);
    const elsewhere = await addBoard(owner, otherGym.id);
    await save(otherGym.uuid, owner, { password: 'another password' });
    expect(await reveal(gym.uuid, climber, heard(elsewhere))).toBeNull();
    const twin = await addBoard(await addPerson('other-owner'), gym.id, { serial: elsewhere.serialNumber! });
    expect(await reveal(gym.uuid, climber, heard(twin))).toMatchObject(ANSWER);
    expect(await reveal(otherGym.uuid, climber, heard(twin))).toMatchObject({ password: 'another password' });
  });
});

describe('a phone that says where it is', () => {
  it('reads the password within 150 m of the gym and no further', async () => {
    expect(await reveal(gym.uuid, climber, { position: PIN })).toMatchObject(ANSWER);
    expect(await reveal(gym.uuid, climber, metresAway(149))).toMatchObject(ANSWER);
    expect(await reveal(gym.uuid, climber, metresAway(152))).toBeNull();
    expect(await reveal(gym.uuid, climber, { position: { latitude: 0, longitude: 0 } })).toBeNull();
  });

  it('reads nothing at a gym that is on no map', async () => {
    await db.update(schema.gyms).set({ latitude: null, longitude: null }).where(eq(schema.gyms.id, gym.id));
    expect(await reveal(gym.uuid, climber, { position: PIN })).toBeNull();
  });
});

describe('who gets the same empty answer at the gym', () => {
  it('whoever says nothing about where they are, our own admins included', async () => {
    const admin = await addAdmin();
    for (const viewer of [climber, admin]) {
      expect(await reveal(gym.uuid, viewer)).toBeNull();
      expect(await reveal(gym.uuid, viewer, { heardBoards: [] })).toBeNull();
      expect(await reveal(gym.uuid, viewer, { position: PIN })).toMatchObject(ANSWER);
    }
  });

  it('everybody when there is no password to give', async () => {
    await save(gym.uuid, owner, { passwordAccess: 'ASK_STAFF', password: null });
    expect(await reveal(gym.uuid, climber, { position: PIN })).toBeNull();
    expect(await reveal(gym.uuid, owner)).toBeNull();
    await remove(gym.uuid, owner);
    expect(await reveal(gym.uuid, climber, { position: PIN })).toBeNull();
    expect(await reveal(crypto.randomUUID(), climber, { position: PIN })).toBeNull();
  });

  it('everybody while the flag is off', async () => {
    turn('off');
    expect(await reveal(gym.uuid, climber, { position: PIN })).toBeNull();
    expect(await reveal(gym.uuid, owner)).toBeNull();
  });

  it('somebody in a block with whoever saved it, but not the rest of the staff', async () => {
    const editor = await addStaff(gym.id, await addPerson('editor'));
    await db.insert(schema.userBlocks).values([
      { blockerId: climber, blockedId: owner },
      { blockerId: owner, blockedId: editor },
    ]);
    expect(await reveal(gym.uuid, climber, { position: PIN })).toBeNull();
    expect(await reveal(gym.uuid, editor)).toMatchObject(ANSWER);
  });

  it('whoever may not see the gym, or is at one its staff no longer run', async () => {
    const hidden = await addGymOnMap(owner, { isPublic: false });
    await save(hidden.uuid, owner);
    expect(await reveal(hidden.uuid, climber, { position: PIN })).toBeNull();
    await db.delete(schema.gymClaims).where(eq(schema.gymClaims.gymId, gym.id));
    expect(await reveal(gym.uuid, climber, { position: PIN })).toBeNull();
    expect(await reveal(gym.uuid, owner)).toBeNull();
  });

  it('everybody after the key changed, and only our own log says so', async () => {
    vi.stubEnv('GYM_WIFI_SECRET', 'another-test-only-secret');
    const error = vi.spyOn(logger, 'error');
    expect(await reveal(gym.uuid, climber, { position: PIN })).toBeNull();
    expect(error).toHaveBeenCalledWith(expect.stringContaining('could not be decrypted'), { gymUuid: gym.uuid });
    expect(inspect(error.mock.calls)).not.toContain(SSID);
  });

  it('nobody signed out: they are asked to sign in', async () => {
    await expect(reveal(gym.uuid, null, { position: PIN })).rejects.toThrow();
  });
});

describe('the allowance', () => {
  // The per-minute limit would answer first.
  const ask = (gymUuid: string, viewer = climber) => {
    resetAllRateLimits();
    return reveal(gymUuid, viewer, { position: PIN });
  };
  async function addGyms(count: number) {
    const added = [];
    for (let index = 0; index < count; index += 1) {
      const next = await addGymOnMap(owner);
      resetAllRateLimits();
      await save(next.uuid, owner);
      added.push(next.uuid);
    }
    return added;
  }

  it('counts wrong guesses, and the gym a climber is at stays open', async () => {
    const gymUuids = await addGyms(WIFI_GYMS_PER_HOUR);
    for (const gymUuid of gymUuids.slice(1)) {
      expect(await reveal(gymUuid, climber, metresAway(900))).toBeNull();
    }
    expect(await ask(gym.uuid)).toMatchObject(ANSWER);
    expect(await ask(gymUuids[0])).toBeNull();
    expect(await ask(gym.uuid)).toMatchObject(ANSWER);
    // Somebody else has their own, and staff need none.
    expect(await ask(gymUuids[0], await addPerson('second'))).toMatchObject(ANSWER);
    expect(await ask(gymUuids[0], owner)).toMatchObject(ANSWER);
  });

  it('costs nothing when the phone says nothing about where it is', async () => {
    const gymUuids = await addGyms(WIFI_GYMS_PER_HOUR);
    for (const gymUuid of gymUuids) {
      expect(await reveal(gymUuid, climber)).toBeNull();
    }
    expect(await ask(gym.uuid)).toMatchObject(ANSWER);
  });

  it(`is ${WIFI_GYMS_PER_HOUR} gyms an hour, ${WIFI_GYMS_PER_DAY} a day and ${WIFI_GYMS_PER_30_DAYS} in 30 days`, async () => {
    const gymUuids = Array.from({ length: WIFI_GYMS_PER_30_DAYS + 1 }, () => crypto.randomUUID());
    const claimed = async (from: number, to: number) => {
      let count = 0;
      for (const gymUuid of gymUuids.slice(from, to)) {
        count += (await claimGuestWifiReveal(climber, gymUuid)) ? 1 : 0;
      }
      return count;
    };
    const start = Date.UTC(2031, 4, 1, 8, 10);
    at(start);
    expect(await claimed(0, WIFI_GYMS_PER_DAY)).toBe(WIFI_GYMS_PER_HOUR);
    at(start + HOUR);
    expect(await claimed(WIFI_GYMS_PER_HOUR, WIFI_GYMS_PER_DAY + 1)).toBe(WIFI_GYMS_PER_DAY - WIFI_GYMS_PER_HOUR);
    for (let day = 1; day * WIFI_GYMS_PER_DAY < WIFI_GYMS_PER_30_DAYS; day += 1) {
      const first = day * WIFI_GYMS_PER_DAY;
      at(start + day * DAY);
      await claimed(first, first + WIFI_GYMS_PER_HOUR);
      at(start + day * DAY + HOUR);
      await claimed(first + WIFI_GYMS_PER_HOUR, first + WIFI_GYMS_PER_DAY);
    }
    at(start + 10 * DAY);
    expect(await claimed(WIFI_GYMS_PER_30_DAYS, WIFI_GYMS_PER_30_DAYS + 1)).toBe(0);
    expect(await claimed(WIFI_GYMS_PER_30_DAYS - 1, WIFI_GYMS_PER_30_DAYS)).toBe(1);
    // The first gym was last asked about over 30 days ago.
    at(start + 30 * DAY + 2 * HOUR);
    expect(await claimed(WIFI_GYMS_PER_30_DAYS, WIFI_GYMS_PER_30_DAYS + 1)).toBe(1);
  });

  it(`is ${WIFI_TRIES_PER_HOUR} tries an hour at one gym`, async () => {
    at(Date.UTC(2031, 4, 1, 8, 10));
    for (let tries = 0; tries < WIFI_TRIES_PER_HOUR; tries += 1) {
      expect(await claimGuestWifiReveal(climber, gym.uuid)).toBe(true);
    }
    expect(await ask(gym.uuid)).toBeNull();
    at(Date.UTC(2031, 4, 1, 9, 10));
    expect(await ask(gym.uuid)).toMatchObject(ANSWER);
  });

  it('gives no password while Redis is away, except to staff', async () => {
    vi.spyOn(redisClientManager, 'isRedisConnected').mockReturnValue(false);
    expect(await ask(gym.uuid)).toBeNull();
    expect(await ask(gym.uuid, owner)).toMatchObject(ANSWER);

    vi.spyOn(redisClientManager, 'isRedisConnected').mockReturnValue(true);
    const realEval = redis.eval.bind(redis) as (...args: unknown[]) => Promise<unknown>;
    // Only the allowance's script fails: the rate limiter shares the client.
    const evalSpy = vi
      .spyOn(redis, 'eval')
      .mockImplementation(((...args: unknown[]) =>
        String(args[0]).includes('hourRoom')
          ? Promise.reject(new Error('READONLY'))
          : realEval(...args)) as unknown as typeof redis.eval);
    expect(await ask(gym.uuid)).toBeNull();
    evalSpy.mockRestore();
    expect(await ask(gym.uuid)).toMatchObject(ANSWER);
  });

  it('logs nothing about who read what', async () => {
    const calls = (['info', 'warn', 'error', 'debug'] as const).map((level) => vi.spyOn(logger, level));
    await ask(gym.uuid);
    const logged = inspect(calls.flatMap((spy) => spy.mock.calls));
    for (const secret of [PASSWORD, SSID, climber, gym.uuid]) {
      expect(logged).not.toContain(secret);
    }
  });
});
