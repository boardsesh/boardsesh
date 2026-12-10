/// <reference types="node" />
import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  OwnedProfileHolds,
  type ProfileResponseLease,
} from '../../packages/web/e2e/browser-session/owned-profile-holds';
import {
  OWNED_PROFILE_REQUEST_BYTES,
  profileRequestFingerprint,
  profileRequestSubject,
  type ProfileRequestMetadata,
  type OwnedProfilePurpose,
} from '../../packages/web/e2e/browser-session/owned-profile-identity';
import {
  armOwnedProfileReplies,
  disposeOwnedProfileReplies,
  type OwnedProfileReplies,
} from '../../packages/web/e2e/browser-session/owned-profile-replies';
import type { OwnedControllerControl } from '../../packages/web/e2e/browser-session/owned-controller-reply';
import { withOwnedProfileProofResources } from '../../packages/web/e2e/browser-session/owned-profile-proof-resources';

const subject = { userId: 'owned-user', sessionId: 'owned-session' };
const PURPOSES = ['no-switch-control', 'cross-account-switch'] as const;
const encode = (payload: unknown) => Buffer.from(JSON.stringify(payload)).toString('base64url');
const authorization = (issuedAt = 1, session = subject) =>
  `Bearer ${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ iss: 'boardsesh', aud: 'boardsesh-browser', sub: session.userId, sid: session.sessionId, gen: 0, iat: issuedAt, exp: issuedAt + 900 })}.signature`;
const metadata = (issuedAt = 1): ProfileRequestMetadata => ({
  method: 'POST',
  url: 'https://ws.boardsesh.test/graphql',
  origin: 'https://app.boardsesh.test',
  contentType: 'application/json',
  authorization: authorization(issuedAt),
  contentEncoding: undefined,
});
const body = (kind = 'profile') =>
  Buffer.from(
    JSON.stringify({
      operationName: kind === 'profile' ? 'GetProfile' : 'Other',
      query:
        kind === 'profile'
          ? 'query GetProfile { profile { id email displayName avatarUrl isTester createdAt favoriteCount } }'
          : 'query Other { ping }',
    }),
  );
function lease(holds: OwnedProfileHolds, request = metadata(), autoClose = true): ProfileResponseLease {
  const candidate = holds.reserve(request);
  if (!candidate) {
    throw new Error('Expected a selected original lease.');
  }
  if (autoClose) {
    candidate.signal.addEventListener(
      'abort',
      () => {
        candidate.closed('upstream');
        candidate.closed('browser');
      },
      { once: true },
    );
    const finished = candidate.finished.bind(candidate);
    candidate.finished = () => {
      finished();
      candidate.closed('upstream');
      candidate.closed('browser');
    };
  }
  return candidate;
}
function upload(candidate: ProfileResponseLease, encoded = body()) {
  candidate.requestBytes(encoded);
  candidate.requestEnded();
}
function armed(holds = new OwnedProfileHolds(), purpose: OwnedProfilePurpose = 'cross-account-switch') {
  return { holds, group: holds.arm(subject, purpose)! };
}
function register(
  holds: OwnedProfileHolds,
  group: { id: string; key: string },
  originalId = 1,
  encoded = body(),
  request = metadata(),
) {
  const fingerprint = profileRequestFingerprint(group.key, request, encoded, 'provisional');
  expect(holds.register(group.id, fingerprint, originalId)).toBe(true);
  return fingerprint;
}
async function ready(purpose: OwnedProfilePurpose = 'cross-account-switch') {
  const { holds, group } = armed(new OwnedProfileHolds(), purpose);
  register(holds, group);
  const original = lease(holds);
  upload(original);
  const emission = original.completed(200);
  await Promise.resolve();
  return { holds, group, original, emission };
}

describe('transparent Profile identity', () => {
  it('routes refreshed tokens by stable session, while fingerprints retain exact raw authorization', () => {
    expect(profileRequestSubject(authorization(1))).toEqual(subject);
    expect(profileRequestSubject(authorization(2))).toEqual(subject);
    expect(profileRequestFingerprint('key', metadata(1), body())).not.toBe(
      profileRequestFingerprint('key', metadata(2), body()),
    );
    expect(profileRequestFingerprint('key', metadata(), body())).not.toBe(
      profileRequestFingerprint('key', metadata(), Buffer.concat([body(), Buffer.from(' ')])),
    );
  });
  it.each([undefined, '', 'Bearer invalid', `Bearer ${'x'.repeat(4097)}`])(
    'rejects missing/malformed/bounded authorization',
    (credential) => {
      expect(profileRequestSubject(credential)).toBeUndefined();
    },
  );
  it.each([
    { request: { ...metadata(), origin: undefined }, encoded: body() },
    { request: { ...metadata(), contentEncoding: 'gzip' }, encoded: body() },
    { request: metadata(), encoded: null },
    { request: metadata(), encoded: Buffer.alloc(OWNED_PROFILE_REQUEST_BYTES + 1) },
  ])('refuses unsupported fingerprint input without normalization', ({ request, encoded }) => {
    expect(() => profileRequestFingerprint('key', request, encoded)).toThrow('metadata or encoded body');
  });
});

describe('transparent Profile ownership', () => {
  it.each([undefined, '', 'control', null])('refuses missing or invalid registry purpose: %s', (purpose) => {
    const holds = new OwnedProfileHolds();
    expect(holds.arm(subject, purpose as OwnedProfilePurpose)).toBeUndefined();
    expect(holds.size).toBe(0);
  });
  it.each(PURPOSES)('keeps late outside traffic separate from pending original verification: %s', async (purpose) => {
    const state = await ready(purpose);
    state.holds.seal(state.group.id);
    expect(await state.holds.release(state.group.id)).toBe(true);
    await state.emission;
    state.original.finished();
    const outside = lease(state.holds);
    upload(outside, body('other'));
    expect(await outside.completed(503)).toBe(true);
    outside.finished();
    expect(state.holds.status(state.group.id)).toMatchObject({
      registered: 1,
      paired: 1,
      wireFinished: 1,
      verified: 0,
    });
    expect(await state.holds.delivered(state.group.id)).toBe(false);
    const control = purpose === 'no-switch-control';
    expect(state.holds.status(state.group.id)?.failure).toBe(control ? null : 'unregistered-late-request');
    expect(
      state.holds.verify(
        state.group.id,
        profileRequestFingerprint(state.group.key, metadata(), body(), 'provisional'),
        profileRequestFingerprint(state.group.key, metadata(), body()),
        1,
      ),
    ).toBe(control);
    expect(await state.holds.delivered(state.group.id)).toBe(control);
    await state.holds.cancelAll();
  });
  it.each(PURPOSES)('an admitted cancellation cannot become delivered: %s', async (purpose) => {
    const state = await ready(purpose);
    state.holds.seal(state.group.id);
    await state.holds.release(state.group.id);
    await state.emission;
    state.original.failed('response-closed');
    expect(state.holds.status(state.group.id)?.failure).toBe('response-closed');
    expect(await state.holds.delivered(state.group.id)).toBe(false);
    await state.holds.cancelAll();
  });
  it.each(['release', 'delivery'] as const)('a closing group cannot resume an awaiting %s operation', async (phase) => {
    const state = await ready();
    if (phase === 'release') {
      register(state.holds, state.group, 2, body('other'));
    } else {
      state.holds.seal(state.group.id);
      await state.holds.release(state.group.id);
      await state.emission;
      state.original.finished();
    }
    const prefix = lease(state.holds);
    prefix.requestBytes(body('other').subarray(0, 3));
    if (phase === 'release') {
      state.holds.seal(state.group.id);
    }
    const pending = phase === 'release' ? state.holds.release(state.group.id) : state.holds.delivered(state.group.id);
    await state.holds.cancel(state.group.id);
    expect(await pending).toBe(false);
    expect(state.holds.status(state.group.id)).toBeUndefined();
    await state.emission;
  });
  it('hard-stops outside response buffering despite its earlier sticky failure', async () => {
    const state = await ready();
    state.holds.seal(state.group.id);
    await state.holds.release(state.group.id);
    await state.emission;
    const outside = lease(state.holds);
    upload(outside, body('other'));
    expect(state.holds.status(state.group.id)?.failure).toBe('unregistered-late-request');
    expect(outside.acceptBytes(9 * 1024 * 1024)).toBe(false);
    expect(state.holds.status(state.group.id)?.failure).toBe('unregistered-late-request');
    await state.holds.cancelAll();
  });
  it('cancel closes admission before late binding and joins transports plus retained response work', async () => {
    const { holds, group } = armed();
    const original = lease(holds, metadata(), false);
    let finish: () => void = () => undefined;
    let settled = false;
    const cancellation = holds.cancel(group.id).finally(() => {
      settled = true;
    });
    expect(holds.reserve(metadata())).toBeUndefined();
    expect(holds.register(group.id, 'a'.repeat(64), 1)).toBe(false);
    original.started();
    original.trackResponse(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    );
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(holds.size).toBe(1);
    original.closed('upstream');
    original.closed('browser');
    await Promise.resolve();
    expect(settled).toBe(false);
    finish();
    await cancellation;
    expect(holds.size).toBe(0);
  });
  it('disposal stops and joins a still-owned outside upload/response without a fresh deadline', async () => {
    const state = await ready();
    state.holds.seal(state.group.id);
    await state.holds.release(state.group.id);
    await state.emission;
    state.original.finished();
    const outside = lease(state.holds, metadata(), false);
    upload(outside, body('other'));
    let settled = false;
    const cancellation = state.holds.cancel(state.group.id).finally(() => {
      settled = true;
    });
    expect(outside.signal.aborted).toBe(true);
    await Promise.resolve();
    expect(settled).toBe(false);
    outside.closed('upstream');
    outside.closed('browser');
    await cancellation;
    expect(state.holds.size).toBe(0);
  });
  it('a wrong full fingerprint fails after provisional readiness', async () => {
    const state = await ready();
    expect(state.holds.status(state.group.id)?.profileHolding).toBe(1);
    expect(
      state.holds.verify(
        state.group.id,
        profileRequestFingerprint(state.group.key, metadata(), body(), 'provisional'),
        'a'.repeat(64),
        1,
      ),
    ).toBe(false);
    expect(state.holds.status(state.group.id)?.failure).toBe('incomplete-delivery');
    await state.emission;
    await state.holds.cancelAll();
  });
  it.each(['browser-first', 'edge-first'] as const)(
    'pairs one original in $0 order and preserves both completion gates',
    async (order) => {
      const { holds, group } = armed();
      if (order === 'browser-first') {
        register(holds, group);
      }
      const original = lease(holds);
      upload(original);
      const emission = original.completed(200);
      if (order === 'edge-first') {
        register(holds, group);
      }
      await Promise.resolve();
      expect(holds.status(group.id)?.profileHolding).toBe(1);
      holds.seal(group.id);
      expect(await holds.release(group.id)).toBe(true);
      expect(await emission).toBe(true);
      expect(await holds.delivered(group.id)).toBe(false);
      original.finished();
      expect(
        holds.verify(
          group.id,
          profileRequestFingerprint(group.key, metadata(), body(), 'provisional'),
          profileRequestFingerprint(group.key, metadata(), body()),
          1,
        ),
      ).toBe(true);
      expect(await holds.delivered(group.id)).toBe(true);
      expect(holds.reserve(metadata())).toBeUndefined();
      await holds.cancel(group.id);
      expect(holds.size).toBe(0);
    },
  );
  it('keeps untagged/native/other sessions unrelated and rejects overlapping groups', () => {
    const { holds } = armed();
    expect(holds.arm(subject, 'cross-account-switch')).toBeUndefined();
    for (const request of [
      { ...metadata(), origin: undefined },
      { ...metadata(), method: 'OPTIONS' },
      { ...metadata(), authorization: authorization(1, { ...subject, sessionId: 'other' }) },
      { ...metadata(), url: 'https://www.boardsesh.test/api/internal/controllers' },
    ]) {
      expect(holds.reserve(request)).toBeUndefined();
    }
  });
  it.each(['browser', 'edge'] as const)('fails duplicate %s fingerprints instead of FIFO matching', async (side) => {
    const { holds, group } = armed();
    const fingerprint = register(holds, group);
    const original = lease(holds);
    upload(original);
    if (side === 'browser') {
      expect(holds.register(group.id, fingerprint, 2)).toBe(false);
    } else {
      upload(lease(holds));
    }
    expect(holds.status(group.id)?.failure).toMatch(/duplicate/);
    await holds.cancelAll();
  });
  it.each(PURPOSES)('fails unmatched pre-seal traffic even if a different target is ready: %s', async (purpose) => {
    const state = await ready(purpose);
    upload(lease(state.holds), body('other'));
    state.holds.seal(state.group.id);
    expect(await state.holds.release(state.group.id)).toBe(false);
    expect(state.holds.status(state.group.id)?.failure).toBe('unmatched-request');
    await state.emission;
  });
  it('release joins every header/upload lease, including early response END before upload END', async () => {
    const state = await ready();
    const encoded = body('other');
    register(state.holds, state.group, 2, encoded);
    const peer = lease(state.holds);
    peer.requestBytes(encoded.subarray(0, 5));
    let responseEmitted = false;
    const response = peer.completed(503).then((emitted) => {
      responseEmitted = emitted;
      return emitted;
    });
    state.holds.seal(state.group.id);
    let released = false;
    const release = state.holds.release(state.group.id).then((success) => {
      released = success;
      return success;
    });
    await Promise.resolve();
    expect(released).toBe(false);
    expect(responseEmitted).toBe(false);
    peer.requestBytes(encoded.subarray(5));
    peer.requestEnded();
    expect(await release).toBe(true);
    expect(await response).toBe(true);
    await state.emission;
    state.original.finished();
    peer.finished();
    for (const [kind, originalId] of [
      ['profile', 1],
      ['other', 2],
    ] as const) {
      expect(
        state.holds.verify(
          state.group.id,
          profileRequestFingerprint(state.group.key, metadata(), body(kind), 'provisional'),
          profileRequestFingerprint(state.group.key, metadata(), body(kind)),
          originalId,
        ),
      ).toBe(true);
    }
    expect(await state.holds.delivered(state.group.id)).toBe(true);
  });
  it('uniquely claims a pre-registered original arriving after seal', async () => {
    const state = await ready();
    register(state.holds, state.group, 2, body('other'));
    state.holds.seal(state.group.id);
    expect(await state.holds.release(state.group.id)).toBe(true);
    const late = lease(state.holds);
    upload(late, body('other'));
    expect(await late.completed(401)).toBe(true);
    await state.emission;
    late.finished();
    state.original.finished();
    expect(state.holds.status(state.group.id)?.failure).toBeNull();
    for (const [kind, originalId] of [
      ['profile', 1],
      ['other', 2],
    ] as const) {
      expect(
        state.holds.verify(
          state.group.id,
          profileRequestFingerprint(state.group.key, metadata(), body(kind), 'provisional'),
          profileRequestFingerprint(state.group.key, metadata(), body(kind)),
          originalId,
        ),
      ).toBe(true);
    }
    expect(await state.holds.delivered(state.group.id)).toBe(true);
  });
  it('passes unregistered post-seal bytes but fails until proven owned delivery', async () => {
    const state = await ready();
    state.holds.seal(state.group.id);
    await state.holds.release(state.group.id);
    await state.emission;
    const late = lease(state.holds);
    upload(late, body('other'));
    expect(await late.completed(503)).toBe(true);
    expect(late.signal.aborted).toBe(false);
    expect(state.holds.status(state.group.id)?.failure).toBe('unregistered-late-request');
    expect(await state.holds.delivered(state.group.id)).toBe(false);
  });
  it('delivery joins a post-seal upload prefix before accepting a terminal receipt', async () => {
    const state = await ready();
    state.holds.seal(state.group.id);
    await state.holds.release(state.group.id);
    await state.emission;
    state.original.finished();
    const late = lease(state.holds);
    late.requestBytes(body('other').subarray(0, 3));
    let settled = false;
    const delivery = state.holds.delivered(state.group.id).finally(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    late.requestBytes(body('other').subarray(3));
    late.requestEnded();
    expect(await delivery).toBe(false);
    expect(state.holds.status(state.group.id)?.failure).toBe('unregistered-late-request');
  });
  it.each(PURPOSES)(
    'does not accept a duplicate after wire finish but before browser completion: %s',
    async (purpose) => {
      const state = await ready(purpose);
      state.holds.seal(state.group.id);
      await state.holds.release(state.group.id);
      await state.emission;
      state.original.finished();
      upload(lease(state.holds));
      expect(state.holds.status(state.group.id)?.failure).toBe('duplicate-fingerprint');
      expect(await state.holds.delivered(state.group.id)).toBe(false);
    },
  );
  it('requires actual target200 while preserving sibling error status', async () => {
    const { holds, group } = armed();
    register(holds, group);
    const original = lease(holds);
    upload(original);
    expect(await original.completed(401)).toBe(false);
    expect(holds.status(group.id)?.failure).toBe('upstream-status');
    expect(holds.status(group.id)?.profileHolding).toBe(0);
  });
  it.each([
    'request-aborted',
    'response-closed',
    'response-error',
    'upstream-error',
    'upstream-response-error',
  ] as const)('keeps %s sticky and cancels incomplete uploads', async (failure) => {
    const { holds, group } = armed();
    const original = lease(holds);
    original.failed(failure);
    expect(await original.completed(200)).toBe(false);
    expect(holds.status(group.id)?.failure).toBe(failure);
    expect(original.signal.aborted).toBe(true);
    await holds.cancelAll();
    expect(holds.size).toBe(0);
  });
  it.each(['request', 'response', 'group', 'children'] as const)('bounds %s explicitly', (kind) => {
    const { holds, group } = armed(
      new OwnedProfileHolds({
        children: 1,
        responseBytes: kind === 'response' ? 1 : 100,
        groupBytes: kind === 'group' ? 1 : 100,
      }),
    );
    const original = lease(holds);
    if (kind === 'request') {
      original.requestBytes(Buffer.alloc(OWNED_PROFILE_REQUEST_BYTES + 1));
    } else if (kind === 'children') {
      lease(holds);
    } else {
      expect(original.acceptBytes(2)).toBe(false);
    }
    expect(holds.status(group.id)?.failure).toMatch(/limit/);
  });
});

type Page = Parameters<typeof armOwnedProfileReplies>[0];
class ProofPage extends EventEmitter {
  readonly frame = { url: () => 'https://app.boardsesh.test/profile' };
  mainFrame() {
    return this.frame;
  }
  url() {
    return this.frame.url();
  }
  isClosed() {
    return false;
  }
}
function navigation(page: ProofPage) {
  const request = {
    isNavigationRequest: () => true,
    frame: () => page.frame,
    url: () => page.frame.url(),
    redirectedFrom: () => null,
  };
  const response = { request: () => request };
  page.emit('request', request);
  page.emit('response', response);
  return response as Parameters<OwnedProfileReplies['commitReload']>[0];
}
function originalRequest(
  page: ProofPage,
  headers: Promise<Record<string, string>> = Promise.resolve({
    origin: 'https://app.boardsesh.test',
    authorization: authorization(),
    'content-type': 'application/json',
  }),
) {
  return {
    isNavigationRequest: () => false,
    frame: () => page.frame,
    url: () => metadata().url,
    method: () => 'POST',
    postData: () => body().toString(),
    postDataBuffer: () => body(),
    headers: (): Record<string, string> => ({
      origin: 'https://app.boardsesh.test',
      authorization: authorization(),
      'content-type': 'application/json',
    }),
    allHeaders: () => headers,
  };
}
describe('transparent browser ownership and cleanup', () => {
  it.each([undefined, '', 'control', null])(
    'refuses missing or invalid browser purpose before arming: %s',
    async (purpose) => {
      const page = new ProofPage();
      const attempted = vi.fn();
      const control: OwnedControllerControl = async () => {
        attempted();
        throw new Error('Invalid purpose must not arm.');
      };
      await expect(
        armOwnedProfileReplies(page as unknown as Page, control, subject, purpose as OwnedProfilePurpose),
      ).rejects.toThrow('Invalid Owned Profile purpose');
      expect(attempted).not.toHaveBeenCalled();
      expect(page.eventNames()).toEqual([]);
    },
  );
  it('caches, stops and joins the pending delivery poll during disposal', async () => {
    vi.useFakeTimers();
    try {
      const page = new ProofPage();
      let reads = 0;
      const control: OwnedControllerControl = async <Result>(path: string) => {
        if (path === '/owned-profile-holds') {
          return { id: 'group', key: 'key' } as Result;
        }
        if (path === '/owned-profile-holds/group') {
          reads += 1;
          return {
            state: 'releasing',
            failure: null,
            registered: 1,
            paired: 1,
            wireFinished: 0,
            profileHolding: 1,
            arrivals: 1,
            responseEnded: 1,
            verified: 0,
          } as Result;
        }
        return {} as Result;
      };
      const held = await armOwnedProfileReplies(page as unknown as Page, control, subject, 'cross-account-switch');
      held.commitReload(navigation(page));
      page.emit('request', originalRequest(page));
      await held.release();
      const delivery = held.delivered();
      expect(held.delivered()).toBe(delivery);
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(1);
      await expect(held.dispose()).rejects.toThrow();
      await expect(delivery).rejects.toThrow();
      expect(vi.getTimerCount()).toBe(0);
      const stoppedAt = reads;
      await vi.advanceTimersByTimeAsync(100);
      expect(reads).toBe(stoppedAt);
      expect(page.eventNames()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([undefined, 'https://other.boardsesh.test'])(
    'rejects missing/wrong final actual Origin after provisional readiness: %s',
    async (origin) => {
      const page = new ProofPage();
      const control: OwnedControllerControl = async <Result>(path: string) =>
        path === '/owned-profile-holds'
          ? ({ id: 'group', key: 'key' } as Result)
          : ({
              state: 'releasing',
              failure: null,
              registered: 1,
              paired: 1,
              wireFinished: 1,
              profileHolding: 1,
              arrivals: 1,
              responseEnded: 1,
              verified: 0,
            } as Result);
      const held = await armOwnedProfileReplies(page as unknown as Page, control, subject, 'cross-account-switch');
      held.commitReload(navigation(page));
      const finalHeaders: Record<string, string> = {
        authorization: authorization(),
        'content-type': 'application/json',
      };
      if (origin) {
        finalHeaders.origin = origin;
      }
      let response: NonNullable<Awaited<ReturnType<Page['reload']>>>;
      const original = { ...originalRequest(page, Promise.resolve(finalHeaders)), response: async () => response };
      original.headers = () => ({ authorization: authorization(), 'content-type': 'application/json' });
      page.emit('request', original);
      expect(await held.profileReady()).toBe(true);
      await held.release();
      response = {
        request: () => original,
        status: () => 200,
        finished: async () => null,
      } as unknown as typeof response;
      page.emit('response', response);
      page.emit('requestfinished', original);
      await expect(held.delivered()).rejects.toThrow('metadata or encoded body');
      await expect(held.dispose()).rejects.toThrow();
      expect(page.eventNames()).toEqual([]);
    },
  );
  it.each(PURPOSES)(
    'ignores history as a commit and rejects the response→history→old-request gap: %s',
    async (purpose) => {
      const page = new ProofPage();
      const control: OwnedControllerControl = async <Result>() => ({ id: 'group', key: 'key' }) as Result;
      const held = await armOwnedProfileReplies(page as unknown as Page, control, subject, purpose);
      const response = navigation(page);
      page.emit('framenavigated', page.frame);
      page.emit('request', originalRequest(page));
      await Promise.resolve();
      expect(held.count()).toBe(0);
      expect(() => held.commitReload(response)).toThrow('unowned-selected-browser-request');
      await expect(held.dispose()).rejects.toThrow();
      expect(page.eventNames()).toEqual([]);
    },
  );
  it.each(PURPOSES)('does not permit a new document request after seal: %s', async (purpose) => {
    const page = new ProofPage();
    const control: OwnedControllerControl = async <Result>(path: string) =>
      (path === '/owned-profile-holds' ? { id: 'group', key: 'key' } : { registered: 1 }) as Result;
    const held = await armOwnedProfileReplies(page as unknown as Page, control, subject, purpose);
    held.commitReload(navigation(page));
    page.emit('request', originalRequest(page));
    await held.release();
    navigation(page);
    page.emit('request', originalRequest(page));
    await expect(held.delivered()).rejects.toThrow('unowned-selected-browser-request');
    expect(held.count()).toBe(1);
    await expect(held.dispose()).rejects.toThrow();
    expect(page.eventNames()).toEqual([]);
  });
  it('owns request identity synchronously, joins pending registration and cancellation, and removes listeners', async () => {
    const page = new ProofPage();
    let finishHeaders: (headers: Record<string, string>) => void = () => undefined;
    const headers = new Promise<Record<string, string>>((resolve) => {
      finishHeaders = resolve;
    });
    let cancelled = false;
    const control: OwnedControllerControl = async <Result>(path: string) => {
      if (path.endsWith('/cancel')) {
        cancelled = true;
      }
      if (path.endsWith('/register')) {
        await headers;
      }
      return { id: 'group', key: 'key' } as Result;
    };
    const held = await armOwnedProfileReplies(page as unknown as Page, control, subject, 'cross-account-switch');
    held.commitReload(navigation(page));
    page.emit('request', originalRequest(page, headers));
    expect(held.count()).toBe(1);
    let settled = false;
    const disposal = held.dispose().finally(() => {
      settled = true;
    });
    void disposal.catch(() => undefined);
    await expect.poll(() => cancelled).toBe(true);
    expect(settled).toBe(false);
    finishHeaders({
      origin: 'https://app.boardsesh.test',
      authorization: authorization(),
      'content-type': 'application/json',
    });
    await expect(disposal).rejects.toThrow();
    expect(page.eventNames()).toEqual([]);
  });
  it.each(['setup', 'assertion'] as const)('attempts every proof cleanup after %s failure', async (phase) => {
    const primary = new Error(`primary ${phase}`);
    const close = new Error('close');
    const attempted: string[] = [];
    const failure = await withOwnedProfileProofResources(async (own) => {
      own(async () => {
        attempted.push('keys');
      });
      own(async () => {
        attempted.push('upstream');
      });
      own(async () => {
        attempted.push('edge');
        throw close;
      });
      if (phase === 'setup') {
        throw primary;
      }
      own(async () => {
        attempted.push('context');
        throw close;
      });
      throw primary;
    }).catch((error: unknown) => error);
    expect(attempted).toEqual(
      phase === 'setup' ? ['edge', 'upstream', 'keys'] : ['context', 'edge', 'upstream', 'keys'],
    );
    expect((failure as AggregateError).errors).toEqual([primary, close]);
  });
  it('retains primary assertions and attempts every disposal', async () => {
    const primary = new Error('assertion');
    const cleanup = new Error('cleanup');
    let attempted = false;
    const failure = await disposeOwnedProfileReplies(
      [
        {
          dispose: async () => {
            throw cleanup;
          },
        },
        {
          dispose: async () => {
            attempted = true;
          },
        },
      ],
      [primary],
    ).catch((error: unknown) => error);
    expect(attempted).toBe(true);
    expect((failure as AggregateError).errors).toEqual([primary, cleanup]);
  });
});
