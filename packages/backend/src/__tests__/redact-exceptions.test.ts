/**
 * Sentry reads a stack as text, message included, so a value can arrive as a
 * stack frame (#9156). The frames here come out of the SDK's own parser, and the
 * real ones are what Sentry groups on. Of the frames an event arrives with, exactly
 * those stay. Sentry stops at 50, so a value with that many lines that read as one
 * leaves an event without real frames before any of this runs.
 */
import * as Sentry from '@sentry/node';
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { GraphQLError } from 'graphql';
import { describe, expect, it } from 'vite-plus/test';
import { redactQueryValuesFromEvent } from '@boardsesh/db/client/redact-query-values';

type Frame = { filename?: string; function?: string; lineno?: number; colno?: number; module?: string };
type SentEvent = { exception: { values: Array<{ type?: string; value?: string; stacktrace?: { frames: Frame[] } }> } };

const secret = 'climber@example.com';
const insertComment = 'insert into "comments" ("body") values ($1)';
const parseStack = Sentry.defaultStackParser;

/** The event the SDK makes of an error and its causes, before any hook. */
function eventFrom(error: Error): SentEvent {
  const values: SentEvent['exception']['values'] = [];
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    values.unshift({
      type: current.name,
      value: current.message,
      stacktrace: { frames: parseStack(current.stack ?? '', 1) },
    });
  }
  return { exception: { values } };
}

function framesOf(event: SentEvent): Frame[][] {
  return event.exception.values.map(({ stacktrace }) => stacktrace?.frames ?? []);
}

function framesSent(error: Error): Frame[][] {
  return framesOf(redactQueryValuesFromEvent(eventFrom(error), { originalException: error }));
}

function invalidUuid(value: string): Error {
  const message = `invalid input syntax for type uuid: "${value}"`;
  return Object.assign(new Error(message), { code: '22P02', severity: 'ERROR' });
}

const failures: Array<[string, (value: string) => Error]> = [
  ['a failed query', (value) => new DrizzleQueryError(insertComment, [value], invalidUuid(value))],
  ['a raw driver error', invalidUuid],
  ['an outer error', (value) => new Error('Could not save', { cause: new DrizzleQueryError(insertComment, [value]) })],
  [
    'a GraphQL error with its own message',
    (value) =>
      new GraphQLError('Could not save', { originalError: new DrizzleQueryError(insertComment, [value], undefined) }),
  ],
];

const valuesLikeFrames = [
  `see you at ${secret}`,
  `x\n    at ${secret}`,
  `x\nmeet at ${secret} (native)`,
  `x\n at ${secret}.<anonymous> (native)`,
  `x\n at ${secret}.<anonymous> (<anonymous>)`,
  `x\n at Object.Module.${secret} (native)`,
  `x\n    at async Promise.all (${secret})`,
  `x\n    at climb (/home/${secret}/notes.txt:4:2)`,
  `x\n    at climb (file:///home/${secret}/a%20b.txt:4:2)`,
  `x\n    at climb (/home/${secret}%2F%C3%A9/a.txt:4:2)`,
  `x\n    at climb (app:///_next/${secret}.js:4:2)`,
  `x\n    at ${secret} (data:text/plain,x)`,
  `x\nat (error: /box/9) ${secret}`,
  `x\nat (error: /box/9) ${secret}:1:2 ${'.'.repeat(1100)})`,
  `x\n at captureException (native)\n at ${secret} (native)`,
];

describe('stack frames of a failed query', () => {
  it.each(failures)('are the same whatever the value looks like: %s', (_name, fail) => {
    // Built in one place, so only the value can make their stacks differ.
    const [plain, ...errors] = ['x', ...valuesLikeFrames].map((value) => fail(value));
    const expected = framesOf(eventFrom(plain));
    expect(expected.flat().length).toBeGreaterThan(0);
    expect(framesSent(plain)).toEqual(expected);

    for (const error of errors) {
      expect(JSON.stringify(eventFrom(error))).toContain(secret);
      const sent = framesSent(error);
      expect(JSON.stringify(sent)).not.toContain(secret);
      expect(sent).toEqual(expected);
    }
  });

  it('keep the line that says which query of a Promise.all failed', async () => {
    const saveComment = async (comment: string) => {
      await Promise.resolve();
      throw new DrizzleQueryError(insertComment, [comment]);
    };
    const saveAll = async () => await Promise.all([Promise.resolve(), saveComment(`at ${secret}`)]);
    const error: unknown = await saveAll().catch((failure: unknown) => failure);

    const [frames] = framesSent(error as Error);
    expect(frames).toContainEqual(expect.objectContaining({ function: 'Promise.all', filename: 'index 1' }));
    expect(frames.map((frame) => frame.function)).toEqual(expect.arrayContaining(['saveComment', 'saveAll']));
    expect(JSON.stringify(frames)).not.toContain(secret);
  });

  it('stay in every spelling V8 and the SDKs have for a real one', () => {
    const error = new DrizzleQueryError('select\n  created_at desc', [`x\n    at ${secret}`]);
    const [header] = (error.stack ?? '').split(/\n +at (?!climber)/);
    error.stack = [
      header,
      '    at new Session (/app/src/session.ts:1:2)',
      '    at Object.<anonymous> (file:///app/my%20dir/index.ts:3:4)',
      '    at Query.run [as then] (/app/node_modules/postgres/src/query.js:5:6)',
      '    at Array.map (<anonymous>)',
      '    at /app/packages/web/.next/server/chunks/12.js:7:8',
      '    at eval (eval at load (/app/src/load.ts:9:1), <anonymous>:1:1)',
      '    at async Promise.allSettled (index 0)',
      '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
    ].join('\n');
    const event = eventFrom(error);
    const before = framesOf(event)[0];
    // What `@sentry/nextjs` does with the build directory before `beforeSend` runs.
    for (const frame of before) {
      frame.filename = frame.filename?.replace('/app/packages/web/.next', 'app:///_next');
    }
    const valueFrame = before.find((frame) => frame.filename === secret);
    expect(before).toHaveLength(10);
    expect(valueFrame).toBeDefined();

    redactQueryValuesFromEvent(event, { originalException: error });
    // The SQL line `created_at desc` reads as a frame too, holds no value, and stays.
    expect(framesOf(event)[0]).toEqual(before.filter((frame) => frame !== valueFrame));
  });

  it('go when the stack is not there to tell the real ones', () => {
    const { message } = new DrizzleQueryError(insertComment, [secret]);
    const frames = [{ filename: '/app/a.ts', function: 'save', lineno: 1, colno: 2 }];
    const withoutHint = { exception: { values: [{ value: message, stacktrace: { frames } }] } };
    expect(framesOf(redactQueryValuesFromEvent(withoutHint))).toEqual([[]]);

    const reworded = new DrizzleQueryError(insertComment, [`at ${secret}`]);
    expect(reworded.stack).toContain(secret);
    reworded.message = 'Could not save';
    expect(framesSent(reworded)).toEqual([[]]);
  });

  it.each([
    ['in the middle of the value', (message: string) => message.slice(0, -secret.length)],
    ['to its first line', (message: string) => message.split('\n')[0]],
    ['to nothing', () => ''],
  ])('go when a message was shortened after its stack was printed: %s', (_name, shorten) => {
    const failure = new DrizzleQueryError(insertComment, [`x\n    at climb (/a:1:2)\n at ${secret} (native)`]);
    const copy = new Error(shorten(failure.message));
    copy.stack = failure.stack;
    failure.message = shorten(failure.message);
    for (const shortened of [failure, copy]) {
      expect(JSON.stringify(eventFrom(shortened))).toContain(secret);
      expect(framesSent(shortened)).toEqual([[]]);
    }
  });

  it('stay when another error of the event repeats the start of the message', () => {
    const failure = new DrizzleQueryError(insertComment, [`x\n    at ${secret}`]);
    const [start] = failure.message.split('\n');
    const around = new Error(start, { cause: failure });
    const behind = new DrizzleQueryError(insertComment, [`x\n    at ${secret}`], new Error(start));
    for (const error of [around, behind]) {
      const realFrames = framesOf(eventFrom(error)).map((frames) =>
        frames.filter((frame) => frame.filename !== secret),
      );
      expect(realFrames.every((frames) => frames.length > 0)).toBe(true);
      expect(framesSent(error)).toEqual(realFrames);
    }
  });

  it('stay when the error has no name, so its stack starts with the message', () => {
    const failure = new DrizzleQueryError(insertComment, [`x\n    at ${secret}`]);
    failure.stack = `${failure.message}\n    at save (/app/src/save.ts:1:2)`;
    expect(framesSent(failure)).toEqual([[expect.objectContaining({ function: 'save' })]]);
  });

  it('go when the value spells only a part of a real one', () => {
    const failure = new DrizzleQueryError(insertComment, ['x\n    at save (/src/save.ts:1:2)']);
    failure.stack = `Error: ${failure.message}\n    at save (/app/src/save.ts:1:23)`;
    expect(framesSent(failure)).toEqual([[expect.objectContaining({ filename: '/app/src/save.ts', colno: 23 })]]);
  });

  it('stay on every error of a group', () => {
    const writes = Array.from({ length: 40 }, (_, index) => {
      const failure = new DrizzleQueryError(insertComment, [`x\n    at ${secret}`]);
      failure.stack = `Error: ${failure.message}\n    at write${index} (/app/src/writes.ts:${index + 1}:1)`;
      return failure;
    });
    const event = { exception: { values: writes.flatMap((write) => eventFrom(write).exception.values) } };
    const originalException = new AggregateError(writes, 'Some writes failed');
    const names = framesOf(redactQueryValuesFromEvent(event, { originalException })).map((frames) =>
      frames.map((frame) => frame.function),
    );
    expect(names).toEqual(writes.map((_, index) => [`write${index}`]));
  });

  it('are left alone on an error that has nothing to do with a query', () => {
    const error = new Error(`Nobody is at ${secret}\n    at the wall`, { cause: new Error('Board not found') });
    expect(framesSent(error)).toEqual(framesOf(eventFrom(error)));

    const frames = [{ filename: '/app/a.ts', function: 'save', lineno: 1, colno: 2 }];
    const withoutHint = { exception: { values: [{ value: 'Board not found', stacktrace: { frames } }] } };
    expect(framesOf(redactQueryValuesFromEvent(withoutHint))).toEqual([frames]);
  });

  it('are found for a captured string and for an object that holds the error', () => {
    const error = new DrizzleQueryError(insertComment, [`at ${secret}`]);
    const synthetic = new Error('Sentry syntheticException');
    for (const [thrown, hint] of [
      [error, { originalException: { failure: error } }],
      [synthetic, { originalException: error.message, syntheticException: synthetic }],
    ] as const) {
      const event = eventFrom(thrown);
      event.exception.values[0].value = error.message;
      const realFrames = framesOf(event)[0].filter((frame) => frame.filename !== secret);
      redactQueryValuesFromEvent(event, hint);
      expect(framesOf(event)[0]).toEqual(realFrames);
      expect(event.exception.values[0].value).toBe(`Failed query: ${insertComment}\nparams: [redacted]`);
    }
  });
});

describe('the time it takes', () => {
  // An import takes a 200 MB body with no limit on a name, and the hook runs
  // synchronously: time that grows with the square of a value stops the replica.
  it.each([
    '(error: ',
    'at (error: ',
    '\n    at ',
    '\n    at climb (/a',
    '\n    at /a:1:1',
    ' at )',
    '"',
    'column "a" ',
    ')=(',
    'Key (',
    'params:',
    'Failed query:',
    'PostgresError: ',
    'Received type a (',
    'out of range for type a',
    ') is not present in table "a".',
  ])('stays short for a long value made of %j', (part) => {
    const value = part.repeat(Math.ceil((256 * 1024) / part.length));
    const error = new DrizzleQueryError(insertComment, [value], invalidUuid(value));
    const event = { ...eventFrom(error), extra: { logMessage: `[import] failed: ${error.message}` } };

    const start = performance.now();
    redactQueryValuesFromEvent(event, { originalException: error });
    // It takes a few milliseconds. The pattern this guards against took over five seconds.
    expect(performance.now() - start).toBeLessThan(1000);
    expect(event.extra.logMessage).toBe(`[import] failed: Failed query: ${insertComment}\nparams: [redacted]`);
  });

  it('stays short when a second value repeats the start of what Postgres said about the first', () => {
    const value = `x${'"'.repeat(64_000)}`;
    const driverError = invalidUuid(value);
    const repeated = 'invalid input syntax for type uuid: "'.repeat(14_000) + '"'.repeat(256_000);
    const error = new DrizzleQueryError(insertComment, [value, repeated], driverError);
    const event = { ...eventFrom(error), extra: { logMessage: `[import] ${driverError.message}` } };

    const start = performance.now();
    redactQueryValuesFromEvent(event, { originalException: error });
    // A plain search for the whole driver message took over ten seconds.
    expect(performance.now() - start).toBeLessThan(1000);
    expect(event.exception.values.map(({ value: sent }) => sent)).toEqual([
      'invalid input syntax for type uuid: "[redacted]"',
      `Failed query: ${insertComment}\nparams: [redacted]`,
    ]);
    expect(event.extra.logMessage).toBe('[import] invalid input syntax for type uuid: "[redacted]"');
  });

  it('stays short when an error around the query has a very long message of its own', () => {
    const error = new Error('\n    at x (/a:1:2'.repeat(500_000), {
      cause: new DrizzleQueryError(insertComment, ['x']),
    });
    const event = eventFrom(error);

    const start = performance.now();
    redactQueryValuesFromEvent(event, { originalException: error });
    expect(performance.now() - start).toBeLessThan(1000);
  });
});
