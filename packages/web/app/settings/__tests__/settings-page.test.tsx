import { afterEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('server-only', () => ({}));
const mocks = vi.hoisted(() => ({ mode: vi.fn(), staged: vi.fn() }));
vi.mock('@/app/lib/auth/browser-session-mode.server', () => ({ browserSessionRouteMode: mocks.mode }));
vi.mock('@/app/lib/auth/provider-security-command-client.server', () => ({ wwwProviderSecurityStaged: mocks.staged }));
vi.mock('@/app/lib/i18n/server', () => ({
  getServerTranslation: async () => ({ t: (key: string) => key, locale: 'en-US' }),
}));
vi.mock('@/app/lib/i18n/get-locale', () => ({ getLocale: async () => 'en-US' }));
vi.mock('@/app/components/providers/i18n-provider', () => ({
  default: ({ children }: { children: unknown }) => children,
}));
vi.mock('../settings-page-content', () => ({ default: () => null }));

const { default: SettingsPage } = await import('@/app/(site)/settings/page');

type Rendered = { props: { children: { props: Record<string, unknown> } } };

describe('the www settings page', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it.each([
    ['legacy', 'legacy', 'legacy', 'recovery'],
    ['legacy', 'backend-staging', 'legacy', 'support'],
    ['better-auth', 'backend-staging', 'backend-staging', 'challenge'],
    ['better-auth', 'backend-staging', 'legacy', 'support'],
    ['unavailable', 'legacy', 'legacy', 'support'],
  ])('selects a safe first-password flow for %s / %s / %s', async (kind, store, challenge, expected) => {
    vi.stubEnv('ACCOUNT_EMAIL_VERIFICATION', 'required');
    vi.stubEnv('CURRENT_STORE_WEB_AUTH_MODE', store);
    vi.stubEnv('CURRENT_STORE_FIRST_PASSWORD_MODE', challenge);
    mocks.mode.mockReturnValue({ kind });
    const page = (await SettingsPage()) as Rendered;
    expect(page.props.children.props.passwordSetup).toBe(expected);
  });

  it.each([
    ['legacy', true, false],
    ['unavailable', true, false],
    // The browser mode alone is not enough: without www's provider security the card could only show an error.
    ['better-auth', false, false],
    ['better-auth', true, true],
  ] as const)(
    'with the browser session mode %s and provider security staged %s, passes signInMethods=%s',
    async (kind, staged, expected) => {
      mocks.mode.mockReturnValue({ kind });
      mocks.staged.mockReturnValue(staged);
      const page = (await SettingsPage()) as Rendered;
      expect(page.props.children.props.signInMethods).toBe(expected);
    },
  );
});
