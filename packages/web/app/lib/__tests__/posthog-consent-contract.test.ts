import { describe, it, expect, vi } from 'vite-plus/test';
import { PostHog } from 'posthog-js-lite';
import { createFeatureFlagRequestDeduplicator } from '@boardsesh/analytics';
type PersistedKey = Parameters<PostHog['setPersistedProperty']>[0];
describe('installed PostHog withdrawal contract', () => {
  it('requires explicit queue discard because reset preserves queues and clears the opt state', async () => {
    const client = new PostHog('test', {
      persistence: 'memory',
      preloadFeatureFlags: false,
      disableRemoteFeatureFlags: true,
      flushInterval: 0,
      defaultOptIn: true,
    });
    await client.optOut();
    for (const key of ['queue', 'ai_queue', 'ai_capture_queue', 'logs_queue']) {
      client.setPersistedProperty(key as PersistedKey, [{ message: { event: 'pending' } }]);
    }
    client.reset([]);
    await Promise.resolve();
    expect(client.optedOut).toBe(false);
    for (const key of ['queue', 'ai_queue', 'ai_capture_queue', 'logs_queue']) {
      expect(client.getPersistedProperty(key as PersistedKey)).toEqual([{ message: { event: 'pending' } }]);
      client.setPersistedProperty(key as PersistedKey, null);
    }
    await client.optOut();
    expect(client.optedOut).toBe(true);
    await client.shutdown(100);
  });
});

describe('installed PostHog flag reload contract', () => {
  it('serves the SDK queued identical reload with one network request', async () => {
    const client = new PostHog('test', {
      persistence: 'memory',
      preloadFeatureFlags: false,
      flushInterval: 0,
      defaultOptIn: false,
      disableSurveys: true,
    });
    const deduplicate = createFeatureFlagRequestDeduplicator();
    const body = JSON.stringify({ requestId: 'request-1', featureFlags: { 'example-kill': false } });
    const network = vi.fn(async () => ({ status: 200, text: async () => body }));
    const transportCalls: string[] = [];
    client.fetch = async (url, options) => {
      transportCalls.push(url);
      return deduplicate(JSON.stringify([url, options.body]), network);
    };
    try {
      client.reloadFeatureFlags();
      client.reloadFeatureFlags();
      await vi.waitFor(() => {
        expect(transportCalls).toHaveLength(2);
        expect(client.getFeatureFlagDetails()?.requestId).toBe('request-1');
      });
      expect(network).toHaveBeenCalledOnce();
      expect(client.getFeatureFlag('example-kill', { sendEvent: false })).toBe(false);
      expect(client.getFeatureFlagDetails()?.requestId).toBe('request-1');
    } finally {
      await client.shutdown(100);
    }
  });
});
