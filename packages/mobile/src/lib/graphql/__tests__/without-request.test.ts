import { GraphQLOperationError } from '@boardsesh/graphql-client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reportError, reportHandledError } from '../../error-reporting';
import { setObserveRuntime } from '../../observe-runtime';
import { addBreadcrumbToSentry, captureToSentry } from '../../sentry';
import {
  answered,
  answeredWithoutJson,
  NOTE,
  PRIVATE,
  refusedByGraphql,
  refusedOverSocket,
  refusedWith,
  variables,
} from './helpers/failing-server';

vi.mock('../../sentry', () => ({ captureToSentry: vi.fn(), addBreadcrumbToSentry: vi.fn() }));

const seenByObserve = vi.fn();
const captured = () => vi.mocked(captureToSentry).mock.calls.at(-1) ?? [];
/** The words, after a look at everything that Sentry and Observe read off the error. Both get the same one. */
const sent = () => {
  const [error, context] = captured();
  expect(seenByObserve).toHaveBeenLastCalledWith(error);
  const { name, message, stack, cause } = error as Error;
  expect(JSON.stringify([name, message, stack, cause, error, context])).not.toMatch(PRIVATE);
  return message;
};
const tags = { source: 'climber-report' };

beforeEach(() => {
  vi.clearAllMocks();
  setObserveRuntime({ configure: () => {}, dispatchEvents: async () => {}, reportError: seenByObserve });
});

describe('a failed request in the reports', () => {
  it('has its name and the code of the server, and nothing of what was sent', async () => {
    const error = await refusedWith('INTERNAL_SERVER_ERROR');
    // This is why: graphql-request writes all of it into the message.
    expect(error.message).toMatch(PRIVATE);
    reportHandledError(error, { tags });
    expect(sent()).toBe('GraphQL ReportClimber failed: INTERNAL_SERVER_ERROR');
    expect(captured()[1]).toEqual({
      level: 'error',
      tags,
      fingerprint: ['graphql-request-failed', 'ReportClimber', 'INTERNAL_SERVER_ERROR'],
    });
  });

  it('has none of it either when a call site sets the level itself', async () => {
    reportError(await refusedWith('FORBIDDEN'), { level: 'warning', fingerprint: ['its-own'] });
    expect(sent()).toBe('GraphQL ReportClimber failed: FORBIDDEN');
    expect(captured()[1]).toEqual({ level: 'warning', fingerprint: ['its-own'] });
  });

  it('has the status when there is no code, and not the words of the server', async () => {
    reportHandledError(await answered([{ message: `Nobody here is called ${NOTE}` }]));
    expect(sent()).toBe('GraphQL ReportClimber failed: status 200');
    reportHandledError(await answeredWithoutJson(500));
    expect(sent()).toBe('GraphQL ReportClimber failed: status 500');
  });

  it('finds the name after the fragments a document starts with', async () => {
    const document = 'fragment Row on Climb { uuid setter { id } }\n  query SearchClimbs { climbs { ...Row } }';
    reportHandledError(await refusedWith('NOT_FOUND', { document }));
    expect(sent()).toBe('GraphQL SearchClimbs failed: NOT_FOUND');
    reportHandledError(await refusedWith('NOT_FOUND', { document: '{ climbs { uuid } }' }));
    expect(sent()).toBe('GraphQL request failed: NOT_FOUND');
  });

  it('points at whoever reported it, not into the client', async () => {
    const error = await refusedWith('FORBIDDEN');
    (function theScreen() {
      reportHandledError(error);
    })();
    const [first, reporter, screen] = ((captured()[0] as Error).stack ?? '').split('\n');
    expect(first).toBe('Error: GraphQL ReportClimber failed: FORBIDDEN');
    expect([reporter, screen]).toEqual([
      expect.stringContaining('reportHandledError'),
      expect.stringContaining('theScreen'),
    ]);
  });

  it('is the same over the websocket, which has no request but can have words that repeat it', () => {
    const errors = [{ message: `No ${NOTE}` }, { message: 'Slow down', extensions: { code: 'SESSION_ENDED' } }];
    reportHandledError(new GraphQLOperationError(errors, 'JoinSession'));
    expect(sent()).toBe('GraphQL JoinSession failed: SESSION_ENDED');
    expect((captured()[0] as Error).name).toBe('GraphQLOperationError');
    reportHandledError(new GraphQLOperationError([{ message: `No ${NOTE}` }]));
    expect(sent()).toBe('GraphQL request failed: no code');
  });
});

describe('a request the server could not read', () => {
  const { input } = variables;
  it.each([
    [
      'a field it does not know',
      { input: { ...input, color: 'red' } },
      '"$input" got an invalid value: Field "color" is not defined by type "ReportInput"',
    ],
    [
      'a field it does not know, which looks like another',
      { input: { ...input, notes: NOTE } },
      '"$input" got an invalid value: Field "notes" is not defined by type "ReportInput"',
    ],
    [
      'a field that is missing',
      { input: { reason: 'BULLYING', note: NOTE } },
      '"$input" got an invalid value: Field "userId" of required type "ID!" was not provided',
    ],
    [
      'a word it does not know',
      { input: { ...input, reason: NOTE } },
      '"$input" got an invalid value at "input.reason"',
    ],
    ['no text', { input: { ...input, note: { deep: NOTE } } }, '"$input" got an invalid value at "input.note"'],
    [
      'a place in a list',
      { input: { ...input, places: [{ country: 'AU' }, { country: [NOTE] }] } },
      '"$input" got an invalid value at "input.places[].country"',
    ],
    ['no variable at all', {}, '"$input" of required type "ReportInput!" was not provided.'],
  ])('says which field, never the value: %s', async (_what, sentVariables, why) => {
    const error = await refusedByGraphql(sentVariables);
    // It has no code, so this half of the words is all there is to go by.
    expect(error.response.errors?.[0]?.extensions?.code).toBeUndefined();
    reportHandledError(error);
    expect(sent()).toBe(`GraphQL ReportClimber failed: Variable ${why}`);
    expect(captured()[1]?.fingerprint).toEqual(['graphql-request-failed', 'ReportClimber', `Variable ${why}`]);
  });

  it('keeps the words about a document it does not know, which can hold no value (#5370)', async () => {
    const words = 'Cannot query field "reportClimber" on type "Mutation".';
    const error = await answered([{ message: words, extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } }], 400);
    reportHandledError(error, { tags });
    expect(sent()).toBe(`GraphQL ReportClimber failed: GRAPHQL_VALIDATION_FAILED: ${words}`);
    const about = { level: 'warning', tags: { ...tags, schema_mismatch: true } };
    expect(captured()[1]).toEqual({ ...about, fingerprint: ['graphql-validation-failed', words] });
    // The same issue when it was not `reportHandledError` that met it.
    reportError(error);
    expect(captured()[1]).toEqual({ fingerprint: ['graphql-validation-failed', words] });
  });

  it.each([
    ['mutation Ask { reports }', 'Cannot query field "reports" on type "Mutation".'],
    ['mutation Ask($input: Report!) { report(input: $input) }', 'Unknown type "Report".'],
    [
      'mutation Ask($input: ReportInput!) { report(input: $input, inputs: 1) }',
      'Unknown argument "inputs" on field "Mutation.report".',
    ],
    [
      'mutation Ask { report }',
      'Field "report" argument "input" of type "ReportInput!" is required, but it was not provided.',
    ],
    ['query Ask { where }', 'Field "where" of type "Where" must have a selection of subfields.'],
    [
      'query Ask { unused { country } }',
      'Field "unused" must not have a selection since type "Boolean" has no subfields.',
    ],
    [
      'mutation Ask($input: ReportInput) { report(input: $input) }',
      'Variable "$input" of type "ReportInput" used in position expecting type "ReportInput!".',
    ],
  ])('keeps them over the websocket as well, where they have no code: %s', async (document, words) => {
    const error = await refusedOverSocket(document);
    expect(error).toMatchObject({ graphqlErrors: [{ message: expect.stringContaining(words) }], extensions: null });
    reportHandledError(error, { tags });
    expect(sent()).toBe(`GraphQL Ask failed: ${words}`);
    expect(captured()[1]).toEqual({ level: 'error', tags, fingerprint: ['graphql-request-failed', 'Ask', words] });
  });

  it.each([
    [`Unknown type "Report". ${NOTE}`, 'Unknown type "Report".'],
    [`${NOTE} Unknown type "Report".`, 'no code'],
    [`Variable "$input" got invalid value 1; No.\n${NOTE}`, 'Variable "$input" got an invalid value'],
    [`${NOTE} Variable "$input" got invalid value 1; No.`, 'no code'],
  ])('keeps no more than that of an answer that only looks like one: %s', (message, why) => {
    reportHandledError(new GraphQLOperationError([{ message }], 'Ask'));
    expect(sent()).toBe(`GraphQL Ask failed: ${why}`);
  });
});

describe('what the filters still see', () => {
  it('is the answer of the server, for an error they drop', async () => {
    reportHandledError(await answered([{ message: 'Authentication required to perform this operation' }]));
    reportHandledError(await refusedWith('BETA_LINK_TICK_MISMATCH'));
    expect(captureToSentry).not.toHaveBeenCalled();
    expect(seenByObserve).not.toHaveBeenCalled();
  });

  it('costs nothing for the hundreds that fail while a server is down', () => {
    const request = vi.fn();
    const lost = Object.defineProperty(new Error('Network request failed'), 'request', { get: request });
    const parse = vi.spyOn(JSON, 'parse');
    reportHandledError(Object.assign(lost, { response: {} }), { tags });
    expect(addBreadcrumbToSentry).toHaveBeenCalledOnce();
    expect(captureToSentry).not.toHaveBeenCalled();
    expect([request.mock.calls, parse.mock.calls]).toEqual([[], []]);
    parse.mockRestore();
  });

  it('leaves an error without a request, and what is said about it, as they are', () => {
    const error = new Error('Sync failed', { cause: new Error('disk full') });
    const extra = { boards: ['kilter'], nested: { count: 2, at: new Date(0) } };
    reportHandledError(error, { tags, extra });
    expect(captured()[0]).toBe(error);
    expect(captured()[1]?.extra).toBe(extra);
    expect(seenByObserve).toHaveBeenCalledWith(error);
  });
});
