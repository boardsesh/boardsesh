import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import type { PostHogOptions, PostHogCustomStorage } from 'posthog-react-native';

const sdk = vi.hoisted(() => ({
  events: [] as string[],
  calls: [] as string[],
  files: new Map<string, string>(),
  constructed: 0,
  registrations: [] as unknown[],
}));
vi.mock('../is-dev-build', () => ({ isDevBuild: () => false }));
vi.mock('../posthog-storage-backend', () => ({
  posthogStorageBackend: {
    getItem: async (key: string) => sdk.files.get(key) ?? null,
    setItem: async (key: string, payload: string) => {
      sdk.files.set(key, payload);
    },
    removeItem: async (key: string) => {
      sdk.files.delete(key);
    },
  },
}));
vi.mock('posthog-react-native', () => ({
  PostHogPersistedProperty: {
    Queue: 'queue',
    AiQueue: 'ai_queue',
    AiCaptureQueue: 'ai_capture_queue',
    LogsQueue: 'logs_queue',
    OptedOut: 'opted_out',
    FeatureFlagDetails: 'feature_flag_details',
  },
  PostHog: class {
    distinctId = 'anonymous';
    anonymousId = 'anonymous';
    optedOut = true;
    options: PostHogOptions;
    storage?: PostHogCustomStorage;
    initialized: Promise<void>;
    constructor(_key: string, options: PostHogOptions) {
      sdk.constructed++;
      this.options = options;
      this.storage = options.customStorage;
      this.initialized = this.load();
    }
    async load() {
      const file = await this.storage?.getItem('.posthog-rn.json');
      if (file) {
        const parsed = JSON.parse(file).content;
        this.distinctId = parsed.distinct_id;
        this.anonymousId = parsed.anonymous_id;
        this.optedOut = parsed.opted_out;
      }
    }
    ready() {
      return this.initialized;
    }
    getDistinctId() {
      return this.distinctId;
    }
    getAnonymousId() {
      return this.anonymousId;
    }
    optIn() {
      sdk.calls.push('optIn');
      this.optedOut = false;
      return Promise.resolve();
    }
    optOut() {
      sdk.calls.push('optOut');
      this.optedOut = true;
      return Promise.resolve();
    }
    identify(accountId: string) {
      sdk.calls.push(`identify:${accountId}`);
      this.distinctId = accountId;
      const event = { event: '$identify', distinct_id: accountId, properties: {} };
      const beforeSend = this.options.before_send;
      if (!this.optedOut && typeof beforeSend === 'function' && beforeSend(event)) {
        sdk.events.push('$identify');
      }
    }
    reset() {
      sdk.calls.push('reset');
      this.distinctId = this.anonymousId = 'fresh-anonymous';
      this.optedOut = true;
    }
    setPersistedProperty() {}
    getPersistedProperty() {}
    register(properties: unknown) {
      sdk.registrations.push(properties);
    }
    reloadFeatureFlags() {}
    stopSessionRecording() {
      return Promise.resolve();
    }
    fetch() {
      return Promise.resolve({ status: 200, text: async () => '', json: async () => ({}) });
    }
  },
}));

beforeEach(() => {
  vi.resetModules();
  sdk.events.length = 0;
  sdk.calls.length = 0;
  sdk.files.clear();
  sdk.constructed = 0;
  sdk.registrations.length = 0;
  vi.stubEnv('EXPO_PUBLIC_POSTHOG_KEY', 'phc_consent_test');
  sdk.files.set(
    '.posthog-rn.json',
    JSON.stringify({
      version: 'v1',
      content: { distinct_id: 'account-a', anonymous_id: 'anonymous-a', opted_out: false, queue: [{ event: 'old' }] },
    }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
});
const grant = {
  analytics: 'granted' as const,
  version: 1,
  decidedAt: '2026-10-08T12:00:00.123Z',
  source: 'ios' as const,
};

describe('enabled mobile SDK consent lifecycle', () => {
  it('retains an anonymous identity through real unanswered account consent, then identifies its owner', async () => {
    sdk.files.set(
      '.posthog-rn.json',
      JSON.stringify({
        version: 'v1',
        content: { distinct_id: 'anonymous', anonymous_id: 'anonymous', opted_out: false },
      }),
    );
    const consent = await import('../consent-state');
    consent.updateConsentState({
      loaded: true,
      settled: true,
      flagsResolved: true,
      record: grant,
      authSettled: true,
      accountResolved: true,
      accountId: null,
    });
    const posthog = await import('../posthog-client');
    await posthog.initializePosthogClient();
    const { createAuthAnalyticsHandoff } = await import('../auth-analytics-handoff');
    const handoff = createAuthAnalyticsHandoff({
      credentialCurrent: () => true,
      identity: { distinctId: 'anonymous', anonymousId: 'anonymous' },
    });
    consent.invalidateConsentAccount();
    consent.updateConsentState({ authSettled: true, accountId: 'account-b', accountResolved: false });
    handoff.bindAccount('account-b');
    const { createConsentBoundAnalyticsRunner } = await import('../consent-bound-analytics');
    const capture = vi.fn();
    createConsentBoundAnalyticsRunner({ accountId: 'account-b', handoff })(capture);
    const { createConsentSyncCoordinator } = await import('@boardsesh/consent');
    const coordinator = createConsentSyncCoordinator({
      initialRecord: grant,
      readAccountConsent: async () => null,
      writeAccountConsent: async (_accountId, input) => ({
        analytics: input.analytics,
        source: input.source,
        version: input.version,
        decidedAt: '2026-10-10T00:01:00.000Z',
      }),
      persistLocalConsent: () => {},
    });
    const unsubscribe = coordinator.subscribe(() =>
      consent.updateConsentState({
        record: coordinator.getSnapshot().record,
        accountResolved: coordinator.getSnapshot().accountResolved && !coordinator.getSnapshot().syncing,
      }),
    );
    coordinator.setAccount('account-b');
    await coordinator.sync();
    await posthog.applyPosthogConsent();
    expect(consent.getConsentSnapshot().record).toBeNull();
    expect(posthog.getPostHogClient()?.getDistinctId()).toBe('anonymous');
    expect(consent.isProductAnalyticsGranted()).toBe(false);
    expect(capture).not.toHaveBeenCalled();
    expect(sdk.calls).not.toContain('reset');
    await coordinator.decide('granted', 'ios');
    consent.updateConsentState({ settled: true });
    await posthog.applyPosthogConsent();
    expect(posthog.getPostHogClient()?.getDistinctId()).toBe('account-b');
    expect(capture).toHaveBeenCalledOnce();
    expect(sdk.calls).not.toContain('reset');
    unsubscribe();
    handoff.dispose();
  });
  it('releases a pending signup only after the SDK switches to the resolved account', async () => {
    const consent = await import('../consent-state');
    consent.updateConsentState({ loaded: true, settled: true, flagsResolved: true, record: grant, authSettled: false });
    const posthog = await import('../posthog-client');
    await posthog.initializePosthogClient();
    const { createConsentBoundAnalyticsRunner } = await import('../consent-bound-analytics');
    const captureWhenReady = createConsentBoundAnalyticsRunner();
    captureWhenReady(() => {
      expect(consent.isProductAnalyticsGranted()).toBe(true);
      sdk.events.push(`Signup Completed:${posthog.getPostHogClient()?.getDistinctId()}`);
    });
    expect(sdk.events).toEqual([]);
    consent.updateConsentState({ authSettled: true, accountResolved: true, accountId: 'account-b' });
    expect(sdk.events).toEqual([]);
    await posthog.applyPosthogConsent();
    expect(sdk.events).toEqual(['$identify', 'Signup Completed:account-b']);
    consent.invalidateConsentAccount();
  });

  it('restores OTA and connectivity context saved before delayed initialization and after identity reset', async () => {
    const { rememberOtaSuperProperties } = await import('../analytics-ota-context');
    const properties = { ota_update_id: 'running-update', ota_channel: 'production', ota_is_embedded: false };
    rememberOtaSuperProperties(properties);
    const posthog = await import('../posthog-client');
    expect(posthog.getPostHogClient()).toBeNull();
    const consent = await import('../consent-state');
    consent.updateConsentState({ loaded: true, settled: true, flagsResolved: true, record: grant, authSettled: false });
    await posthog.initializePosthogClient();
    expect(sdk.registrations).toContainEqual(properties);
    expect(sdk.registrations).toContainEqual({ connectivity: 'online', offline_reason: null });
    sdk.registrations.length = 0;
    consent.updateConsentState({ authSettled: true, accountResolved: true, accountId: 'account-b' });
    await posthog.applyPosthogConsent();
    expect(sdk.calls).toContain('reset');
    expect(sdk.registrations).toContainEqual(properties);
    expect(sdk.registrations).toContainEqual({ connectivity: 'online', offline_reason: null });
  });
  it('restores the launch-scoped super properties after each consent-path reset', async () => {
    const theme = await import('../analytics-theme');
    const lowPower = await import('../analytics-low-power-mode');
    // analytics.ts installs the restore list on load, as the app does at boot.
    await import('../analytics');
    const consent = await import('../consent-state');
    consent.updateConsentState({ loaded: true, settled: true, flagsResolved: true, record: grant, authSettled: false });
    const posthog = await import('../posthog-client');
    await posthog.initializePosthogClient();
    theme.registerThemeProperties({ color_scheme: 'dark', ui_variant: 'material' });
    lowPower.registerLowPowerMode(true);

    // Granted, but the client is still on a stale account: the identity reset.
    sdk.registrations.length = 0;
    consent.updateConsentState({ authSettled: true, accountResolved: true, accountId: 'account-b' });
    await posthog.applyPosthogConsent();
    expect(sdk.calls).toContain('reset');
    expect(sdk.registrations).toContainEqual({ color_scheme: 'dark', ui_variant: 'material' });
    expect(sdk.registrations).toContainEqual({ low_power_mode: true });

    // Not granted: the withdrawal reset. A later grant without a reset keeps
    // whatever is registered here, so it must already be back.
    sdk.registrations.length = 0;
    sdk.calls.length = 0;
    consent.updateConsentState({ record: { ...grant, analytics: 'denied' } });
    await posthog.applyPosthogConsent();
    expect(sdk.calls).toContain('reset');
    expect(sdk.registrations).toContainEqual({ color_scheme: 'dark', ui_variant: 'material' });
    expect(sdk.registrations).toContainEqual({ low_power_mode: true });
  });
  it('constructs one memory flags client while account authority is unresolved, preserving consented disk identity', async () => {
    const consent = await import('../consent-state');
    consent.updateConsentState({ loaded: true, settled: true, flagsResolved: true, record: grant, authSettled: false });
    const posthog = await import('../posthog-client');
    expect(posthog.isAnalyticsEnabled).toBe(true);
    await posthog.initializePosthogClient();
    expect(sdk.constructed).toBe(1);
    expect(sdk.events).toEqual([]);
    expect(posthog.getPostHogClient()?.getDistinctId()).toBe('account-a');
    expect(JSON.parse(sdk.files.get('.posthog-rn.json')!).content.distinct_id).toBe('account-a');
    expect(consent.isProductAnalyticsGranted()).toBe(false);
  });
  it('resets account A then opts in and captures identify B before opening public capture', async () => {
    const consent = await import('../consent-state');
    consent.updateConsentState({ loaded: true, settled: true, flagsResolved: true, record: grant, authSettled: false });
    const posthog = await import('../posthog-client');
    await posthog.initializePosthogClient();
    sdk.calls.length = 0;
    consent.updateConsentState({ authSettled: true, accountResolved: true, accountId: 'account-b' });
    await posthog.applyPosthogConsent();
    expect(sdk.calls).toEqual(['reset', 'optIn', 'identify:account-b']);
    expect(sdk.events).toEqual(['$identify']);
    expect(consent.isProductAnalyticsGranted()).toBe(true);
    expect(sdk.constructed).toBe(1);
    consent.updateConsentState({ record: { ...grant, analytics: 'denied' } });
    await posthog.applyPosthogConsent();
    expect(sdk.files.size).toBe(0);
    expect(consent.isProductAnalyticsGranted()).toBe(false);
  });
  it('resets a pinned account before granting a signed-out launch', async () => {
    const consent = await import('../consent-state');
    consent.updateConsentState({ loaded: true, settled: true, flagsResolved: true, record: grant, authSettled: false });
    const posthog = await import('../posthog-client');
    await posthog.initializePosthogClient();
    sdk.calls.length = 0;
    consent.updateConsentState({ authSettled: true, accountResolved: true, accountId: null });
    await posthog.applyPosthogConsent();
    expect(sdk.calls).toEqual(['reset', 'optIn']);
    expect(posthog.getPostHogClient()?.getDistinctId()).toBe('fresh-anonymous');
    expect(consent.isProductAnalyticsGranted()).toBe(true);
  });
});
