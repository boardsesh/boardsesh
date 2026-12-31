import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vite-plus/test';
import { boardseshTicks, boardBetaLinks, contentPrivacy, userFollows } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { climbLogsQueries } from '../graphql/resolvers/social/climb-logs';
import { board, climb, climber, ctx, gym } from './helpers/gym-picks-world';

vi.mock('../utils/rate-limiter', () => ({ checkRateLimit: vi.fn(), resetAllRateLimits: vi.fn() }));
vi.mock('../utils/redis-rate-limiter', () => ({ checkRateLimitRedis: vi.fn().mockResolvedValue(undefined) }));

type Changes = Partial<typeof boardseshTicks.$inferInsert>;
async function log(userId: string, climbUuid: string, day: number, extra: Changes = {}) {
  const uuid = randomUUID();
  await db.insert(boardseshTicks).values({
    uuid,
    userId,
    climbUuid,
    boardType: 'kilter',
    angle: 40,
    status: 'send',
    climbedAt: new Date(Date.UTC(2026, 3, day)).toISOString(),
    ...extra,
  });
  return uuid;
}

async function page(viewer: string | null, climbUuid: string, latestPerClimber = true) {
  const result = await climbLogsQueries.climbLogs(
    null,
    { input: { boardType: 'kilter', climbUuid, latestPerClimber } },
    ctx(viewer),
  );
  return { ids: result.items.map((tick) => tick.uuid), count: result.climberCount };
}
const EMPTY = { ids: [], count: 0 };

describe.each([true, false])('relevance, latestPerClimber=%s', (latestPerClimber) => {
  it('filters before the latest pick and count, including old documents and guests', async () => {
    const [reader, author, stranger, target] = await Promise.all([climber(), climber(), climber(), climb()]);
    const read = () => page(reader, target, latestPerClimber);
    const noted = await log(author, target, 1, { comment: 'High foot' });
    const newer = await log(author, target, 2, { comment: '   \n\t' });
    await log(stranger, target, 3);
    await db.execute(sql`INSERT INTO comments (uuid, user_id, entity_type, entity_id, body)
      VALUES (${randomUUID()}, ${reader}, 'tick', ${newer}, 'A reply is not a note')`);
    expect(await page(null, target, latestPerClimber)).toEqual({ ids: [], count: null });
    expect(await read()).toEqual({ ids: [noted], count: 1 });
    await db.insert(userFollows).values({ followerId: reader, followingId: author });
    expect(await read()).toEqual({ ids: latestPerClimber ? [newer] : [newer, noted], count: 1 });
    await db
      .insert(contentPrivacy)
      .values({ entityType: 'tick', entityId: newer, ownerId: author, audience: 'only_me' });
    expect(await read()).toEqual({ ids: [noted], count: 1 });
    await db.execute(sql`DELETE FROM user_follows WHERE follower_id = ${reader}`);
    await db.execute(sql`UPDATE boardsesh_ticks SET comment = '' WHERE uuid = ${noted}`);
    expect(await read()).toEqual(EMPTY);
  });

  it('accepts a linked public video but never widens the audience of its log', async () => {
    const [reader, author, target] = await Promise.all([climber(), climber(), climb()]);
    const tickUuid = await log(author, target, 1);
    const read = () => page(reader, target, latestPerClimber);
    expect(await read()).toEqual(EMPTY);
    await db.insert(boardBetaLinks).values({
      tickUuid,
      boardType: 'kilter',
      climbUuid: target,
      createdByUserId: author,
      link: `https://www.instagram.com/reel/${randomUUID()}/`,
      isListed: true,
    });
    expect(await read()).toEqual({ ids: [tickUuid], count: 1 });
    await db
      .insert(contentPrivacy)
      .values({ entityType: 'tick', entityId: tickUuid, ownerId: author, audience: 'followers' });
    expect(await read()).toEqual(EMPTY);
  });
});

describe.each([true, false])('verified regular, gym=%s', (atGym) => {
  it('uses three distinct days and only the log here, with no access through a hidden board', async () => {
    const home = await gym();
    const first = await board(home.id);
    const second = atGym ? await board(home.id) : first;
    if (!atGym) {
      await db.execute(sql`UPDATE user_boards SET gym_id = NULL WHERE id = ${first.id}`);
    }
    const place = (id: number): Changes => ({
      boardId: id,
      reportingBoardId: id,
      reportingGymId: atGym ? home.id : null,
      reportingAttribution: 'uuid',
      origin: 'native',
    });
    const [reader, author, target, other] = await Promise.all([climber(), climber(), climb(), climb()]);
    const read = () => page(reader, target);
    const here = await log(author, target, 1, place(second.id));
    await log(author, target, 2, { ...place(second.id), reportingAttribution: null });
    await log(author, target, 3, { ...place(second.id), origin: 'aurora_pull' });
    const away = await board((await gym()).id);
    await log(author, target, 4, { ...place(away.id), reportingGymId: null });
    for (const day of [1, 1, 2]) {
      await log(reader, other, day, place(first.id));
    }
    await log(reader, other, 3, { ...place(first.id), reportingAttribution: null });
    await log(reader, other, 4, { ...place(first.id), origin: 'aurora_pull' });
    expect(await read()).toEqual(EMPTY);
    await log(reader, other, 3, place(first.id));
    expect(await read()).toEqual({ ids: [here], count: 1 });
    await db.execute(sql`UPDATE user_boards SET is_unlisted = true WHERE id = ${second.id}`);
    expect(await read()).toEqual(EMPTY);
  });
});
