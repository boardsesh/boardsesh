import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { ErrorEvent } from '@sentry/react-native';
import { GraphQLOperationError } from '@boardsesh/graphql-client';
import { describe, expect, it, vi } from 'vitest';
import { NOTE, PRIVATE, refusedWith } from '../graphql/__tests__/helpers/failing-server';
import { withoutRequest } from '../graphql/without-request';
import { prepareBreadcrumbForSentry, prepareEventForSentry } from '../sentry-before-send';

// The client that React Native's SDK is built on, without React Native. What it makes of an error, and in which
// order its hooks run, is the half of this that we didn't write.
type Browser = {
  BrowserClient: new (options: object) => { init: () => void; flush: (timeout: number) => PromiseLike<boolean> };
  setCurrentClient: (client: object) => void;
  captureException: (error: unknown, hint?: object) => void;
  withScope: (use: (scope: { setExtra: (key: string, value: unknown) => void }) => void) => void;
  createTransport: (options: object, send: (request: { body: string }) => Promise<object>) => object;
  defaultStackParser: unknown;
  linkedErrorsIntegration: () => object;
  breadcrumbsIntegration: (options: object) => object;
};
const requireFromTest = createRequire(import.meta.url);
const requireFromSentry = createRequire(requireFromTest.resolve('@sentry/react-native/package.json'));
const browser = requireFromSentry('@sentry/browser') as Browser;

const CLEAN = 'GraphQL ReportClimber failed: INTERNAL_SERVER_ERROR';
const GROUP = ['graphql-request-failed', 'ReportClimber', 'INTERNAL_SERVER_ERROR'];
const sentBodies: string[] = [];
const client = new browser.BrowserClient({
  dsn: 'https://key@sentry.test/1',
  stackParser: browser.defaultStackParser,
  normalizeDepth: 6,
  integrations: [
    browser.linkedErrorsIntegration(),
    browser.breadcrumbsIntegration({ dom: false, fetch: false, history: false, sentry: false, xhr: false }),
  ],
  transport: (options: object) =>
    browser.createTransport({ ...options, recordDroppedEvent: () => {} }, async ({ body }) => {
      sentBodies.push(String(body));
      return { statusCode: 200 };
    }),
  beforeSend: prepareEventForSentry,
  beforeBreadcrumb: prepareBreadcrumbForSentry,
});
// Before the SDK puts its own on top, so the lines it hears are not in the output of the tests.
vi.spyOn(console, 'warn').mockImplementation(() => {});
browser.setCurrentClient(client);
client.init();

/** As the SDK's own handlers for uncaught errors and rejections do it: past `error-reporting.ts`. */
async function uncaught(error: unknown): Promise<ErrorEvent> {
  browser.captureException(error, { originalException: error });
  await client.flush(1000);
  const body = sentBodies.at(-1) ?? '';
  expect(body).not.toMatch(PRIVATE);
  return JSON.parse(body.split('\n')[2]) as ErrorEvent;
}
const wordsOf = (event: ErrorEvent) => event.exception?.values?.map(({ value }) => value);

describe('an error nobody caught', () => {
  it('goes to Sentry without the request, in the group of the reported ones', async () => {
    const event = await uncaught(await refusedWith('INTERNAL_SERVER_ERROR'));
    expect(wordsOf(event)).toEqual([CLEAN]);
    expect(event.fingerprint).toEqual(GROUP);
    expect(event.exception?.values?.[0]?.stacktrace?.frames?.length).toBeGreaterThan(0);
  });

  it('is in that group as well when the handler above Sentry cleaned it', async () => {
    const event = await uncaught(withoutRequest(await refusedWith('INTERNAL_SERVER_ERROR')));
    expect([wordsOf(event), event.fingerprint]).toEqual([[CLEAN], GROUP]);
  });

  it('is clean in the errors inside it, and groups as it did', async () => {
    const refusal = await refusedWith('INTERNAL_SERVER_ERROR');
    const overSocket = new GraphQLOperationError([{ message: NOTE }], 'JoinSession');
    const event = await uncaught(new Error('Two failed', { cause: new AggregateError([refusal, overSocket], 'Both') }));
    expect(wordsOf(event)?.sort()).toEqual(['Both', 'GraphQL JoinSession failed: no code', CLEAN, 'Two failed'].sort());
    expect(event.fingerprint).toBeUndefined();
  });

  it('is clean when it was no error at all', async () => {
    const { response, request } = await refusedWith('INTERNAL_SERVER_ERROR');
    expect((await uncaught({ response, request })).fingerprint).toEqual(GROUP);
    expect(wordsOf(await uncaught((await refusedWith('FORBIDDEN')).message))).toEqual([
      'GraphQL ReportClimber failed: FORBIDDEN',
    ]);
  });

  it('is left as it is without a request in it', async () => {
    const event = await uncaught(new Error('boom', { cause: new Error('disk full') }));
    expect([wordsOf(event)?.sort(), event.fingerprint]).toEqual([['boom', 'disk full'], undefined]);
  });
});

describe('what goes with any event', () => {
  it('has no request in its extras', async () => {
    const refusal = await refusedWith('INTERNAL_SERVER_ERROR');
    const sent = await new Promise<ErrorEvent>((resolve, reject) => {
      browser.withScope((scope) => {
        scope.setExtra('last', { error: refusal, words: refusal.message });
        uncaught(new Error('something else')).then(resolve, reject);
      });
    });
    expect(sent.extra).toEqual({ last: { error: CLEAN, words: CLEAN } });
  });

  it('has no request in the console lines before it', async () => {
    const overSocket = new GraphQLOperationError([{ message: NOTE }], 'JoinSession');
    console.warn('[reports] failed:', await refusedWith('INTERNAL_SERVER_ERROR'));
    console.warn('[session] failed', overSocket);
    const { breadcrumbs } = await uncaught(new Error('something else'));
    expect(breadcrumbs?.map(({ message }) => message)).toEqual([
      `[reports] failed: Error: ${CLEAN}`,
      '[session] failed GraphQLOperationError: GraphQL JoinSession failed: no code',
    ]);
  });

  it('gets there by these two hooks', () => {
    // `Sentry.init` only runs in a release build, which a test isn't.
    const setup = readFileSync(new URL('../sentry.ts', import.meta.url), 'utf8');
    expect(setup).toContain('beforeSend: prepareEventForSentry,');
    expect(setup).toContain('beforeBreadcrumb: prepareBreadcrumbForSentry,');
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
