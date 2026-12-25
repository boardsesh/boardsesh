/**
 * Arguments that make a line hard to print without the values of a failed query
 * (#9165): objects that print themselves, that can't be read, and large ones. A
 * line comes out, and says what it said before.
 */
import util from 'node:util';
import vm from 'node:vm';
import { withoutQueryValues } from '@boardsesh/db/client/redact-log-values';
import { DrizzleQueryError } from 'drizzle-orm/errors';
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
  tooLarge,
  unknownWording,
  unreadable,
  userId,
} from './helpers/failed-insert';

const NEUTRAL = 'This log line could not be printed safely';

/** Leaves its secret out of JSON. */
class Token {
  readonly id = 'token-1';
  constructor(readonly secret: string) {}
  toJSON(): object {
    return { id: this.id };
  }
}

/** Reads a private field, which a copy does not have, to print itself. */
class Lease {
  readonly #owner = 'worker-3';
  constructor(readonly lastError?: Error) {}
  [util.inspect.custom](): string {
    return `Lease of ${this.#owner}, ${String(this.lastError)}`;
  }
}

/** Prints a promise of its own. */
class Upload {
  constructor(readonly done: Promise<unknown>) {}
  [util.inspect.custom](): string {
    return `Upload ${util.inspect(this.done)}`;
  }
}

/** The best of three goes: the machine can be busy. */
function shortestTime(run: () => void): number {
  const times = [1, 2, 3].map(() => {
    const start = performance.now();
    run();
    return performance.now() - start;
  });
  return Math.min(...times);
}

describe.each(logFormats)('a %s line', (nodeEnv) => {
  it('prints what is beside a failed query as it always did', () => {
    const token = new Token('hidden');
    const line = lineOf(nodeEnv, (logger) =>
      logger.error('failed', { error: failedInsert(), token, lease: new Lease(), at: new Date(0) }),
    );
    expectNoValues(line);
    expect(line).toContain('values ($1, $2)');
    expect(line).toContain('"token":{"id":"token-1"}');
    expect(line).toContain('Lease of worker-3, undefined');
    expect(line).toContain('"at":"1970-01-01T00:00:00.000Z"');
  });

  it('shows no more of an object that prints itself when a value is in it', () => {
    const job = { secret: 'hidden', lastError: failedInsert(), toJSON: () => ({ lastError: job.lastError }) };
    const line = lineOf(nodeEnv, (logger) => logger.error('failed', { job, lease: new Lease(failedInsert()) }));
    expectNoValues(line);
    expect(line).not.toContain('hidden');
    expect(line).toContain('values ($1, $2)');
  });

  it('reads an object whose toJSON returns one with a toJSON', () => {
    const job = {
      id: 'job-1',
      toJSON(): object {
        return { ...this, printed: true };
      },
    };
    expect(lineOf(nodeEnv, (logger) => logger.info('saved', { job }))).toContain('{"id":"job-1","printed":true}');

    // JSON does call it where the same object is printed in its own right.
    const last = { toJSON: () => ({ reason: failedInsert().message }) };
    const line = lineOf(nodeEnv, (logger) =>
      logger.info('saved', { job: { toJSON: () => last }, queue: { jobs: [{ last }] } }),
    );
    expectNoValues(line);
    expect(line).toContain('params: [redacted]');
  });

  it('comes out without its text for an object that is made anew on every read', () => {
    const next = (): object => ({ toJSON: () => ({ next: next() }) });
    expect(lineOf(nodeEnv, (logger) => logger.info('saved', { attempt: 3, job: next() }))).toContain(NEUTRAL);
  });

  it.each([
    ['a promise', (logger: Logger, settled: Promise<unknown>) => logger.error('failed:', settled)],
    [
      // Of postgres.js: a promise with the values in a field of its own.
      'a query in the metadata',
      (logger: Logger, settled: Promise<unknown>) =>
        logger.error('failed', { query: Object.assign(settled, { args: [userId, email] }) }),
    ],
  ])('does not show what %s settled with', async (_name, log) => {
    const settled = Promise.reject(failedInsert());
    await settled.catch(() => {});
    const line = lineOf(nodeEnv, (logger) => log(logger, settled));
    expectNoValues(line);
    expect(line).toContain('Promise {}');
  });

  it('does not show what a promise settled with that an object prints itself', async () => {
    const settled = Promise.reject(failedInsert());
    await settled.catch(() => {});
    expect(util.inspect(new Upload(settled))).toContain(email);
    for (const job of [new Upload(settled), { last: new Upload(settled) }, { [Symbol('done')]: settled }]) {
      expectNoValues(lineOf(nodeEnv, (logger) => logger.info('uploaded', { job })));
    }
  });

  it.each([
    ['a response', () => new Response('no', { status: 503, statusText: 'Busy' }), "status: 503, statusText: 'Busy'"],
    ['a request', () => new Request('https://example.org/a', { method: 'POST', body: 'a' }), "method: 'POST'"],
    ['a stream', () => new Response('no').body, "state: 'readable'"],
  ])('prints %s with a promise it does not show as it always did', (_name, make, shown) => {
    const part = make();
    const printed = (line: string) => line.replaceAll('\\"', '"');
    expect(printed(lineOf(nodeEnv, (logger) => logger.info('fetched', { part })))).toContain(shown);
    const error = Object.assign(new Error('Request failed'), { part });
    expect(printed(lineOf(nodeEnv, (logger) => logger.error('failed', { error })))).toContain(shown);
    const line = lineOf(nodeEnv, (logger) => logger.error('failed', { part }, failedInsert()));
    expect(printed(line)).toContain(shown);
    expectNoValues(line);
  });

  it('covers every driver error of a long list', () => {
    const reasons = (list: string) =>
      Array.from({ length: 80 }, (_unused, index) => unknownWording(`${list}-${index} ${email}`));
    const line = lineOf(nodeEnv, (logger) => logger.error('failed', { first: reasons('a'), second: reasons('b') }));
    expectNoValues(line);
    expect(line).toContain('at unknownWording (');
  });

  it('covers the named fields of an array, as a match has', () => {
    const line = lineOf(nodeEnv, (logger) =>
      logger.info('read', { parts: [/Failed \w+/.exec(String(failedInsert()))] }),
    );
    expectNoValues(line);
    expect(line).toContain('Failed query');
  });

  it('covers an error from another realm, which is not an instance of Error here', () => {
    const { message } = failedInsert();
    const foreign = vm.runInNewContext('new Error(message)', { message }) as Error;
    expect(foreign instanceof Error).toBe(false);
    const line = lineOf(nodeEnv, (logger) => logger.error('failed', { foreign }));
    expectNoValues(line);
    expect(line).toContain('params: [redacted]');
  });

  it('covers a wording it does not know in an object beside the driver error, a Map too', () => {
    const { message } = unknownWording();
    const line = lineOf(nodeEnv, (logger) =>
      logger.error('failed', { reasons: { last: message }, seen: new Map([['last', message]]) }, unknownWording()),
    );
    expectNoValues(line);
    expect(line).toContain('text search configuration "[redacted]" does not exist'.replaceAll('"', '\\"'));

    // The same driver error as plain fields, without a stack.
    const reason = { severity: 'ERROR', code: '42704', message };
    expectNoValues(lineOf(nodeEnv, (logger) => logger.error(`failed: ${message}`, { reason })));
  });

  it('drops the frames when a value is printed behind the message', () => {
    // The message was shortened after V8 had printed the stack.
    const failure = new Error(`Save failed\n    at step 2: ${failedInsert().message}`);
    expect(failure.stack).toContain(email);
    failure.message = 'Save failed';
    const line = lineOf(nodeEnv, (logger) => logger.error('failed:', failure));
    expectNoValues(line);
    expect(line).toContain('failed: Save failed Error: Save failed');
  });

  it.each([
    ['a buffer', '<Buffer 00 00', () => Buffer.alloc(5 * 1024 * 1024)],
    [
      'the failures of a batch',
      'insert into "ticks" values ($1',
      () => {
        const query = `insert into "ticks" values ${'($1, $2, $3), '.repeat(7000)}`;
        return Array.from({ length: 100 }, (_unused, row) => {
          const message = `invalid input syntax for type uuid: "${row} ${email}"`;
          const cause = new PostgresError({ severity: 'ERROR', code: '22P02', message });
          const failure = new DrizzleQueryError(query, [row, email], cause);
          // Reading a stack for the first time is slow in a test: Vitest maps its lines.
          expect(`${failure.stack}${cause.stack}`).toContain(email);
          return failure;
        });
      },
    ],
  ])('prints the error with %s beside it', (_name, printed, large) => {
    const failure = failedInsert();
    expect(failure.stack).toContain(email);
    const argument = large();
    let line = '';
    const time = shortestTime(() => {
      line = lineOf(nodeEnv, (logger) => logger.error('import failed:', failure, argument));
    });
    expect(time).toBeLessThan(1500);
    expectNoValues(line);
    expect(line).toContain('values ($1, $2)');
    expect(line.replaceAll('\\"', '"')).toContain(printed);
  });
});

describe.each(logFormats)('a %s line that cannot be printed', (nodeEnv) => {
  const job = () => unreadable({}, 'reason');
  const failsToPrint = {
    [util.inspect.custom]() {
      throw new Error(email);
    },
  };

  /** Logs `failure`, and hands back the one line and the one error Sentry gets. */
  function reported<TError extends Error>(failure: TError, log: (logger: Logger, failure: TError) => void) {
    const capture = vi.fn();
    const { lines, logger } = capturingLogger(nodeEnv, [
      new SentryWinstonTransport({ nodeEnv: 'production', capture }),
    ]);
    log(logger, failure);

    expect(lines).toHaveLength(1);
    expectNoValues(lines[0]);
    expect(lines[0]).toContain('error');
    expect(capture).toHaveBeenCalledOnce();
    const [error, { extra }] = capture.mock.calls[0] as [Error, { extra: { logMessage: string } }];
    expectNoValues(extra.logMessage);
    return { line: lines[0], error };
  }

  const shapes: Array<[string, (logger: Logger, failure: Error) => void]> = [
    ['metadata cannot be read', (logger, failure) => logger.error(`for ${email}`, { job: job() }, failure)],
    ['first argument cannot be read', (logger, failure) => logger.error(`for ${email}`, job(), failure)],
    ['argument in front of it cannot be printed', (logger, failure) => logger.error('no', { failsToPrint }, failure)],
    [
      'metadata it is in cannot be read',
      (logger, failure) => logger.error(`for ${email}`, unreadable({ error: failure }, 'reason')),
    ],
    ['error is logged alone and frozen', (logger, failure) => logger.error(Object.freeze(failure))],
    [
      'child logger is given a frozen error',
      (logger, failure) => logger.child({ queue: 'import' }).error(Object.freeze(failure)),
    ],
  ];

  it.each(shapes)('has what the error says, does not throw and still reports, when the %s', (_name, log) => {
    const failure = failedInsert();
    const { line, error } = reported(failure, log);
    expect(line).toContain(NEUTRAL);
    expect(line).toContain('values ($1, $2)');
    expect(error).toBe(failure);

    const ordinary = new Error('Queue is full');
    const other = reported(ordinary, log);
    expect(other.line).toContain(NEUTRAL);
    expect(other.line).toContain('Queue is full');
    expect(other.error).toBe(ordinary);
  });

  const waysToPass: Array<[string, (logger: Logger, failure: Error) => void]> = [
    ['behind the message', (logger, failure) => logger.error('failed:', failure)],
    ['in the metadata', (logger, failure) => logger.error('failed', { error: failure })],
    ['alone', (logger, failure) => logger.error(failure)],
  ];

  describe.each(waysToPass)('with the error %s', (_name, log) => {
    it.each([
      ['has a field that cannot be read', () => unreadable(failedInsert(), 'reason')],
      ['has too much in it', () => tooLarge(failedInsert())],
    ])('keeps the SQL, the SQLSTATE and the frames when the error %s', (_reason, make) => {
      const failure = make();
      const { line, error } = reported(failure, log);
      expect(line).toContain(NEUTRAL);
      expect(line).toContain('values ($1, $2)');
      expect(line).toContain('duplicate key value violates unique constraint');
      expect(line).toContain('"code":"23505"');
      expect(line).toContain('at failedInsert (');
      expect(error).toBe(failure);
    });

    it.each(['cause', 'message', 'stack'])('comes out without its text when its %s cannot be read', (field) => {
      const { line, error } = reported(unreadable(failedInsert(), field), log);
      expect(line).toContain(NEUTRAL);
      expect(line).not.toContain('insert into');
      // Sentry can't read the error either, so it gets one that says so.
      expect(error.message).toBe(NEUTRAL);
    });
  });

  it('does not print what it was not read for', () => {
    const items = [...Array.from({ length: 100_001 }, () => ({})), { last: failedInsert() }];
    const line = lineOf(nodeEnv, (logger) => logger.error('failed', { items }));
    expectNoValues(line);
    expect(line).toContain(NEUTRAL);
  });

  it('has the stack for a caller that asks for no more', () => {
    const stack = String(new LoggedStack(tooLarge(failedInsert())));
    expectNoValues(stack);
    expect(stack).toContain('values ($1, $2)');
    expect(stack).toContain('at failedInsert (');
    expect(String(new LoggedStack(unreadable(failedInsert(), 'cause')))).toBe('This error could not be printed safely');
  });

  it('keeps the numbers and the booleans', () => {
    const line = lineOf(nodeEnv, (logger) =>
      logger.error(`failed for ${email}`, { attempt: 3, retry: true, job: job(), name: email }),
    );
    expectNoValues(line);
    expect(line).toContain('"attempt":3');
    expect(line).toContain('"retry":true');
  });

  it('goes back to the logger it was called on', () => {
    const { lines, logger } = capturingLogger(nodeEnv);
    const child = logger.child({ queue: 'import' });
    expect(child.error('failed', job())).toBe(child);
    child.info('next');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('import');
  });
});

describe('withoutQueryValues', () => {
  it('copies only what leads to a value', () => {
    const beside = { id: 1 };
    const record = { beside, failures: [{ beside, error: failedInsert() }], userId };
    const copy = withoutQueryValues(record);
    expect(copy).not.toBe(record);
    expect(copy.beside).toBe(beside);
    expect(copy.failures[0]).not.toBe(record.failures[0]);
    expect(copy.failures[0].beside).toBe(beside);
    expect(copy.failures[0].error).toMatchObject({ query: insertUser, params: '[redacted]' });
    expect(record.failures[0].error.params).toEqual([userId, email]);
  });

  it.each<[string, (index: number) => Error]>([
    ['failed query', (index) => failedInsert([index, email])],
    ['driver error', (index) => unknownWording(`${index} ${email} ${'a'.repeat(200)}`)],
  ])('keeps the frames of the last %s in a long list', (_name, make) => {
    const failures = Array.from({ length: 150 }, (_unused, index) => make(index));
    const last = withoutQueryValues({ failures }).failures.at(-1);
    expectNoValues(util.inspect(last));
    expect(last?.stack).toContain('[redacted]');
    expect(last?.stack).toMatch(/\n +at (?:failedInsert|unknownWording) \(/);
  });

  it('hands back a line with a promise in it that is not printed', () => {
    const logged = { response: new Response('no') };
    expect(withoutQueryValues(logged)).toBe(logged);
  });

  it.each<[string, (part: PropertyDescriptor) => Record<symbol, unknown>]>([
    ['an inherited field', (part) => Object.create(Object.defineProperty({}, 'state', { ...part, enumerable: true }))],
    ['a hidden symbol', (part) => Object.defineProperty({}, Symbol.for('state'), part)],
  ])('reads %s only of an object that prints itself', (_name, make) => {
    const job = make({ value: failedInsert().message });
    job[util.inspect.custom] = () => `Job ${String(job['state' as never] ?? job[Symbol.for('state')])}`;
    expect(util.inspect({ job })).toContain(email);
    expectNoValues(util.inspect(withoutQueryValues({ job })));

    const read = vi.fn();
    const logged = { job: make({ get: read }) };
    expect(withoutQueryValues(logged)).toBe(logged);
    expect(read).not.toHaveBeenCalled();
  });

  it('cleans what a getter makes anew each time', () => {
    const record = {
      get last() {
        return { error: failedInsert() };
      },
    };
    expectNoValues(util.inspect(withoutQueryValues(record), { depth: 9 }));
  });
});
