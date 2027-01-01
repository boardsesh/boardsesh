/**
 * One failure in a real resolver is one report that says which field and why.
 * Runs the real schema over HTTP on a database client that fails.
 */

import * as Sentry from '@sentry/node';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  captureException: vi.fn(),
}));

// Isolate the failing resolver from the independent Redis admission check.
vi.mock('../graphql/activity-quota', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../graphql/activity-quota')>()),
  startActivityRead: async () => async () => {},
}));

vi.mock('../graphql/mask-error', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../graphql/mask-error')>()),
  shouldMaskDatabaseErrors: () => true,
}));

const { validateToken } = vi.hoisted(() => ({ validateToken: vi.fn(async () => ({ userId: 'user-1' })) }));
vi.mock('../middleware/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../middleware/auth')>()),
  validateToken,
}));

vi.mock('../services/user-activity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/user-activity')>()),
  recordUserActivity: async () => {},
}));

import { AuthAdmissionUnavailableError } from '../auth/admission-read-runner';
import { AuthCredentialRefusedError } from '../auth/human-admission';
import { db, dbRead } from '../db/client';
import { matchClimbByFrames } from '../db/queries/climbs';
import { createYogaInstance } from '../graphql/yoga';
import { logger } from '../utils/logger';
import { SentryWinstonTransport } from '../utils/sentry-transport';

const CLIMB_UUID = 'a'.repeat(32);
const TOKEN_INPUT = `sessionId: "11111111-1111-4111-8111-111111111111", token: "${'ab'.repeat(40)}"`;

const READS = [
  [
    'climb',
    `{ climb(boardName: "kilter", layoutId: 1, sizeId: 10, setIds: "1,20", angle: 40, climbUuid: "${CLIMB_UUID}") { uuid } }`,
  ],
  ['climbLogs', `{ climbLogs(input: { boardType: "kilter", climbUuid: "${CLIMB_UUID}" }) { hasMore } }`],
  [
    'followingClimbAscents',
    `{ followingClimbAscents(input: { boardType: "kilter", climbUuid: "${CLIMB_UUID}" }) { hasMore } }`,
  ],
  ['sessionGroupedFeed', '{ sessionGroupedFeed(input: { limit: 5 }) { hasMore } }'],
];
const WRITES = [
  ['registerActivityPushToken', `mutation { registerActivityPushToken(${TOKEN_INPUT}) }`],
  ['unregisterActivityPushToken', `mutation { unregisterActivityPushToken(${TOKEN_INPUT}) }`],
];

/** A Drizzle query, whatever is chained to it, that ends the way `settle` does. */
function query(settle: () => Promise<unknown>): never {
  const chain: unknown = new Proxy(() => {}, {
    get: (_target, property) =>
      property === 'then'
        ? (...handlers: Parameters<Promise<unknown>['then']>) => settle().then(...handlers)
        : () => chain,
  });
  return chain as never;
}

describe('a failure in a resolver', () => {
  const captured = vi.mocked(Sentry.captureException);
  const yoga = createYogaInstance();
  // What production attaches: it reports each error object that is logged.
  const reporting = new SentryWinstonTransport({ nodeEnv: 'production' });
  const printing = [...logger.transports];

  function printLogs(isPrinting: boolean): void {
    for (const transport of printing) {
      transport.silent = !isPrinting;
    }
  }

  beforeAll(() => {
    printLogs(false);
    logger.add(reporting);
  });
  afterAll(() => {
    logger.remove(reporting);
    printLogs(true);
  });
  beforeEach(() => captured.mockClear());
  afterEach(() => vi.restoreAllMocks());

  /** Every query fails with `error`; with `readsWork`, only a write does. */
  function failWith(error: Error, readsWork = false): void {
    const fail = () => query(() => Promise.reject(error));
    const read = () => (readsWork ? query(() => Promise.resolve([{ sessionId: 'session-1' }])) : fail());
    for (const client of [db, dbRead]) {
      vi.spyOn(client, 'select').mockImplementation(read);
      vi.spyOn(client, 'delete').mockImplementation(fail);
      vi.spyOn(client, 'transaction').mockImplementation(() => Promise.reject(error));
    }
  }

  async function run(document: string): Promise<unknown> {
    const response = await yoga.fetch('http://localhost/graphql', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer test' },
      body: JSON.stringify({ query: document }),
    });
    const { errors } = (await response.json()) as { errors: { message: string }[] };
    return errors.map(({ message }) => message);
  }

  it.each([...READS, ...WRITES])('is one report with the field and the SQLSTATE: %s', async (field, document) => {
    const driverError = Object.assign(new Error('could not extend file'), { code: '53100' });
    failWith(new DrizzleQueryError('select 1', [], driverError), document.startsWith('mutation'));

    expect(await run(document)).toEqual(['Something went wrong on our end. Please try again.']);

    expect(captured).toHaveBeenCalledTimes(1);
    expect(captured.mock.calls[0]).toEqual([
      driverError,
      expect.objectContaining({
        tags: expect.objectContaining({ source: 'graphql-yoga-mask', pgCode: '53100', graphqlField: field }),
        fingerprint: ['graphql-yoga-mask', '53100', field],
      }),
    ]);
  });

  it('is left to the answer by the read that finds a climb by its frames', async () => {
    const error = new DrizzleQueryError('select 1', [], new Error('could not extend file'));
    const errorLog = vi.spyOn(logger, 'error');
    failWith(error);
    await expect(matchClimbByFrames('kilter', 1, 'p1r12')).rejects.toBe(error);
    expect(errorLog).not.toHaveBeenCalled();
  });

  it.each([...READS, ...WRITES])(
    'is one report and one log line when our code is wrong: %s',
    async (_field, document) => {
      const mistake = new TypeError('No row to read');
      const errorLog = vi.spyOn(logger, 'error');
      failWith(mistake, document.startsWith('mutation'));

      expect(await run(document)).toEqual(['No row to read']);

      expect(captured).toHaveBeenCalledTimes(1);
      expect(captured.mock.calls[0][0]).toMatchObject({ originalError: mistake });
      const lines = errorLog.mock.calls.map((line) => line.map(String));
      expect(lines.filter(([prefix]) => prefix === '[Yoga]')).toEqual([['[Yoga]', mistake.stack]]);
    },
  );

  it('is one report and one log line when the sign-in of a request can not be read', async () => {
    const mistake = new TypeError('No token to read');
    validateToken.mockRejectedValueOnce(mistake);
    const errorLog = vi.spyOn(logger, 'error');

    expect(await run('{ __typename }')).toEqual(['No token to read']);

    expect(captured.mock.calls).toEqual([[mistake, { tags: { source: 'graphql-yoga' } }]]);
    expect(errorLog.mock.calls.map((line) => line.map(String))).toEqual([['[Yoga]', mistake.stack]]);
  });

  it.each([
    ['refused', new AuthCredentialRefusedError(), 'Authentication is required'],
    ['one we can not check', new AuthAdmissionUnavailableError(), 'Authentication is temporarily unavailable'],
  ])('is no report and no log line when that sign-in is %s', async (_label, refusal, answer) => {
    validateToken.mockRejectedValueOnce(refusal);
    const errorLog = vi.spyOn(logger, 'error');

    expect(await run('{ __typename }')).toEqual([answer]);

    expect(captured).not.toHaveBeenCalled();
    expect(errorLog).not.toHaveBeenCalled();
  });

  it('is one report by the mask when the query for that sign-in fails', async () => {
    const driverError = Object.assign(new Error('could not extend file'), { code: '53100' });
    validateToken.mockRejectedValueOnce(new DrizzleQueryError('select 1', [], driverError));
    const errorLog = vi.spyOn(logger, 'error');

    expect(await run('{ __typename }')).toEqual(['Something went wrong on our end. Please try again.']);

    expect(captured).toHaveBeenCalledTimes(1);
    expect(captured.mock.calls[0][0]).toBe(driverError);
    expect(errorLog).toHaveBeenCalledTimes(1);
  });
});
