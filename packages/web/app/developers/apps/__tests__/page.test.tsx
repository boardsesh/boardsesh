import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  flag: vi.fn(),
  locale: { current: 'en-US' },
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT_FOUND');
  },
  redirect: (href: string) => {
    throw new Error(`REDIRECT:${href}`);
  },
}));
vi.mock('@/app/lib/auth/admitted-session.server', () => ({ getAdmittedServerSession: mocks.session }));
vi.mock('@/app/lib/feature-flags/server-feature-flag', () => ({ getServerFeatureFlag: mocks.flag }));
vi.mock('@/app/lib/i18n/server', () => ({
  getServerTranslation: async () => ({ t: (key: string) => key, locale: mocks.locale.current }),
}));
vi.mock('../developer-apps-content', () => ({ default: () => null }));

const { default: DeveloperAppsPage, generateMetadata } = await import('@/app/(site)/developers/apps/page');

beforeEach(() => {
  // Production's mode today; the `open` cases below switch it.
  vi.stubEnv('PARTNER_OAUTH_MODE', 'allowlist');
  mocks.locale.current = 'en-US';
  mocks.session.mockReset().mockResolvedValue({ user: { id: 'developer-account' } });
  mocks.flag.mockReset().mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('developer console page', () => {
  it('renders for a signed-in developer with the flag on, asking the flag about that developer', async () => {
    await expect(DeveloperAppsPage()).resolves.toBeTruthy();
    expect(mocks.flag).toHaveBeenCalledWith('developer-console', { distinctId: 'developer-account' });
  });

  it('is a 404 when the flag is off, which is also how an unreachable PostHog answers', async () => {
    mocks.flag.mockResolvedValue(false);
    await expect(DeveloperAppsPage()).rejects.toThrow('NOT_FOUND');
  });

  it('sends a signed-out visitor to sign in first, keeping the locale, and shows them nothing', async () => {
    mocks.locale.current = 'de';
    mocks.session.mockResolvedValue(null);
    await expect(DeveloperAppsPage()).rejects.toThrow(
      `REDIRECT:/de/auth/login?callbackUrl=${encodeURIComponent('/de/developers/apps')}`,
    );
    expect(mocks.flag).not.toHaveBeenCalled();
  });

  it('shows an error, not a sign-in loop, when the credential authority is down', async () => {
    mocks.session.mockRejectedValue(new Error('credential authority unavailable'));
    await expect(DeveloperAppsPage()).rejects.toThrow('credential authority unavailable');
    expect(mocks.flag).not.toHaveBeenCalled();
  });

  it('is a utility page: noindex, follow', async () => {
    const metadata = await generateMetadata();
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates?.canonical).toBe('/developers/apps');
  });

  it.each(['allowlist', 'hold', 'off'])('stays a 404 without the flag in %s', async (mode) => {
    vi.stubEnv('PARTNER_OAUTH_MODE', mode);
    mocks.flag.mockResolvedValue(false);
    await expect(DeveloperAppsPage()).rejects.toThrow('NOT_FOUND');
    expect(mocks.flag).toHaveBeenCalledWith('developer-console', { distinctId: 'developer-account' });
  });

  it('renders in open for an account the flag does not name, without asking the flag', async () => {
    vi.stubEnv('PARTNER_OAUTH_MODE', 'open');
    mocks.flag.mockResolvedValue(false);
    await expect(DeveloperAppsPage()).resolves.toBeTruthy();
    expect(mocks.flag).not.toHaveBeenCalled();
  });

  it('still asks a signed-out visitor to sign in first in open', async () => {
    vi.stubEnv('PARTNER_OAUTH_MODE', ' OPEN ');
    mocks.session.mockResolvedValue(null);
    await expect(DeveloperAppsPage()).rejects.toThrow(
      `REDIRECT:/auth/login?callbackUrl=${encodeURIComponent('/developers/apps')}`,
    );
    expect(mocks.flag).not.toHaveBeenCalled();
  });
});
