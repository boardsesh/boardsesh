import { connect } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type * as JsonImport from '@boardsesh/aurora-sync/json-import';
import { resetAllRateLimits } from '../utils/rate-limiter';

const mocks = vi.hoisted(() => ({
  validate: vi.fn(),
  importAurora: vi.fn(),
  importMoonBoard: vi.fn(),
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock('../handlers/auth-admission', () => ({ validateHttpAuthToken: mocks.validate }));
vi.mock('../db/client', () => ({ db: {} }));
vi.mock('../utils/logger', () => ({ logger: mocks.logger }));
vi.mock('../services/moonboard-import', () => ({ importMoonBoardExportData: mocks.importMoonBoard }));
vi.mock('@boardsesh/aurora-sync/json-import', async (importOriginal) => ({
  ...(await importOriginal<typeof JsonImport>()),
  importJsonExportData: mocks.importAurora,
}));

import { AURORA_IMPORT_REQUESTS_PER_MINUTE } from '../handlers/aurora-import';
import { MOONBOARD_IMPORT_REQUESTS_PER_MINUTE } from '../handlers/moonboard-import';
import { serveLogbookImports } from './helpers/logbook-import-server';

/** A failed query as drizzle throws it: the SQL and its values in the message, the reason on `cause`. */
function failedQuery(code: string): Error {
  return new Error('Failed query: insert into "board_climbs" values ($1)\nparams: climber-1,My secret project', {
    cause: Object.assign(new Error('index row size exceeds btree maximum'), { code }),
  });
}

const auroraFile = (file: Record<string, unknown> = {}) => ({
  boardType: 'kilter',
  data: { user: { username: 'climber' }, ...file },
});
const auroraAscent = { climb: 'Proj', angle: 40, count: 1, climbed_at: '2026-01-02', created_at: '2026-01-02' };
const auroraClimb = { name: 'Proj', layout: 'Kilter Board Original', created_at: '2026-01-02', holds: [] };
const moonBoardRow = { lineNumber: 14, name: 'Proj', grade: '7A', tries: 'Flashed', attempts: 1, rating: 3, date: '1' };
const moonBoardFile = (row: Record<string, unknown> = {}) => ({ data: { logs: [{ ...moonBoardRow, ...row }] } });

const imports = [
  {
    path: '/aurora',
    operation: 'auroraImport',
    file: auroraFile({ ascents: [auroraAscent] }),
    fileWithRefusedValue: auroraFile({ ascents: [{ ...auroraAscent, count: 1.5 }] }),
    importer: mocks.importAurora,
    limit: AURORA_IMPORT_REQUESTS_PER_MINUTE,
  },
  {
    path: '/moonboard',
    operation: 'moonBoardImport',
    file: moonBoardFile(),
    fileWithRefusedValue: moonBoardFile({ attempts: 1e12 }),
    importer: mocks.importMoonBoard,
    limit: MOONBOARD_IMPORT_REQUESTS_PER_MINUTE,
  },
];

let server: Awaited<ReturnType<typeof serveLogbookImports>>;

beforeAll(async () => {
  server = await serveLogbookImports();
});

afterAll(() => server.close());

beforeEach(() => {
  vi.clearAllMocks();
  resetAllRateLimits();
  mocks.validate.mockImplementation(async (token: string) => ({ available: true, auth: { userId: token } }));
  mocks.importAurora.mockResolvedValue({ imported: 1 });
  mocks.importMoonBoard.mockResolvedValue({ imported: 1 });
});

/** The answer of a refused file: the status, and the sentence www prints. */
/** The status and the whole body, so nothing else gets into an answer unseen. */
async function refusal(path: string, body: unknown) {
  const response = await server.post(path, body);
  return { status: response.status, ...((await response.json()) as { error: string; code: string }) };
}

describe.each(imports)('POST $path', ({ path, operation, file, fileWithRefusedValue, importer, limit }) => {
  it('streams the result of an import that works', async () => {
    const response = await server.post(path, file);
    expect(response.status).toBe(200);
    expect(JSON.parse(await response.text())).toEqual({ type: 'complete', results: { imported: 1 } });
  });

  it.each([
    { databaseCode: '54000', code: 'INTERNAL_SERVER_ERROR' },
    { databaseCode: '53300', code: 'SERVICE_UNAVAILABLE' },
  ])('answers a database failure ($databaseCode) with our sentence and logs the rest', async (failure) => {
    const error = failedQuery(failure.databaseCode);
    importer.mockRejectedValue(error);

    // Not the file's fault this time, even if there is something wrong with it.
    const body = await (await server.post(path, fileWithRefusedValue)).text();

    expect(JSON.parse(body)).toEqual({
      type: 'error',
      error: 'Something went wrong on our end, so import the same file again in a few minutes.',
      code: failure.code,
    });
    expect(mocks.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Import failed'),
      { errorCode: failure.databaseCode },
      error,
    );
  });

  it('stops a climber over the limit before reading the file, and nobody else', async () => {
    for (let request = 0; request < limit; request += 1) {
      expect((await server.post(path, file)).status).toBe(200);
    }

    const refused = await server.post(path, 'not even JSON', 'climber-1', {
      'x-boardsesh-client': 'boardsesh-web/0.1.0',
    });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await refused.json()).toEqual({
      code: 'RATE_LIMITED',
      error: 'That was a lot of imports at once, so wait a minute and import the same file again.',
    });
    expect(importer).toHaveBeenCalledTimes(limit);
    expect((await server.post(path, file, 'climber-2')).status).toBe(200);
    // How we find out that a limit is too low, and for which client.
    expect(mocks.logger.warn.mock.calls).toEqual([
      ['[rate-limit] rejected', { operation, client: 'boardsesh-web/0.1.0', userId: 'climber-1', transport: 'http' }],
    ]);
  });

  it('asks a signed-out climber to sign in', async () => {
    mocks.validate.mockResolvedValue({ available: true, auth: null });
    const signIn = { code: 'UNAUTHENTICATED', error: 'Sign in again to import your logbook.' };

    const expired = await server.post(path, file);
    expect(expired.status).toBe(401);
    expect(await expired.json()).toEqual(signIn);

    const anonymous = await fetch(server.origin + path, { method: 'POST', body: '{}' });
    expect(anonymous.status).toBe(401);
    expect(await anonymous.json()).toEqual(signIn);
  });

  it('blames the connection for a body that was cut off, without quoting it', async () => {
    expect(await refusal(path, '{"data":{"user":{"username":"clim')).toEqual({
      status: 400,
      code: 'BAD_USER_INPUT',
      error: "Your file didn't arrive in one piece, so check your connection and import it again.",
    });
  });

  it('asks for the right file when this is no logbook at all', async () => {
    expect(await refusal(path, '')).toEqual({
      status: 400,
      code: 'BAD_USER_INPUT',
      error: "This doesn't look like a logbook export, so check that you picked the right file.",
    });
  });
});

it('answers a file that is too big once the client has sent all of it', async () => {
  const megabyte = 1024 * 1024;
  // By hand, because `fetch` in Node reads an early answer. A client that sends its
  // whole body first only gets one if the server takes all of it in.
  const socket = connect(server.port, '127.0.0.1').pause();
  socket.write(
    `POST /moonboard HTTP/1.1\r\nHost: backend\r\nAuthorization: Bearer climber-1\r\nContent-Length: ${60 * megabyte}\r\n\r\n`,
  );
  await new Promise<void>((resolve) => socket.write(Buffer.alloc(60 * megabyte, 'x'), () => resolve()));
  const answer = await new Promise<string>((resolve) =>
    socket.once('data', (chunk) => resolve(String(chunk))).resume(),
  );
  socket.destroy();

  expect(answer).toMatch(/^HTTP\/1\.1 413 /);
  expect(JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1))).toEqual({
    code: 'PAYLOAD_TOO_LARGE',
    error: 'This file is too big to import: the limit is 25 MB.',
  });
});

describe('what is wrong with the file', () => {
  const longName = '\u{1F9D7}'.repeat(2001);

  it.each([
    {
      problem: 'a value of the wrong type',
      path: '/aurora',
      body: auroraFile({ ascents: [auroraAscent, { ...auroraAscent, angle: 'steep' }] }),
      error: 'We couldn\'t read the ascent of "Proj" in this file: "angle" should be a number.',
    },
    {
      problem: 'a missing value',
      path: '/aurora',
      body: auroraFile({ attempts: [{ ...auroraAscent, climbed_at: undefined }] }),
      error: 'We couldn\'t read the attempt on "Proj" in this file: "climbed_at" is missing.',
    },
    {
      problem: 'a row without a name',
      path: '/aurora',
      body: auroraFile({ ascents: [{ ...auroraAscent, climb: undefined }] }),
      error: 'We couldn\'t read one of the ascents in this file: "climb" is missing.',
    },
    {
      problem: 'a row that is not a row',
      path: '/aurora',
      body: auroraFile({ circuits: ['warm up'] }),
      error: "We couldn't read one of the circuits in this file.",
    },
    {
      problem: 'something deep inside a row',
      path: '/aurora',
      body: auroraFile({ climbs: [{ ...auroraClimb, holds: [{ x: 1, y: 2 }] }] }),
      error: 'We couldn\'t read the climb "Proj" in this file: "holds" isn\'t something we can read.',
    },
    {
      problem: 'a climb name past the maximum',
      path: '/aurora',
      body: auroraFile({ climbs: [{ ...auroraClimb, name: longName }] }),
      error: `We couldn't read the climb "${'\u{1F9D7}'.repeat(60)}…" in this file: "name" is longer than 2,000 characters.`,
    },
    {
      problem: 'a list that is not a list',
      path: '/aurora',
      body: auroraFile({ ascents: 'none' }),
      error: 'We couldn\'t read this file: "ascents" should be a list.',
    },
    {
      problem: 'no account name',
      path: '/aurora',
      body: auroraFile({ user: {} }),
      error: 'We couldn\'t read this file: "username" is missing.',
    },
    {
      problem: 'a CSV value past the maximum',
      path: '/moonboard',
      body: moonBoardFile({ comment: 'x'.repeat(2001) }),
      error: 'We couldn\'t read line 14 in this file: "comment" is longer than 2,000 characters.',
    },
    {
      problem: 'a CSV value out of range',
      path: '/moonboard',
      body: moonBoardFile({ rating: 9 }),
      error: 'We couldn\'t read line 14 in this file: "rating" isn\'t something we can read.',
    },
    {
      problem: 'a CSV line without a problem',
      path: '/moonboard',
      body: moonBoardFile({ name: undefined }),
      error: "We couldn't read line 14 in this file: it needs a ProblemId or a Name.",
    },
  ])('names $problem', async ({ path, body, error }) => {
    expect(await refusal(path, body)).toEqual({ status: 400, code: 'BAD_USER_INPUT', error });
    expect(mocks.importAurora).not.toHaveBeenCalled();
    expect(mocks.importMoonBoard).not.toHaveBeenCalled();
  });
});
