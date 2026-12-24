// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

// donation-links.ts probes requireOptionalNativeModule('Storefront') at module
// scope, so each case reassigns the value the mock factory closes over and
// re-imports the module against it (same pattern as dev-launcher.test.ts).
type StorefrontMock = { getCountryCode(): Promise<string | null> } | null;

let storefrontMock: StorefrontMock = null;
const platformMock = { OS: 'ios' as string };
const flagsMock: Record<string, boolean | string | undefined> = {};

vi.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => storefrontMock,
}));
vi.mock('react-native', () => ({ Platform: platformMock }));
vi.mock('../../providers/feature-flags-provider', () => ({
  useFeatureFlag: (key: string) => flagsMock[key],
  useFeatureFlagsFresh: () => freshness.fresh,
}));
const freshness = { fresh: false };
const adminMock = { isAdmin: false, isAnswered: true };
vi.mock('../graphql/hooks/use-is-admin', () => ({
  useIsAdmin: () => ({ ...adminMock, isLoading: false }),
}));

async function loadDonationLinks() {
  vi.resetModules();
  return await import('../donation-links');
}

/** Render the hook and give the async storefront read a chance to land. */
async function renderAllowed(): Promise<boolean> {
  const { useDonationLinksAllowed } = await loadDonationLinks();
  const { result } = renderHook(() => useDonationLinksAllowed());
  // Nothing to wait for when the answer can only be false on the first frame and
  // stay false; waitFor settles immediately either way.
  await waitFor(() => expect(typeof result.current).toBe('boolean'));
  return result.current;
}

beforeEach(() => {
  vi.unstubAllEnvs();
  storefrontMock = null;
  platformMock.OS = 'ios';
  for (const key of Object.keys(flagsMock)) {
    delete flagsMock[key];
  }
  freshness.fresh = false;
  adminMock.isAdmin = false;
  adminMock.isAnswered = true;
});

describe('useDonationLinksAllowed for an admin (QA)', () => {
  it('shows the link on iOS outside the US storefront', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    adminMock.isAdmin = true;
    storefrontMock = { getCountryCode: vi.fn().mockResolvedValue('AUS') };

    expect(await renderAllowed()).toBe(true);
  });

  it('shows the link on Android', async () => {
    platformMock.OS = 'android';
    flagsMock['donation-links-v2'] = true;
    adminMock.isAdmin = true;

    expect(await renderAllowed()).toBe(true);
  });

  it('still obeys the kill switch', async () => {
    platformMock.OS = 'android';
    adminMock.isAdmin = true;

    expect(await renderAllowed()).toBe(false);
  });

  it('keeps admin eligibility independent of retired capture flags', async () => {
    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_MODE', '1');
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    adminMock.isAdmin = true;

    expect(await renderAllowed()).toBe(true);
  });

  it('keeps a non-admin AU iPhone on the unlinked text', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    storefrontMock = { getCountryCode: vi.fn().mockResolvedValue('AUS') };

    expect(await renderAllowed()).toBe(false);
  });
});

describe('useDonationLinksAccess', () => {
  async function renderAccess() {
    const { useDonationLinksAccess } = await loadDonationLinks();
    return renderHook(() => useDonationLinksAccess()).result;
  }

  it('is checking until the flag has an answer, and denied once it is off', async () => {
    expect((await renderAccess()).current).toBe('checking');
    flagsMock['donation-links-v2'] = false;
    expect((await renderAccess()).current).toBe('denied');
  });

  it('is denied when a fresh PostHog answer no longer carries the flag', async () => {
    freshness.fresh = true;
    expect((await renderAccess()).current).toBe('denied');
  });

  it('is checking until the storefront read lands', async () => {
    flagsMock['donation-links-v2'] = true;
    storefrontMock = { getCountryCode: vi.fn().mockResolvedValue('AUS') };
    const result = await renderAccess();
    expect(result.current).toBe('checking');
    await waitFor(() => expect(result.current).toBe('denied'));
  });

  it('settles on denied when the storefront module is missing', async () => {
    flagsMock['donation-links-v2'] = true;
    const result = await renderAccess();
    await waitFor(() => expect(result.current).toBe('denied'));
  });

  it('stays checking while the admin lookup has no answer (loading, offline or failed)', async () => {
    platformMock.OS = 'android';
    flagsMock['donation-links-v2'] = true;
    adminMock.isAnswered = false;
    expect((await renderAccess()).current).toBe('checking');
  });
});

describe('useDonationLinksAllowed', () => {
  it('hides links on iOS while the flag is off, even in the US storefront', async () => {
    platformMock.OS = 'ios';
    storefrontMock = { getCountryCode: vi.fn().mockResolvedValue('USA') };

    expect(await renderAllowed()).toBe(false);
  });

  it('hides links on Android while the flag is off', async () => {
    platformMock.OS = 'android';

    expect(await renderAllowed()).toBe(false);
  });

  // The key is suffixed because Android bundles from before #7057 show the link
  // whenever the old `donation-links` key is on. That key must never come back.
  it('ignores the retired donation-links key, even in the US storefront', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links'] = true;
    storefrontMock = { getCountryCode: vi.fn().mockResolvedValue('USA') };

    expect(await renderAllowed()).toBe(false);
  });

  it('never shows links on Android, even with the flag on', async () => {
    platformMock.OS = 'android';
    flagsMock['donation-links-v2'] = true;

    expect(await renderAllowed()).toBe(false);
  });

  it('keeps US eligibility independent of retired capture flags', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    storefrontMock = { getCountryCode: vi.fn().mockResolvedValue('USA') };

    const { useDonationLinksAllowed } = await loadDonationLinks();
    const { result, rerender } = renderHook(() => useDonationLinksAllowed());
    // Resolve storefront eligibility before changing the retired capture flag.
    await waitFor(() => expect(result.current).toBe(true));

    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_MODE', '1');
    rerender();

    expect(result.current).toBe(true);
  });

  it('hides links on iOS when the storefront module is missing (every binary shipped today)', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    storefrontMock = null;

    expect(await renderAllowed()).toBe(false);
  });

  it('shows links on iOS once the storefront resolves to the US', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    storefrontMock = { getCountryCode: vi.fn().mockResolvedValue('USA') };

    const { useDonationLinksAllowed } = await loadDonationLinks();
    const { result } = renderHook(() => useDonationLinksAllowed());

    // Starts false — the native read has not landed on the first frame.
    expect(result.current).toBe(false);
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('hides links on iOS in a non-US storefront', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    const getCountryCode = vi.fn().mockResolvedValue('AUS');
    storefrontMock = { getCountryCode };

    const { useDonationLinksAllowed } = await loadDonationLinks();
    const { result } = renderHook(() => useDonationLinksAllowed());
    await waitFor(() => expect(getCountryCode).toHaveBeenCalled());

    expect(result.current).toBe(false);
  });

  it('treats a rejected storefront read as unknown', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    storefrontMock = { getCountryCode: vi.fn().mockRejectedValue(new Error('StoreKit unavailable')) };

    expect(await renderAllowed()).toBe(false);
  });

  it('survives a native proxy that throws synchronously instead of rejecting', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    // A renamed or absent method on the native proxy throws a TypeError before
    // any promise exists. That must degrade to the fallback, not take the screen
    // down on its way out of the effect.
    storefrontMock = {
      getCountryCode: vi.fn(() => {
        throw new TypeError('getCountryCode is not a function');
      }),
    };

    expect(await renderAllowed()).toBe(false);
  });

  it('requires the alpha-3 code, so an alpha-2 "US" is not allowed', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    // StoreKit reports alpha-3. If the native side ever hands back alpha-2, the
    // drift fails SAFE — links stay hidden — and this test is what says so out
    // loud, since nothing else would notice the app quietly stopped matching.
    storefrontMock = { getCountryCode: vi.fn().mockResolvedValue('US') };

    expect(await renderAllowed()).toBe(false);
  });

  it('reads the storefront once across renders', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    const getCountryCode = vi.fn().mockResolvedValue('USA');
    storefrontMock = { getCountryCode };

    const { useDonationLinksAllowed } = await loadDonationLinks();
    const { result, rerender } = renderHook(() => useDonationLinksAllowed());
    await waitFor(() => expect(result.current).toBe(true));
    rerender();
    rerender();

    expect(getCountryCode).toHaveBeenCalledTimes(1);
  });

  it('does not flash back to the fallback when the screen is reopened', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    storefrontMock = { getCountryCode: vi.fn().mockResolvedValue('USA') };

    const { useDonationLinksAllowed } = await loadDonationLinks();
    const first = renderHook(() => useDonationLinksAllowed());
    await waitFor(() => expect(first.result.current).toBe(true));
    first.unmount();

    // Leaving and reopening Acknowledgements must not start on the fallback and
    // flip a frame later — the resolved storefront seeds the state directly.
    const second = renderHook(() => useDonationLinksAllowed());
    expect(second.result.current).toBe(true);
  });

  it('shows links in the Expo browser app with the flag off, since no store rule applies there', async () => {
    platformMock.OS = 'web';

    expect(await renderAllowed()).toBe(true);
  });

  it('shows links in the Expo browser app with the flag on too', async () => {
    platformMock.OS = 'web';
    flagsMock['donation-links-v2'] = true;

    expect(await renderAllowed()).toBe(true);
  });

  it('hides links in the Expo browser app once its own kill switch is on, with no deploy', async () => {
    platformMock.OS = 'web';
    flagsMock['donation-links-web-kill'] = true;

    expect(await renderAllowed()).toBe(false);
  });

  it('ignores the browser-app kill switch on a phone', async () => {
    platformMock.OS = 'ios';
    flagsMock['donation-links-v2'] = true;
    flagsMock['donation-links-web-kill'] = true;
    storefrontMock = { getCountryCode: vi.fn().mockResolvedValue('USA') };

    const { useDonationLinksAllowed } = await loadDonationLinks();
    const { result } = renderHook(() => useDonationLinksAllowed());
    await waitFor(() => expect(result.current).toBe(true));
  });

  it('keeps browser eligibility independent of retired capture flags', async () => {
    platformMock.OS = 'web';
    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_MODE', '1');

    expect(await renderAllowed()).toBe(true);
  });

  it('points at the website, not a payment provider', async () => {
    const { SUPPORT_URL, SUPPORT_URL_DISPLAY } = await loadDonationLinks();

    expect(SUPPORT_URL).toBe('https://www.boardsesh.com/support');
    // The displayed form is the same address, bare enough to type off a screen.
    expect(SUPPORT_URL_DISPLAY).toBe('boardsesh.com/support');
  });

  it('tags the support link with the surface that sent the climber', async () => {
    const { supportUrlFor } = await loadDonationLinks();

    expect(supportUrlFor('acknowledgements')).toBe('https://www.boardsesh.com/support?src=app-acknowledgements');
    expect(supportUrlFor('account')).toBe('https://www.boardsesh.com/support?src=app-account');
    expect(supportUrlFor('home-card')).toBe('https://www.boardsesh.com/support?src=app-home-card');
  });

  it('carries the way of giving the climber picked, where a surface offers both', async () => {
    const { supportUrlFor } = await loadDonationLinks();

    expect(supportUrlFor('home-card', 'monthly')).toBe(
      'https://www.boardsesh.com/support?src=app-home-card&cadence=monthly',
    );
    expect(supportUrlFor('home-card', 'once')).toBe('https://www.boardsesh.com/support?src=app-home-card&cadence=once');
  });
});
