import type { Page, Request, Response, Route } from '@playwright/test';
import { OWNED_CONTROLLER_HOLD_HEADER } from '../../partner-oauth-e2e/edge';
import type { OwnedControllerHoldStatus } from './owned-response-holds';
import { WWW_ORIGIN } from './stack';

export interface OwnedControllerReply {
  count(this: void): Promise<0 | 1>;
  release(this: void): Promise<void>;
  delivered(this: void): Promise<void>;
  dispose(this: void): Promise<void>;
}

export type OwnedControllerControl = <Result>(path: string, init?: RequestInit) => Promise<Result>;

function reportFailures(failures: readonly unknown[]): void {
  if (failures.length === 1) {
    throw failures[0];
  }
  if (failures.length > 1) {
    throw new AggregateError(failures, 'Owned controller reply and cleanup failures.');
  }
}

/** Attempt every owned cleanup and retain any earlier test or fixture failure. */
export async function disposeOwnedControllerReplies(
  held: readonly OwnedControllerReply[],
  earlierFailures: readonly unknown[] = [],
): Promise<void> {
  const outcomes = await Promise.allSettled(held.map(async (reply) => reply.dispose()));
  reportFailures([
    ...earlierFailures,
    ...outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason] : [])),
  ]);
}

/** Continue exactly the original browser DELETE; never replay it with route.fetch(). */
export async function armOwnedControllerReply(
  page: Page,
  control: OwnedControllerControl,
): Promise<OwnedControllerReply> {
  const { id, tag } = await control<{ id: string; tag: string }>('/owned-controller-holds', { method: 'POST' });
  const endpoint = `/owned-controller-holds/${id}`;
  let original: Request | undefined;
  let sawResponse = false;
  let bodyComplete = false;
  let released = false;
  let delivered = false;
  let disposed = false;
  let failure: Error | undefined;
  let disposal: Promise<void> | undefined;
  const continuations = new Set<Promise<void>>();

  function fail(reason: string): void {
    failure ??= new Error(`Owned controller reply failed: ${reason}`);
  }

  function assertHealthy(): void {
    if (failure) {
      throw failure;
    }
    if (disposed) {
      throw new Error('Owned controller reply is disposed.');
    }
  }

  async function status(): Promise<OwnedControllerHoldStatus> {
    assertHealthy();
    const snapshot = await control<OwnedControllerHoldStatus>(endpoint);
    if (snapshot.failure) {
      fail(snapshot.failure);
    }
    assertHealthy();
    return snapshot;
  }

  const matches = (url: URL) => url.origin === WWW_ORIGIN && url.pathname === '/api/internal/controllers';
  const onResponse = (response: Response) => {
    if (response.request() !== original) {
      return;
    }
    if (response.status() !== 200) {
      fail('browser-response-status');
      return;
    }
    sawResponse = true;
  };
  const onFinished = (request: Request) => {
    if (request !== original) {
      return;
    }
    const completion = (async () => {
      const response = await request.response();
      if (!sawResponse || !response || response.status() !== 200) {
        fail('browser-body-incomplete');
        return;
      }
      if (await response.finished()) {
        fail('browser-body-incomplete');
        return;
      }
      bodyComplete = true;
    })().catch(() => fail('browser-body-incomplete'));
    continuations.add(completion);
  };
  const onFailed = (request: Request) => {
    if (request === original && !bodyComplete) {
      fail('browser-request-failed');
    }
  };
  const onClosed = () => {
    if (!bodyComplete) {
      fail('page-closed');
    }
  };
  const onRoute = async (route: Route) => {
    const request = route.request();
    if (request.method() !== 'DELETE') {
      await route.fallback();
      return;
    }
    if (original) {
      fail('duplicate-browser-request');
    } else {
      original = request;
    }
    const continuation = (async () => {
      const headers = await request.allHeaders();
      await route.continue({ headers: { ...headers, [OWNED_CONTROLLER_HOLD_HEADER]: tag } });
    })().catch(() => fail('browser-continue-failed'));
    continuations.add(continuation);
    await continuation;
  };

  // Install all observers before continuing the request they must identify.
  page.on('response', onResponse);
  page.on('requestfinished', onFinished);
  page.on('requestfailed', onFailed);
  page.on('close', onClosed);
  try {
    await page.route(matches, onRoute);
  } catch (error) {
    page.off('response', onResponse);
    page.off('requestfinished', onFinished);
    page.off('requestfailed', onFailed);
    page.off('close', onClosed);
    const cancellation = await Promise.allSettled([
      Promise.resolve().then(() => control(`${endpoint}/cancel`, { method: 'POST' })),
    ]);
    reportFailures([
      error,
      ...cancellation.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason] : [])),
    ]);
    throw error;
  }

  return {
    count: async () => {
      const snapshot = await status();
      if (snapshot.state === 'armed' || snapshot.state === 'claimed') {
        return 0;
      }
      return 1;
    },
    release: async () => {
      assertHealthy();
      await control(`${endpoint}/release`, { method: 'POST' });
      released = true;
      await status();
    },
    delivered: async () => {
      if (failure) {
        throw failure;
      }
      if (delivered) {
        return;
      }
      assertHealthy();
      if (!released) {
        throw new Error('Owned controller reply must be released before delivery is awaited.');
      }
      for (;;) {
        const snapshot = await status();
        if (bodyComplete && snapshot.state === 'wire-finished') {
          delivered = true;
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    },
    dispose: () => {
      disposal ??= (async () => {
        disposed = true;
        if (!delivered) {
          fail('disposed-before-delivery');
        }
        page.off('response', onResponse);
        page.off('requestfinished', onFinished);
        page.off('requestfailed', onFailed);
        page.off('close', onClosed);
        const removal = Promise.resolve().then(async () => {
          if (!page.isClosed()) {
            await page.unroute(matches, onRoute);
          }
        });
        const cancellation = Promise.resolve().then(() => control(`${endpoint}/cancel`, { method: 'POST' }));
        const outcomes = await Promise.allSettled([removal, cancellation]);
        outcomes.push(...(await Promise.allSettled(continuations)));
        reportFailures(outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason] : [])));
      })();
      return disposal;
    },
  };
}
