import { Readable } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
// The real handler (and the database and crypto it loads) is never reached: each
// case injects its own.
vi.mock('../handlers/moonboard-migration', () => ({ handleMoonBoardMigration: vi.fn() }));
import { handleGatedMoonBoardMigration, MOONBOARD_IMPORT_CLOSED_CODE } from '../handlers/moonboard-migration-gate';
import {
  __resetMoonBoardLogbookImportFlagForTests,
  isMoonBoardLogbookImportOpen,
  readMoonBoardLogbookImportFlagAnswer,
} from '../services/moonboard-logbook-import-flag';

function request(path: string, method: string) {
  return Object.assign(Readable.from(['{"username":"name","password":"secret"}']), {
    url: path,
    method,
    headers: { authorization: 'Bearer session' },
  });
}

function response() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: '',
    setHeader(name: string, value: string) {
      this.headers[name.toLowerCase()] = value;
    },
    writeHead(status: number, headers: Record<string, string> = {}) {
      this.statusCode = status;
      for (const [key, value] of Object.entries(headers)) this.headers[key.toLowerCase()] = value;
    },
    end(body = '') {
      this.body += body;
    },
  };
}

async function run(path: string, method: string, open: boolean) {
  const handle = vi.fn(async () => undefined);
  const isOpen = vi.fn(async () => open);
  const res = response();
  await handleGatedMoonBoardMigration(request(path, method) as never, res as never, { isOpen, handle });
  return { res, handle, isOpen };
}

afterEach(() => {
  vi.unstubAllGlobals();
  __resetMoonBoardLogbookImportFlagForTests();
});

describe('moonboard-logbook-import gate', () => {
  it.each([
    ['/api/moonboard-migration/account', 'POST'],
    ['/api/moonboard-migration/request', 'POST'],
  ])('refuses %s %s while closed, before the handler reads anything', async (path, method) => {
    const { res, handle } = await run(path, method, false);
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.body)).toEqual({
      error: 'MoonBoard logbook import is not open yet',
      code: MOONBOARD_IMPORT_CLOSED_CODE,
    });
    expect(res.body).not.toContain('secret');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(handle).not.toHaveBeenCalled();
  });

  it.each([
    ['/api/moonboard-migration/status', 'GET'],
    ['/api/moonboard-migration/cancel', 'POST'],
    ['/api/moonboard-migration/account', 'DELETE'],
    ['/api/moonboard-migration/account', 'OPTIONS'],
  ])('always lets %s %s through, so a climber can see and remove a link', async (path, method) => {
    const { handle, isOpen } = await run(path, method, false);
    expect(handle).toHaveBeenCalledTimes(1);
    expect(isOpen).not.toHaveBeenCalled();
  });

  it('passes link and request calls through while open', async () => {
    for (const path of ['/api/moonboard-migration/account', '/api/moonboard-migration/request']) {
      const { handle } = await run(path, 'POST', true);
      expect(handle).toHaveBeenCalledTimes(1);
    }
  });

  it('reads the path without its query, so a query string cannot skip the gate', async () => {
    const { res, handle } = await run('/api/moonboard-migration/request?x=1', 'POST', false);
    expect(res.statusCode).toBe(503);
    expect(handle).not.toHaveBeenCalled();
  });
});

describe('isMoonBoardLogbookImportOpen', () => {
  it('is closed with no PostHog key and no override', async () => {
    const fetchFlags = vi.fn();
    vi.stubGlobal('fetch', fetchFlags);
    expect(await isMoonBoardLogbookImportOpen({})).toBe(false);
    expect(fetchFlags).not.toHaveBeenCalled();
  });

  it('follows FEATURE_FLAG_OVERRIDES either way without asking PostHog', async () => {
    const fetchFlags = vi.fn();
    vi.stubGlobal('fetch', fetchFlags);
    expect(await isMoonBoardLogbookImportOpen({ FEATURE_FLAG_OVERRIDES: 'moonboard-logbook-import' })).toBe(true);
    expect(
      await isMoonBoardLogbookImportOpen({
        FEATURE_FLAG_OVERRIDES: 'moonboard-logbook-import=false',
        POSTHOG_PROJECT_KEY: 'phc_test',
      }),
    ).toBe(false);
    expect(fetchFlags).not.toHaveBeenCalled();
  });

  it('asks PostHog for the fixed system id and opens only on a boolean true', async () => {
    const fetchFlags = vi.fn(
      async () =>
        new Response(JSON.stringify({ flags: { 'moonboard-logbook-import': { enabled: true } } }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchFlags);
    expect(await isMoonBoardLogbookImportOpen({ POSTHOG_PROJECT_KEY: 'phc_test' })).toBe(true);
    const [, init] = fetchFlags.mock.calls[0] as unknown as [URL, RequestInit];
    expect(JSON.parse(init.body as string)).toMatchObject({
      distinct_id: 'system:moonboard-logbook-import',
      flag_keys_to_evaluate: ['moonboard-logbook-import'],
    });
  });

  it('reads a missing flag, a variant string and an error answer as closed', () => {
    expect(readMoonBoardLogbookImportFlagAnswer({ flags: {} })).toBe(false);
    expect(readMoonBoardLogbookImportFlagAnswer({ featureFlags: { 'moonboard-logbook-import': 'on' } })).toBe(false);
    expect(readMoonBoardLogbookImportFlagAnswer({ flags: {}, errorsWhileComputingFlags: true })).toBe(false);
    expect(readMoonBoardLogbookImportFlagAnswer({ flags: { 'moonboard-logbook-import': { enabled: true } } })).toBe(
      true,
    );
  });

  it('stays closed when PostHog does not answer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unavailable', { status: 503 })),
    );
    expect(await isMoonBoardLogbookImportOpen({ POSTHOG_PROJECT_KEY: 'phc_test' })).toBe(false);
  });
});
