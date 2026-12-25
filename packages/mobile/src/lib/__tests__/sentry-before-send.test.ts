import type { ErrorEvent } from '@sentry/react-native';
import * as Sentry from '@sentry/react-native';
import { GraphQLOperationError } from '@boardsesh/graphql-client';
import type { ClientError } from 'graphql-request';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { reportHandledError } from '../error-reporting';
import { NOTE, PRIVATE, refusedWith } from '../graphql/__tests__/helpers/failing-server';
import { withoutRequest } from '../graphql/without-request';
import { captureToSentry } from '../sentry';
import { prepareEventForSentry, sendFailuresThatDiffer } from '../sentry-before-send';
import { eventsSent } from './helpers/sentry-in-node';

vi.hoisted(() => {
  // `sentry.ts` starts the SDK in a release build only.
  vi.stubGlobal('__DEV__', false);
  vi.stubEnv('EXPO_PUBLIC_SENTRY_DSN', 'https://key@sentry.test/1');
  // Before the SDK puts its own on top, so the lines it hears are not in the output of the tests.
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
vi.mock('@sentry/react-native', async () => (await import('./helpers/sentry-in-node')).sentryInNode);

const CLEAN = 'GraphQL ReportClimber failed: INTERNAL_SERVER_ERROR';
const GROUP = ['graphql-request-failed', 'ReportClimber', 'INTERNAL_SERVER_ERROR'];
let refusal: ClientError;
// Another one for each test, as each failure has its own: the SDK sends an error once.
beforeEach(async () => {
  refusal = await refusedWith('INTERNAL_SERVER_ERROR');
});

async function eventOf(report: () => void): Promise<ErrorEvent> {
  report();
  const events = await eventsSent();
  expect(events).toHaveLength(1);
  expect(JSON.stringify(events)).not.toMatch(PRIVATE);
  return events[0];
}
/** As the SDK's own handlers for uncaught errors and rejections do it: past `error-reporting.ts`. */
const uncaught = (error: unknown) => eventOf(() => Sentry.captureException(error));
const wordsOf = (event: ErrorEvent) => event.exception?.values?.map(({ value }) => value);

describe('an error nobody caught', () => {
  it('goes to Sentry without the request, in the group of the reported ones', async () => {
    const event = await uncaught(refusal);
    expect(wordsOf(event)).toEqual([CLEAN]);
    expect(event.fingerprint).toEqual(GROUP);
    expect(event.exception?.values?.[0]?.stacktrace?.frames?.length).toBeGreaterThan(0);
  });

  it('is in that group as well when the handler above Sentry cleaned it', async () => {
    const event = await uncaught(withoutRequest(refusal));
    expect([wordsOf(event), event.fingerprint]).toEqual([[CLEAN], GROUP]);
  });

  it('is clean in the errors inside it, and groups as it did', async () => {
    const overSocket = new GraphQLOperationError([{ message: NOTE }], 'JoinSession');
    const event = await uncaught(new Error('Two failed', { cause: new AggregateError([refusal, overSocket], 'Both') }));
    expect(wordsOf(event)?.sort()).toEqual(['Both', 'GraphQL JoinSession failed: no code', CLEAN, 'Two failed'].sort());
    expect(event.fingerprint).toBeUndefined();
  });

  it('is clean when it was no error at all', async () => {
    const { response, request } = refusal;
    expect((await uncaught({ response, request })).fingerprint).toEqual(GROUP);
    expect(wordsOf(await uncaught((await refusedWith('FORBIDDEN')).message))).toEqual([
      'GraphQL ReportClimber failed: FORBIDDEN',
    ]);
  });

  it('is left as it is without a request in it', async () => {
    const event = await uncaught(new Error('boom', { cause: new Error('disk full') }));
    expect([wordsOf(event)?.sort(), event.fingerprint]).toEqual([['boom', 'disk full'], undefined]);
  });

  it('keeps the group that a direct call gave it', async () => {
    const event = await eventOf(() => captureToSentry(refusal, { fingerprint: ['its-own'] }));
    expect([wordsOf(event), event.fingerprint]).toEqual([[CLEAN], ['its-own']]);
  });
});

describe('a request that keeps failing', () => {
  const save = (error: unknown, board: string, source = 'react-query') =>
    reportHandledError(error, { tags: { source }, extra: { mutationKey: `["save","${board}"]` } });

  it('is sent again when something about it is new, and not when it all was said before', async () => {
    const boards = ['kilter', 'kilter', 'tension', 'tension', 'kilter'];
    const refusals = await Promise.all(boards.map(() => refusedWith('INTERNAL_SERVER_ERROR')));
    const notFound = await Promise.all([1, 2].map(() => refusedWith('NOT_FOUND')));
    refusals.forEach((one, index) => save(one, boards[index]));
    ['react-query', 'offline-sync'].forEach((source, index) => save(notFound[index], 'kilter', source));
    const events = await eventsSent();
    expect(events.map(({ extra, fingerprint, tags }) => [extra?.mutationKey, fingerprint?.[2], tags?.source])).toEqual([
      ['["save","kilter"]', 'INTERNAL_SERVER_ERROR', 'react-query'],
      ['["save","tension"]', 'INTERNAL_SERVER_ERROR', 'react-query'],
      ['["save","kilter"]', 'INTERNAL_SERVER_ERROR', 'react-query'],
      ['["save","kilter"]', 'NOT_FOUND', 'react-query'],
      ['["save","kilter"]', 'NOT_FOUND', 'offline-sync'],
    ]);
  });

  it('is the only one looked at that closely: the SDK still decides about any other error', async () => {
    await eventOf(() => ['kilter', 'tension'].forEach((board) => save(new Error('disk full'), board)));
    const filter = { name: 'InboundFilters', processEvent: () => null };
    expect(sendFailuresThatDiffer([filter])[0]).toBe(filter);
  });

  it('is sent once for each time it failed, whoever else reports it', async () => {
    await eventOf(() => {
      save(refusal, 'kilter');
      // The screen that asked for it, and then the promise that it didn't wait for.
      reportHandledError(refusal, { tags: { source: 'save-button' } });
      Sentry.captureException(refusal);
    });
  });

  it('is sent once as well when nobody caught it first, and it was reported after that', async () => {
    const [first, second] = await Promise.all([1, 2].map(() => refusedWith('FORBIDDEN')));
    await uncaught(first);
    reportHandledError(first, { tags: { source: 'save-button' } });
    expect(await eventsSent()).toEqual([]);
    // The next time it fails is another time.
    await eventOf(() => save(second, 'kilter'));
  });

  it('is sent when what goes with it is no JSON', async () => {
    const event = await eventOf(() => reportHandledError(refusal, { extra: { size: 10n } }));
    expect(wordsOf(event)).toEqual([CLEAN]);
  });
});

describe('what goes with any event', () => {
  it('has no request in its tags, extras and contexts', async () => {
    const { tags, extra, contexts } = await eventOf(() =>
      Sentry.withScope((scope) => {
        scope.setTag('last', refusal.message);
        scope.setExtra('last', { error: refusal, words: refusal.message });
        scope.setContext('last', { words: refusal.message });
        Sentry.captureException(new Error('something else'));
      }),
    );
    expect(tags?.last).toBe(CLEAN);
    expect(extra).toEqual({ last: { error: CLEAN, words: CLEAN } });
    expect(contexts?.last).toEqual({ words: CLEAN });
  });

  it('has no request in the console lines before it', async () => {
    const overSocket = new GraphQLOperationError([{ message: NOTE }], 'JoinSession');
    console.warn('[reports] failed:', refusal);
    console.warn('[session] failed', overSocket);
    const { breadcrumbs } = await uncaught(new Error('something else'));
    expect(breadcrumbs?.map(({ message }) => message)).toEqual([
      `[reports] failed: Error: ${CLEAN}`,
      '[session] failed GraphQLOperationError: GraphQL JoinSession failed: no code',
    ]);
  });
});

describe('what an event had before', () => {
  const event = (value: string, more: object = {}) =>
    ({ type: undefined, exception: { values: [{ type: 'Error', value }] }, ...more }) as ErrorEvent;

  it('loses the person and the phone, and keeps a group it was given', () => {
    const before = event('boom', { user: { id: '1' }, contexts: { device: { id: 'x', model: 'y' } } });
    expect(prepareEventForSentry(before)).toEqual(event('boom', { contexts: { device: { model: 'y' } } }));
    const grouped = event('boom', { fingerprint: ['chunk-load-error', 'timeout'] });
    expect(prepareEventForSentry(grouped, { originalException: new Error('boom') })?.fingerprint).toEqual([
      'chunk-load-error',
      'timeout',
    ]);
  });

  it('is dropped for the sheet an old binary does not know', () => {
    const rejected = "No handler registered for AsyncFunction 'expand' on view 'ModalBottomSheetView'";
    expect(prepareEventForSentry(event('rejected'), { originalException: new Error(rejected) })).toBeNull();
  });
});
