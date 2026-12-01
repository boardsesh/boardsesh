import { describe, expect, it, vi } from 'vitest';
import { createFeatureFlagRequestDeduplicator } from '../feature-flag-request-deduplicator';

function response(body = '{"flags":{"test":{"enabled":true}},"requestId":"response-1"}', status = 200) {
  return { status, text: vi.fn(async () => body) };
}

function deferred<T>() {
  let resolve!: (result: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

describe('feature flag request deduplication', () => {
  it('shares an identical in-flight request and buffers its body only once', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const pending = deferred<ReturnType<typeof response>>();
    const send = vi.fn(() => pending.promise);
    const first = deduplicate('same-authority-and-body', send);
    const second = deduplicate('same-authority-and-body', send);
    await Promise.resolve();
    expect(send).toHaveBeenCalledTimes(1);

    const upstream = response();
    pending.resolve(upstream);
    const [firstResponse, secondResponse] = await Promise.all([first, second]);
    expect(upstream.text).toHaveBeenCalledTimes(1);
    expect(firstResponse).not.toBe(secondResponse);
    expect(await firstResponse.json()).toEqual(await secondResponse.json());
    expect(await firstResponse.text()).toBe(await secondResponse.text());
  });

  it('reuses the SDK queued follow-up for one second after successful completion', async () => {
    let timestamp = 0;
    const deduplicate = createFeatureFlagRequestDeduplicator({ now: () => timestamp });
    const send = vi.fn(async () => response());
    await deduplicate('request', send);
    timestamp = 999;
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(1);
    timestamp = 1_000;
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('starts the window at response completion rather than request start', async () => {
    let timestamp = 0;
    const deduplicate = createFeatureFlagRequestDeduplicator({ now: () => timestamp });
    const pending = deferred<ReturnType<typeof response>>();
    const send = vi.fn(() => pending.promise);
    const first = deduplicate('request', send);
    timestamp = 10_000;
    pending.resolve(response());
    await first;
    timestamp = 10_999;
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('does not extend the completed response window on cache hits', async () => {
    let timestamp = 0;
    const deduplicate = createFeatureFlagRequestDeduplicator({ now: () => timestamp });
    const send = vi.fn(async () => response());
    await deduplicate('request', send);
    timestamp = 900;
    await deduplicate('request', send);
    timestamp = 1_000;
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('never shares between different client helpers', async () => {
    const firstClient = createFeatureFlagRequestDeduplicator();
    const secondClient = createFeatureFlagRequestDeduplicator();
    const send = vi.fn(async () => response());
    await firstClient('same-request', send);
    await secondClient('same-request', send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('sends changed targeting inputs immediately and forgets the earlier account', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const send = vi.fn(async () => response());
    await deduplicate('account-a', send);
    await deduplicate('account-b', send);
    await deduplicate('account-a', send);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('does not let an older completion replace the current request', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const pending = deferred<ReturnType<typeof response>>();
    const firstSend = vi.fn(() => pending.promise);
    const secondSend = vi.fn(async () => response('{"flags":{},"requestId":"account-b"}'));
    const first = deduplicate('account-a', firstSend);
    const second = await deduplicate('account-b', secondSend);
    pending.resolve(response());
    await first;
    const retained = await deduplicate('account-b', secondSend);
    expect(await retained.json()).toEqual(await second.json());
    expect(secondSend).toHaveBeenCalledTimes(1);
  });

  it('does not let an older failure clear the newer successful response', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const pending = deferred<ReturnType<typeof response>>();
    const first = deduplicate('account-a', () => pending.promise);
    const firstFailure = expect(first).rejects.toThrow('old request failed');
    const secondSend = vi.fn(async () => response());
    await deduplicate('account-b', secondSend);
    pending.reject(new Error('old request failed'));
    await firstFailure;
    await deduplicate('account-b', secondSend);
    expect(secondSend).toHaveBeenCalledTimes(1);
  });

  it('shares a failed in-flight request but retries the next attempt', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const pending = deferred<ReturnType<typeof response>>();
    const send = vi.fn(() => pending.promise);
    const first = deduplicate('request', send);
    const second = deduplicate('request', send);
    const failure = new Error('network unavailable');
    const both = Promise.allSettled([first, second]);
    pending.reject(failure);
    expect(await both).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);
    const retry = vi.fn(async () => response());
    await deduplicate('request', retry);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('retries if reading the response body fails', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const send = vi.fn(async () => ({
      status: 200,
      text: async () => {
        throw new Error('body unavailable');
      },
    }));
    await expect(deduplicate('request', send)).rejects.toThrow('body unavailable');
    await expect(deduplicate('request', send)).rejects.toThrow('body unavailable');
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([400, 429, 500])('preserves HTTP %i and never retains it for the queued retry', async (status) => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const send = vi.fn(async () => response('{"error":"upstream failed"}', status));
    const result = await deduplicate('request', send);
    expect(result.status).toBe(status);
    expect(await result.json()).toEqual({ error: 'upstream failed' });
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('exposes a retryable status before an error body that throws is consumed', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const text = vi.fn(async () => {
      throw new Error('unreadable error body');
    });
    const send = vi.fn(async () => ({ status: 503, text }));
    const result = await deduplicate('request', send);
    expect(result.status).toBe(503);
    expect(text).not.toHaveBeenCalled();
    await expect(result.text()).rejects.toThrow('unreadable error body');
    await expect(result.json()).rejects.toThrow('unreadable error body');
    expect(text).toHaveBeenCalledTimes(1);
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('exposes a retryable status without awaiting a stalled error body', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const pendingBody = deferred<string>();
    const text = vi.fn(() => pendingBody.promise);
    const result = await deduplicate('request', async () => ({ status: 503, text }));
    expect(result.status).toBe(503);
    expect(text).not.toHaveBeenCalled();
    pendingBody.resolve('later');
  });

  it('preserves the unread error stream so the SDK can cancel it before retrying', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({ cancel });
    const text = vi.fn(async () => 'unread error');
    const result = await deduplicate('request', async () => ({ status: 503, text, body }));
    expect(result.body).toBe(body);
    expect(text).not.toHaveBeenCalled();
    await result.body?.cancel();
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('does not expose an already-consumed successful response stream', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const body = new ReadableStream<Uint8Array>();
    const result = await deduplicate('request', async () => ({ ...response(), body }));
    expect(result.body).toBeUndefined();
    await body.cancel();
  });

  it('does not retain a response cancelled while its body was being read', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const pendingBody = deferred<string>();
    const readingBody = deferred<void>();
    let cancelled = false;
    const firstSend = vi.fn(async () => ({
      status: 200,
      text: () => {
        readingBody.resolve();
        return pendingBody.promise;
      },
    }));
    const first = deduplicate('request', firstSend, () => cancelled);
    await readingBody.promise;
    cancelled = true;
    pendingBody.resolve('{"flags":{}}');
    await first;
    const retry = vi.fn(async () => response());
    await deduplicate('request', retry);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('does not share a request whose original transport was cancelled', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const pending = deferred<ReturnType<typeof response>>();
    let cancelled = false;
    const first = deduplicate(
      'request',
      () => pending.promise,
      () => cancelled,
    );
    cancelled = true;
    const retry = vi.fn(async () => response());
    await deduplicate('request', retry);
    expect(retry).toHaveBeenCalledTimes(1);
    pending.resolve(response());
    await first;
  });

  it('does not reuse a response when the incoming call is already cancelled', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const send = vi.fn(async () => response());
    await deduplicate('request', send);
    await deduplicate('request', send, () => true);
    expect(send).toHaveBeenCalledTimes(2);
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('does not reuse a retained response after its transport is cancelled', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    let cancelled = false;
    const send = vi.fn(async () => response());
    await deduplicate('request', send, () => cancelled);
    cancelled = true;
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    '{"quotaLimited":["feature_flags"],"flags":{}}',
    '{"errorsWhileComputingFlags":true,"flags":{}}',
    '{"requestError":{"type":"network_error"},"flags":{}}',
    '{}',
    '{"flags":false}',
    '{"flags":[]}',
    '{"flags":{"test":null}}',
    '{"flags":{"test":true}}',
    '{"flags":{"test":{}}}',
    '{"flags":{"test":{"enabled":"true"}}}',
    '{"flags":{"test":{"enabled":true,"variant":false}}}',
    '{"flags":{"test":{"enabled":true,"failed":true}}}',
    '{"featureFlags":{"test":null}}',
    '{"featureFlags":{"test":{}}}',
    '{"config":{"featureFlags":true}}',
    'null',
    '[]',
    'false',
  ])('does not retain unhealthy JSON %s', async (body) => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const send = vi.fn(async () => response(body));
    const result = await deduplicate('request', send);
    expect(await result.json()).toEqual(JSON.parse(body));
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('preserves invalid JSON text and lets json consumers see its parse failure', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const send = vi.fn(async () => response('not JSON'));
    const result = await deduplicate('request', send);
    expect(await result.text()).toBe('not JSON');
    await expect(result.json()).rejects.toThrow(SyntaxError);
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it.each([
    '{"flags":{},"quotaLimited":[],"errorsWhileComputingFlags":false}',
    '{"featureFlags":{},"featureFlagPayloads":{}}',
    '{"flags":{"test":{"enabled":true,"variant":"test"},"off":{"enabled":false,"variant":null}}}',
    '{"featureFlags":{"test":"test","off":false}}',
  ])('retains healthy empty flag maps %s', async (body) => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const send = vi.fn(async () => response(body));
    await deduplicate('request', send);
    await deduplicate('request', send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('returns independent parsed objects to consumers of a reused response', async () => {
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const send = vi.fn(async () => response());
    const first = await deduplicate('request', send);
    const second = await deduplicate('request', send);
    const firstJson = (await first.json()) as Record<string, unknown>;
    firstJson.requestId = 'mutated';
    expect(await second.json()).toMatchObject({ requestId: 'response-1' });
    expect(await first.json()).toMatchObject({ requestId: 'response-1' });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
