import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { graphql } from 'graphql';
import { sql, eq } from 'drizzle-orm';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { BOARD_LOOKUP_HEADER } from '@boardsesh/shared-schema/board-lookup';
import { createPool } from '@boardsesh/db/client';
import { users, userBoards } from '@boardsesh/db/schema';
import { db, dbRead } from '../db/client';
import { runSearchRead, searchPressure } from '../db/search-transactions';
import { handleBoardLookupRequest, runBoardLookup, runBoardPrivacyRead } from '../graphql/board-lookup-request';
import { schema } from '../graphql';
import { logger } from '../utils/logger';

function request(lookupId = randomUUID() as string) {
  return { headers: { [BOARD_LOOKUP_HEADER]: lookupId } };
}
const connected = { destroyed: false, writableFinished: false };

afterEach(() => {
  vi.restoreAllMocks();
});

describe('web board lookup lifetime', () => {
  it('does not let a disconnected caller initiate a second read', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const response = { destroyed: false, writableFinished: false };
    const lookupId = randomUUID();
    const lookup = handleBoardLookupRequest(request(lookupId), response, () =>
      runBoardLookup(true, async () => {
        await db.select({ id: users.id }).from(users).limit(1);
        response.destroyed = true;
        return db.select({ id: users.id }).from(users).limit(1);
      }),
    );
    await expect(lookup).rejects.toMatchObject({
      message: 'Board lookup timed out',
      extensions: { code: 'SERVICE_UNAVAILABLE' },
      originalError: undefined,
    });
    expect(warn).toHaveBeenCalledWith(
      '[boardBySlug] HTTP lookup',
      expect.objectContaining({
        lookupId,
        expired: true,
        disconnected: true,
        reads: expect.objectContaining({ attempts: 1 }),
      }),
    );
    // Scope is gone. The next caller still gets a working connection.
    await expect(db.execute(sql`select 1`)).resolves.toBeDefined();
  });

  it('leaves untagged, malformed, sibling and full selections alone', async () => {
    const response = { destroyed: true, writableFinished: false };
    const read = () => runBoardLookup(true, async () => 'ok');
    await expect(handleBoardLookupRequest({ headers: {} }, response, read)).resolves.toBe('ok');
    await expect(handleBoardLookupRequest(request('unexpected'), response, read)).resolves.toBe('ok');
    await handleBoardLookupRequest(request(), response, async () => {
      await expect(read()).rejects.toMatchObject({ extensions: { code: 'SERVICE_UNAVAILABLE' } });
      await expect(runBoardLookup(false, async () => 'full')).resolves.toBe('full');
      await expect(db.execute(sql`select 1`)).resolves.toBeDefined();
    });
  });

  it('stops a late location read for the returned board only', async () => {
    const response = { ...connected };
    await handleBoardLookupRequest(request(), response, async () => {
      const board = await runBoardLookup(true, async () => ({ slug: 'test' }));
      await expect(
        runBoardPrivacyRead(board, async () => {
          await db.execute(sql`select 1`);
          response.destroyed = true;
          return db.execute(sql`select 2`);
        }),
      ).rejects.toMatchObject({ message: 'Board lookup timed out', extensions: { code: 'SERVICE_UNAVAILABLE' } });
      await expect(runBoardPrivacyRead({ ...board }, async () => 'sibling')).resolves.toBe('sibling');
    });
  });

  it('keeps a normally closed response quiet', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    await handleBoardLookupRequest(request(), { destroyed: true, writableFinished: true }, async () => 'done');
    expect(warn).not.toHaveBeenCalled();
  });

  it('distinguishes an assigned query from one waiting for a connection', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    await handleBoardLookupRequest(request(), connected, () =>
      runBoardLookup(true, async () => db.execute(sql`select pg_sleep(1.2)`)),
    );
    expect(warn).toHaveBeenCalledWith(
      '[boardBySlug] HTTP lookup',
      expect.objectContaining({
        samples: [
          expect.objectContaining({
            phase: 'lookup',
            reads: { attempts: 1, unassigned: 0, assigned: 1, unknown: 0 },
          }),
        ],
      }),
    );
  });

  it('stops a real slug read delayed past the web deadline before access or field queries', async () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => logger);
    const ownerId = randomUUID();
    const slug = `lookup-${randomUUID()}`;
    await db.insert(users).values({ id: ownerId, name: 'Lookup', email: `${ownerId}@test.com` });
    await db.insert(userBoards).values({
      uuid: randomUUID(),
      ownerId,
      slug,
      name: 'Test',
      boardType: 'tension',
      layoutId: 9,
      sizeId: 100,
      setIds: '1',
      isPublic: true,
    });
    const lookupId = randomUUID();
    const read = () =>
      handleBoardLookupRequest(request(lookupId), connected, () =>
        graphql({
          schema,
          source: 'query Lookup($slug: String!) { boardBySlug(slug: $slug) { slug ownerId locationName } }',
          variableValues: { slug },
          contextValue: { connectionId: 'lookup', transport: 'http', isAuthenticated: false },
        }),
      );

    const connections = createPool().options.max;
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const holders = Array.from({ length: connections }, () =>
      runSearchRead(() => dbRead.transaction(async () => released)),
    );
    try {
      await vi.waitFor(() => expect(searchPressure().acquired).toBe(connections), { timeout: 3000 });
      const pending = read();
      await delay(3100);
      release();
      const result = await pending;
      expect(result.errors?.[0].extensions.code).toBe('SERVICE_UNAVAILABLE');
      expect(warn).toHaveBeenCalledWith(
        '[boardBySlug] HTTP lookup',
        expect.objectContaining({
          lookupId,
          expired: true,
          reads: expect.objectContaining({ attempts: 1 }),
          samples: expect.arrayContaining([
            expect.objectContaining({
              phase: 'lookup',
              searches: { waiting: 0, acquired: connections, sharedPool: true },
              reads: { attempts: 1, unassigned: 1, assigned: 0, unknown: 0 },
            }),
          ]),
        }),
      );
      expect(warn).toHaveBeenCalledWith('[boardBySlug] slow read', expect.objectContaining({ lookupId, failed: true }));
      expect(JSON.stringify(warn.mock.calls)).not.toContain(slug);
      const retried = await read();
      expect(retried.errors).toBeUndefined();
      expect(retried.data?.boardBySlug).toMatchObject({ slug });
    } finally {
      release();
      await Promise.all(holders);
      await db.delete(userBoards).where(eq(userBoards.slug, slug));
      await db.delete(users).where(eq(users.id, ownerId));
    }
    expect(searchPressure()).toMatchObject({ acquired: 0, waiting: 0 });
  }, 15000);
});
