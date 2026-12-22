import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';

vi.mock('server-only', () => ({}));
const getServerFeatureFlagResolution = vi.hoisted(() => vi.fn());
vi.mock('@/app/lib/feature-flags/server-feature-flag', () => ({ getServerFeatureFlagResolution }));

const { resolveGymFinderV2Web } = await import('../finder-flag');

beforeEach(() => {
  getServerFeatureFlagResolution.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('resolveGymFinderV2Web', () => {
  it('asks for gym-finder-v2-web, anonymous visitors included', async () => {
    getServerFeatureFlagResolution.mockResolvedValue({ enabled: true, reason: 'posthog-enabled' });

    await expect(resolveGymFinderV2Web(null)).resolves.toEqual({ enabled: true, shareable: true });
    expect(getServerFeatureFlagResolution).toHaveBeenCalledWith('gym-finder-v2-web', {
      distinctId: null,
      allowAnonymous: true,
    });
  });

  it('lets a PostHog answer or an override be shared at the edge', async () => {
    for (const reason of ['posthog-enabled', 'posthog-disabled', 'override']) {
      getServerFeatureFlagResolution.mockResolvedValue({ enabled: reason !== 'posthog-disabled', reason });
      expect((await resolveGymFinderV2Web('user-1')).shareable, reason).toBe(true);
    }
  });

  it('shares a missing flag: PostHog answered, and the answer is today’s page', async () => {
    getServerFeatureFlagResolution.mockResolvedValue({ enabled: false, reason: 'flag-missing' });
    await expect(resolveGymFinderV2Web(null)).resolves.toEqual({ enabled: false, shareable: true });
  });

  it('fails closed, and unshareable, when PostHog did not answer', async () => {
    for (const reason of ['no-api-key', 'quota-limited', 'http-error', 'request-failed']) {
      getServerFeatureFlagResolution.mockResolvedValue({ enabled: false, reason });
      expect(await resolveGymFinderV2Web(null), reason).toEqual({ enabled: false, shareable: false });
    }
  });

  it('fails closed when the lookup throws', async () => {
    getServerFeatureFlagResolution.mockRejectedValue(new Error('boom'));

    await expect(resolveGymFinderV2Web('user-1')).resolves.toEqual({ enabled: false, shareable: false });
  });
});
