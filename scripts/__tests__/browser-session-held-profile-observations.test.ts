import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import {
  heldProfileOperation,
  observeHeldProfileReplies,
} from '../../packages/web/e2e/browser-session/held-profile-observations';

const GRAPHQL_URL = 'https://ws.example.test/graphql';
const PROFILE_QUERY = `query GetProfile { profile { id email displayName avatarUrl isTester createdAt favoriteCount } }`;
const PROFILE_BODY = JSON.stringify({ query: PROFILE_QUERY, operationName: 'GetProfile' });
type Page = Parameters<typeof observeHeldProfileReplies>[0];
type Route = Parameters<ReturnType<typeof observeHeldProfileReplies>['route']>[1];
type APIResponse = NonNullable<Parameters<ReturnType<typeof observeHeldProfileReplies>['route']>[2]>;
type Request = ReturnType<Route['request']>;
type Record = Readonly<globalThis.Record<string, string | number | boolean | null>>;

class ObservedPage extends EventEmitter {
  currentUrl = 'https://app.example.test/profile?secret=never-log';
  frame = {};
  url() {
    return this.currentUrl;
  }
  mainFrame() {
    return this.frame;
  }
}
function request(postData = PROFILE_BODY, failure = 'net::ERR_ABORTED'): Request {
  return {
    url: () => GRAPHQL_URL,
    method: () => 'POST',
    postData: () => postData,
    failure: () => ({ errorText: failure }),
  } as unknown as Request;
}
function response(original: Request) {
  return { request: () => original, status: () => 200 };
}
function route(original: Request): Route {
  return { request: () => original } as unknown as Route;
}
function observing(sink?: (record: Record) => void) {
  const page = new ObservedPage();
  const records: Record[] = [];
  const observer = observeHeldProfileReplies(
    page as unknown as Page,
    GRAPHQL_URL,
    sink ?? ((record) => records.push(record)),
  );
  return { page, records, observer };
}

describe('held profile operation labels', () => {
  it('recognizes the current single POST GetProfile document, with harmless formatting differences', () => {
    expect(heldProfileOperation('POST', PROFILE_BODY)).toBe('get-profile');
    expect(
      heldProfileOperation(
        'POST',
        JSON.stringify({
          operationName: 'GetProfile',
          query: `# a comment\n${PROFILE_QUERY}`,
          variables: { secret: 'not emitted' },
        }),
      ),
    ).toBe('get-profile');
  });

  it('keeps other, mismatched, malformed, unnamed and batched requests in one static category', () => {
    for (const body of [
      null,
      '',
      '{bad secret',
      'null',
      '[]',
      JSON.stringify([{ operationName: 'GetProfile', query: PROFILE_QUERY }]),
      JSON.stringify({ query: PROFILE_QUERY }),
      JSON.stringify({ operationName: 'SecretOperation', query: PROFILE_QUERY }),
      JSON.stringify({ operationName: 'GetProfile', query: 'query GetProfile { privateSecret }' }),
      JSON.stringify({ operationName: 'GetProfile', query: `${PROFILE_QUERY} query Other { profile { id } }` }),
    ]) {
      expect(heldProfileOperation('POST', body)).toBe('other');
    }
    expect(heldProfileOperation('GET', PROFILE_BODY)).toBe('other');
  });
});

describe('held profile browser observations', () => {
  it('binds response/body state to the exact original Request, separately from route.fetch success', () => {
    const { page, records, observer } = observing();
    const original = request();
    page.emit('request', original);
    observer.route('fetch-succeeded', route(original), { status: () => 200 } as APIResponse);
    expect(records.at(-1)).toMatchObject({
      requestId: 1,
      operation: 'get-profile',
      responseObserved: false,
      body: 'unknown',
    });
    // A lookalike Request is not the original request's response.
    page.emit('response', response(request()));
    expect(records).toHaveLength(2);
    page.emit('response', response(original));
    expect(records.at(-1)).toMatchObject({
      stage: 'browser-response',
      responseObserved: true,
      body: 'pending',
      status: 200,
    });
    page.emit('requestfinished', original);
    expect(records.at(-1)).toMatchObject({ stage: 'browser-body-finished', requestId: 1, body: 'finished' });
    observer.dispose();
  });

  it('labels arrival relative to the observed reload commit without claiming document ownership', () => {
    const { page, records, observer } = observing();
    page.emit('request', request());
    expect(records.at(-1)?.arrivalPhase).toBe('before-reload-commit');
    observer.snapshot('reload-committed');
    page.emit('request', request());
    expect(records.at(-1)).toMatchObject({ arrivalPhase: 'after-reload-commit', sameDocument: null });
    observer.snapshot('document-check', true);
    expect(records.at(-1)?.sameDocument).toBe(true);
    page.emit('framenavigated', {});
    expect(records.at(-1)?.sameDocument).toBe(true);
    page.currentUrl = 'https://app.example.test/?token=secret';
    page.emit('framenavigated', page.frame);
    expect(records.at(-1)).toMatchObject({ pathname: '/', sameDocument: null, mainFrameNavigationObserved: true });
    page.currentUrl = 'https://app.example.test/private-secret?secret=secret';
    observer.snapshot('control-failed');
    expect(records.at(-1)?.pathname).toBe('other');
    observer.dispose();
  });

  it('observes original request failure with a fixed error category and no raw error text', () => {
    const { page, records, observer } = observing();
    const original = request(PROFILE_BODY, 'net::ERR_ABORTED secret-account\nsecret-cookie');
    page.emit('request', original);
    page.emit('requestfailed', original);
    expect(records.at(-1)).toMatchObject({ body: 'failed', errorCode: 'aborted', responseObserved: false });
    observer.route('fetch-failed', route(original), undefined, new Error('ECONNRESET secret-url?token=secret'));
    expect(records.at(-1)?.errorCode).toBe('connection-reset');
    expect(JSON.stringify(records)).not.toMatch(/secret|example|GetProfile|displayName|query|cookie/);
    observer.dispose();
  });

  it('ignores nonmatching traffic and never invokes transport or browser commands', () => {
    const { page, records, observer } = observing();
    const unrelated = { ...request(), url: () => `${GRAPHQL_URL}?secret=value` } as Request;
    page.emit('request', unrelated);
    page.emit('response', response(unrelated));
    page.emit('requestfinished', unrelated);
    page.emit('requestfailed', unrelated);
    expect(records).toEqual([]);
    observer.route('route-matched', {
      request: () => request(),
      fetch: () => {
        throw new Error('must not fetch');
      },
      fulfill: () => {
        throw new Error('must not fulfill');
      },
    } as unknown as Route);
    expect(records).toHaveLength(1);
    expect(records[0].sameDocument).toBeNull();
    observer.dispose();
  });

  it('isolates throwing getters, listener callbacks and sinks without leaking their errors', () => {
    const { page, records, observer } = observing();
    const original = request();
    page.emit('request', original);
    const poison = Object.defineProperty({}, 'message', {
      get() {
        throw new Error('private getter');
      },
    });
    expect(() => observer.route('fetch-failed', route(original), undefined, poison)).not.toThrow();
    expect(() =>
      page.emit('request', {
        url() {
          throw new Error('private URL');
        },
      }),
    ).not.toThrow();
    expect(() =>
      page.emit('response', {
        request() {
          throw new Error('private response');
        },
      }),
    ).not.toThrow();
    expect(() =>
      observer.route('fetch-succeeded', route(original), {
        status() {
          throw new Error('private status');
        },
      } as unknown as APIResponse),
    ).not.toThrow();
    expect(records).toHaveLength(1);
    observer.dispose();
    const throwing = observing(() => {
      throw new Error('private sink');
    });
    expect(() => throwing.page.emit('request', request())).not.toThrow();
    expect(() => throwing.observer.snapshot('control-failed')).not.toThrow();
    throwing.observer.dispose();
  });

  it('consumes a 64-record budget before the sink and detaches only its own listeners', () => {
    const { page, records, observer } = observing();
    const other = () => undefined;
    page.on('request', other);
    for (let index = 0; index < 80; index += 1) {
      page.emit('request', request());
    }
    expect(records).toHaveLength(64);
    expect(records.at(-1)).toEqual({ stage: 'truncated', limit: 64 });
    expect(page.listeners('request')).toEqual([other]);
    for (const event of ['response', 'requestfinished', 'requestfailed', 'framenavigated']) {
      expect(page.listenerCount(event)).toBe(0);
    }
    observer.snapshot('control-failed');
    observer.dispose();
    expect(records).toHaveLength(64);
  });

  it('seals late events and makes explicit disposal idempotent', () => {
    const { page, records, observer } = observing();
    const original = request();
    page.emit('request', original);
    observer.dispose();
    observer.dispose();
    page.emit('response', response(original));
    page.emit('requestfinished', original);
    observer.route('fulfillment-succeeded', route(original));
    observer.snapshot('control-failed');
    expect(records).toHaveLength(1);
    expect(page.eventNames()).toEqual([]);
  });

  it('still exhausts the same budget when every sink invocation throws', () => {
    let attempts = 0;
    const { page, observer } = observing(() => {
      attempts += 1;
      throw new Error('private sink');
    });
    for (let index = 0; index < 80; index += 1) {
      page.emit('request', request());
    }
    expect(attempts).toBe(64);
    expect(page.eventNames()).toEqual([]);
    observer.dispose();
  });

  it('attempts every owned removal after partial registration or removal failure', () => {
    const page = new ObservedPage();
    const originalOn = page.on.bind(page);
    page.on = ((event: string, callback: (...args: unknown[]) => void) => {
      originalOn(event, callback);
      if (event === 'response') {
        throw new Error('private installation');
      }
      return page;
    }) as typeof page.on;
    const removed: string[] = [];
    const originalOff = page.off.bind(page);
    page.off = ((event: string, callback: (...args: unknown[]) => void) => {
      removed.push(event);
      originalOff(event, callback);
      if (event === 'request') {
        throw new Error('private removal');
      }
      return page;
    }) as typeof page.off;
    const observer = observeHeldProfileReplies(page as unknown as Page, GRAPHQL_URL, () => undefined);
    expect(() => observer.dispose()).not.toThrow();
    expect(removed).toEqual(['request', 'response', 'requestfinished', 'requestfailed', 'framenavigated']);
    expect(page.eventNames()).toEqual([]);
  });
});
