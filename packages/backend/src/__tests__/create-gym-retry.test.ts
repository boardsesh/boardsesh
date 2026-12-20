import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { eq, inArray } from 'drizzle-orm';
import { gyms, users } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { socialGymMutations } from '../graphql/resolvers/social/gyms';
import { MAX_AUTO_MINTED_GYMS_PER_OWNER } from '../graphql/resolvers/social/gym-matching';
import { resetAllRateLimits } from '../utils/rate-limiter';

const owner = randomUUID();
const other = randomUUID();
const save = {
  name: 'Boulder Space',
  latitude: -81.423011,
  longitude: 17.741998,
  address: 'Main Street',
  clientMutationId: randomUUID(),
};

function createGym(input: Record<string, unknown>, userId = owner) {
  const context = { connectionId: randomUUID(), isAuthenticated: true, userId } as ConnectionContext;
  return socialGymMutations.createGym(null, { input }, context);
}

function confirmSeparate(uuid: string) {
  return { mode: 'CONFIRMED_SEPARATE', acknowledgedGymUuids: [uuid] };
}

const records = () => db.select({ uuid: gyms.uuid }).from(gyms).where(eq(gyms.ownerId, owner));
const refused = { extensions: { code: 'GYM_SIMILAR_EXISTS' } };
const conflict = { extensions: { code: 'GYM_CREATE_CONFLICT' } };

beforeEach(async () => {
  resetAllRateLimits();
  await db.insert(users).values([owner, other].map((id) => ({ id, email: id + '@test.com', name: 'Gym owner' })));
});

afterEach(async () => {
  await db.delete(gyms).where(inArray(gyms.ownerId, [owner, other]));
  await db.delete(users).where(inArray(users.id, [owner, other]));
});

describe('createGym retries', () => {
  it('returns the committed gym after a lost reply, even when the retry acknowledges that gym', async () => {
    const gym = await createGym(save);
    await expect(createGym(save)).resolves.toMatchObject({ uuid: gym.uuid });
    await expect(createGym({ ...save, duplicateCheck: confirmSeparate(gym.uuid) })).resolves.toMatchObject({
      uuid: gym.uuid,
    });
    expect(await records()).toEqual([{ uuid: gym.uuid }]);
  });

  it('serializes simultaneous attempts with the same key', async () => {
    const [first, second] = await Promise.all([createGym(save), createGym(save)]);
    expect(second.uuid).toBe(first.uuid);
    expect(await records()).toHaveLength(1);
  });

  it('recognizes a successful retry at the owner cap', async () => {
    const gym = await createGym(save);
    await db.insert(gyms).values(
      Array.from({ length: MAX_AUTO_MINTED_GYMS_PER_OWNER - 1 }, () => ({
        uuid: randomUUID(),
        name: 'Other gym',
        ownerId: owner,
      })),
    );
    await expect(createGym(save)).resolves.toMatchObject({ uuid: gym.uuid });
    await expect(createGym({ ...save, clientMutationId: randomUUID() })).rejects.toMatchObject({
      extensions: { code: 'GYM_LIMIT_REACHED' },
    });
  });

  it('keeps unkeyed creates and fresh attempts subject to duplicate checks, including by the owner', async () => {
    const gym = await createGym(save);
    const separate = { ...save, clientMutationId: randomUUID() };
    await expect(createGym({ ...save, clientMutationId: undefined })).rejects.toMatchObject(refused);
    await expect(createGym(separate)).rejects.toMatchObject(refused);
    const second = await createGym({ ...separate, duplicateCheck: confirmSeparate(gym.uuid) });
    expect(second.uuid).not.toBe(gym.uuid);
    expect(await records()).toHaveLength(2);
  });

  it('scopes a key to the authenticated owner', async () => {
    const gym = await createGym(save);
    await expect(createGym(save, other)).rejects.toMatchObject(refused);
    const second = await createGym({ ...save, duplicateCheck: confirmSeparate(gym.uuid) }, other);
    expect(second.uuid).not.toBe(gym.uuid);
  });

  it.each([{ name: 'Annex' }, { address: 'Second Street' }, { latitude: 1 }, { isPublic: false }])(
    'refuses to reuse a key after changing %o',
    async (edit) => {
      const gym = await createGym(save);
      await expect(createGym({ ...save, ...edit, duplicateCheck: confirmSeparate(gym.uuid) })).rejects.toMatchObject(
        conflict,
      );
      expect(await records()).toEqual([{ uuid: gym.uuid }]);
    },
  );

  it.each([{ deletedAt: new Date() }, { ownerId: other }])(
    'does not return a removed or transferred gym (%o)',
    async (change) => {
      const gym = await createGym(save);
      await db.update(gyms).set(change).where(eq(gyms.uuid, gym.uuid));
      await expect(createGym(save)).rejects.toMatchObject(conflict);
    },
  );

  it('never replays a board move', async () => {
    await expect(createGym({ ...save, boardUuid: randomUUID() })).rejects.toThrow('boardUuid');
    expect(await records()).toHaveLength(0);
  });
});
