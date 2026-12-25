/**
 * The settings shell includes account security, controller registration and
 * a hand-off to the app for editing a profile.
 *
 * This is the oracle for the issue's headline Verifies row. The dropped blocks
 * (profile form, grade-format toggle, logbook shortcut, board accounts, watch
 * pairing, delete account) each leave a distinctive DOM fingerprint, so the
 * assertions below are shaped to red the moment one of them is rendered again.
 */
import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import React from 'react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

// Hand-written rather than rebuilt from `APP_URL`: an expectation assembled the
// same way as the code under test cannot catch a malformed URL. Safe to pin
// because `NEXT_PUBLIC_APP_URL` is unset under vitest, so the origin resolves to
// the shared prod default (same premise as middleware.test.ts:617).
const EXPECTED_HANDOFF_HREF = 'https://app.boardsesh.com/settings';

vi.mock('react-i18next', () => {
  const translations = new Map<string, (key: string, options?: Record<string, unknown>) => string>();
  return {
    useTranslation: (ns = 'settings') => {
      if (!translations.has(ns)) {
        translations.set(ns, (key, options) => tFromCatalog(ns, key, options));
      }
      return { t: translations.get(ns), i18n: { language: 'en-US' } };
    },
    Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
  };
});

vi.mock('@/app/components/referrals/referral-prompt', () => ({ default: () => null }));

vi.mock('server-only', () => ({}));

const mockShowMessage = vi.fn();
vi.mock('@/app/components/providers/snackbar-provider', () => ({
  useSnackbar: () => ({ showMessage: mockShowMessage }),
}));

const mockPush = vi.fn();
vi.mock('@/app/lib/i18n/use-locale-router', () => ({
  useLocaleRouter: () => ({ push: mockPush, replace: vi.fn(), prefetch: vi.fn(), back: vi.fn() }),
}));

vi.mock('next-auth/react', () => ({
  useSession: () => ({
    data: { user: { id: 'u1', email: 'climber@example.com' } },
    status: 'authenticated',
    update: vi.fn(),
  }),
}));

// The kept sections are stubbed so this file asserts what the page renders,
// not what they render. Both carry their own render coverage —
// `components/account/__tests__/set-password-section.test.tsx` and
// `components/account/__tests__/controllers-section.test.tsx`.
vi.mock('@/app/components/account/controllers-section', () => ({
  default: () => <div data-testid="controllers-section" />,
}));

vi.mock('@/app/components/account/account-email-section', () => ({
  default: ({ onResetRequired }: { onResetRequired: (required?: boolean) => void }) => (
    <>
      <button data-testid="account-email-section" onClick={() => onResetRequired(true)}>
        Require reset
      </button>
      <button onClick={() => onResetRequired(false)}>Password confirmed</button>
      <button onClick={() => onResetRequired()}>Status unavailable</button>
    </>
  ),
}));

vi.mock('@/app/components/account/set-password-section', () => ({
  default: ({ userEmail }: { userEmail: string }) => <div data-testid="set-password-section">{userEmail}</div>,
}));

vi.mock('@/app/components/account/sign-in-methods-section', () => ({
  default: () => <div data-testid="sign-in-methods-section" />,
}));

// Connected apps fetches its own list; its render coverage is in
// `components/account/__tests__/connected-apps-section.test.tsx`.
vi.mock('@/app/components/account/connected-apps-section', () => ({
  default: () => <div data-testid="connected-apps-section" />,
}));

import SettingsPageContent from '../settings-page-content';

beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState({}, '', '/settings');
  global.fetch = vi
    .fn()
    .mockImplementation(async () =>
      Response.json({ email: 'climber@example.com', hasPassword: false, linkedProviders: ['google'] }),
    ) as unknown as typeof fetch;
});

async function renderSettings() {
  const utils = render(<SettingsPageContent />);
  await waitFor(() => {
    expect(utils.container.querySelector('[data-testid="set-password-section"]')).toBeTruthy();
  });
  return utils;
}

describe('SettingsPageContent', () => {
  it('never advertises a blocked password as enabled', async () => {
    vi.mocked(global.fetch).mockResolvedValueOnce(
      Response.json({ email: 'old@example.com', hasPassword: true, linkedProviders: ['apple'] }),
    );
    render(<SettingsPageContent passwordSetup="recovery" />);
    await screen.findByTestId('account-email-section');
    expect(screen.queryByTestId('set-password-section')).toBeNull();
    fireEvent.click(screen.getByText('Password confirmed'));
    expect(screen.getByTestId('set-password-section')).toBeTruthy();
    fireEvent.click(screen.getByText('Status unavailable'));
    expect(screen.queryByTestId('set-password-section')).toBeNull();
    fireEvent.click(screen.getByTestId('account-email-section'));
    expect(screen.queryByTestId('set-password-section')).toBeNull();
  });

  it('refreshes the password card address on return from a confirmation link', async () => {
    const profile = { hasPassword: true, linkedProviders: ['apple'] };
    vi.mocked(global.fetch)
      .mockResolvedValueOnce(Response.json({ ...profile, email: 'old@example.com' }))
      .mockResolvedValueOnce(Response.json({ ...profile, email: 'new@example.com' }));
    await renderSettings();
    expect(screen.getByText('old@example.com')).toBeTruthy();
    fireEvent.focus(window);
    expect(await screen.findByText('new@example.com')).toBeTruthy();
    expect(screen.queryByText('old@example.com')).toBeNull();
  });

  it('requires a link in the current inbox before offering a first password', async () => {
    render(<SettingsPageContent passwordSetup="recovery" />);
    const send = await screen.findByRole('button', { name: 'Email me a link' });
    expect(screen.queryByTestId('set-password-section')).toBeNull();
    expect(screen.queryByLabelText('Password')).toBeNull();
    fireEvent.click(send);
    expect((await screen.findByRole('status')).textContent).toContain('Check your email');
    expect(global.fetch).toHaveBeenLastCalledWith(
      '/api/auth/forgot-password',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ email: 'climber@example.com', firstPassword: true }),
      }),
    );
    expect(screen.getByRole('button', { name: 'Send another link' })).toBeTruthy();
  });

  it('links directly to the same-session inbox challenge where available', async () => {
    render(<SettingsPageContent passwordSetup="challenge" />);
    expect((await screen.findByRole('link', { name: 'Set a password' })).getAttribute('href')).toBe(
      '/settings/first-password',
    );
    expect(screen.queryByTestId('set-password-section')).toBeNull();
  });

  it('routes unsupported provider-only accounts to support without offering a password form', async () => {
    render(<SettingsPageContent passwordSetup="support" />);
    expect((await screen.findByRole('link', { name: 'Contact support' })).getAttribute('href')).toBe(
      'mailto:support@boardsesh.com',
    );
    expect(screen.queryByTestId('set-password-section')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Email me a link' })).toBeNull();
  });

  it('renders the set-password and ESP32 controller sections', async () => {
    await renderSettings();

    expect(screen.getByTestId('set-password-section')).toBeTruthy();
    expect(screen.getByTestId('controllers-section')).toBeTruthy();
    expect(screen.getByTestId('connected-apps-section')).toBeTruthy();
    expect(screen.getByTestId('account-email-section')).toBeTruthy();
  });

  it('shows no sign-in methods card unless the browser session mode is on (#7596 B5e2)', async () => {
    await renderSettings();
    expect(screen.queryByTestId('sign-in-methods-section')).toBeNull();
  });

  it('under the browser session mode, shows the sign-in methods card instead of set-password', async () => {
    render(<SettingsPageContent signInMethods />);
    expect(await screen.findByTestId('sign-in-methods-section')).toBeTruthy();
    expect(screen.queryByTestId('set-password-section')).toBeNull();
  });

  it('renders the page title', async () => {
    await renderSettings();

    expect(screen.getByText(tFromCatalog('settings', 'title'))).toBeTruthy();
  });

  it('offers a visible sign-out link to the guarded sign-out flow', async () => {
    await renderSettings();

    expect(screen.getByRole('link', { name: tFromCatalog('settings', 'signOut') }).getAttribute('href')).toBe(
      '/auth/signout',
    );
  });

  it('renders no profile form fields', async () => {
    // The display-name / Instagram / email inputs moved to the app's edit-profile
    // screen. The stubs render no fields, so any input here is a regression.
    const { container } = await renderSettings();

    expect(container.querySelectorAll('input, textarea').length).toBe(0);
  });

  it('renders no grade-format toggle', async () => {
    // MUI's ToggleButtonGroup renders role="group".
    const { container } = await renderSettings();

    expect(container.querySelectorAll('[role="group"]').length).toBe(0);
  });

  it('renders no logbook shortcut', async () => {
    // Suffix match, not an exact one: `LocaleLink` prefixes the href with the
    // active locale, so `a[href="/playlists"]` would go quietly inert the day
    // this file's i18n mock exercises `es` / `fr` / `de`.
    const { container } = await renderSettings();

    expect(container.querySelectorAll('a[href$="/playlists"]').length).toBe(0);
  });

  it('renders no delete-account section', async () => {
    await renderSettings();

    expect(screen.queryByText(tFromCatalog('settings', 'deleteAccount.title'))).toBeNull();
  });

  it('renders no watch-pairing section', async () => {
    await renderSettings();

    expect(screen.queryByText(tFromCatalog('settings', 'watchPairing.title'))).toBeNull();
  });

  it('renders no board-accounts section', async () => {
    await renderSettings();

    expect(screen.queryByText(tFromCatalog('settings', 'aurora.title'))).toBeNull();
  });

  it.each(['?kilter=error&reason=account_already_linked', '?kilter=error'])(
    'ignores the retired Kilter callback params in %s',
    async (search) => {
      window.history.replaceState({}, '', `/settings${search}`);

      await renderSettings();

      expect(screen.getByTestId('set-password-section')).toBeTruthy();
      expect(mockShowMessage).not.toHaveBeenCalled();
    },
  );

  it('links to the sign-out flow and app profile screen, and links nowhere else', async () => {
    // The destination is named explicitly rather than mirrored from this
    // pathname: the SPA has no /settings route, so the same-path form would be
    // a 404.
    //
    // Asserted as the main content's whole href list, which is the "and nothing
    // else" half of the issue's Verifies row: a bound on the hand-off link alone
    // lets a re-added shortcut card pointing anywhere else slip past every
    // assertion in this file. Header navigation is outside this page-content
    // invariant, and BackButton is a <button>.
    const { container } = await renderSettings();

    const hrefs = Array.from(container.querySelectorAll('main a')).map((anchor) => anchor.getAttribute('href'));
    expect(hrefs).toEqual(['/auth/signout', EXPECTED_HANDOFF_HREF]);
    expect(screen.getByText(tFromCatalog('settings', 'appHandoff.cta'))).toBeTruthy();
  });

  it('surfaces a profile fetch failure instead of spinning forever', async () => {
    global.fetch = vi
      .fn()
      .mockImplementation(async () => Response.json({}, { status: 500 })) as unknown as typeof fetch;

    await renderSettings();

    expect(mockShowMessage).toHaveBeenCalledWith(tFromCatalog('settings', 'loading.profileError'), 'error');
  });
});

vi.mock('@/app/components/consent/consent-state-provider', () => ({
  useConsent: () => ({ granted: true, openChoices: vi.fn(), snapshot: { record: null } }),
}));
