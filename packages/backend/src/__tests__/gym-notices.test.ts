import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import * as schema from '@boardsesh/db/schema';
import { db } from '../db/client';
import { SYSTEM_BOARD_OWNER_ID } from '../graphql/resolvers/board-presence/shared';
import { gymNoticeFieldResolvers } from '../graphql/resolvers/social/gym-notices';
import { resetGymNoticesFlagForTests } from '../services/gym-notices-flag';
import { logger } from '../utils/logger';
import { resetAllRateLimits } from '../utils/rate-limiter';
import { lineOf } from './helpers/failed-insert';
import {
  addAdmin,
  addGym,
  addPerson,
  addSystemOwner,
  as,
  canPost,
  code,
  DAY,
  makeOlder,
  NEW_SET,
  post,
  queue,
  read,
  remove,
  report,
  resolve,
  rows,
  turn,
} from './helpers/gym-notice-world';

const { gymMembers, gymNoticeReports, gyms, users } = schema;

let owner: string;
let editor: string;
let climber: string;
let gym: typeof gyms.$inferSelect;

beforeEach(async () => {
  resetAllRateLimits();
  turn('on');
  await db.delete(gymNoticeReports);
  owner = await addPerson('owner');
  editor = await addPerson('editor');
  climber = await addPerson('climber');
  gym = await addGym(owner);
  await db.insert(gymMembers).values({ gymId: gym.id, userId: editor, role: 'editor' });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  resetGymNoticesFlagForTests();
});

describe('posting a gym notice', () => {
  it('shows it to every climber for 14 days, as the gym and without who wrote it', async () => {
    const logged = vi.spyOn(logger, 'info');
    const posted = await post(gym.uuid, editor, `  ${NEW_SET}\n`);
    expect(posted).toMatchObject({ gymUuid: gym.uuid, body: NEW_SET, postedByStaff: true });
    expect(Date.parse(posted.expiresAt) - Date.parse(posted.createdAt)).toBe(14 * DAY);
    expect(JSON.stringify(posted)).not.toContain(editor);
    for (const viewer of [climber, owner, null]) {
      expect(await read(gym.uuid, viewer)).toEqual({ ...posted, viewerCanRemove: viewer === owner });
    }
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Fresh set');

    await makeOlder(posted.uuid, 13);
    expect(await read(gym.uuid, climber)).toMatchObject({ uuid: posted.uuid });
    await makeOlder(posted.uuid, 14);
    expect(await read(gym.uuid, climber)).toBeNull();
    // The one that ran out doesn't hold the place, and there is nothing to take down.
    expect(await remove(gym.uuid, owner)).toBe(false);
    await expect(post(gym.uuid, owner)).resolves.toMatchObject({ body: NEW_SET });
  });

  it('replaces the one before, also when two are posted at once', async () => {
    const first = await post(gym.uuid, owner, 'First');
    const second = await post(gym.uuid, editor, 'Second');
    expect(await read(gym.uuid, climber)).toEqual({ ...second, viewerCanRemove: false });
    expect(await rows(gym.id)).toMatchObject([
      { id: first.uuid, removedBy: editor, removalReason: 'staff', removedAt: new Date(second.createdAt) },
      { id: second.uuid, removedAt: null, removedBy: null, removalReason: null },
    ]);

    const other = await addGym(owner);
    await Promise.all([post(other.uuid, owner, 'One'), post(other.uuid, owner, 'Two')]);
    expect((await rows(other.id)).filter(({ removedAt }) => removedAt === null)).toHaveLength(1);
  });

  it('stops a gym after 3 in a day, whoever posts and whatever was taken down', async () => {
    const first = await post(gym.uuid, owner);
    await remove(gym.uuid, owner);
    await post(gym.uuid, editor);
    const third = await post(gym.uuid, owner, 'Third');
    await expect(post(gym.uuid, editor)).rejects.toEqual(code('GYM_NOTICE_LIMIT'));
    expect(await read(gym.uuid, climber)).toEqual({ ...third, viewerCanRemove: false });
    await expect(post((await addGym(owner)).uuid, owner)).resolves.toBeDefined();
    await makeOlder(first.uuid, 1);
    await expect(post(gym.uuid, editor)).resolves.toBeDefined();
  });

  it('refuses links, refused words, nothing at all and more than 280 characters', async () => {
    const before = await post(gym.uuid, owner);
    await expect(post(gym.uuid, owner, 'Book at gym.example.com')).rejects.toEqual(code('GYM_NOTICE_LINK'));
    await expect(post(gym.uuid, owner, 'kill yourself')).rejects.toEqual(code('COMMENT_WORDS_REFUSED'));
    for (const body of ['', ' \n ', '\u200B\u202E', '\0', 'a'.repeat(281)]) {
      await expect(post(gym.uuid, owner, body)).rejects.toThrow();
    }
    expect(await read(gym.uuid, climber)).toEqual({ ...before, viewerCanRemove: false });
    await expect(post(gym.uuid, owner, 'é'.repeat(280))).resolves.toBeDefined();
  });

  it('is for staff only, at a gym that somebody owns', async () => {
    await expect(post(gym.uuid, climber)).rejects.toEqual(code('FORBIDDEN'));
    await expect(post(gym.uuid, null)).rejects.toEqual(code('UNAUTHENTICATED'));
    await expect(post(randomUUID(), owner)).rejects.toEqual(code('NOT_FOUND'));
    await post(gym.uuid, owner);
    await expect(remove(gym.uuid, climber)).rejects.toEqual(code('FORBIDDEN'));
    expect(await Promise.all([owner, editor, climber, null].map((viewer) => canPost(gym.uuid, viewer)))).toEqual([
      true,
      true,
      false,
      false,
    ]);

    await addSystemOwner();
    const unclaimed = await addGym(SYSTEM_BOARD_OWNER_ID, { isClaimed: false });
    const admin = await addAdmin();
    await expect(post(unclaimed.uuid, admin)).rejects.toEqual(code('GYM_HAS_NO_STAFF'));
    expect(await canPost(unclaimed.uuid, admin)).toBe(false);
    // A gym that went back to being unclaimed doesn't keep speaking.
    await db.update(gyms).set({ ownerId: SYSTEM_BOARD_OWNER_ID }).where(eq(gyms.id, gym.id));
    expect(await read(gym.uuid, climber)).toBeNull();
  });

  it('takes the composer from what the gym already knows about the viewer', async () => {
    const answer = (listingState: 'RUN_BY_GYM' | 'CLIMBER_LISTED', myRole: string | null) =>
      // Not a gym in the database: nothing is read.
      gymNoticeFieldResolvers.viewerCanPostGymNotice({ uuid: randomUUID(), listingState, myRole }, null, as(climber));
    expect(await answer('RUN_BY_GYM', 'admin')).toBe(true);
    expect(await answer('RUN_BY_GYM', 'editor')).toBe(true);
    expect(await answer('RUN_BY_GYM', 'member')).toBe(false);
    expect(await answer('RUN_BY_GYM', null)).toBe(false);
    expect(await answer('CLIMBER_LISTED', 'admin')).toBe(false);
  });

  it('is refused to our own team, who can take one down', async () => {
    await db.insert(schema.userBoards).values({
      uuid: randomUUID(),
      slug: randomUUID(),
      name: 'Notice wall',
      ownerId: owner,
      gymId: gym.id,
      boardType: 'kilter',
      layoutId: 1,
      sizeId: 10,
      setIds: '1,20',
    });
    const posted = await post(gym.uuid, owner);
    for (const teammate of [
      await addAdmin(),
      await addAdmin('community_leader'),
      await addAdmin('community_leader', 'kilter'),
    ]) {
      await expect(post(gym.uuid, teammate)).rejects.toEqual(code('FORBIDDEN'));
      expect(await canPost(gym.uuid, teammate)).toBe(false);
      expect(await read(gym.uuid, teammate)).toEqual(posted);
    }
    expect(await remove(gym.uuid, await addAdmin('community_leader', 'kilter'))).toBe(true);
    // Unless they are staff there as well.
    const both = await addAdmin();
    await db.insert(gymMembers).values({ gymId: gym.id, userId: both, role: 'editor' });
    await expect(post(gym.uuid, both)).resolves.toMatchObject({ postedByStaff: true });
  });

  it('stays from the gym after whoever wrote it left', async () => {
    const posted = await post(gym.uuid, editor);
    await db.delete(gymMembers).where(eq(gymMembers.userId, editor));
    expect(await read(gym.uuid, climber)).toEqual({ ...posted, viewerCanRemove: false });
    await expect(post(gym.uuid, editor)).rejects.toEqual(code('FORBIDDEN'));
  });

  it('lets one of two through when one of the 3 is left', async () => {
    await post(gym.uuid, owner, 'First');
    await post(gym.uuid, owner, 'Second');
    const both = await Promise.allSettled([post(gym.uuid, owner, 'Third'), post(gym.uuid, editor, 'Fourth')]);
    expect(both.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(both.find(({ status }) => status === 'rejected')).toMatchObject({ reason: code('GYM_NOTICE_LIMIT') });
    expect(await rows(gym.id)).toHaveLength(3);
  });

  it('never repeats the words when the write fails', async () => {
    await db.execute(
      sql`ALTER TABLE gym_notices ADD CONSTRAINT gn_test_refuse CHECK (body <> 'Secret words') NOT VALID`,
    );
    try {
      const failure = await post(gym.uuid, owner, 'Secret words').catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(Error);
      expect(inspect(failure, { depth: 9 })).toContain('gn_test_refuse');
      expect(inspect(failure, { depth: 9 })).not.toContain('Secret words');
      expect(lineOf('production', (log) => log.error('Failed', failure))).not.toContain('Secret words');
    } finally {
      await db.execute(sql`ALTER TABLE gym_notices DROP CONSTRAINT gn_test_refuse`);
    }
    expect(await rows(gym.id)).toEqual([]);
  });
});

describe('who reads a gym notice', () => {
  it('nobody outside a gym that is not public', async () => {
    const hidden = await addGym(owner, { isPublic: false });
    const posted = await post(hidden.uuid, owner);
    expect(await read(hidden.uuid, owner)).toEqual(posted);
    expect(await read(hidden.uuid, climber)).toBeNull();
    expect(await read(hidden.uuid, null)).toBeNull();
    await expect(report(posted.uuid, climber)).rejects.toEqual(code('NOT_FOUND'));
  });

  it('nobody in a block with whoever wrote it, except the rest of the staff', async () => {
    const posted = await post(gym.uuid, owner);
    const blocker = await addPerson('blocker');
    await db.insert(schema.userBlocks).values([
      { blockerId: owner, blockedId: climber },
      { blockerId: blocker, blockedId: owner },
      { blockerId: editor, blockedId: owner },
    ]);
    for (const viewer of [climber, blocker]) {
      expect(await read(gym.uuid, viewer)).toBeNull();
      await expect(report(posted.uuid, viewer)).rejects.toEqual(code('NOT_FOUND'));
    }
    expect(await read(gym.uuid, editor)).toEqual(posted);
    expect(await read(gym.uuid, await addPerson('third'))).toEqual({ ...posted, viewerCanRemove: false });
    await db.delete(users).where(eq(users.id, editor));
  });

  it('nobody while the flag is off, and it is back after', async () => {
    const posted = await post(gym.uuid, owner);
    turn('off');
    expect(await read(gym.uuid, owner)).toBeNull();
    expect(await canPost(gym.uuid, owner)).toBe(false);
    await expect(post(gym.uuid, owner)).rejects.toEqual(code('FEATURE_DISABLED'));
    await expect(remove(gym.uuid, owner)).rejects.toEqual(code('FEATURE_DISABLED'));
    await expect(report(posted.uuid, climber)).rejects.toEqual(code('FEATURE_DISABLED'));
    turn('on');
    expect(await read(gym.uuid, climber)).toEqual({ ...posted, viewerCanRemove: false });
  });
});

describe('taking a gym notice down', () => {
  it('is by staff, or by our team', async () => {
    await post(gym.uuid, owner);
    expect(await remove(gym.uuid, editor)).toBe(true);
    expect(await read(gym.uuid, climber)).toBeNull();
    expect(await remove(gym.uuid, editor)).toBe(false);
    for (const role of ['admin', 'community_leader'] as const) {
      await post(gym.uuid, owner);
      expect(await remove(gym.uuid, await addAdmin(role))).toBe(true);
    }
    expect((await rows(gym.id)).map(({ removalReason }) => removalReason)).toEqual(['staff', 'admin', 'admin']);
  });
});

describe('reporting a gym notice', () => {
  it('hides it from the reporter only, once, and an admin takes it down', async () => {
    const admin = await addAdmin();
    const posted = await post(gym.uuid, owner);
    expect(await report(posted.uuid, climber, { reason: 'OTHER', note: 'This is an advert.' })).toBe(true);
    expect(await report(posted.uuid, climber)).toBe(true);
    expect(await read(gym.uuid, climber)).toBeNull();
    const second = await addPerson('second');
    expect(await read(gym.uuid, second)).toEqual({ ...posted, viewerCanRemove: false });
    await report(posted.uuid, second);

    expect(await queue(admin)).toMatchObject({
      totalCount: 1,
      nextCursor: null,
      items: [
        {
          noticeUuid: posted.uuid,
          gymUuid: gym.uuid,
          gymName: 'Notice gym',
          body: NEW_SET,
          author: { id: owner },
          isLive: true,
          waitingReports: 2,
          reports: [
            { reason: 'OTHER', note: 'This is an advert.', reporter: { id: climber }, outcome: null },
            { reason: 'SPAM', reporter: { id: second } },
          ],
        },
      ],
    });
    expect(await resolve(posted.uuid, admin, 'REMOVE')).toBe(true);
    expect(await read(gym.uuid, owner)).toBeNull();
    expect(await rows(gym.id)).toMatchObject([{ removedBy: admin, removalReason: 'report' }]);
    expect(await queue(admin)).toMatchObject({ totalCount: 0, items: [] });
    await expect(resolve(posted.uuid, admin, 'KEEP')).rejects.toEqual(code('GYM_NOTICE_REPORTS_CHANGED'));
    // Decided, so a late report writes nothing.
    expect(await report(posted.uuid, await addPerson('late'))).toBe(true);
    expect(await queue(admin)).toMatchObject({ totalCount: 0 });
  });

  it('keeps the words when staff replace it, and never takes down the next one', async () => {
    const admin = await addAdmin();
    const reported = await post(gym.uuid, owner, 'Reported words');
    await report(reported.uuid, climber);
    const next = await post(gym.uuid, owner, 'Next words');
    expect(await read(gym.uuid, climber)).toEqual({ ...next, viewerCanRemove: false });
    expect((await queue(admin)).items).toMatchObject([{ body: 'Reported words', isLive: false }]);
    await resolve(reported.uuid, admin, 'REMOVE');
    expect(await read(gym.uuid, climber)).toEqual({ ...next, viewerCanRemove: false });
  });

  it('is decided once an admin said to remove it, also when staff had replaced it', async () => {
    const admin = await addAdmin();
    const reported = await post(gym.uuid, owner, 'Reported words');
    await report(reported.uuid, climber);
    await post(gym.uuid, owner, 'Next words');
    await resolve(reported.uuid, admin, 'REMOVE');
    expect(await report(reported.uuid, await addPerson('late'))).toBe(true);
    expect(await queue(admin)).toMatchObject({ totalCount: 0 });
  });

  it('left up, stays away for the reporter and can be reported by others', async () => {
    const admin = await addAdmin();
    const posted = await post(gym.uuid, owner);
    await report(posted.uuid, climber);
    await resolve(posted.uuid, admin, 'KEEP');
    expect(await read(gym.uuid, climber)).toBeNull();
    const second = await addPerson('second');
    expect(await read(gym.uuid, second)).toEqual({ ...posted, viewerCanRemove: false });
    await report(posted.uuid, second);
    expect((await queue(admin)).items).toMatchObject([
      { waitingReports: 1, reports: [{ outcome: null }, { outcome: 'KEEP' }] },
    ]);
  });

  it('is never judged by the staff of that gym, nor reported by them', async () => {
    const posted = await post(gym.uuid, owner);
    await expect(report(posted.uuid, editor)).rejects.toEqual(code('BAD_USER_INPUT'));
    await expect(report(randomUUID(), climber)).rejects.toEqual(code('NOT_FOUND'));
    await expect(report(posted.uuid, climber, { reason: 'OTHER', note: 'short' })).rejects.toThrow();
    await report(posted.uuid, climber);
    await expect(queue(owner)).rejects.toThrow('Admin role required');
    await expect(resolve(posted.uuid, owner, 'KEEP')).rejects.toThrow('Admin role required');

    // Also when they are admins.
    await db
      .insert(schema.communityRoles)
      .values([owner, editor].map((userId) => ({ userId, role: 'admin' as const, boardType: null })));
    for (const staff of [owner, editor]) {
      expect(await queue(staff)).toMatchObject({ totalCount: 0, items: [] });
      await expect(resolve(posted.uuid, staff, 'KEEP')).rejects.toEqual(code('GYM_NOTICE_REPORTS_CHANGED'));
    }
    expect(await queue(await addAdmin())).toMatchObject({ totalCount: 1 });
  });

  it('pages the queue, the longest waiting first', async () => {
    const admin = await addAdmin();
    const posted = [];
    for (let place = 0; place < 3; place += 1) {
      const notice = await post((await addGym(owner)).uuid, owner, `Notice ${place}`);
      await report(notice.uuid, climber);
      posted.push(notice.uuid);
    }
    const first = await queue(admin, { limit: 2 });
    expect(first).toMatchObject({ totalCount: 3 });
    const last = await queue(admin, { limit: 2, cursor: first.nextCursor });
    expect(last.nextCursor).toBeNull();
    expect([...first.items, ...last.items].map(({ noticeUuid }) => noticeUuid)).toEqual(posted);
  });

  it('outlives the reporter and whoever wrote the notice', async () => {
    const admin = await addAdmin();
    const posted = await post(gym.uuid, editor);
    await report(posted.uuid, climber);
    await db.delete(users).where(eq(users.id, climber));
    await db.delete(users).where(eq(users.id, editor));
    expect((await queue(admin)).items).toMatchObject([{ author: null, reports: [{ reporter: null }] }]);
  });
});
