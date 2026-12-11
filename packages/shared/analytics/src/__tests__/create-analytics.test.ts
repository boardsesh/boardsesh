import { describe, it, expect, vi } from 'vitest';
import { createAnalytics } from '../create-analytics';
import type { PostHogClient } from '../client';
import { createSessionEventSampler } from '../event-sampling';
import { SHARED_EVENTS } from '../events';

function fakeClient() {
  const capture = vi.fn();
  const identify = vi.fn();
  const reset = vi.fn();
  const setPersonProperties = vi.fn();
  const client: PostHogClient = { capture, identify, reset, setPersonProperties };
  return { client, capture, identify, reset, setPersonProperties };
}

describe('createAnalytics', () => {
  it('forwards deduplication UUID and original timestamp through boolean capture', () => {
    const fake = fakeClient();
    const analytics = createAnalytics(() => fake.client);
    const options = { timestamp: new Date('2026-10-10T00:00:00.000Z'), uuid: '602c83bf-e090-4c90-9f7e-08ca0b6b5dad' };
    expect(analytics.capture('Signup Completed', { provider: 'apple', absent: undefined }, options)).toBe(true);
    expect(fake.capture).toHaveBeenCalledWith('Signup Completed', { provider: 'apple' }, options);
    expect(createAnalytics(() => null).capture('Signup Completed', {}, options)).toBe(false);
  });
  it('forwards track to capture with undefined properties stripped', () => {
    const fake = fakeClient();
    const analytics = createAnalytics(() => fake.client);

    analytics.track('Tick Logged', { boardLayout: 'kilter', error: undefined, count: 0 });

    expect(fake.capture).toHaveBeenCalledWith('Tick Logged', { boardLayout: 'kilter', count: 0 });
  });

  it('forwards a backdated timestamp, and keeps the two-argument capture without options', () => {
    const fake = fakeClient();
    const analytics = createAnalytics(() => fake.client);
    const signedInAt = new Date('2026-09-21T08:00:00.000Z');

    analytics.track('Login Succeeded', { auth_method: 'google' }, { timestamp: signedInAt });
    analytics.track('Logout');

    expect(fake.capture.mock.calls[0]).toEqual([
      'Login Succeeded',
      { auth_method: 'google' },
      { timestamp: signedInAt },
    ]);
    expect(fake.capture.mock.calls[1]).toHaveLength(2);
  });

  it('no-ops every method when the client is null', () => {
    const analytics = createAnalytics(() => null);

    expect(() => analytics.track('Session Started')).not.toThrow();
    expect(analytics.capture('Session Started')).toBe(false);
    expect(analytics.identify('user-1')).toBe(false);
    expect(analytics.setPersonProperties({ language: 'en' })).toBe(false);
    expect(analytics.reset()).toBe(false);
  });

  it('returns true from boolean methods when a client is present', () => {
    const fake = fakeClient();
    const analytics = createAnalytics(() => fake.client);

    expect(analytics.capture('X')).toBe(true);
    expect(analytics.identify('user-1', { email: 'a@b.com' })).toBe(true);
    expect(analytics.setPersonProperties({ language: 'fr' }, { signup_at: '2024' })).toBe(true);
    expect(analytics.reset()).toBe(true);

    expect(fake.identify).toHaveBeenCalledWith('user-1', { email: 'a@b.com' });
    expect(fake.setPersonProperties).toHaveBeenCalledWith({ language: 'fr' }, { signup_at: '2024' });
  });

  it('drops calls and never resolves the client when shouldSkip returns true', () => {
    const fake = fakeClient();
    const getClient = vi.fn(() => fake.client);
    const analytics = createAnalytics(getClient, { shouldSkip: () => true });

    analytics.track('Session Started');
    expect(analytics.capture('X')).toBe(false);
    expect(analytics.identify('user-1')).toBe(false);

    expect(fake.capture).not.toHaveBeenCalled();
    // track short-circuits on shouldSkip before ever calling getClient.
    expect(getClient).not.toHaveBeenCalled();
  });

  it('invokes onDebug for track even when no client is present', () => {
    const onDebug = vi.fn();
    const analytics = createAnalytics(() => null, { onDebug });

    analytics.track('Session Started', { boardName: 'tension' });

    expect(onDebug).toHaveBeenCalledWith('Session Started', { boardName: 'tension' });
  });

  it('does not invoke onDebug when the call is skipped', () => {
    const onDebug = vi.fn();
    const analytics = createAnalytics(() => fakeClient().client, { shouldSkip: () => true, onDebug });

    analytics.track('Session Started');

    expect(onDebug).not.toHaveBeenCalled();
  });

  it('accepts intentional impression drops without sending or retrying them', () => {
    const fake = fakeClient();
    const onDebug = vi.fn();
    const analytics = createAnalytics(() => fake.client, {
      eventSampler: createSessionEventSampler(() => 'session-0'),
      onDebug,
    });

    expect(analytics.capture(SHARED_EVENTS.PlayDrawerActionsShown, { climbUuid: 'climb-1' })).toBe(true);
    analytics.track(SHARED_EVENTS.WallControlShown, { climbUuid: 'climb-1' });

    expect(fake.capture).not.toHaveBeenCalled();
    expect(onDebug).toHaveBeenCalledExactlyOnceWith(SHARED_EVENTS.WallControlShown, { climbUuid: 'climb-1' });
  });

  it('does not read session state before the skip gate or a missing client', () => {
    const readSessionId = vi.fn(() => 'session-5');
    const eventSampler = createSessionEventSampler(readSessionId);
    const getClient = vi.fn(() => fakeClient().client);
    const gatedAnalytics = createAnalytics(getClient, { shouldSkip: () => true, eventSampler });
    const missingClientAnalytics = createAnalytics(() => null, { eventSampler });

    gatedAnalytics.track(SHARED_EVENTS.WallControlShown);
    expect(gatedAnalytics.capture(SHARED_EVENTS.PlayDrawerActionsShown)).toBe(false);
    missingClientAnalytics.track(SHARED_EVENTS.WallControlShown);
    expect(missingClientAnalytics.capture(SHARED_EVENTS.PlayDrawerActionsShown)).toBe(false);

    expect(getClient).not.toHaveBeenCalled();
    expect(readSessionId).not.toHaveBeenCalled();
  });

  it('preserves sampling metadata, undefined sanitization, UUID and timestamp on both capture paths', () => {
    const fake = fakeClient();
    const analytics = createAnalytics(() => fake.client, {
      eventSampler: createSessionEventSampler(() => 'session-5'),
    });
    const options = { timestamp: new Date('2026-12-01T00:00:00.000Z'), uuid: 'event-uuid' };
    const properties = { climbUuid: 'climb-1', absent: undefined };
    const capturedProperties = {
      climbUuid: 'climb-1',
      analytics_sampling_version: 1,
      analytics_sample_cohort: 'included',
      analytics_sample_rate: 0.1,
      analytics_sample_weight: 10,
    };

    analytics.track(SHARED_EVENTS.WallControlShown, properties, options);
    expect(analytics.capture(SHARED_EVENTS.PlayDrawerActionsShown, properties, options)).toBe(true);
    analytics.track(SHARED_EVENTS.WallControlShown, properties);
    expect(analytics.capture(SHARED_EVENTS.PlayDrawerActionsShown, properties)).toBe(true);

    expect(fake.capture.mock.calls).toEqual([
      [SHARED_EVENTS.WallControlShown, capturedProperties, options],
      [SHARED_EVENTS.PlayDrawerActionsShown, capturedProperties, options],
      [SHARED_EVENTS.WallControlShown, capturedProperties],
      [SHARED_EVENTS.PlayDrawerActionsShown, capturedProperties],
    ]);
  });

  it('does not sample identity, person properties or reset operations', () => {
    const fake = fakeClient();
    const readSessionId = vi.fn(() => 'session-0');
    const analytics = createAnalytics(() => fake.client, {
      eventSampler: createSessionEventSampler(readSessionId),
    });

    expect(analytics.identify('user-1', { language: 'en' })).toBe(true);
    expect(analytics.setPersonProperties({ language: 'en' })).toBe(true);
    expect(analytics.reset()).toBe(true);

    expect(readSessionId).not.toHaveBeenCalled();
    expect(fake.identify).toHaveBeenCalledExactlyOnceWith('user-1', { language: 'en' });
    expect(fake.setPersonProperties).toHaveBeenCalledExactlyOnceWith({ language: 'en' }, undefined);
    expect(fake.reset).toHaveBeenCalledOnce();
  });
});
