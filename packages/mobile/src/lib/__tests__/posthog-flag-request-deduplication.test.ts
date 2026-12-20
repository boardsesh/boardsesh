import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { grantAnalyticsForTest, grantedConsent } from '../../../test/consent-fixture';
import { getConsentSnapshot, updateConsentState } from '../consent-state';
import {
  getPosthogFlagAuthority,
  isPosthogFlagResponseCurrent,
  setPosthogFlagAuthority,
} from '../posthog-flag-authority';

type TransportResponse = {
  status: number;
  text: () => Promise<string>;
  json: () => Promise<unknown>;
};

const transport = vi.hoisted(() => ({
  fetch: vi.fn<(url: string, options: unknown) => Promise<TransportResponse>>(),
}));

vi.mock('../anonymous-install-id', () => ({
  getFlagsInstallDistinctId: async () => 'flags-install:test-install',
}));
vi.mock('posthog-react-native', () => ({
  PostHogPersistedProperty: { FeatureFlagDetails: 'feature_flag_details' },
  PostHog: class {
    fetch(url: string, options: unknown) {
      return transport.fetch(url, options);
    }
    setPersistedProperty() {}
    getPersistedProperty() {}
  },
}));

import { ConsentPostHog } from '../posthog-client';

const POST_OPTIONS = { method: 'POST' as const, headers: {} };
const FLAGS_URL = 'https://backend.example/api/posthog/flags/?v=2';
const FLAGS_BODY = JSON.stringify({
  api_key: 'ph_test',
  distinct_id: 'sdk-anonymous-id',
  person_properties: {},
  group_properties: {},
  groups: {},
});

function response(payload: unknown = { requestId: 'response-1', featureFlags: { 'test-kill': false } }, status = 200) {
  const body = JSON.stringify(payload);
  return { status, text: async () => body, json: async () => JSON.parse(body) as unknown };
}

function createClient() {
  return new ConsentPostHog('ph_test', { host: 'https://backend.example/api/posthog' });
}

beforeEach(() => {
  grantAnalyticsForTest();
  updateConsentState({ authEpoch: getConsentSnapshot().authEpoch + 1 });
  setPosthogFlagAuthority(null);
  transport.fetch.mockReset().mockResolvedValue(response());
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('mobile flag request deduplication', () => {
  it('shares an in-flight request and preserves independently readable responses', async () => {
    let finish: (result: TransportResponse) => void = () => {};
    transport.fetch.mockImplementation(
      () =>
        new Promise<TransportResponse>((resolve) => {
          finish = resolve;
        }),
    );
    const client = createClient();
    const first = client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    const second = client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    await vi.waitFor(() => expect(transport.fetch).toHaveBeenCalledTimes(1));
    finish(response());

    const [firstResponse, secondResponse] = await Promise.all([first, second]);
    expect(await firstResponse.json()).toEqual(await secondResponse.json());
    expect(await firstResponse.text()).toBe(await secondResponse.text());
    expect(isPosthogFlagResponseCurrent('response-1')).toBe(true);
  });

  it('collapses the queued follow-up but refreshes again after one second', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const client = createClient();
    await (await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY })).json();
    clock.mockReturnValue(1_999);
    await (await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY })).json();
    expect(transport.fetch).toHaveBeenCalledTimes(1);

    clock.mockReturnValue(2_000);
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    expect(transport.fetch).toHaveBeenCalledTimes(2);
  });

  it('deduplicates after anonymous identity and privacy rewriting', async () => {
    const client = createClient();
    const body = JSON.parse(FLAGS_BODY) as Record<string, unknown>;
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: JSON.stringify({ ...body, $device_id: 'device-a' }) });
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: JSON.stringify({ ...body, $device_id: 'device-b' }) });

    expect(transport.fetch).toHaveBeenCalledTimes(1);
    expect(transport.fetch).toHaveBeenCalledWith(
      FLAGS_URL,
      expect.objectContaining({
        body: JSON.stringify({ ...body, distinct_id: 'flags-install:test-install' }),
        credentials: 'omit',
      }),
    );
  });

  it('sends changed targeting properties immediately', async () => {
    const client = createClient();
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    await client.fetch(FLAGS_URL, {
      ...POST_OPTIONS,
      body: JSON.stringify({ ...JSON.parse(FLAGS_BODY), person_properties: { $app_build: '2' } }),
    });
    expect(transport.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not combine the SDK initial configuration response with a plain flags refresh', async () => {
    const client = createClient();
    await client.fetch(`${FLAGS_URL}&config=true`, { ...POST_OPTIONS, body: FLAGS_BODY });
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    expect(transport.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not reuse a response across auth epochs even for the same request body', async () => {
    const client = createClient();
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    updateConsentState({ authEpoch: getConsentSnapshot().authEpoch + 1 });
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    expect(transport.fetch).toHaveBeenCalledTimes(2);
  });

  it('does not reuse a response when consent changes without changing the request body', async () => {
    const client = createClient();
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    updateConsentState({ record: { ...grantedConsent, analytics: 'denied' } });
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    expect(transport.fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps caches local to each SDK client', async () => {
    await createClient().fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    await createClient().fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    expect(transport.fetch).toHaveBeenCalledTimes(2);
  });

  it('retries an unhealthy flags response immediately', async () => {
    transport.fetch.mockResolvedValueOnce(response({ quotaLimited: ['feature_flags'] }));
    const client = createClient();
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    expect(transport.fetch).toHaveBeenCalledTimes(2);
  });

  it('validates authority again when consuming a reused response', async () => {
    vi.useFakeTimers();
    const client = createClient();
    await (await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY })).json();
    const reused = await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    updateConsentState({ authEpoch: getPosthogFlagAuthority().authEpoch + 1 });

    await expect(reused.json()).rejects.toThrow('superseded account');
    expect(isPosthogFlagResponseCurrent('response-1')).toBe(false);
    expect(transport.fetch).toHaveBeenCalledTimes(1);
    vi.runOnlyPendingTimers();
  });

  it('rejects an account authority invalidated while the response body is buffering', async () => {
    vi.useFakeTimers();
    let finishBody: (body: string) => void = () => {};
    const bufferedBody = new Promise<string>((resolve) => {
      finishBody = resolve;
    });
    transport.fetch.mockResolvedValueOnce({
      status: 200,
      text: () => bufferedBody,
      json: async () => JSON.parse(await bufferedBody) as unknown,
    });
    const client = createClient();
    const pending = client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    await vi.waitFor(() => expect(transport.fetch).toHaveBeenCalledTimes(1));
    updateConsentState({ authEpoch: getConsentSnapshot().authEpoch + 1 });
    finishBody(JSON.stringify({ requestId: 'old-authority', featureFlags: { 'test-kill': false } }));

    await expect((await pending).json()).rejects.toThrow('superseded account');
    expect(isPosthogFlagResponseCurrent('old-authority')).toBe(false);
    await (await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY })).json();
    expect(transport.fetch).toHaveBeenCalledTimes(2);
    expect(isPosthogFlagResponseCurrent('response-1')).toBe(true);
    vi.runOnlyPendingTimers();
  });

  it('does not deduplicate capture or public configuration requests', async () => {
    const client = createClient();
    for (const url of [
      'https://backend.example/api/posthog/batch/',
      'https://backend.example/api/posthog/array/key/config',
    ]) {
      await client.fetch(url, { ...POST_OPTIONS, body: '{}' });
      await client.fetch(url, { ...POST_OPTIONS, body: '{}' });
    }
    expect(transport.fetch).toHaveBeenCalledTimes(4);
  });

  it('rejects an aborted caller before serving a cached response', async () => {
    const client = createClient();
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    const controller = new AbortController();
    controller.abort();

    await expect(
      client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY, signal: controller.signal }),
    ).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(transport.fetch).toHaveBeenCalledTimes(1);
  });

  it('rejects a shared caller aborted while the request is in flight', async () => {
    let finish: (result: TransportResponse) => void = () => {};
    transport.fetch.mockImplementation(
      () =>
        new Promise<TransportResponse>((resolve) => {
          finish = resolve;
        }),
    );
    const client = createClient();
    const first = client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    const controller = new AbortController();
    const second = client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY, signal: controller.signal });
    await vi.waitFor(() => expect(transport.fetch).toHaveBeenCalledTimes(1));
    controller.abort();
    finish(response());

    await expect(second).rejects.toMatchObject({ name: 'AbortError' });
    expect((await first).status).toBe(200);
  });

  it('does not reuse an underlying response cancelled during body buffering', async () => {
    let finishBody: (body: string) => void = () => {};
    const bufferedBody = new Promise<string>((resolve) => {
      finishBody = resolve;
    });
    transport.fetch.mockResolvedValueOnce({
      status: 200,
      text: () => bufferedBody,
      json: async () => JSON.parse(await bufferedBody) as unknown,
    });
    const controller = new AbortController();
    const client = createClient();
    const pending = client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY, signal: controller.signal });
    await vi.waitFor(() => expect(transport.fetch).toHaveBeenCalledTimes(1));
    controller.abort();
    finishBody(JSON.stringify({ requestId: 'aborted-response', featureFlags: {} }));

    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    await client.fetch(FLAGS_URL, { ...POST_OPTIONS, body: FLAGS_BODY });
    expect(transport.fetch).toHaveBeenCalledTimes(2);
  });
});
