import { inspect } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { decryptWithSecret } from '@boardsesh/crypto';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { logger } from '../utils/logger';
import { resetAllRateLimits } from '../utils/rate-limiter';
import { lineOf } from './helpers/failed-insert';
import {
  addGymOnMap,
  addStaff,
  canShare,
  PASSWORD,
  read,
  remove,
  save,
  setUp,
  SSID,
  stored,
  tearDown,
  TEST_SECRET,
  turn,
} from './helpers/gym-guest-wifi-world';
import { addAdmin, addPerson, code } from './helpers/gym-notice-world';
import { schema as executableSchema } from '../graphql/index';

let owner: string;
let editor: string;
let climber: string;
let gym: Awaited<ReturnType<typeof addGymOnMap>>;

beforeEach(async () => {
  resetAllRateLimits();
  setUp();
  owner = await addPerson('owner');
  climber = await addPerson('climber');
  gym = await addGymOnMap(owner);
  editor = await addStaff(gym.id, await addPerson('editor'));
});

afterEach(tearDown);

describe("saving a gym's guest Wi-Fi", () => {
  it('is for its owner, admins and editors, and never says the password back', async () => {
    const gymAdmin = await addStaff(gym.id, await addPerson('gym-admin'), 'admin');
    for (const staff of [owner, gymAdmin, editor]) {
      expect(await canShare(gym.uuid, staff)).toBe(true);
      const saved = await save(gym.uuid, staff);
      expect(saved).toEqual({
        gymUuid: gym.uuid,
        ssid: SSID,
        passwordAccess: 'SHARED',
        updatedAt: expect.any(String),
        viewerCanRemove: true,
      });
      expect(await read(gym.uuid, climber)).toEqual({ ...saved, viewerCanRemove: false });
      expect(await stored(gym.id)).toMatchObject({ savedBy: staff });
    }
  });

  it('is for nobody else, our own admins included', async () => {
    const member = await addStaff(gym.id, await addPerson('member'), 'member');
    const others = [climber, member, await addAdmin(), await addAdmin('community_leader')];
    for (const other of others) {
      await expect(save(gym.uuid, other)).rejects.toEqual(code('FORBIDDEN'));
      expect(await canShare(gym.uuid, other)).toBe(false);
    }
    await expect(save(gym.uuid, null)).rejects.toThrow();
    expect(await canShare(gym.uuid, null)).toBe(false);
    expect(await stored(gym.id)).toBeNull();
  });

  it('needs a gym that its own staff run', async () => {
    const listed = await addGymOnMap(climber, { isClaimed: false });
    await expect(save(listed.uuid, climber)).rejects.toEqual(code('GYM_HAS_NO_STAFF'));
    expect(await canShare(listed.uuid, climber)).toBe(false);
  });

  it('stores the password encrypted under its own key, and says it nowhere', async () => {
    const info = vi.spyOn(logger, 'info');
    await save(gym.uuid, owner);
    const row = await stored(gym.id);
    expect(JSON.stringify(row)).not.toContain(PASSWORD);
    expect(decryptWithSecret(TEST_SECRET, row!.passwordEncrypted!)).toBe(PASSWORD);
    expect(info).toHaveBeenCalledWith('[GymGuestWifi] Network saved', { gymUuid: gym.uuid });
    expect(inspect(info.mock.calls)).not.toContain(SSID);
  });

  it.each(['OPEN', 'ASK_STAFF'] as const)('erases the stored password when it changes to %s', async (access) => {
    await save(gym.uuid, owner);
    expect(await save(gym.uuid, owner, { passwordAccess: access, password: undefined })).toMatchObject({
      passwordAccess: access,
    });
    expect(await stored(gym.id)).toMatchObject({ passwordAccess: access.toLowerCase(), passwordEncrypted: null });
  });

  it.each([
    ['missing', ''],
    ['the shared key', 'shared-secret-of-this-test'],
    ['the public development value', 'dev-gym-wifi-key-change-me'],
  ])('refuses a password while the key is %s, and keeps the network before it', async (_what, secret) => {
    vi.stubEnv('AURORA_CREDENTIALS_SECRET', 'shared-secret-of-this-test');
    await save(gym.uuid, owner, { passwordAccess: 'OPEN', password: null });
    vi.stubEnv('GYM_WIFI_SECRET', secret);
    const error = vi.spyOn(logger, 'error');
    await expect(save(gym.uuid, owner)).rejects.toEqual(code('SERVICE_UNAVAILABLE'));
    expect(error).toHaveBeenCalledOnce();
    expect(inspect(error.mock.calls)).not.toContain(PASSWORD);
    expect(await stored(gym.id)).toMatchObject({ passwordAccess: 'open' });
    // Without a password there is nothing to encrypt.
    await expect(save(gym.uuid, owner, { passwordAccess: 'ASK_STAFF', password: null })).resolves.toBeTruthy();
  });

  it('says none of what was sent when the database refuses it', async () => {
    await db.execute(sql`ALTER TABLE gym_guest_wifi ADD CONSTRAINT gw_test_refuse CHECK (ssid <> 'Refused') NOT VALID`);
    try {
      const failure = await save(gym.uuid, owner, { ssid: 'Refused' }).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      const everything = inspect(failure, { depth: 9 }) + lineOf('production', (log) => log.error('Failed', failure));
      expect(everything).toContain('gw_test_refuse');
      // The constraint's name has no value in it. The row's values would be in the error's detail.
      expect(everything).not.toContain('Refused');
      expect(everything).not.toContain(PASSWORD);
    } finally {
      await db.execute(sql`ALTER TABLE gym_guest_wifi DROP CONSTRAINT gw_test_refuse`);
    }
    expect(await stored(gym.id)).toBeNull();
  });
});

describe('what a network can be called and its password be', () => {
  it.each([
    ['32 bytes', 'a'.repeat(32)],
    ['32 bytes of emoji', '🧗'.repeat(8)],
    ['spaces at both ends', ' Bloc '],
    ['accents', 'Salle des Énergies'],
  ])('takes a name with %s, as it is', async (_what, ssid) => {
    expect(await save(gym.uuid, owner, { ssid })).toMatchObject({ ssid });
    expect(await read(gym.uuid, climber)).toMatchObject({ ssid });
  });

  it.each([
    ['nothing in it', ''],
    ['33 bytes', 'a'.repeat(33)],
    ['33 bytes in 17 characters', `${'é'.repeat(16)}a`],
    ['only spaces', '   '],
    ['only an invisible character', '\u200B'],
    ['a NUL', 'Bloc\u0000'],
    ['a line break', 'Bloc\nGuest'],
    ['half an emoji', 'Bloc \uD83E'],
  ])('refuses a name with %s, and never repeats it', async (_what, ssid) => {
    const failure = await save(gym.uuid, owner, { ssid }).catch((error: unknown) => error);
    expect(failure).toEqual(code('GYM_WIFI_NAME'));
    if (ssid.trim()) {
      expect((failure as Error).message).not.toContain(ssid);
    }
    expect(await stored(gym.id)).toBeNull();
  });

  it.each([
    ['8 characters', 'abcd1234'],
    ['63 characters', 'z'.repeat(63)],
    ['spaces at both ends', ' abcd1234 '],
  ])('takes a password with %s, as it is', async (_what, password) => {
    await save(gym.uuid, owner, { password });
    expect(decryptWithSecret(TEST_SECRET, (await stored(gym.id))!.passwordEncrypted!)).toBe(password);
  });

  it.each([
    ['none', undefined],
    ['an empty one', ''],
    ['7 characters', 'hunter7'],
    ['64 characters', 'z'.repeat(64)],
    ['an accent', 'escaladé1'],
    ['a line break', 'hunter22\n'],
  ])('refuses to share %s, and never repeats it', async (_what, password) => {
    const failure = await save(gym.uuid, owner, { password }).catch((error: unknown) => error);
    expect(failure).toEqual(code('GYM_WIFI_PASSWORD'));
    if (password) {
      expect(inspect(failure, { depth: 9 })).not.toContain(password.trim());
    }
  });

  it.each(['OPEN', 'ASK_STAFF'] as const)('refuses a password with %s instead of dropping it', async (access) => {
    await expect(save(gym.uuid, owner, { passwordAccess: access })).rejects.toEqual(code('GYM_WIFI_PASSWORD'));
    expect(await stored(gym.id)).toBeNull();
  });

  it('tells a stranger that the gym is not theirs before anything else', async () => {
    await expect(save(gym.uuid, climber, { ssid: '', password: 'x' })).rejects.toEqual(code('FORBIDDEN'));
  });
});

describe("who reads the name of a gym's guest Wi-Fi", () => {
  it('nobody signed out', async () => {
    await save(gym.uuid, owner);
    expect(await read(gym.uuid, null)).toBeNull();
  });

  it('nobody outside a gym that is not public', async () => {
    const hidden = await addGymOnMap(owner, { isPublic: false });
    const saved = await save(hidden.uuid, owner);
    expect(await read(hidden.uuid, owner)).toEqual(saved);
    expect(await read(hidden.uuid, climber)).toBeNull();
  });

  it('whoever has the page of a gym that is not on the map', async () => {
    await db.update(schema.gyms).set({ isListed: false }).where(eq(schema.gyms.id, gym.id));
    await save(gym.uuid, owner);
    expect(await read(gym.uuid, climber)).toMatchObject({ ssid: SSID });
  });

  it('nobody in a block with whoever saved it, except the rest of the staff', async () => {
    await save(gym.uuid, owner);
    const blocker = await addPerson('blocker');
    await db.insert(schema.userBlocks).values([
      { blockerId: owner, blockedId: climber },
      { blockerId: blocker, blockedId: owner },
      { blockerId: editor, blockedId: owner },
    ]);
    expect(await read(gym.uuid, climber)).toBeNull();
    expect(await read(gym.uuid, blocker)).toBeNull();
    expect(await read(gym.uuid, editor)).toMatchObject({ ssid: SSID, viewerCanRemove: true });
    expect(await read(gym.uuid, await addPerson('third'))).toMatchObject({ ssid: SSID, viewerCanRemove: false });
  });

  it('nobody while the flag is off, and it can still be removed', async () => {
    const saved = await save(gym.uuid, owner);
    turn('off');
    expect(await read(gym.uuid, owner)).toBeNull();
    expect(await canShare(gym.uuid, owner)).toBe(false);
    await expect(save(gym.uuid, owner)).rejects.toEqual(code('FEATURE_DISABLED'));
    turn('on');
    expect(await read(gym.uuid, owner)).toEqual(saved);
    turn('off');
    expect(await remove(gym.uuid, owner)).toBe(true);
    expect(await stored(gym.id)).toBeNull();
  });
});

describe("removing a gym's guest Wi-Fi", () => {
  it('is for staff and our team, and leaves nothing behind', async () => {
    for (const remover of [owner, editor, await addAdmin(), await addAdmin('community_leader')]) {
      await save(gym.uuid, owner);
      expect(await read(gym.uuid, remover)).toMatchObject({ viewerCanRemove: true });
      expect(await remove(gym.uuid, remover)).toBe(true);
      expect(await stored(gym.id)).toBeNull();
      expect(await remove(gym.uuid, remover)).toBe(false);
    }
  });

  it('is for nobody else', async () => {
    await save(gym.uuid, owner);
    await expect(remove(gym.uuid, climber)).rejects.toEqual(code('FORBIDDEN'));
    await expect(remove(gym.uuid, null)).rejects.toThrow();
    expect(await stored(gym.id)).not.toBeNull();
  });
});

describe('the schema', () => {
  it('has a password on one type only, and on no gym', () => {
    const types = Object.values(executableSchema.getTypeMap());
    const fieldsOf = (name: string) => {
      const type = executableSchema.getType(name);
      return type && 'getFields' in type ? Object.keys(type.getFields()) : [];
    };
    expect(fieldsOf('GymGuestWifiPassword')).toEqual(['gymUuid', 'ssid', 'password']);
    const withNetworkName = types.map(({ name }) => name).filter((name) => fieldsOf(name).includes('ssid'));
    expect(withNetworkName.sort()).toEqual(['GymGuestWifi', 'GymGuestWifiPassword', 'SaveGymGuestWifiInput']);
    expect(fieldsOf('Gym').filter((field) => /wifi/i.test(field))).toEqual(['viewerCanShareGuestWifi']);
    expect(fieldsOf('UpdateGymInput').filter((field) => /wifi/i.test(field))).toEqual([]);
    expect(Object.keys(schema.gyms).filter((column) => /wifi|ssid/i.test(column))).toEqual([]);
  });
});
