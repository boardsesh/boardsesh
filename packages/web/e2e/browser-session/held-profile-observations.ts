import type { APIResponse, Frame, Page, Request, Response, Route } from '@playwright/test';
import { parse, print } from 'graphql';

// A diagnostic label for the app's current GET_PROFILE document, never an admission check.
const PROFILE_DOCUMENT = print(
  parse(`query GetProfile {
  profile { id email displayName avatarUrl isTester createdAt favoriteCount }
}`),
);
const MAX_EVENTS = 64;
type Operation = 'get-profile' | 'other';
type BodyState = 'unknown' | 'pending' | 'finished' | 'failed';
type ErrorCode = 'timeout' | 'aborted' | 'connection-reset' | 'connection-refused' | 'webkit-internal-error' | 'other';
type RouteStage =
  | 'route-matched'
  | 'fetch-entered'
  | 'fetch-succeeded'
  | 'fetch-failed'
  | 'reply-queued'
  | 'fulfillment-entered'
  | 'fulfillment-succeeded'
  | 'fulfillment-failed';
type SnapshotStage =
  | 'reload-committed'
  | 'held-ready'
  | 'release'
  | 'deliveries-settled'
  | 'document-check'
  | 'control-passed'
  | 'control-failed'
  | 'switch-passed'
  | 'switch-failed';
type Stage =
  | RouteStage
  | SnapshotStage
  | 'request-observed'
  | 'browser-response'
  | 'browser-body-finished'
  | 'browser-request-failed'
  | 'main-frame-navigated';
type RequestState = {
  requestId: number;
  operation: Operation;
  arrivalPhase: 'before-reload-commit' | 'after-reload-commit';
  responseObserved: boolean;
  body: BodyState;
};

export function heldProfileOperation(method: string, postData: string | null): Operation {
  try {
    if (method !== 'POST' || postData === null) {
      return 'other';
    }
    const payload: unknown = JSON.parse(postData);
    if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
      return 'other';
    }
    const { operationName, query } = payload as { operationName?: unknown; query?: unknown };
    return operationName === 'GetProfile' && typeof query === 'string' && print(parse(query)) === PROFILE_DOCUMENT
      ? 'get-profile'
      : 'other';
  } catch {
    return 'other';
  }
}

function errorCode(error: unknown): ErrorCode {
  let message: unknown = null;
  if (typeof error === 'string') {
    message = error;
  } else if (typeof error === 'object' && error !== null && 'message' in error) {
    message = (error as { message: unknown }).message;
  }
  if (typeof message !== 'string') {
    return 'other';
  }
  if (/timeout|timed out/i.test(message)) {
    return 'timeout';
  }
  if (/abort|cancel/i.test(message)) {
    return 'aborted';
  }
  if (/ECONNRESET|connection reset|socket hang up/i.test(message)) {
    return 'connection-reset';
  }
  if (/ECONNREFUSED|connection refused/i.test(message)) {
    return 'connection-refused';
  }
  if (/internal error/i.test(message)) {
    return 'webkit-internal-error';
  }
  return 'other';
}

/** Observes only the existing browser requests. It sends no browser commands and owns no transport work. */
export function observeHeldProfileReplies(
  page: Page,
  graphqlUrl: string,
  sink: (record: Readonly<Record<string, string | number | boolean | null>>) => void = (record) =>
    console.info('[held-profile]', record),
) {
  const requests = new WeakMap<Request, RequestState>();
  let nextRequestId = 1;
  let events = 0;
  let sealed = false;
  let reloadCommitted = false;
  let navigationObserved = false;
  let sameDocument: boolean | null = null;
  const removers: (() => void)[] = [];
  const safely = (action: () => void) => {
    try {
      if (!sealed) {
        action();
      }
    } catch {
      /* Observation must not change the test's outcome. */
    }
  };
  const dispose = () => {
    sealed = true;
    for (const remove of removers.splice(0)) {
      try {
        remove();
      } catch {
        /* Try every owned listener. */
      }
    }
  };
  const emit = (stage: Stage, state?: RequestState, response?: APIResponse | Response, failure?: unknown) => {
    safely(() => {
      let pathname: '/' | '/profile' | 'other' = 'other';
      const actualPath = new URL(page.url()).pathname;
      if (actualPath === '/' || actualPath === '/profile') {
        pathname = actualPath;
      }
      const responseStatus = response?.status();
      let status: number | null = null;
      if (
        typeof responseStatus === 'number' &&
        Number.isInteger(responseStatus) &&
        responseStatus >= 100 &&
        responseStatus <= 599
      ) {
        status = responseStatus;
      }
      const record = {
        stage,
        requestId: state?.requestId ?? null,
        operation: state?.operation ?? null,
        arrivalPhase: state?.arrivalPhase ?? null,
        pathname,
        sameDocument,
        mainFrameNavigationObserved: navigationObserved,
        responseObserved: state?.responseObserved ?? null,
        body: state?.body ?? null,
        status,
        errorCode: failure === undefined ? null : errorCode(failure),
      };
      // Reserve the last slot for a static marker; consume the budget before invoking the sink.
      events += 1;
      if (events === MAX_EVENTS) {
        dispose();
        sink({ stage: 'truncated', limit: MAX_EVENTS });
      } else {
        sink(record);
      }
    });
  };
  const stateFor = (request: Request) => {
    let state = requests.get(request);
    if (!state && request.url() === graphqlUrl) {
      state = {
        requestId: nextRequestId++,
        operation: heldProfileOperation(request.method(), request.postData()),
        arrivalPhase: reloadCommitted ? 'after-reload-commit' : 'before-reload-commit',
        responseObserved: false,
        body: 'unknown',
      };
      requests.set(request, state);
    }
    return state;
  };
  const onRequest = (request: Request) =>
    safely(() => {
      const state = stateFor(request);
      if (state) {
        emit('request-observed', state);
      }
    });
  const onResponse = (response: Response) =>
    safely(() => {
      // The key is the exact original browser Request, not route.fetch's separate APIResponse.
      const state = requests.get(response.request());
      if (!state) {
        return;
      }
      state.responseObserved = true;
      state.body = 'pending';
      emit('browser-response', state, response);
    });
  const onFinished = (request: Request) =>
    safely(() => {
      const state = requests.get(request);
      if (!state) {
        return;
      }
      // Playwright's requestfinished is emitted after the original browser response body is downloaded.
      state.body = 'finished';
      emit('browser-body-finished', state);
    });
  const onFailed = (request: Request) =>
    safely(() => {
      const state = requests.get(request);
      if (!state) {
        return;
      }
      state.body = 'failed';
      emit('browser-request-failed', state, undefined, request.failure()?.errorText);
    });
  const onNavigated = (frame: Frame) =>
    safely(() => {
      if (frame !== page.mainFrame()) {
        return;
      }
      navigationObserved = true;
      sameDocument = null;
      emit('main-frame-navigated');
    });
  // Register removal before installation so even a partially installed observer is disposable.
  safely(() => {
    removers.push(() => page.off('request', onRequest));
    page.on('request', onRequest);
  });
  safely(() => {
    removers.push(() => page.off('response', onResponse));
    page.on('response', onResponse);
  });
  safely(() => {
    removers.push(() => page.off('requestfinished', onFinished));
    page.on('requestfinished', onFinished);
  });
  safely(() => {
    removers.push(() => page.off('requestfailed', onFailed));
    page.on('requestfailed', onFailed);
  });
  safely(() => {
    removers.push(() => page.off('framenavigated', onNavigated));
    page.on('framenavigated', onNavigated);
  });
  return {
    route(stage: RouteStage, route: Route, response?: APIResponse, failure?: unknown) {
      safely(() => {
        const state = stateFor(route.request());
        if (state) {
          emit(stage, state, response, failure);
        }
      });
    },
    snapshot(stage: SnapshotStage, observedSameDocument?: boolean) {
      safely(() => {
        if (stage === 'reload-committed') {
          reloadCommitted = true;
        }
        if (observedSameDocument !== undefined) {
          sameDocument = observedSameDocument;
        }
        emit(stage);
      });
    },
    dispose,
  };
}
