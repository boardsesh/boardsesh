/**
 * What the backend writes about a query that Postgres really refused (#9165):
 * errors made by Drizzle, postgres.js and the test database, through the logger to
 * the printed line and to Sentry. Neither has the values, both have what it takes
 * to find the bug.
 */
import * as Sentry from '@sentry/node';
import { eq, sql } from 'drizzle-orm';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { users } from '@boardsesh/db/schema';
import { db } from '../db/client';
import { SentryWinstonTransport } from '../utils/sentry-transport';
import { capturingLogger } from './helpers/captured-log';
import { captureSentry, errorEvents, type SentPayload } from './helpers/captured-sentry';

const initMock = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  init: initMock,
}));
// `instrument.ts` loads .env files on import; a developer's must not reach this worker.
vi.mock('dotenv', () => ({ default: { config: vi.fn() } }));

// Put together here because Sentry sends the source lines around a frame, and
// this file's are among them.
const email = ['failed-query', 'example.com'].join('@');
const userId = ['climber', '42'].join('-');

type FailedQuery = DrizzleQueryError & { cause: Error & { code: string; detail?: string } };

/** Runs a query that has to fail. A write in front of it is rolled back with it. */
async function failureOf(run: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<unknown>) {
  const failure: unknown = await db.transaction(run).then(
    () => undefined,
    (reason: unknown) => reason,
  );
  expect(failure).toBeInstanceOf(DrizzleQueryError);
  return failure as FailedQuery;
}

const failures: Array<{ name: string; code: string; keeps: string[]; run: () => Promise<FailedQuery> }> = [
  {
    name: 'a value in the message of Postgres',
    code: '22P02',
    keeps: ['select "id" from "users" where "users"."id"::uuid = $1', 'invalid input syntax for type uuid'],
    run: () =>
      failureOf((tx) =>
        tx
          .select({ id: users.id })
          .from(users)
          .where(eq(sql`${users.id}::uuid`, email)),
      ),
  },
  {
    name: 'a value in the detail',
    code: '23505',
    keeps: ['insert into "users" ("id"', 'values ($1, ', 'violates unique constraint "users_pkey"', 'already exists'],
    run: () =>
      failureOf(async (tx) => {
        await tx.insert(users).values({ id: email, email });
        await tx.insert(users).values({ id: email, email: `second-${email}` });
      }),
  },
];

const formats = ['production', 'development'];

describe.each(failures)('a real failed query with $name', ({ run, code, keeps }) => {
  let failure: FailedQuery;

  beforeAll(async () => {
    failure = await run();
    // The premise: the values are there to be printed.
    expect(failure.cause.code).toBe(code);
    expect(failure.message).toContain(email);
    expect(`${failure.cause.message} ${failure.cause.detail}`).toContain(email);
  });

  it.each(formats)('prints a %s line with the query, the code and the frames, without the values', (nodeEnv) => {
    const { lines, logger } = capturingLogger(nodeEnv);
    logger.error('[updateProfile] db failure:', failure);
    logger.error('[updateProfile] db failure', { userId, error: failure });
    logger.error('[updateProfile] db failure:', failure.cause);
    logger.error(failure);
    logger.warn(`[updateProfile] db failure: ${failure.message}`);
    logger.info(`[updateProfile] db failure: ${String(failure.cause)}`, { reasons: [failure.cause] });

    expect(lines).toHaveLength(6);
    const printed = lines.join('');
    expect(printed).not.toContain(email);
    expect(printed).not.toContain('example.com');
    expect(printed).toContain('params: [redacted]');
    expect(printed).toContain(code);
    expect(printed).toContain(userId);
    // Quotes inside a JSON line are escaped.
    const readable = printed.replaceAll('\\"', '"');
    for (const kept of keeps) {
      expect(readable).toContain(kept);
    }
    expect(lines[0]).toMatch(/\bat [^]*drizzle-orm/);
    expect(lines[0]).toContain('failed-query-output.test.ts');
  });

  it('leaves the error of the caller as it was', () => {
    const { logger } = capturingLogger('production');
    logger.error('[updateProfile] db failure:', failure);

    expect(failure.message).toContain(email);
    expect(failure.stack).toContain(email);
    expect(failure.params).toContain(email);
  });
});

describe('Sentry and a real failed query', () => {
  let sent: SentPayload[];

  beforeAll(async () => {
    await import('../instrument');
    sent = await captureSentry(initMock.mock.calls[0][0] as Sentry.NodeOptions);
  });

  beforeEach(async () => {
    await Sentry.flush(2000);
    sent.length = 0;
  });

  afterAll(async () => {
    await Sentry.close(1000);
  });

  it.each(failures)('gets one event per logger.error for $name, without them', async ({ run, code }) => {
    const { lines, logger } = capturingLogger('production', [new SentryWinstonTransport({ nodeEnv: 'production' })]);
    // Two failures: the SDK sends the same error only once.
    logger.error('[updateProfile] db failure:', await run());
    logger.error('[updateProfile] db failure', { userId, pgCode: code, error: await run() });
    await Sentry.flush(2000);

    const events = errorEvents(sent);
    expect(events).toHaveLength(2);
    const payloads = JSON.stringify(sent);
    expect(payloads).not.toContain(email);
    // The line has the climber's id, to look them up with. Sentry does not.
    expect(lines[1]).toContain(userId);
    expect(payloads).not.toContain(userId);
    expect(events.map((event) => event.extra?.logMessage)).toEqual([
      expect.stringMatching(/^\[updateProfile\] db failure: Failed query: [^]*\nparams: \[redacted\]$/),
      '[updateProfile] db failure',
    ]);
    for (const event of events) {
      expect(event.exception?.values.map(({ type }) => type)).toEqual(['PostgresError', 'Error']);
      expect(event.exception?.values[1].value).toMatch(/^Failed query: [^]*\$1[^]*\nparams: \[redacted\]$/);
      expect(event.exception?.values[0].stacktrace?.frames.length).toBeGreaterThan(0);
    }
  });
});
