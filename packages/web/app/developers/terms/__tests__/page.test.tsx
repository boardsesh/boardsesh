import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { render, screen } from '@testing-library/react';
import { PARTNER_DEVELOPER_TERMS_VERSION } from '@boardsesh/auth-protocol/partner-oauth';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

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
  getServerTranslation: async (namespace: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    locale: mocks.locale.current,
  }),
}));

const { default: DeveloperTermsPage, generateMetadata } = await import('@/app/(site)/developers/terms/page');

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

describe('developer terms page', () => {
  it('shows the terms behind the console flag, with the version registration records', async () => {
    const { container } = render(await DeveloperTermsPage());
    expect(mocks.flag).toHaveBeenCalledWith('developer-console', { distinctId: 'developer-account' });
    expect(screen.getByRole('heading', { name: 'Boardsesh developer terms' })).toBeTruthy();
    expect(screen.queryByText('Draft, not in force')).toBeNull();
    expect(PARTNER_DEVELOPER_TERMS_VERSION).not.toMatch(/-draft$/);
    expect(screen.getByText(`Version ${PARTNER_DEVELOPER_TERMS_VERSION}`)).toBeTruthy();
    for (const heading of [
      'Climbers’ data',
      'Using the API',
      'Climb images',
      'Names and trademarks',
      'What Boardsesh may do',
      'Stopping',
    ]) {
      expect(screen.getByRole('heading', { name: heading })).toBeTruthy();
    }
    expect(screen.getByText(/including a draft or an unlisted climb someone else set/)).toBeTruthy();
    expect(screen.getByText(/don’t crop, cover, blur or remove the mark/)).toBeTruthy();
    expect(screen.getByText(/the words “Climb data from Boardsesh” with each image/)).toBeTruthy();
    expect(screen.getByText(/A feed that is public by default is not sharing\./)).toBeTruthy();
    expect(screen.getByText(/stop showing the copies your app or service hosts or serves/)).toBeTruthy();
    expect(screen.getByText(/Don’t use Boardsesh’s other image addresses/)).toBeTruthy();
    expect(screen.getByText(/The console asks you to accept it\./)).toBeTruthy();
    // Every line resolved to catalog text: no key printed in its place.
    expect(container.textContent).not.toMatch(/terms\.[a-z]/);
  });

  it('is a 404 when the flag is off', async () => {
    mocks.flag.mockResolvedValue(false);
    await expect(DeveloperTermsPage()).rejects.toThrow('NOT_FOUND');
  });

  it('shows the terms in open to an account the flag does not name, without asking the flag', async () => {
    vi.stubEnv('PARTNER_OAUTH_MODE', 'open');
    mocks.flag.mockResolvedValue(false);
    render(await DeveloperTermsPage());
    expect(mocks.flag).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Boardsesh developer terms' })).toBeTruthy();
    expect(screen.getByText(`Version ${PARTNER_DEVELOPER_TERMS_VERSION}`)).toBeTruthy();
  });

  it('still asks a signed-out visitor to sign in first in open', async () => {
    vi.stubEnv('PARTNER_OAUTH_MODE', 'open');
    mocks.session.mockResolvedValue(null);
    await expect(DeveloperTermsPage()).rejects.toThrow(
      `REDIRECT:/auth/login?callbackUrl=${encodeURIComponent('/developers/terms')}`,
    );
  });

  it('sends a signed-out visitor to sign in first, keeping the locale', async () => {
    mocks.locale.current = 'fr';
    mocks.session.mockResolvedValue(null);
    await expect(DeveloperTermsPage()).rejects.toThrow(
      `REDIRECT:/fr/auth/login?callbackUrl=${encodeURIComponent('/fr/developers/terms')}`,
    );
    expect(mocks.flag).not.toHaveBeenCalled();
  });

  it('is a utility page: noindex, follow', async () => {
    const metadata = await generateMetadata();
    expect(metadata.robots).toEqual({ index: false, follow: true });
    expect(metadata.alternates?.canonical).toBe('/developers/terms');
  });
});
