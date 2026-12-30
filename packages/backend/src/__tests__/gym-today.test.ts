import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vite-plus/test';
import type { GymToday } from '@boardsesh/shared-schema/generated';
import { db } from '../db/client';
import { GYM_TODAY_CLIMBERS_MAX, gymTodayQueries, gymTodayRows } from '../graphql/resolvers/social/gym-today';
import { board, climb, climber, code, ctx, gym, OWNER } from './helpers/gym-picks-world';

const today = (gymUuid: string, viewerId: string | null = null): Promise<GymToday> =>
  gymTodayQueries.gymToday(null, { gymUuid }, ctx(viewerId));
const names = (answer: GymToday) => answer.climbers.map(({ id }) => id);

async function gymWithBoard() {
  const home = await gym();
  return { home, wall: await board(home.id), climbUuid: await climb() };
}

type Placed = {
  status?: string;
  origin?: string;
  attribution?: string | null;
  /** Defaults to the board; the gym defaults to the one the board is on. */
  reportingBoardId?: number | null;
  reportingGymId?: number | null;
};

/** A Kilter log on a published climb, `minutesAgo` minutes back, placed at the board's gym unless told otherwise. */
async function log(
  userId: string,
  boardId: number | null,
  climbUuid: string,
  minutesAgo: number,
  { status = 'send', origin = 'native', attribution = 'uuid', ...placed }: Placed = {},
) {
  const uuid = randomUUID();
  const reportingBoardId = placed.reportingBoardId === undefined ? boardId : placed.reportingBoardId;
  const gymId =
    placed.reportingGymId === undefined
      ? sql`(SELECT gym_id FROM user_boards WHERE id = ${boardId})`
      : sql`${placed.reportingGymId}::bigint`;
  await db.execute(sql`
    INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, board_id, origin,
      reporting_attribution, reporting_board_id, reporting_gym_id)
    VALUES (${uuid}, ${userId}, 'kilter', ${climbUuid}, 40, ${status},
      (now() AT TIME ZONE 'UTC') - make_interval(mins => ${minutesAgo}::int), ${boardId}, ${origin}::tick_origin,
      ${attribution}, ${reportingBoardId}, ${gymId})`);
  return uuid;
}

async function profile(userId: string, { isPrivate = false, anonymous = false, displayName = 'Name' } = {}) {
  await db.execute(sql`
    INSERT INTO user_profiles (user_id, display_name, is_private, anonymous_on_foreign_boards)
    VALUES (${userId}, ${displayName}, ${isPrivate}, ${anonymous})`);
}

describe('gymToday', () => {
  it('counts climbers and sends across the gym’s boards and names them latest first', async () => {
    const { home, wall, climbUuid } = await gymWithBoard();
    const second = await board(home.id);
    const [early, late, trying] = [await climber(), await climber(), await climber()];
    await profile(early, { displayName: 'Jun K' });
    await log(early, wall.id, climbUuid, 300);
    await log(early, second.id, climbUuid, 200, { status: 'flash' });
    await log(late, wall.id, climbUuid, 10);
    await log(trying, wall.id, climbUuid, 60, { status: 'attempt' });
    const answer = await today(home.uuid);
    expect(answer).toMatchObject({ climberCount: 3, sendCount: 3, windowHours: 24 });
    expect(names(answer)).toEqual([late, trying, early]);
    expect(answer.climbers[2]).toEqual({ id: early, displayName: 'Jun K', avatarUrl: null });
    // The viewer is one of the climbers there.
    expect(names(await today(home.uuid, late))).toContain(late);
  });

  it('answers with zeros and no names where nobody climbed', async () => {
    const { home } = await gymWithBoard();
    expect(await today(home.uuid)).toEqual({ climberCount: 0, sendCount: 0, climbers: [], windowHours: 24 });
  });

  it('goes back 24 hours, and leaves out logs dated in the future', async () => {
    const { home, wall, climbUuid } = await gymWithBoard();
    const inside = await climber();
    await log(inside, wall.id, climbUuid, 24 * 60 - 2);
    await log(await climber(), wall.id, climbUuid, 24 * 60 + 2);
    await log(await climber(), wall.id, climbUuid, -30);
    const answer = await today(home.uuid);
    expect(answer).toMatchObject({ climberCount: 1, sendCount: 1 });
    expect(names(answer)).toEqual([inside]);
  });

  it('counts only logs placed at the gym, by the Insights rule', async () => {
    const { home, wall, climbUuid } = await gymWithBoard();
    const elsewhere = await gym();
    const other = await board(elsewhere.id);
    const misplaced: Placed[] = [
      { attribution: null },
      // What saveTick writes when it only guessed the board from the setup.
      { attribution: null, reportingBoardId: null, reportingGymId: null },
      { reportingBoardId: other.id },
      { reportingGymId: elsewhere.id },
      { reportingGymId: null },
      { origin: 'kilter_pull' },
      { origin: 'json_import' },
    ];
    for (const placed of misplaced) {
      await log(await climber(), wall.id, climbUuid, 5, placed);
    }
    expect(await today(home.uuid)).toMatchObject({ climberCount: 0, sendCount: 0, climbers: [] });
    for (const attribution of ['uuid', 'presence', 'session', 'edit']) {
      await log(await climber(), wall.id, climbUuid, 5, { attribution });
    }
    expect(await today(home.uuid)).toMatchObject({ climberCount: 4, sendCount: 4 });
  });

  it('counts an anonymous climber and names them to nobody but themselves, their own board at the gym included', async () => {
    const { home, wall, climbUuid } = await gymWithBoard();
    const [hidden, open] = [await climber(), await climber()];
    await profile(hidden, { anonymous: true });
    const theirs = await board(home.id);
    await db.execute(sql`UPDATE user_boards SET owner_id = ${hidden} WHERE id = ${theirs.id}`);
    await log(hidden, wall.id, climbUuid, 5);
    await log(hidden, theirs.id, climbUuid, 4);
    await log(open, wall.id, climbUuid, 10);
    for (const viewer of [null, open, OWNER]) {
      const answer = await today(home.uuid, viewer);
      expect(answer).toMatchObject({ climberCount: 2, sendCount: 3 });
      expect(names(answer)).toEqual([open]);
    }
    expect(names(await today(home.uuid, hidden))).toEqual([hidden, open]);
  });

  it('leaves a private account out like the board leaderboard does, unless a log was made public', async () => {
    const { home, wall, climbUuid } = await gymWithBoard();
    const hidden = await climber();
    await profile(hidden, { isPrivate: true });
    const uuid = await log(hidden, wall.id, climbUuid, 5);
    await log(hidden, wall.id, climbUuid, 6);
    expect(await today(home.uuid)).toMatchObject({ climberCount: 0, sendCount: 0, climbers: [] });
    await db.execute(sql`
      INSERT INTO content_privacy (entity_type, entity_id, owner_id, audience, public_consent_revision)
      SELECT 'tick', ${uuid}, ${hidden}, 'public', privacy_revision FROM user_profiles WHERE user_id = ${hidden}`);
    expect(await today(home.uuid)).toMatchObject({ climberCount: 1, sendCount: 1, climbers: [] });
  });

  it('gives every viewer the same counts, before and after a block, and names nobody across it', async () => {
    const { home, wall, climbUuid } = await gymWithBoard();
    const [viewer, blocked, blocker, hidden, closed] = await Promise.all(Array.from({ length: 5 }, climber));
    await profile(hidden, { anonymous: true });
    await profile(closed, { isPrivate: true });
    await db.execute(sql`INSERT INTO user_follows (follower_id, following_id) VALUES (${viewer}, ${closed})`);
    await log(blocked, wall.id, climbUuid, 5);
    await log(blocker, wall.id, climbUuid, 6);
    await log(hidden, wall.id, climbUuid, 7);
    await log(closed, wall.id, climbUuid, 8);
    const counts = { climberCount: 3, sendCount: 3 };
    // The private account's follower and the private climber themself see the public numbers too.
    for (const reader of [null, viewer, closed, OWNER]) {
      const answer = await today(home.uuid, reader);
      expect(answer).toMatchObject(counts);
      expect(names(answer)).toEqual([blocked, blocker]);
    }
    await db.execute(sql`INSERT INTO user_blocks (blocker_id, blocked_id)
      VALUES (${viewer}, ${blocked}), (${blocker}, ${viewer}), (${viewer}, ${hidden})`);
    expect(await today(home.uuid, viewer)).toEqual({ ...counts, climbers: [], windowHours: 24 });
    expect(names(await today(home.uuid))).toEqual([blocked, blocker]);
  });

  it('names at most 8 climbers and counts them all', async () => {
    const { home, wall, climbUuid } = await gymWithBoard();
    const climbers: string[] = [];
    for (let index = 0; index < GYM_TODAY_CLIMBERS_MAX + 2; index += 1) {
      const id = await climber();
      climbers.push(id);
      await log(id, wall.id, climbUuid, index + 1);
    }
    // An anonymous climber at the front does not use up a place.
    await profile(climbers[0], { anonymous: true });
    const answer = await today(home.uuid);
    expect(answer.climberCount).toBe(10);
    expect(names(answer)).toEqual(climbers.slice(1, 9));
  });

  it('reads only boards listed at the gym: no private, unlisted, deleted, home or other gym’s wall', async () => {
    const { home, climbUuid } = await gymWithBoard();
    const [secret, unlisted, narrowed, gone, garage] = await Promise.all(
      Array.from({ length: 5 }, () => board(home.id)),
    );
    const away = await board((await gym()).id);
    await db.execute(sql`UPDATE user_boards SET is_public = false WHERE id = ${secret.id}`);
    await db.execute(sql`UPDATE user_boards SET is_unlisted = true WHERE id = ${unlisted.id}`);
    await db.execute(sql`INSERT INTO resource_privacy (kind, resource_id, audience)
      VALUES ('board', ${narrowed.uuid}, 'only_me')`);
    await db.execute(sql`UPDATE user_boards SET deleted_at = now() WHERE id = ${gone.id}`);
    await db.execute(sql`UPDATE user_boards SET gym_id = NULL WHERE id = ${garage.id}`);
    for (const wall of [secret, unlisted, narrowed, gone, garage, away]) {
      await log(await climber(), wall.id, climbUuid, 5);
    }
    await log(await climber(), null, climbUuid, 5);
    for (const viewer of [null, await climber()]) {
      expect(await today(home.uuid, viewer)).toMatchObject({ climberCount: 0, sendCount: 0, climbers: [] });
    }
  });

  it('answers NOT_FOUND alike for an unknown gym and a private one, which its staff can read', async () => {
    const { home, wall, climbUuid } = await gymWithBoard();
    const visitor = await climber();
    await log(visitor, wall.id, climbUuid, 5);
    // Left out of the directory: still opens for whoever has its link, as the gym page does.
    await db.execute(sql`UPDATE gyms SET is_listed = false WHERE id = ${home.id}`);
    expect(await today(home.uuid)).toMatchObject({ climberCount: 1 });
    await db.execute(sql`UPDATE gyms SET is_public = false WHERE id = ${home.id}`);
    for (const viewer of [null, visitor]) {
      await expect(today(home.uuid, viewer)).rejects.toEqual(code('NOT_FOUND'));
      await expect(today(randomUUID(), viewer)).rejects.toEqual(code('NOT_FOUND'));
    }
    expect(await today(home.uuid, OWNER)).toMatchObject({ climberCount: 1 });
  });

  it('follows a merged gym to the one that survived', async () => {
    const { home, wall, climbUuid } = await gymWithBoard();
    const twin = await gym();
    await log(await climber(), wall.id, climbUuid, 5);
    // Logged on the same board while it was still at the merged-away gym.
    await log(await climber(), wall.id, climbUuid, 6, { reportingGymId: twin.id });
    expect(await today(home.uuid)).toMatchObject({ climberCount: 1 });
    await db.execute(sql`UPDATE gyms SET deleted_at = now(), merged_into_gym_id = ${home.id} WHERE id = ${twin.id}`);
    expect(await today(twin.uuid)).toMatchObject({ climberCount: 2, sendCount: 2 });
  });

  it('reads each of the gym’s boards through one range of (board_id, climbed_at)', async () => {
    const { home, wall, climbUuid } = await gymWithBoard();
    const walls = [wall, await board(home.id), await board(home.id)];
    for (const { id } of walls) {
      await db.execute(sql`
        INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, board_id,
          reporting_attribution, reporting_board_id, reporting_gym_id)
        SELECT gen_random_uuid()::text, ${OWNER}, 'kilter', ${climbUuid}, 40, 'send',
          (now() AT TIME ZONE 'UTC') - make_interval(hours => hour), ${id}, 'uuid', ${id}, ${home.id}
        FROM generate_series(1, 2000) hour`);
    }
    // A busy board elsewhere, so reading everybody's last day would cost far more.
    const elsewhere = await board((await gym()).id);
    await db.execute(sql`
      INSERT INTO boardsesh_ticks (uuid, user_id, board_type, climb_uuid, angle, status, climbed_at, board_id)
      SELECT gen_random_uuid()::text, ${OWNER}, 'kilter', ${climbUuid}, 40, 'send',
        (now() AT TIME ZONE 'UTC') - make_interval(secs => second), ${elsewhere.id}
      FROM generate_series(1, 8000) second`);
    await db.execute(sql`ANALYZE boardsesh_ticks`);
    await db.execute(sql`ANALYZE user_boards`);
    const plan = await db.execute<{ 'QUERY PLAN': string }>(
      sql`EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) ${gymTodayRows(db, home.id, [home.id]).getSQL()}`,
    );
    const lines = plan.map((row) => row['QUERY PLAN']);
    const scan = lines.findIndex((line) => line.includes('boardsesh_ticks_board_climbed_at_idx'));
    // One descent per board, bounded at both ends of the window.
    expect(lines[scan]).toContain('loops=3');
    expect(lines[scan + 1]).toMatch(/Index Cond:.*board_id.*climbed_at >=.*climbed_at <=/);
  });
});
