import { GraphQLOperationError } from '@boardsesh/graphql-client';
import type { ClientError } from 'graphql-request';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportHandledError } from '../../error-reporting';
import { captureToSentry } from '../../sentry';
import { textWithoutRequest, valueWithoutRequest, withoutRequest } from '../without-request';
import { NOTE, PRIVATE, refusedWith, variables } from './helpers/failing-server';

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
