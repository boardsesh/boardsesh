/**
 * Whatever a call site hands to the logger, the values of a failed query stay out
 * of the line (#9165). These errors are put together here, to reach every way
 * one can be passed; `failed-query-output.test.ts` has the ones Postgres makes.
 */
import util from 'node:util';
import { withoutQueryValues } from '@boardsesh/db/client/redact-log-values';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { GraphQLError } from 'graphql';
import postgres from 'postgres';
import { describe, expect, it, vi } from 'vite-plus/test';
import type { Logger } from 'winston';
import { LoggedStack } from '../utils/logged-stack';
import { SentryWinstonTransport } from '../utils/sentry-transport';
import { capturingLogger } from './helpers/captured-log';
import {
  email,
  expectNoValues,
  failedInsert,
  insertUser,
  lineOf,
  logFormats,
  PostgresError,
  uniqueViolation,
  unknownWording,
  userId,
} from './helpers/failed-insert';

class ImportJob {
  constructor(readonly lastError: Error) {}
}

/** How it is passed, the call, and what the line has to keep when that is not the SQL. */
const shapes: Array<[string, (logger: Logger) => void, string?]> = [
  ['behind the message', (logger) => logger.error('save failed:', failedInsert())],
  ['alone', (logger) => logger.error(failedInsert())],
  ['alone, as the driver threw it', (logger) => logger.error(uniqueViolation()), 'users_email_unique'],
  ['in the metadata', (logger) => logger.error('save failed', { error: failedInsert() })],
  ['deep in the metadata', (logger) => logger.warn('failed', { jobs: [{ last: { reason: failedInsert() } }] })],
  [
    'after other arguments',
    (logger) => logger.error('failed', 'twice', { tries: 2 }, failedInsert(), [failedInsert()]),
  ],
  ['for a %s in the message', (logger) => logger.error('failed: %s', failedInsert())],
  [
    'as the message',
    (logger) => logger.log({ level: 'error', message: failedInsert().message, error: failedInsert() }),
  ],
  ['on a child logger', (logger) => logger.child({ lastError: failedInsert() }).info('still failing')],
  ['by a child logger', (logger) => logger.child({ queue: 'import' }).error('failed:', failedInsert())],
  ['as a cause', (logger) => logger.error('failed:', new Error('Could not save', { cause: failedInsert() }))],
  ['in a group', (logger) => logger.error('failed', { all: new AggregateError([failedInsert(), unknownWording()]) })],
  [
    'behind a GraphQLError',
    (logger) => logger.error('failed:', new GraphQLError('No', { originalError: failedInsert() })),
  ],
  ['in text', (logger) => logger.error(`save failed: ${failedInsert().message}`)],
  ['in text that is an argument', (logger) => logger.error('save failed:', String(failedInsert()))],
  ['in text, beside the error', (logger) => logger.error(`failed: ${failedInsert().message}`, failedInsert())],
  ['inspected', (logger) => logger.error(`failed: ${util.inspect(failedInsert())}`)],
  ['as JSON', (logger) => logger.error(`failed: ${JSON.stringify({ failure: failedInsert() })}`)],
  ['as fields of an object', (logger) => logger.error('failed', { query: insertUser, params: [userId, email] })],
  [
    'as fields of an object with a shortened message',
    (logger) => logger.error('no', { message: `Failed query: ${insertUser}`, params: [userId, email] }),
  ],
  ['in a class instance', (logger) => logger.error('failed', { job: new ImportJob(failedInsert()) })],
  ['in a Map', (logger) => logger.error('failed', { [insertUser]: new Map([['last', failedInsert()]]) })],
  ['in a Set', (logger) => logger.error(insertUser, new Set([failedInsert()]))],
  ['under a symbol', (logger) => logger.error(insertUser, { [Symbol('last')]: failedInsert() })],
  [
    'by an object that says itself what to print',
    (logger) => logger.error('failed', { job: { id: 'job-1', toJSON: () => ({ last: failedInsert() }) } }),
  ],
  ['as a printed stack', (logger) => logger.error('failed:', new LoggedStack(failedInsert()))],
];

describe.each(logFormats)('a %s line about a failed query', (nodeEnv) => {
  it.each(shapes)('has its SQL and not its values, passed %s', (_name, log, kept = 'values ($1, $2)') => {
    const line = lineOf(nodeEnv, log);
    expectNoValues(line);
    expect(line).toContain(kept);
  });

  it('keeps what finds the bug: SQLSTATE, constraint, table and frames', () => {
    const line = lineOf(nodeEnv, (logger) => logger.error('save failed', { error: failedInsert() }));
    expect(line).toContain('23505');
    expect(line).toContain('users_email_unique');
    expect(line).toContain('Key (email)=([redacted]) already exists.');

    const withFrames = lineOf(nodeEnv, (logger) => logger.error('save failed:', failedInsert()));
    expect(withFrames).toContain('at failedInsert (');
  });

  it('covers a wording it does not know when the error is there to say it is from Postgres', () => {
    const failure = unknownWording();
    const line = lineOf(nodeEnv, (logger) => logger.error(`search failed: ${failure.message}`, failure));
    expectNoValues(line);
    expect(line).toContain('does not exist');
    expect(line).toContain('at unknownWording (');

    const wrapped = new GraphQLError(failure.message, { originalError: failure });
    expectNoValues(lineOf(nodeEnv, (logger) => logger.error('search failed:', wrapped)));
  });

  it('leaves the words of the caller, quoted ones too, beside the driver error', () => {
    const line = lineOf(nodeEnv, (logger) => logger.error("Could not save 'users' for `import`:", uniqueViolation()));
    expect(line).toContain("Could not save 'users' for `import`: duplicate key value violates unique constraint");
    const named = lineOf(nodeEnv, (logger) => logger.error('Step "stats" failed:', uniqueViolation()));
    expect(named.replaceAll('\\"', '"')).toContain('Step "stats" failed: duplicate key value');
  });

  it('tells the frames from a value that looks like one', () => {
    const comment = `see you at ${email}\nparams: ${userId}\n    at climb (/home/${email}/a.txt:1:2)`;
    const line = lineOf(nodeEnv, (logger) => logger.error('save failed:', failedInsert([comment])));
    expectNoValues(line);
    expect(line).not.toContain('at climb');
    expect(line).toContain('at failedInsert (');
  });

  // The same wordings as in `redact-exceptions.test.ts`.
  it.each(['(error: ', '\n    at ', '\n    at /a:1:1', '"', ')=(', 'Key (', 'params:', 'Failed query:'])(
    'keeps the SQL and leaves out a long value made of %j',
    (part) => {
      const value = part.repeat(Math.ceil((256 * 1024) / part.length));
      const cause = new PostgresError({ severity: 'ERROR', code: '22P02', message: value });
      const failure = failedInsert([value], cause);
      // Reading a stack for the first time is slow in a test: Vitest maps its lines.
      expect(`${failure.stack}${cause.stack}`).toContain(value);

      let line = '';
      // The best of three goes: the machine can be busy.
      const times = [1, 2, 3].map(() => {
        const start = performance.now();
        line = lineOf(nodeEnv, (logger) => logger.error('[import] failed:', failure));
        return performance.now() - start;
      });
      expect(Math.min(...times)).toBeLessThan(1000);
      expect(line.length).toBeLessThan(10_000);
      expect(line).toContain('values ($1, $2)');
    },
  );
});

describe('the shape of a line', () => {
  it('is the one it had, with [redacted] for a value', () => {
    const failure = failedInsert();
    const parsed = JSON.parse(lineOf('production', (logger) => logger.error('save failed:', failure))) as Record<
      string,
      unknown
    >;

    const text = `Failed query: ${insertUser}\nparams: [redacted]`;
    const stack = (failure.stack ?? '').replace(failure.message, text);
    expect(parsed).toEqual({
      level: 'error',
      message: `save failed: ${text} ${stack}`,
      query: insertUser,
      params: '[redacted]',
      cause: expect.objectContaining({ code: '23505', constraint_name: 'users_email_unique', table_name: 'users' }),
      error: { name: 'Error', message: text, stack },
      stack,
      service: 'backend',
      pid: 7,
      timestamp: expect.any(String),
    });
  });

  it('is handed on untouched when nothing in it can be a value', () => {
    const cyclic: Record<string, unknown> = { boardId: 7 };
    cyclic.self = cyclic;
    for (const record of [
      { level: 'info', message: 'Queue update for session', count: 3, nothing: null, missing: undefined },
      { level: 'error', message: 'Publish failed:', error: new Error('socket closed', { cause: new Error('gone') }) },
      { level: 'info', message: 'ready', at: new Date(0), sizes: new Map([[1, 2]]), bytes: Buffer.from('a') },
      { level: 'info', message: 'done', cyclic },
    ]) {
      expect(withoutQueryValues(record)).toBe(record);
    }
  });
});

describe('what the caller passed', () => {
  it('stays as it was, and the copy prints as the same kind of error', () => {
    const failure = failedInsert();
    const { cause } = failure;
    const metadata = { error: failure, job: { reasons: [cause] } };
    const before = util.inspect(metadata, { depth: 9, showHidden: true });

    const copy = withoutQueryValues(metadata);
    expect(util.inspect(metadata, { depth: 9, showHidden: true })).toBe(before);
    expect(copy.error).toBeInstanceOf(DrizzleQueryError);
    expect(copy.job.reasons[0]).toBeInstanceOf(postgres.PostgresError);
    expect(copy.error.cause).toBe(copy.job.reasons[0]);
    expect(Object.keys(copy.error)).toEqual(Object.keys(failure));
  });

  it('may be frozen', () => {
    const failure = Object.freeze(failedInsert());
    const line = lineOf('production', (logger) => logger.error('failed', Object.freeze({ reason: failure })));
    expectNoValues(line);
    expect(line).toContain('values ($1, $2)');
  });

  it.each([
    ['behind the message', (logger: Logger, failure: Error) => logger.error('failed:', failure)],
    ['in the metadata', (logger: Logger, failure: Error) => logger.error('failed', { userId, error: failure })],
    ['for a %s in the message', (logger: Logger, failure: Error) => logger.error('failed: %s', failure)],
  ])('reaches the Sentry transport as the live error, passed %s', (_name, log) => {
    const capture = vi.fn();
    const { lines, logger } = capturingLogger('production', [
      new SentryWinstonTransport({ nodeEnv: 'production', capture }),
    ]);
    const failure = failedInsert();
    log(logger, failure);

    expect(capture).toHaveBeenCalledOnce();
    const [reported, hint] = capture.mock.calls[0] as [unknown, { extra: { logMessage: string } }];
    expect(reported).toBe(failure);
    expect(failure.message).toContain(email);
    // Only the message goes along. The rest of the line stays in our own logs.
    expectNoValues(hint.extra.logMessage);
    expect(hint.extra.logMessage).toMatch(/^(failed|Failed query)/);
    expectNoValues(lines[0].replaceAll(`"userId":"${userId}"`, '').replaceAll(`userId: '${userId}'`, ''));
  });
});
