import { GraphQLOperationError } from '@boardsesh/graphql-client';
import type { ClientError } from 'graphql-request';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportError, reportHandledError } from '../../error-reporting';
import { captureToSentry } from '../../sentry';
import { renamedWords, textWithoutRequest, UNREADABLE, valueWithoutRequest, withoutRequest } from '../without-request';
import { answered, NOTE, PRIVATE, refusedWith, variables } from './helpers/failing-server';

vi.mock('../../sentry', () => ({ captureToSentry: vi.fn(), addBreadcrumbToSentry: vi.fn() }));

const CLEAN = 'GraphQL ReportClimber failed: INTERNAL_SERVER_ERROR';
let refusal: ClientError;
beforeAll(async () => {
  refusal = await refusedWith('INTERNAL_SERVER_ERROR');
});
beforeEach(() => vi.mocked(captureToSentry).mockClear());

/** Everything in an error and in the errors inside it, own properties and all. */
const allOf = (error: unknown): string => {
  if (!(error instanceof Error)) {
    return JSON.stringify(error) ?? '';
  }
  const { name, message, stack, cause, errors } = error as Error & { errors?: unknown[] };
  return [name, message, stack, JSON.stringify(error), allOf(cause), ...(errors ?? []).map(allOf)].join('\n');
};
const cleaned = (error: Error) => {
  const clean = withoutRequest(error) as Error & { errors: Error[]; cause: Error };
  expect(allOf(clean)).not.toMatch(PRIVATE);
  return clean;
};

describe('an error around a failed request', () => {
  it('keeps its own words, and the cause is without the request', () => {
    const { message, cause } = cleaned(new Error('Could not sync', { cause: refusal }));
    expect([message, cause.message]).toEqual(['Could not sync', CLEAN]);
  });

  it('does so however deep it is, and among several', () => {
    const inner = new TypeError(`Tick 3: ${refusal.message}`, { cause: refusal });
    const outer = cleaned(new AggregateError([new Error('disk full'), inner], 'Two failed'));
    expect([outer.name, outer.message]).toEqual(['AggregateError', 'Two failed']);
    expect(outer.errors.map(String)).toEqual(['Error: disk full', `TypeError: Tick 3: ${CLEAN}`]);
    expect(outer.errors[1].cause).toMatchObject({ message: CLEAN });
  });

  it('is cleaned where Sentry looks, also when it is in there once more, too deep to look', () => {
    const inBoth = new Error('Tick 3', { cause: refusal });
    let deep: Error = inBoth;
    for (let above = 0; above < 7; above += 1) {
      deep = new Error('above', { cause: deep });
    }
    const outer = withoutRequest(new AggregateError([inBoth], 'Two failed', { cause: deep })) as AggregateError;
    expect(allOf(outer.errors[0])).not.toMatch(PRIVATE);
  });

  it('is also cleaned when only its words were made from it', () => {
    expect(cleaned(new Error(refusal.message)).message).toBe(CLEAN);
    expect(cleaned(new Error(`Sync failed: ${refusal.message}`)).message).toBe(`Sync failed: ${CLEAN}`);
    expect(cleaned(new Error(`Sync failed: ${String(refusal)}`)).message).toBe(`Sync failed: Error: ${CLEAN}`);
    expect(cleaned(new Error(JSON.stringify(refusal))).message).toBe(CLEAN);
    const words = refusal.response.errors?.[0]?.message;
    expect(cleaned(new Error(`Sync failed: ${words}`, { cause: refusal })).message).toBe(`Sync failed: ${CLEAN}`);
    const overSocket = new GraphQLOperationError([{ message: NOTE }], 'JoinSession');
    const wrapped = new Error(`Join failed: ${overSocket.message}`, { cause: overSocket });
    expect(cleaned(wrapped).message).toBe('Join failed: GraphQL JoinSession failed: no code');
  });

  it('gives nothing away when the words were cut short', () => {
    const { message } = refusal;
    for (let end = message.indexOf('"response":') + 11; end < message.length; end += 1) {
      expect(cleaned(new Error(`Sync failed: ${message.slice(0, end)}`)).message).toBe('GraphQL request failed');
    }
    expect(cleaned(new Error(`${message} and ${message}`)).message).toBe('GraphQL request failed');
  });

  it('still says where it was thrown', () => {
    const wrapper = new Error(`Sync failed: ${refusal.message}`, { cause: refusal });
    const frames = (error: Error) => (error.stack ?? '').split('\n').slice(1);
    const clean = cleaned(wrapper);
    expect(frames(clean)).toEqual(frames(wrapper));
    expect(frames(clean.cause)).toEqual(frames(refusal));
    expect(frames(clean).length).toBeGreaterThan(1);
  });

  it('has no request left in its stack when the message was changed after it was made', async () => {
    const [cut, replaced] = await Promise.all([refusedWith('FORBIDDEN'), refusedWith('FORBIDDEN')]);
    const request = cut.message.slice(cut.message.indexOf('{"response":'));
    // The stack is written when somebody first reads it, here and on a phone.
    expect([cut.stack, replaced.stack]).toEqual(Array(2).fill(expect.stringContaining(request)));
    cut.message = cut.message.slice(0, -request.length);
    replaced.message = 'Could not save';
    expect([cleaned(cut).message, cleaned(replaced).message]).toEqual(
      Array(2).fill('GraphQL ReportClimber failed: FORBIDDEN'),
    );
    const wrapper = new Error(`Sync failed: ${refusal.message}`);
    expect(wrapper.stack).toContain(request.slice(0, 12));
    wrapper.message = 'Sync failed';
    const clean = cleaned(wrapper);
    expect(clean.message).toBe('Sync failed');
    expect(clean.stack).toContain('\n    at ');
  });

  it.each(['FORBIDDEN', 'response', 'input', 'note', 'Error', '{', 'x'])(
    'has none of it either when the new message is a word of the request: %s',
    async (word) => {
      const failed = await refusedWith('FORBIDDEN');
      const wrapper = new Error(`Sync failed: ${failed.message}`);
      const overSocket = new GraphQLOperationError([{ message: `${word}\n${NOTE} ${word}\n${NOTE}` }], 'Join');
      for (const error of [failed, wrapper, overSocket]) {
        const frames = (error.stack ?? '').split('\n').filter((line) => line.startsWith('    at '));
        expect(frames.length).toBeGreaterThan(0);
        error.message = word;
        expect((cleaned(error).stack ?? '').split('\n').slice(1)).toEqual(frames);
      }
    },
  );

  it('keeps every line that says where, and no line of the message that looks like one', () => {
    const where = '\n    at join (app.js:1:2)\n    ... skipping 40 frames\n    at drain (app.js:3:4)';
    const withStack = (message: string, stack: string) =>
      Object.assign(new GraphQLOperationError([{ message }], 'JoinSession'), { stack });
    const climbers = `No\n    at ${NOTE}`;
    const clean = 'GraphQLOperationError: GraphQL JoinSession failed: no code';
    expect(cleaned(withStack(climbers, `Error: ${climbers}${where}`)).stack).toBe(`${clean}${where}`);
    expect(cleaned(withStack(climbers, `Error: ${climbers}`)).stack).toBe(clean);
    expect(cleaned(withStack(climbers, `Error: ${climbers}${where}\nCaused by: x`)).stack).toBe(
      `${clean}${where}\nCaused by: x`,
    );
    // Safari has its own way to write them, without the message.
    expect(cleaned(withStack(climbers, 'join@app.js:1:2')).stack).toBe('join@app.js:1:2');
  });

  it.each(['\n    at x'.repeat(20_000), '\n'.repeat(100_000), `\n at ${' '.repeat(100_000)}`])(
    'takes no time on a very long stack: %#',
    (lines) => {
      const long = Object.assign(new Error('changed', { cause: refusal }), { stack: `Error: a${lines}\nend` });
      const start = performance.now();
      cleaned(long);
      // It was seconds with one pattern for all the lines.
      expect(performance.now() - start).toBeLessThan(500);
    },
  );

  it('is the same error when no request is in it, also when it goes round in a circle', () => {
    const plain = new AggregateError([new Error('one')], 'plain', { cause: new Error('two') });
    expect(withoutRequest(plain)).toBe(plain);
    const [first, second] = [new Error('first'), new Error('second')];
    [first.cause, second.cause] = [second, first];
    expect(withoutRequest(first)).toBe(first);
    second.cause = refusal;
    expect(cleaned(first).cause.cause).toMatchObject({ message: CLEAN });
    for (const other of [null, undefined, 7, 'lost', { code: 4 }]) {
      expect(withoutRequest(other)).toBe(other);
    }
    expect(withoutRequest(Object.assign(new Error(), { message: undefined }))).toBeInstanceOf(Error);
  });
});

describe('what is attached to a report', () => {
  it('is without the request too', () => {
    const words = refusal.response.errors?.[0]?.message;
    // As `offline-sync-adapter` does it: a wrapper with the error as its cause, and its words next to it.
    reportHandledError(new Error('Tick never left', { cause: refusal }), {
      tags: { source: 'offline-sync', last: `${refusal.name}: ${refusal.message}` },
      extra: { errorMessage: refusal.message, words, attempts: 5, tried: [{ error: refusal, at: 'drain' }] },
    });
    const [error, context] = vi.mocked(captureToSentry).mock.calls[0];
    expect(allOf(error)).not.toMatch(PRIVATE);
    expect(allOf(context)).not.toMatch(PRIVATE);
    expect(context).toEqual({
      level: 'error',
      tags: { source: 'offline-sync', last: `Error: ${CLEAN}` },
      extra: { errorMessage: CLEAN, words: CLEAN, attempts: 5, tried: [{ error: expect.any(Error), at: 'drain' }] },
    });
  });

  it('is found once the SDK has made plain objects of it, and once somebody has made text of that', () => {
    const { name, message, stack, response, request } = refusal;
    const plain = { name, message, stack, response, request };
    expect(valueWithoutRequest({ failed: plain })).toEqual({ failed: CLEAN });
    expect(valueWithoutRequest({ said: JSON.stringify({ why: refusal.message }) })).toEqual({
      said: 'GraphQL request failed',
    });
    const {
      message: words,
      graphqlErrors,
      operationName,
    } = new GraphQLOperationError([{ message: NOTE }], 'JoinSession');
    expect(valueWithoutRequest({ failed: { message: words, graphqlErrors, operationName } })).toEqual({
      failed: 'GraphQL JoinSession failed: no code',
    });
  });

  it('has none of the words of the server, whichever of its errors they are from', async () => {
    const error = await answered([{ message: 'No' }, { message: NOTE }]);
    const renamed = renamedWords(error, withoutRequest(error));
    expect(valueWithoutRequest(['No', NOTE], renamed)).toEqual(
      Array(2).fill('GraphQL ReportClimber failed: status 200'),
    );
  });

  it('may hold itself', () => {
    const extra: Record<string, unknown> = { why: refusal.message };
    extra.self = extra;
    expect(valueWithoutRequest(extra)).toEqual({ why: CLEAN, self: '[Circular]' });
  });
});

describe('a text without its request', () => {
  it('keeps what was around it: our own words, and the stack', () => {
    const line = `[global-error-capture] FATAL: ${refusal.message} (2)\n    at drain (app.js:1:2)`;
    expect(textWithoutRequest(line)).toBe(`[global-error-capture] FATAL: ${CLEAN} (2)\n    at drain (app.js:1:2)`);
  });

  it('has no value that GraphQL refused', () => {
    const refused = `Failed: Variable "$input" got invalid value ${JSON.stringify(variables.input)}; Field "x" is not defined by type "Y".`;
    expect(textWithoutRequest(refused)).toBe(
      'Failed: Variable "$input" got an invalid value: Field "x" is not defined by type "Y"',
    );
  });

  it('is the same when there is none in it', () => {
    const text = 'Request failed: {"answer":{"status":500}}\nresponse: none';
    expect(textWithoutRequest(text)).toBe(text);
  });
});

describe('what cannot be read', () => {
  const thrower = () => {
    throw new Error(NOTE);
  };
  const withThrowing = (part: string) => Object.defineProperty(new Error('a'), part, { get: thrower });
  const revoked = () => {
    const { proxy, revoke } = Proxy.revocable({}, {});
    revoke();
    return proxy;
  };

  it.each(['message', 'stack', 'cause', 'errors', 'response', 'graphqlErrors', 'request'])(
    'is replaced, and nothing is thrown: the %s',
    (part) => {
      const error = Object.assign(new Error('a'), part === 'request' ? { response: { status: 500 } } : {});
      expect(withoutRequest(Object.defineProperty(error, part, { get: thrower }))).toEqual(new Error(UNREADABLE));
    },
  );

  it('does not stop a report', () => {
    expect(withoutRequest(revoked())).toEqual(new Error(UNREADABLE));
    const noText = Object.assign(new Error('a'), { message: Object.create(null) as string });
    for (const error of [withThrowing('stack'), withThrowing('errors'), noText]) {
      reportError(error, { tags: { source: 'test' } });
      expect(captureToSentry).toHaveBeenLastCalledWith(new Error(UNREADABLE), { tags: { source: 'test' } });
    }
  });

  it('is all that is lost, of an error around it or of what is attached', () => {
    expect(cleaned(new Error('Could not sync', { cause: withThrowing('stack') }))).toMatchObject({
      message: 'Could not sync',
      cause: { message: UNREADABLE },
    });
    const error = new Error('a');
    const native = Object.defineProperty({}, 'handle', { enumerable: true, get: thrower });
    reportHandledError(error, { extra: { native, gone: revoked(), attempts: 2 } });
    expect(captureToSentry).toHaveBeenCalledWith(error, {
      level: 'error',
      extra: { native: UNREADABLE, gone: UNREADABLE, attempts: 2 },
    });
  });

  it('is found out about once, for errors that are in the list they share', () => {
    let reads = 0;
    const list: Error[] = [];
    for (let count = 0; count < 6; count += 1) {
      list.push(
        Object.defineProperty(new Error(`${count}`), 'errors', {
          get: () => {
            reads += 1;
            return list;
          },
        }),
      );
    }
    expect(withoutRequest(list[0])).toBe(list[0]);
    list.push(refusal);
    reportError(list[0]);
    const [sent] = vi.mocked(captureToSentry).mock.calls[0] as [AggregateError];
    expect(sent.errors.map((one: Error) => one.message)).toEqual(['0', '1', '2', '3', '4', '5', CLEAN]);
    // It was 6 to the power of 8.
    expect(reads).toBeLessThan(500);
  });
});
