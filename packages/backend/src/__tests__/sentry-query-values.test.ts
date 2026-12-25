/**
 * What the installed Sentry SDK sends when a query fails (#9156): the SQL with
 * its placeholders, never the values. The options are the ones `instrument.ts`
 * passes, so a hook dropped there fails here, and every assertion reads the whole
 * serialized payload, so it does not matter which field a value turns up in.
 */
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { GraphQLError } from 'graphql';
import postgres from 'postgres';
import * as Sentry from '@sentry/node';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { maskDatabaseError } from '../graphql/mask-error';
import { createBackendLogger } from '../utils/logger';
import { SentryWinstonTransport } from '../utils/sentry-transport';

const initMock = vi.hoisted(() => vi.fn());
vi.mock('@sentry/node', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@sentry/node')>()),
  init: initMock,
}));
// `instrument.ts` loads .env files on import; a developer's must not reach this worker.
vi.mock('dotenv', () => ({ default: { config: vi.fn() } }));

const email = 'climber@example.com';
const userId = '6f1d2c3b-0a4e-4b57-9c1d-2e3f4a5b6c7d';
const insertUser = 'insert into "users" ("id", "email") values ($1, $2)';

type SentException = { type: string; value: string; stacktrace?: { frames: Array<Record<string, unknown>> } };
type SentPayload = Record<string, unknown> & {
  exception?: { values: SentException[] };
  extra?: Record<string, unknown>;
  fingerprint?: string[];
  tags?: Record<string, string>;
};

const sent: SentPayload[] = [];

/** The driver's own class; its typings leave out that the constructor takes the server's fields. */
const PostgresError = postgres.PostgresError as unknown as new (fields: Record<string, string>) => Error;

function uniqueViolation(): Error {
  return new PostgresError({
    severity_local: 'ERROR',
    severity: 'ERROR',
    code: '23505',
    message: 'duplicate key value violates unique constraint "users_email_unique"',
    detail: `Key (email)=(${email}) already exists.`,
    where: `unnamed portal parameter $2 = '${email}'`,
    schema_name: 'public',
    table_name: 'users',
    constraint_name: 'users_email_unique',
  });
}

function invalidUuid(): Error {
  return new PostgresError({
    severity: 'ERROR',
    code: '22P02',
    message: `invalid input syntax for type uuid: "${email}"`,
  });
}

async function sentText(): Promise<string> {
  await Sentry.flush(2000);
  expect(sent.length).toBeGreaterThan(0);
  return JSON.stringify(sent);
}

function expectNoValues(text: string): void {
  expect(text).not.toContain(email);
  expect(text).not.toContain('example.com');
  expect(text).not.toContain(userId);
}

describe('Sentry and the values of a failed query', () => {
  let options: Sentry.NodeOptions;

  beforeAll(async () => {
    await import('../instrument');
    [options] = initMock.mock.calls[0] as [Sentry.NodeOptions];
    const { init } = await vi.importActual<typeof import('@sentry/node')>('@sentry/node');
    init({
      ...options,
      dsn: 'https://public@o0.ingest.sentry.io/1',
      enabled: true,
      tracesSampler: () => 1,
      transport: () => ({
        send: async (envelope) => {
          for (const [, payload] of envelope[1] as unknown as Array<[unknown, SentPayload]>) {
            sent.push(payload);
          }
          return { statusCode: 200 };
        },
        flush: async () => true,
      }),
    });
  });

  beforeEach(async () => {
    await Sentry.flush(2000);
    sent.length = 0;
    Sentry.getIsolationScope().clear();
  });

  afterAll(async () => {
    await Sentry.close(1000);
  });

  it('sends a wrapped error with its SQL, SQLSTATE and names, and no values', async () => {
    const failure = new DrizzleQueryError(insertUser, [userId, email], uniqueViolation());
    Sentry.captureException(failure, { extra: { failure } });

    expectNoValues(await sentText());
    const [event] = sent;
    expect(event.exception?.values).toMatchObject([
      { type: 'PostgresError', value: 'duplicate key value violates unique constraint "users_email_unique"' },
      { type: 'Error', value: `Failed query: ${insertUser}\nparams: [redacted]` },
    ]);
    expect(event.extra?.failure).toMatchObject({
      query: insertUser,
      cause: {
        code: '23505',
        constraint_name: 'users_email_unique',
        table_name: 'users',
        detail: 'Key (email)=([redacted]) already exists.',
      },
    });
  });

  it('sends a raw driver error without the value in its message or detail', async () => {
    const failure = uniqueViolation();
    Sentry.captureException(failure, { extra: { failure, detail: (failure as Error & { detail: string }).detail } });
    Sentry.captureException(invalidUuid());

    expectNoValues(await sentText());
    expect(sent.map((event) => event.exception?.values[0].value)).toContain(
      'invalid input syntax for type uuid: "[redacted]"',
    );
  });

  it('follows causes, groups and a GraphQL wrapper', async () => {
    const failure = new DrizzleQueryError(insertUser, [userId, email], invalidUuid());
    Sentry.captureException(new Error('Could not save your profile', { cause: failure }));
    Sentry.captureException(new AggregateError([failure, invalidUuid()], 'Two writes failed'));
    Sentry.captureException(new GraphQLError(failure.message, { originalError: failure }));

    const text = await sentText();
    expectNoValues(text);
    expect(new Set(sent.map((event) => event.exception?.values.length))).toEqual(new Set([1, 3, 4]));
    expect(text).toContain('values ($1, $2)');
  });

  it('sends nothing from values with newlines, params: or stack-like text in them', async () => {
    const comment = `see you at ${email}\nparams: ${userId}\n    at climb (/home/${email}/a.txt:1:2)\nat (error: /box/9) ${email}`;
    Sentry.captureException(new DrizzleQueryError(insertUser, [comment, userId], invalidUuid()));

    expectNoValues(await sentText());
    const failedQuery = sent[0].exception?.values.at(-1);
    // Real frames are what Sentry groups on, so they have to survive.
    expect(failedQuery?.stacktrace?.frames.at(-1)?.filename).toContain('sentry-query-values.test.ts');
  });

  it('reads the stack of a query with long, hostile values in little time', async () => {
    const line = `${'at )'.repeat(100)}${' '.repeat(600)}x\n`;
    const start = performance.now();
    Sentry.captureException(new DrizzleQueryError(insertUser, [userId, line.repeat(200)], invalidUuid()));

    expectNoValues(await sentText());
    // Without `stackParser` in the options this takes over ten seconds.
    expect(performance.now() - start).toBeLessThan(1000);
    expect(sent[0].exception?.values.at(-1)?.stacktrace?.frames.at(-1)?.filename).toContain('sentry-query-values');
  });

  it('sends the event when a value reads as a file name the SDK cannot decode', async () => {
    // On its own the SDK throws a URIError here, out of `captureException`.
    Sentry.captureException(new DrizzleQueryError(insertUser, [userId, `meet ${email} at 100%25`]));

    expectNoValues(await sentText());
    const [failedQuery] = sent[0].exception?.values ?? [];
    expect(failedQuery.value).toBe(`Failed query: ${insertUser}\nparams: [redacted]`);
    expect(failedQuery.stacktrace?.frames.at(-1)?.filename).toContain('sentry-query-values.test.ts');
  });

  it('sends no value from an attached driver error, whatever its wording', async () => {
    // An error of `pg`, pg-boss's driver, has no `PostgresError` in its stack to go by.
    const message = `text search configuration "${email}" does not exist`;
    const reason = Object.assign(new Error(message), { severity: 'ERROR', code: '42704' });
    Sentry.addBreadcrumb({ category: 'console', message: 'search failed', data: { arguments: [reason] } });
    Sentry.captureException(new Error('Could not search'), { extra: { reason } });

    expectNoValues(await sentText());
    expect(sent[0].extra?.reason).toMatchObject({
      message: 'text search configuration "[redacted]" does not exist',
      stack: expect.stringContaining('sentry-query-values.test.ts'),
    });
  });

  it('sends logger.error and Sentry.logger lines without values', async () => {
    const failure = new DrizzleQueryError(insertUser, [userId, email], invalidUuid());
    const backendLogger = createBackendLogger({
      nodeEnv: 'production',
      loggerTransports: [new SentryWinstonTransport({ nodeEnv: 'production' })],
    });
    backendLogger.error('[updateProfile] db failure:', failure);
    backendLogger.error('[updateProfile] db failure:', invalidUuid());
    Sentry.logger.error(`save failed: ${failure.message}`, { failure, reason: invalidUuid().message });
    Sentry.logger.error(Sentry.logger.fmt`save failed: ${failure.message}`);

    const text = await sentText();
    expectNoValues(text);
    const events = sent.filter((payload) => payload.exception);
    expect(events).toHaveLength(2);
    for (const event of events) {
      expect(event.extra?.logMessage).toContain('[updateProfile] db failure:');
    }
    expect(text).toContain('save failed: Failed query: insert into');
  });

  it('sends no part of a value for a very long query through the mask, grouped as before', async () => {
    const placeholders = Array.from({ length: 1500 }, (_, index) => `$${index + 1}`).join(', ');
    const longQuery = `select "id" from "users" where "email" in (${placeholders})`;
    // Its values start just inside the 2,000 characters the mask keeps.
    const nearLimit = `select ${'"a", '.repeat(383)}"b" from "users" where "email" = $1`;
    const queries: Array<[string, string[]]> = [
      [longQuery, Array.from({ length: 1500 }, () => email)],
      [nearLimit, [userId, email]],
    ];
    for (const [query, values] of queries) {
      const failure = new DrizzleQueryError(query, values, invalidUuid());
      maskDatabaseError(new GraphQLError(failure.message, { originalError: failure, path: ['searchClimbs'] }));
    }

    expectNoValues(await sentText());
    const failedQueries = sent.map((event) => event.extra?.failedQuery);
    expect(failedQueries).toContain(`Failed query: ${longQuery}`.slice(0, 2000));
    expect(failedQueries).toContain(`Failed query: ${nearLimit}\nparams: [redacted]`);
    for (const event of sent) {
      expect(event.fingerprint).toEqual(['graphql-yoga-mask', '22P02', 'unknown']);
      expect(event.tags?.pgCode).toBe('22P02');
    }
  });

  it('sends no values in breadcrumbs, tags or spans', async () => {
    const failure = new DrizzleQueryError(insertUser, [userId, email], uniqueViolation());
    Sentry.startSpan({ name: `retry ${failure.message}` }, () => {
      Sentry.startSpan({ name: failure.message, attributes: { 'error.message': invalidUuid().message } }, (span) => {
        span.setStatus({ code: 2, message: invalidUuid().message });
      });
    });
    Sentry.addBreadcrumb({ category: 'console', message: String(failure), data: { arguments: ['boom', failure] } });
    Sentry.captureMessage(failure.message, { tags: { reason: invalidUuid().message } });

    expectNoValues(await sentText());
    expect(sent.some((payload) => payload.type === 'transaction')).toBe(true);
    expect(sent.some((payload) => Array.isArray(payload.breadcrumbs))).toBe(true);
  });

  it('cleans a span that is sent on its own, without its transaction', () => {
    const { message } = new DrizzleQueryError(insertUser, [userId, email]);
    const span = { span_id: 'a', trace_id: 'b', start_timestamp: 1, description: message, data: { reason: message } };
    const redacted = JSON.stringify(options.beforeSendSpan?.(span));
    expectNoValues(redacted);
    expect(redacted).toContain('values ($1, $2)');
  });
});
