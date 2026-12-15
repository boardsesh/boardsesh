import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import * as tables from '@boardsesh/db/schema';
import { db } from '../db/client';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { tickQueries } from '../graphql/resolvers/ticks/queries';
import * as instagram from '../utils/instagram-beta-validation';
import * as thumbnails from '../lib/beta-link-thumbnails';
import * as betaValidation from '../graphql/resolvers/ticks/beta-link-validation';

let userId: string;
let climbUuid: string;
let aliasUuid: string;
let context: ConnectionContext;
let tickUuids: string[];

function newVideo() {
  return `https://www.instagram.com/reel/${randomUUID().replaceAll('-', '')}/`;
}

async function attach(tickUuid: string, link = newVideo()) {
  return tickMutations.attachBetaLink(
    undefined,
    { input: { boardType: 'kilter', climbUuid, tickUuid, link } },
    context,
  );
}

async function betaRows() {
  return db.select().from(tables.boardBetaLinks).where(eq(tables.boardBetaLinks.createdByUserId, userId));
}

function synchronizeValidation() {
  let arrivals = 0;
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  vi.spyOn(instagram, 'validateInstagramBetaLink').mockImplementation(async () => {
    arrivals += 1;
    if (arrivals === 2) {
      release();
    }
    await ready;
    return { mediaId: 'beta-test', username: 'climber', imageUrl: null };
  });
}

beforeEach(async () => {
  vi.restoreAllMocks();
  userId = randomUUID();
  climbUuid = randomUUID();
  aliasUuid = randomUUID();
  tickUuids = [randomUUID(), randomUUID()];
  context = { connectionId: randomUUID(), userId, isAuthenticated: true };
  vi.spyOn(thumbnails, 'isS3Configured').mockReturnValue(false);
  vi.spyOn(instagram, 'validateInstagramBetaLink').mockResolvedValue({
    mediaId: 'beta-test',
    username: 'climber',
    imageUrl: null,
  });
  await db.insert(tables.users).values({ id: userId, name: 'Beta climber', email: `${userId}@example.test` });
  await db.insert(tables.boardClimbs).values({
    boardType: 'kilter',
    uuid: climbUuid,
    layoutId: 1,
    name: 'Repeat Beta Climb',
    setterUsername: 'test-setter',
    frames: 'p1r1',
    framesCount: 1,
    isDraft: false,
    isListed: true,
    createdAt: '2026-12-01',
  });
  await db.insert(tables.boardseshTicks).values(
    tickUuids.map((uuid, index) => ({
      uuid,
      userId,
      boardType: 'kilter',
      climbUuid,
      angle: index === 0 ? 40 : 45,
      status: 'send' as const,
      climbedAt: `2026-12-0${index + 1}T12:00:00.000Z`,
    })),
  );
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete(tables.boardBetaLinks).where(eq(tables.boardBetaLinks.createdByUserId, userId));
  await db.delete(tables.boardClimbAliases).where(eq(tables.boardClimbAliases.aliasUuid, aliasUuid));
  await db.delete(tables.boardseshTicks).where(eq(tables.boardseshTicks.userId, userId));
  await db.delete(tables.boardClimbs).where(eq(tables.boardClimbs.uuid, climbUuid));
  await db.delete(tables.users).where(eq(tables.users.id, userId));
});

describe('beta videos on separate ascents', () => {
  it('keeps both videos when one climber attaches to two ascents of a climb', async () => {
    const firstVideo = newVideo();
    const repeatVideo = newVideo();
    await expect(attach(tickUuids[0]!, firstVideo)).resolves.toBe(true);
    await expect(attach(tickUuids[1]!, repeatVideo)).resolves.toBe(true);
    const rows = await betaRows();
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tickUuid: tickUuids[0], link: firstVideo, angle: 40 }),
        expect.objectContaining({ tickUuid: tickUuids[1], link: repeatVideo, angle: 45 }),
      ]),
    );
  });

  it('treats the same canonical video on the same ascent as an idempotent retry', async () => {
    const link = newVideo();
    await attach(tickUuids[0]!, link);
    const validation = vi.mocked(instagram.validateInstagramBetaLink);
    validation.mockClear();
    await expect(attach(tickUuids[0]!, `${link}?igsh=tracking`)).resolves.toBe(true);
    expect(validation).not.toHaveBeenCalled();
    expect(await betaRows()).toHaveLength(1);
  });

  it('rejects replacing an ascent video and preserves the original link', async () => {
    const originalLink = newVideo();
    await attach(tickUuids[0]!, originalLink);
    await expect(attach(tickUuids[0]!)).rejects.toMatchObject({
      extensions: { code: 'BETA_LINK_TICK_ALREADY_LINKED' },
    });
    expect(await betaRows()).toMatchObject([{ tickUuid: tickUuids[0], link: originalLink }]);
  });

  it('accepts a retry when the winner commits between its initial lookup and duplicate probe', async () => {
    const link = newVideo();
    const validate = betaValidation.validateAndEnrichBetaLinkInsert;
    vi.spyOn(betaValidation, 'validateAndEnrichBetaLinkInsert').mockImplementationOnce(async (...parameters) => {
      await attach(tickUuids[0]!, link);
      return validate(...parameters);
    });
    await expect(attach(tickUuids[0]!, link)).resolves.toBe(true);
    expect(await betaRows()).toHaveLength(1);
  });

  it('does not move an existing video to another ascent', async () => {
    const link = newVideo();
    await attach(tickUuids[0]!, link);
    await expect(attach(tickUuids[1]!, link)).rejects.toMatchObject({
      extensions: { code: 'INSTAGRAM_BETA_VALIDATION' },
    });
    expect(await betaRows()).toMatchObject([{ tickUuid: tickUuids[0], link }]);
  });

  it('reports one conflict when different videos race for the same ascent', async () => {
    synchronizeValidation();
    const results = await Promise.allSettled([attach(tickUuids[0]!), attach(tickUuids[0]!)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { extensions: { code: 'BETA_LINK_TICK_ALREADY_LINKED' } },
    });
    expect(await betaRows()).toHaveLength(1);
  });

  it('acknowledges both retries when the same video races for the same ascent', async () => {
    synchronizeValidation();
    const link = newVideo();
    await expect(Promise.all([attach(tickUuids[0]!, link), attach(tickUuids[0]!, link)])).resolves.toEqual([
      true,
      true,
    ]);
    expect(await betaRows()).toHaveLength(1);
  });

  it('reports a conflict when the same video races for different ascents', async () => {
    synchronizeValidation();
    const link = newVideo();
    const results = await Promise.allSettled([attach(tickUuids[0]!, link), attach(tickUuids[1]!, link)]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((result) => result.status === 'rejected')).toMatchObject({
      reason: { extensions: { code: 'INSTAGRAM_BETA_VALIDATION' } },
    });
    expect(await betaRows()).toHaveLength(1);
  });
});

describe('ascent-specific beta availability', () => {
  it('keeps climb-level beta badges separate from occupied ascent flags', async () => {
    await attach(tickUuids[0]!);
    const { items } = await tickQueries.userAscentsFeed(undefined, { userId }, context);
    expect(items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ uuid: tickUuids[0], hasBetaVideo: true, hasTickBetaVideo: true }),
        expect.objectContaining({ uuid: tickUuids[1], hasBetaVideo: true, hasTickBetaVideo: false }),
      ]),
    );
    const matches = await tickQueries.userAscentCaptionMatches(
      undefined,
      { userId, caption: 'Sent "Repeat Beta Climb"' },
      context,
    );
    expect(matches.map((match) => match.uuid)).toEqual([tickUuids[1], tickUuids[0]]);
    const { groups } = await tickQueries.userGroupedAscentsFeed(undefined, { userId }, context);
    expect(groups).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ items: [expect.objectContaining({ uuid: tickUuids[0], hasTickBetaVideo: true })] }),
        expect.objectContaining({ items: [expect.objectContaining({ uuid: tickUuids[1], hasTickBetaVideo: false })] }),
      ]),
    );
  });

  it('does not mark an ascent occupied by a legacy climb-level link', async () => {
    await db
      .insert(tables.boardBetaLinks)
      .values({ boardType: 'kilter', climbUuid, link: newVideo(), createdByUserId: userId });
    const { items } = await tickQueries.userAscentsFeed(undefined, { userId }, context);
    expect(items).toHaveLength(2);
    expect(items.every((item) => item.hasBetaVideo && !item.hasTickBetaVideo)).toBe(true);
  });

  it('scopes a climb exactly through both requested and logged aliases', async () => {
    await db.insert(tables.boardClimbAliases).values({
      boardType: 'kilter',
      aliasUuid,
      canonicalUuid: climbUuid,
      source: 'beta-test',
    });
    await db
      .update(tables.boardseshTicks)
      .set({ climbUuid: aliasUuid })
      .where(eq(tables.boardseshTicks.uuid, tickUuids[0]!));
    await attach(tickUuids[0]!);
    const aliasFeed = await tickQueries.userAscentsFeed(undefined, { userId }, context);
    expect(aliasFeed.items.find((item) => item.uuid === tickUuids[0])).toMatchObject({ hasTickBetaVideo: true });
    const unrelatedUuid = randomUUID();
    await db.insert(tables.boardseshTicks).values({
      uuid: unrelatedUuid,
      userId,
      boardType: 'kilter',
      climbUuid: randomUUID(),
      angle: 40,
      status: 'send',
      climbedAt: '2026-12-03T12:00:00.000Z',
    });
    for (const requestedUuid of [climbUuid, aliasUuid]) {
      const flat = await tickQueries.userAscentsFeed(
        undefined,
        { userId, input: { boardType: 'kilter', climbUuid: requestedUuid, limit: 1 } },
        context,
      );
      expect(flat.totalCount).toBe(2);
      expect(flat.items.map((item) => item.uuid)).not.toContain(unrelatedUuid);
      const grouped = await tickQueries.userGroupedAscentsFeed(
        undefined,
        { userId, input: { boardType: 'kilter', climbUuid: requestedUuid } },
        context,
      );
      expect(grouped.totalCount).toBe(2);
    }
  });
});
