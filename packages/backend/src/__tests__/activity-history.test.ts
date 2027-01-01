import { parse, type GraphQLResolveInfo, type FieldNode, type OperationDefinitionNode } from 'graphql';
import { beforeAll, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as schema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { tickQueries } from '../graphql/resolvers/ticks/queries';
import { logbookSessionFeedQueries } from '../graphql/resolvers/social/session-summaries';
import { profileSummaryQueries } from '../graphql/resolvers/ticks/profile-summary/queries';
import { socialFeedQueries } from '../graphql/resolvers/social/feed';

const owner = 'preview-owner';
const reader = 'preview-reader';
const signedIn = { isAuthenticated: true, userId: reader } as ConnectionContext;
const guest = { isAuthenticated: false, userId: reader } as ConnectionContext;
const base = { userId: owner };
const boardType = 'kilter';
const query = (first = 100, after?: string) => tickQueries.userTicksPage(null, { ...base, first, after }, signedIn);

beforeAll(async () => {
  await db.insert(schema.users).values([owner, reader].map((id) => ({ id, email: id + '@test.com', name: id })));
  await db.insert(schema.boardClimbs).values(
    [boardType, 'tension'].map((board) => ({
      boardType: board,
      uuid: board + '-test',
      layoutId: 1,
      name: board,
      isListed: true,
      isDraft: false,
      frames: 'p1r1',
    })),
  );
  // One group is larger than two pages. Ties span the preview boundary.
  await db.insert(schema.boardseshTicks).values(
    Array.from({ length: 203 }, (_, index) => {
      const board = index < 2 ? 'tension' : boardType;
      return {
        userId: owner,
        uuid: 'log-' + index,
        climbUuid: board + '-test',
        boardType: board,
        angle: 40,
        status: 'send' as const,
        climbedAt: '2026-01-01 10:00:00.123456',
        comment: index === 4 ? 'written note' : ' \t\n',
        attemptCount: 1,
      };
    }),
  );
  await db.insert(schema.contentPrivacy).values([
    { entityType: 'tick', ownerId: owner, entityId: 'log-202', audience: 'only_me' },
    { entityType: 'tick', ownerId: owner, entityId: 'log-201', audience: 'followers' },
  ]);
});

describe('individual logbook reads', () => {
  it('applies one guest preview before board, search, grouping and cursor filters', async () => {
    const page = await tickQueries.userTicksPage(null, base, guest);
    expect(page.items.map((item) => item.uuid)).toEqual(
      Array.from({ length: 20 }, (_, index) => 'log-' + (200 - index)),
    );
    expect(page.requiresSignIn).toBe(true);
    expect(page.nextCursor).toBeNull();
    expect(await tickQueries.userTicksPage(null, { ...base, boardType: 'tension' }, guest)).toMatchObject({
      items: [],
    });
    const earlier = await query(50);
    expect(await tickQueries.userTicksPage(null, { ...base, after: earlier.nextCursor }, guest)).toMatchObject({
      items: [],
    });
    const flat = await logbookSessionFeedQueries.userAscentsFeed(
      null,
      { ...base, input: { climbName: 'written' } },
      guest,
    );
    expect(flat).toMatchObject({ items: [], sessions: [], totalCount: 0, requiresSignIn: true });
    const grouped = await logbookSessionFeedQueries.userGroupedAscentsFeed(null, { ...base, input: {} }, guest);
    expect(grouped.groups).toHaveLength(1);
    expect((grouped.groups[0] as { items: unknown[] }).items).toHaveLength(20);
    await expect(tickQueries.userTicks(null, { ...base, boardType }, guest)).rejects.toMatchObject({
      extensions: { code: 'UPDATE_REQUIRED' },
    });
  });

  it('keeps timestamp precision, limits pages and only exposes the safe projection', async () => {
    expect((await tickQueries.userTicksPage(null, base, signedIn)).items).toHaveLength(50);
    const first = await query();
    const second = await query(100, first.nextCursor!);
    const last = await query(100, second.nextCursor!);
    expect([first, second, last].map((page) => page.items.length)).toEqual([100, 100, 1]);
    expect(new Set([...first.items, ...second.items, ...last.items].map((item) => item.uuid)).size).toBe(201);
    expect(last.nextCursor).toBeNull();
    expect(first.items[0]).not.toHaveProperty('id');
    expect(first.items[0]).not.toHaveProperty('auroraId');
    expect(first.items[0]).not.toHaveProperty('createdAt');
    await expect(query(101)).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
    await expect(query(5, 'broken')).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT' } });
  });

  it('keeps full grouped pages for installed apps and protects the owner after rollout', async () => {
    const op = parse('{userGroupedAscentsFeed(userId:"preview-owner"){groups{key} hasMore}}')
      .definitions[0] as OperationDefinitionNode;
    const info = { fieldNodes: [op.selectionSet.selections[0] as FieldNode] } as unknown as GraphQLResolveInfo;
    const read = (ctx: ConnectionContext) => logbookSessionFeedQueries.userGroupedAscentsFeed(null, base, ctx, info);
    const count = async (ctx: ConnectionContext) =>
      (await read(ctx)).groups.reduce<number>((sum, group) => sum + (group as { items: unknown[] }).items.length, 0);
    try {
      vi.stubEnv('LOGBOOK_CLIENT_ROLLOUT_AT', '');
      expect(await count(signedIn)).toBe(201);
      expect(await count(guest)).toBe(20);
      vi.stubEnv('LOGBOOK_CLIENT_ROLLOUT_AT', '2000-01-01');
      expect(await count({ ...signedIn, userId: owner })).toBe(203);
      await expect(read(signedIn)).rejects.toMatchObject({ extensions: { code: 'UPDATE_REQUIRED' } });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('continues within an oversized group and advances to the next group', async () => {
    const entries: string[] = [];
    let input: Record<string, unknown> = {};
    for (let index = 0; index < 3; index++) {
      const page = await tickQueries.userGroupedAscentsFeed(null, { ...base, input }, signedIn);
      const rows = page.groups.flatMap((group) => (group as { items: { uuid: string }[] }).items);
      expect(rows.length).toBeLessThanOrEqual(100);
      entries.push(...rows.map((row) => row.uuid));
      input = page.nextGroupPage ?? {};
      expect(page.hasMore).toBe(index < 2);
    }
    expect(entries).toHaveLength(201);
    expect(new Set(entries).size).toBe(201);
  });

  it('keeps public authored notes in discovery, rejects whitespace', async () => {
    const page = await socialFeedQueries.globalAscentsFeed(null, {}, guest);
    expect(page.items.map((item) => item.comment)).toEqual(['written note']);
  });

  it('requires sign-in for custom chart dates or angles but keeps presets public', async () => {
    const charts = { timeframe: 'lastMonth', gradeFormat: 'font', comparisonMode: 'trailing' } as const;
    const request = (ctx: ConnectionContext, filters: Record<string, unknown>) =>
      profileSummaryQueries.profileSummary(
        null,
        { userId: owner, input: { period: 'allTime', charts: { ...charts, ...filters } } },
        ctx,
      );
    for (const filters of [
      { timeframe: 'custom' },
      { angle: 0 },
      { fromDate: '2026-01-01' },
      { toDate: '2026-01-02' },
    ]) {
      await expect(request(guest, filters)).rejects.toMatchObject({ extensions: { code: 'UNAUTHENTICATED' } });
    }
    expect((await request(guest, {})).charts).toBeTruthy();
    expect(
      (await request(signedIn, { timeframe: 'custom', fromDate: '2026-01-01', toDate: '2026-01-01', angle: 40 }))
        .charts,
    ).toBeTruthy();
  });

  it('rechecks current permissions after a follow is withdrawn', async () => {
    const first = await query();
    await db.insert(schema.userProfiles).values({ userId: owner, isPrivate: true });
    expect((await query(100, first.nextCursor!)).items).toEqual([]);
    await db.insert(schema.userFollows).values({ followerId: reader, followingId: owner });
    const followed = await query();
    expect(followed.items[0].uuid).toBe('log-201');
    await db.delete(schema.userFollows).where(eq(schema.userFollows.followerId, reader));
    expect((await query(100, followed.nextCursor!)).items).toEqual([]);
  });
});
