import type { Page, Request, Response } from '@playwright/test';
import { heldProfileOperation, observeHeldProfileReplies } from './held-profile-observations';
import type { OwnedControllerControl } from './owned-controller-reply';
import type { OwnedProfileStatus } from './owned-profile-holds';
import { APP_ORIGIN, WS_HOST } from './stack';
import {
  OWNED_PROFILE_REQUEST_BYTES,
  isOwnedProfilePurpose,
  profileRequestFingerprint,
  profileRequestSubject,
  type ProfileSubject,
  type OwnedProfilePurpose,
} from './owned-profile-identity';

export interface OwnedProfileReplies {
  commitReload(this: void, response: Response | null): void;
  /** Provisional unique pairing + upstream200/END; full wire identity is final-only. */
  profileReady(this: void): Promise<boolean>;
  count(this: void): number;
  release(this: void): Promise<void>;
  delivered(this: void): Promise<void>;
  dispose(this: void): Promise<void>;
  observations: ReturnType<typeof observeHeldProfileReplies>;
}

interface OriginalReply {
  readonly request: Request;
  readonly profile: boolean;
  responseStatus: number | undefined;
  bodyComplete: boolean;
  originalId: number;
  provisionalFingerprint: string | undefined;
}

function report(failures: readonly unknown[]): void {
  const unique = [...new Set(failures)];
  if (unique.length === 1) {
    throw unique[0];
  }
  if (unique.length > 1) {
    throw new AggregateError(unique, 'Owned Profile reply and cleanup failures.');
  }
}

/** Observe the existing initial Profile flow; issue no query or browser transport command. */
export function observeOwnedProfileSubject(page: Page, expectedUserId: string) {
  const requests = new Set<Request>();
  const work: Promise<void>[] = [];
  const failures: unknown[] = [];
  let subject: ProfileSubject | undefined;
  const onRequest = (request: Request) => {
    if (request.url() !== `https://${WS_HOST}/graphql` || request.method() !== 'POST') {
      return;
    }
    const body = request.postDataBuffer();
    if (!body || body.length > OWNED_PROFILE_REQUEST_BYTES) {
      return;
    }
    if (heldProfileOperation(request.method(), body.toString('utf8')) === 'get-profile') {
      requests.add(request);
    }
  };
  const onFinished = (request: Request) => {
    if (!requests.has(request)) {
      return;
    }
    work.push(
      (async () => {
        const response = await request.response();
        if (!response || response.status() !== 200 || (await response.finished())) {
          throw new Error('Initial Profile body did not finish.');
        }
        const headers = await request.allHeaders();
        const observed = profileRequestSubject(headers.authorization);
        if (!observed || observed.userId !== expectedUserId || headers.origin !== APP_ORIGIN) {
          throw new Error('Initial Profile subject does not match the existing A flow.');
        }
        if (subject && (subject.userId !== observed.userId || subject.sessionId !== observed.sessionId)) {
          throw new Error('Initial Profile flow has ambiguous session subjects.');
        }
        subject = observed;
      })().catch((failure: unknown) => {
        failures.push(failure);
      }),
    );
  };
  page.on('request', onRequest);
  page.on('requestfinished', onFinished);
  const dispose = async () => {
    page.off('request', onRequest);
    page.off('requestfinished', onFinished);
    await Promise.all(work);
    report(failures);
  };
  return {
    dispose,
    finish: async () => {
      await dispose();
      if (!subject) {
        throw new Error('No completed original Profile subject was observed.');
      }
      return subject;
    },
  };
}

export async function disposeOwnedProfileReplies(
  replies: readonly Pick<OwnedProfileReplies, 'dispose'>[],
  earlierFailures: readonly unknown[] = [],
): Promise<void> {
  const outcomes = await Promise.allSettled(replies.map(async (reply) => reply.dispose()));
  report([
    ...earlierFailures,
    ...outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason] : [])),
  ]);
}

/**
 * Own the next /profile document's original POSTs. Admission is synchronous at
 * request observation, before any registration awaits; release closes it before
 * joining all admitted work. No SDK replay, response reconstruction or extra query.
 */
export async function armOwnedProfileReplies(
  page: Page,
  control: OwnedControllerControl,
  subject: ProfileSubject,
  purpose: OwnedProfilePurpose,
): Promise<OwnedProfileReplies> {
  if (!isOwnedProfilePurpose(purpose)) {
    throw new Error('Invalid Owned Profile purpose.');
  }
  const { id, key } = await control<{ id: string; key: string }>('/owned-profile-holds', {
    method: 'POST',
    body: JSON.stringify({ ...subject, purpose }),
  });
  const endpoint = `/owned-profile-holds/${id}`;
  const graphqlUrl = `https://${WS_HOST}/graphql`;
  const observations = observeHeldProfileReplies(page, graphqlUrl);
  const originals = new Map<Request, OriginalReply>();
  const work = new Set<Promise<void>>();
  const registrations = new Set<Promise<void>>();
  const failures: unknown[] = [];
  const failureCodes = new Set<string>();
  const pendingControl = new AbortController();
  let navigationRequest: Request | undefined;
  let navigationResponse: Response | undefined;
  let committed = false;
  let documentOpen = false;
  let sealed = false;
  let released = false;
  let releaseRequested = false;
  let delivered = false;
  let disposed = false;
  let disposal: Promise<void> | undefined;
  let releasing: Promise<void> | undefined;
  let delivery: Promise<void> | undefined;
  let wakeDelivery: (() => void) | undefined;

  function fail(code: string): void {
    if (!failureCodes.has(code)) {
      failureCodes.add(code);
      failures.push(new Error(`Owned Profile replies failed: ${code}.`));
    }
  }

  function healthy(): void {
    report(failures);
    if (disposed) {
      throw new Error('Owned Profile replies are disposed.');
    }
  }

  function own(task: Promise<void>): Promise<void> {
    // Tasks are retained until disposal; every rejection is observed immediately.
    const observed = task.catch((failure: unknown) => {
      failures.push(failure);
    });
    work.add(observed);
    return observed;
  }

  async function status(): Promise<OwnedProfileStatus> {
    healthy();
    const snapshot = await control<OwnedProfileStatus>(endpoint, { signal: pendingControl.signal });
    if (snapshot.failure) {
      fail(snapshot.failure);
    }
    if (snapshot.registered !== originals.size) {
      // Registrations may still be in flight during readiness. They must agree
      // after the synchronous admission boundary has been sealed and joined.
      if (released) {
        fail('cohort-size-mismatch');
      }
    }
    healthy();
    return snapshot;
  }

  const onRequest = (request: Request) => {
    if (request.isNavigationRequest() && request.frame() === page.mainFrame()) {
      const predecessor = request.redirectedFrom();
      if (predecessor && predecessor !== navigationRequest) {
        fail('unowned-navigation-redirect');
      }
      if (committed && !releaseRequested && !disposed) {
        fail('unexpected-document-navigation');
      }
      navigationRequest = request;
      navigationResponse = undefined;
      documentOpen = false;
    }
    if (request.url() !== graphqlUrl || request.method() !== 'POST') {
      return;
    }
    const admitted = documentOpen && !sealed && request.frame() === page.mainFrame();
    const permittedControlOutside =
      purpose === 'no-switch-control' && committed && documentOpen && sealed && request.frame() === page.mainFrame();
    // Own identity and body tracking BEFORE control registration can yield.
    if (admitted) {
      if (originals.has(request) || originals.size >= 64) {
        fail('duplicate-or-excess-original');
        return;
      }
      const body = request.postDataBuffer();
      if (!body || body.length > OWNED_PROFILE_REQUEST_BYTES) {
        fail('unavailable-request-body');
        return;
      }
      originals.set(request, {
        request,
        profile: heldProfileOperation(request.method(), body.toString('utf8')) === 'get-profile',
        responseStatus: undefined,
        bodyComplete: false,
        originalId: originals.size + 1,
        provisionalFingerprint: undefined,
      });
    }
    const originalId = originals.size;
    const registration = own(
      (async () => {
        const headers = request.headers();
        const observedSubject = profileRequestSubject(headers.authorization);
        const selected =
          (headers.origin === undefined || headers.origin === APP_ORIGIN) &&
          observedSubject?.userId === subject.userId &&
          observedSubject.sessionId === subject.sessionId;
        if (!admitted) {
          if (selected && !delivered && !permittedControlOutside) {
            fail('unowned-selected-browser-request');
          }
          return;
        }
        if (!selected) {
          if (!observedSubject) {
            fail('missing-browser-subject');
          } else if (observedSubject.userId !== subject.userId) {
            fail('browser-user-mismatch');
          } else if (observedSubject.sessionId !== subject.sessionId) {
            fail('browser-session-mismatch');
          } else {
            fail('browser-origin-unavailable-or-mismatched');
          }
          return;
        }
        const fingerprint = profileRequestFingerprint(
          key,
          {
            method: request.method(),
            url: request.url(),
            origin: headers.origin,
            contentType: headers['content-type'],
            authorization: headers.authorization,
            contentEncoding: headers['content-encoding'],
          },
          request.postDataBuffer(),
          'provisional',
        );
        const original = originals.get(request);
        if (original) {
          original.provisionalFingerprint = fingerprint;
        }
        await control(`${endpoint}/register`, {
          method: 'POST',
          signal: pendingControl.signal,
          body: JSON.stringify({ fingerprint, originalId }),
        });
      })(),
    );
    if (admitted) {
      registrations.add(registration);
    }
  };

  const onResponse = (response: Response) => {
    if (response.request() === navigationRequest) {
      navigationResponse = response;
    }
    const original = originals.get(response.request());
    if (!original) {
      return;
    }
    if (original.profile && response.status() !== 200) {
      fail('browser-response-status');
      return;
    }
    original.responseStatus = response.status();
  };
  const onFinished = (request: Request) => {
    const original = originals.get(request);
    if (!original) {
      return;
    }
    void own(
      (async () => {
        const response = await request.response();
        if (!response || response.status() !== original.responseStatus || (await response.finished())) {
          fail('browser-body-incomplete');
          return;
        }
        const headers = await request.allHeaders();
        const fullFingerprint = profileRequestFingerprint(
          key,
          {
            method: request.method(),
            url: request.url(),
            origin: headers.origin,
            contentType: headers['content-type'],
            authorization: headers.authorization,
            contentEncoding: headers['content-encoding'],
          },
          request.postDataBuffer(),
        );
        if (!original.provisionalFingerprint) {
          fail('missing-provisional-fingerprint');
          return;
        }
        await control(`${endpoint}/verify`, {
          method: 'POST',
          signal: pendingControl.signal,
          body: JSON.stringify({
            provisional: original.provisionalFingerprint,
            full: fullFingerprint,
            originalId: original.originalId,
          }),
        });
        // Network completion alone is insufficient: the exact full wire tuple
        // (including actual Origin) must match the SAME immutable edge lease.
        original.bodyComplete = true;
      })(),
    );
  };
  const onFailed = (request: Request) => {
    if (request === navigationRequest) {
      navigationRequest = undefined;
      navigationResponse = undefined;
      fail('document-navigation-failed');
    }
    const original = originals.get(request);
    if (original && !original.bodyComplete) {
      fail('browser-request-failed');
    }
  };
  const onClosed = () => {
    if (!delivered && !disposed) {
      fail('page-closed');
    }
  };
  function removeListeners(): void {
    page.off('request', onRequest);
    page.off('response', onResponse);
    page.off('requestfinished', onFinished);
    page.off('requestfailed', onFailed);
    page.off('close', onClosed);
    observations.dispose();
  }
  try {
    // Install observers before routing can continue any original Request.
    page.on('request', onRequest);
    page.on('response', onResponse);
    page.on('requestfinished', onFinished);
    page.on('requestfailed', onFailed);
    page.on('close', onClosed);
  } catch (error) {
    removeListeners();
    const outcomes = await Promise.allSettled([
      Promise.resolve().then(() => control(`${endpoint}/cancel`, { method: 'POST' })),
    ]);
    report([error, ...outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason] : []))]);
    throw error;
  }

  return {
    observations,
    commitReload: (response) => {
      healthy();
      const expectedUrl = `${APP_ORIGIN}/profile`;
      if (
        committed ||
        !response ||
        response !== navigationResponse ||
        response.request() !== navigationRequest ||
        navigationRequest.url() !== expectedUrl ||
        page.url() !== expectedUrl
      ) {
        fail('unconfirmed-document-commit');
        healthy();
        return;
      }
      // The caller hands off the Response from its existing reload/goto awaited
      // with waitUntil:commit. Public framenavigated/history events grant nothing.
      committed = true;
      documentOpen = true;
      navigationRequest = undefined;
      navigationResponse = undefined;
    },
    count: () => originals.size,
    profileReady: async () => (await status()).profileHolding > 0,
    release: () => {
      if (!releasing) {
        // No admitted task can be added after this line, even while joining.
        sealed = true;
        releasing = (async () => {
          healthy();
          await Promise.all(registrations);
          healthy();
          await control(`${endpoint}/seal`, { method: 'POST', signal: pendingControl.signal });
          releaseRequested = true;
          await control(`${endpoint}/release`, { method: 'POST', signal: pendingControl.signal });
          released = true;
          await status();
        })();
      }
      return releasing;
    },
    delivered: () => {
      delivery ??= (async () => {
        healthy();
        if (!released) {
          throw new Error('Owned Profile replies must be released before delivery is awaited.');
        }
        for (;;) {
          const snapshot = await status();
          if (
            snapshot.wireFinished === originals.size &&
            [...originals.values()].every((reply) => reply.bodyComplete)
          ) {
            await control(`${endpoint}/delivered`, { method: 'POST', signal: pendingControl.signal });
            delivered = true;
            return;
          }
          await new Promise<void>((resolve) => {
            const timer = setTimeout(() => {
              wakeDelivery = undefined;
              resolve();
            }, 25);
            wakeDelivery = () => {
              clearTimeout(timer);
              wakeDelivery = undefined;
              resolve();
            };
          });
        }
      })();
      void delivery.catch(() => undefined);
      return delivery;
    },
    dispose: () => {
      disposal ??= (async () => {
        disposed = true;
        sealed = true;
        if (!delivered) {
          fail('disposed-before-delivery');
        }
        pendingControl.abort();
        wakeDelivery?.();
        removeListeners();
        const outcomes = await Promise.allSettled([
          Promise.resolve().then(() => control(`${endpoint}/cancel`, { method: 'POST' })),
        ]);
        // No owned listener can now start work, and every admitted request already owns work.
        outcomes.push(...(await Promise.allSettled(work)));
        if (releasing) {
          outcomes.push(...(await Promise.allSettled([releasing])));
        }
        if (delivery) {
          outcomes.push(...(await Promise.allSettled([delivery])));
        }
        report([
          ...failures,
          ...outcomes.flatMap((outcome) => (outcome.status === 'rejected' ? [outcome.reason] : [])),
        ]);
      })();
      return disposal;
    },
  };
}
