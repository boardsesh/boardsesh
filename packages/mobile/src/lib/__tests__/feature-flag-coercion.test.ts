import { beforeEach, describe, expect, it, vi } from 'vitest';

const posthogClientMocks = vi.hoisted(() => ({ getPostHogClient: vi.fn() }));

vi.mock('../posthog-client', () => ({ getPostHogClient: posthogClientMocks.getPostHogClient }));

import {
  readPosthogFeatureFlags,
  readPosthogFeatureFlagSnapshot,
  readPosthogFeatureFlagsRequestId,
  registerRenderSuperProperties,
} from '../analytics';
import {
  getPosthogFlagAuthority,
  rememberPosthogFlagResponse,
  setPosthogFlagAuthority,
} from '../posthog-flag-authority';
import { grantAnalyticsForTest } from '../../../test/consent-fixture';
import { updateConsentState } from '../consent-state';

beforeEach(() => {
  grantAnalyticsForTest();
  setPosthogFlagAuthority(null);
});

// readPosthogFeatureFlags is the only exported surface over
// coerceFeatureFlagValue, so these tests exercise the coercion through it:
// plain boolean flags must keep their exact prior behaviour, and multivariate
// flags (a `variants` list on the definition) must only ever surface one of
// their declared members — anything else, including a stale boolean, reads as
// unresolved so callers fall back to the shipped default.
//
// The multivariate path was removed for 2.4 along with the last two variant
// flags and only restored for observe-sample-rate; these tests are what keep it
// from being deleted again while a flag still depends on it.
describe('readPosthogFeatureFlags', () => {
  let getFeatureFlag: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    getFeatureFlag = vi.fn();
    rememberPosthogFlagResponse(getPosthogFlagAuthority(), { requestId: 'coercion-response' });
    posthogClientMocks.getPostHogClient.mockReturnValue({
      getFeatureFlag,
      getFeatureFlagDetails: () => ({ requestId: 'coercion-response' }),
    });
  });

  it('returns an empty bag when analytics is disabled (null client)', () => {
    posthogClientMocks.getPostHogClient.mockReturnValue(null);
    expect(readPosthogFeatureFlags([{ key: 'kilter-oauth-linking' }])).toEqual({});
  });

  it.each([true, false, 'true', 'false', 'control', undefined])(
    'keeps board launch flags strictly boolean (%s)',
    (rawFlag) => {
      getFeatureFlag.mockReturnValue(rawFlag);
      expect(readPosthogFeatureFlags([{ key: 'quantum-board' }])).toEqual(
        typeof rawFlag === 'boolean' ? { 'quantum-board': rawFlag } : {},
      );
    },
  );

  it('does not open a board launch gate through an SDK fallback that coerces variants', () => {
    posthogClientMocks.getPostHogClient.mockReturnValue({
      isFeatureEnabled: () => true,
      getFeatureFlagDetails: () => ({ requestId: 'coercion-response' }),
    });
    expect(readPosthogFeatureFlags([{ key: 'quantum-board' }])).toEqual({});
  });

  describe('a plain boolean flag (no variants)', () => {
    it('keeps a real boolean unchanged', () => {
      getFeatureFlag.mockReturnValue(true);
      expect(readPosthogFeatureFlags([{ key: 'kilter-oauth-linking' }])).toEqual({ 'kilter-oauth-linking': true });

      getFeatureFlag.mockReturnValue(false);
      expect(readPosthogFeatureFlags([{ key: 'kilter-oauth-linking' }])).toEqual({ 'kilter-oauth-linking': false });
    });

    it('normalises the SDK string-boolean quirk', () => {
      getFeatureFlag.mockReturnValue('true');
      expect(readPosthogFeatureFlags([{ key: 'kilter-oauth-linking' }])).toEqual({ 'kilter-oauth-linking': true });

      getFeatureFlag.mockReturnValue('false');
      expect(readPosthogFeatureFlags([{ key: 'kilter-oauth-linking' }])).toEqual({ 'kilter-oauth-linking': false });
    });

    it('drops an unresolved (undefined) read entirely, rather than a false', () => {
      getFeatureFlag.mockReturnValue(undefined);
      expect(readPosthogFeatureFlags([{ key: 'kilter-oauth-linking' }])).toEqual({});
    });
  });

  describe('a value that is not a boolean', () => {
    const definition = { key: 'kilter-oauth-linking' };

    it('drops a leftover variant string from when a flag was multivariate', () => {
      // Every flag is a boolean again — the last two multivariate ones were
      // retired for 2.4 — so a string read is stale, not a variant. `'true'` /
      // `'false'` stay normalised; only those two strings mean anything.
      getFeatureFlag.mockReturnValue('plateau');
      expect(readPosthogFeatureFlags([definition])).toEqual({});
    });

    it('drops an unresolved read', () => {
      getFeatureFlag.mockReturnValue(undefined);
      expect(readPosthogFeatureFlags([definition])).toEqual({});
    });
  });

  describe('a multivariate flag (a variants list on the definition)', () => {
    // observe-sample-rate is the live one. Without this path its value is
    // coerced to a boolean and dropped, so the flag silently does nothing.
    const definition = { key: 'observe-sample-rate', variants: ['1', '0.5', '0.25'] as const };

    it('keeps a declared variant verbatim', () => {
      getFeatureFlag.mockReturnValue('0.25');
      expect(readPosthogFeatureFlags([definition])).toEqual({ 'observe-sample-rate': '0.25' });
    });

    it('drops a string that is not a declared member', () => {
      getFeatureFlag.mockReturnValue('0.42');
      expect(readPosthogFeatureFlags([definition])).toEqual({});
    });

    it('drops a boolean, which is what PostHog returns when nothing matched', () => {
      getFeatureFlag.mockReturnValue(false);
      expect(readPosthogFeatureFlags([definition])).toEqual({});
    });

    it('drops an unresolved read', () => {
      getFeatureFlag.mockReturnValue(undefined);
      expect(readPosthogFeatureFlags([definition])).toEqual({});
    });

    it('does not turn a boolean flag multivariate by accident', () => {
      // An empty variants list must keep the plain boolean behaviour.
      getFeatureFlag.mockReturnValue(true);
      expect(readPosthogFeatureFlags([{ key: 'kilter-oauth-linking', variants: [] }])).toEqual({
        'kilter-oauth-linking': true,
      });
    });
  });

  it('reads each definition independently', () => {
    getFeatureFlag.mockImplementation((key: string) => (key === 'kilter-oauth-linking' ? true : undefined));
    expect(readPosthogFeatureFlags([{ key: 'kilter-oauth-linking' }, { key: 'garmin-watch' }])).toEqual({
      'kilter-oauth-linking': true,
    });
  });
});

describe('registerRenderSuperProperties', () => {
  it('registers render_mode, glow_falloff and glow_falloff_source', () => {
    const register = vi.fn();
    posthogClientMocks.getPostHogClient.mockReturnValue({ register });

    registerRenderSuperProperties({
      mode: 'aura',
      glowFalloff: 'plateau',
      glowFalloffSource: 'user',
    });

    expect(register).toHaveBeenCalledWith({
      render_mode: 'aura',
      glow_falloff: 'plateau',
      glow_falloff_source: 'user',
    });
  });

  it('is a no-op when analytics is disabled (null client)', () => {
    posthogClientMocks.getPostHogClient.mockReturnValue(null);
    expect(() =>
      registerRenderSuperProperties({
        mode: 'classic',
        glowFalloff: 'soft',
        glowFalloffSource: 'default',
      }),
    ).not.toThrow();
  });
});

describe('atomic flag and payload snapshot', () => {
  const definitions = [{ key: 'aura-gpu-enabled' }];
  const payload = { version: 1, enabledFamilies: ['tension'], disabledFamilies: [] };

  it('reads the policy and switch from one authorized response without exposure events', () => {
    rememberPosthogFlagResponse(getPosthogFlagAuthority(), { requestId: 'gpu-response' });
    const getFeatureFlag = vi.fn(() => false);
    const getFeatureFlagPayload = vi.fn(() => payload);
    posthogClientMocks.getPostHogClient.mockReturnValue({
      getFeatureFlag,
      getFeatureFlagPayload,
      getFeatureFlagDetails: () => ({ requestId: 'gpu-response' }),
    });
    expect(readPosthogFeatureFlagSnapshot(definitions, ['aura-gpu-enabled'])).toEqual({
      flags: { 'aura-gpu-enabled': false },
      payloads: { 'aura-gpu-enabled': payload },
    });
    expect(getFeatureFlag).toHaveBeenCalledWith('aura-gpu-enabled', { sendEvent: false });
    expect(getFeatureFlagPayload).toHaveBeenCalledWith('aura-gpu-enabled');
  });

  it('discards both answers when account authority changes during the read', () => {
    rememberPosthogFlagResponse(getPosthogFlagAuthority(), { requestId: 'gpu-response' });
    posthogClientMocks.getPostHogClient.mockReturnValue({
      getFeatureFlag: () => true,
      getFeatureFlagPayload: () => {
        setPosthogFlagAuthority('replacement-account');
        return payload;
      },
      getFeatureFlagDetails: () => ({ requestId: 'gpu-response' }),
    });
    expect(readPosthogFeatureFlagSnapshot(definitions, ['aura-gpu-enabled'])).toEqual({ flags: {}, payloads: {} });
  });

  it('keeps an explicit kill when only payload decoding fails', () => {
    rememberPosthogFlagResponse(getPosthogFlagAuthority(), { requestId: 'gpu-response' });
    posthogClientMocks.getPostHogClient.mockReturnValue({
      getFeatureFlag: () => false,
      getFeatureFlagPayload: () => {
        throw new Error('bad payload');
      },
      getFeatureFlagDetails: () => ({ requestId: 'gpu-response' }),
    });
    expect(readPosthogFeatureFlagSnapshot(definitions, ['aura-gpu-enabled'])).toEqual({
      flags: { 'aura-gpu-enabled': false },
      payloads: {},
    });
  });
});

// What tells a fresh flag response from the cached bag (useFeatureFlagsFresh).
// The method and the field are PostHogCore's own: `getFeatureFlagDetails()` in
// posthog-core.d.ts, `requestId` stored from each /flags response.
describe('readPosthogFeatureFlagsRequestId', () => {
  it('keeps a cached same-account flag bag available offline without fresh evidence', () => {
    grantAnalyticsForTest();
    updateConsentState({ authSettled: true, accountId: 'account-a' });
    posthogClientMocks.getPostHogClient.mockReturnValue({
      getFeatureFlagDetails: () => ({ flags: {}, requestId: 'previous-launch' }),
      getPersistedProperty: () => ({ boardseshFlagAccountId: 'account-a', requestId: 'previous-launch', flags: {} }),
      getFeatureFlag: () => false,
    });
    expect(readPosthogFeatureFlagsRequestId()).toBeUndefined();
    expect(readPosthogFeatureFlags([{ key: 'early-updates' }])).toEqual({ 'early-updates': false });
    updateConsentState({ accountId: 'account-b' });
    expect(readPosthogFeatureFlags([{ key: 'early-updates' }])).toEqual({});
  });
  it('reads the request id of the response the flag bag came from', () => {
    rememberPosthogFlagResponse(getPosthogFlagAuthority(), { requestId: 'response-1' });
    posthogClientMocks.getPostHogClient.mockReturnValue({
      getFeatureFlagDetails: () => ({ flags: {}, requestId: 'response-1' }),
    });
    expect(readPosthogFeatureFlagsRequestId()).toBe('response-1');
  });
  it('does not treat a persisted request id as a response for this account', () => {
    posthogClientMocks.getPostHogClient.mockReturnValue({
      getFeatureFlagDetails: () => ({ flags: {}, requestId: 'persisted-old-response' }),
      getFeatureFlag: () => false,
    });
    expect(readPosthogFeatureFlagsRequestId()).toBeUndefined();
    expect(readPosthogFeatureFlags([{ key: 'early-updates' }])).toEqual({});
  });

  it('is undefined with no flags loaded yet', () => {
    posthogClientMocks.getPostHogClient.mockReturnValue({ getFeatureFlagDetails: () => undefined });
    expect(readPosthogFeatureFlagsRequestId()).toBeUndefined();
  });

  it('is undefined on a client without the method, so nothing ever counts as fresh', () => {
    // The documented fallback, and the safe direction: a member is never moved
    // off their track on a flag answer that cannot be dated.
    posthogClientMocks.getPostHogClient.mockReturnValue({ getFeatureFlag: () => false });
    expect(readPosthogFeatureFlagsRequestId()).toBeUndefined();
  });

  it('is undefined for a request id that is not a string, and with analytics disabled', () => {
    posthogClientMocks.getPostHogClient.mockReturnValue({ getFeatureFlagDetails: () => ({ requestId: 42 }) });
    expect(readPosthogFeatureFlagsRequestId()).toBeUndefined();

    posthogClientMocks.getPostHogClient.mockReturnValue(null);
    expect(readPosthogFeatureFlagsRequestId()).toBeUndefined();
  });
});
