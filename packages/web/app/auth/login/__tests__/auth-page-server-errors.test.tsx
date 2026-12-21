/**
 * Server-error paths for the standalone login page: auth failures and thrown
 * signIn calls (network down) must surface in the form-level alert, and a
 * stale error must not resurface after a tab round-trip.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vite-plus/test';
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';

vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
  Trans: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));

const mockSignIn = vi.fn();
vi.mock('next-auth/react', () => ({
  getSession: vi.fn().mockResolvedValue(null),
  signIn: (...args: unknown[]) => mockSignIn(...args),
  useSession: () => ({ status: 'unauthenticated', data: null }),
}));

const mockSearchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  usePathname: () => '/auth/login',
  useSearchParams: () => mockSearchParams,
}));

vi.mock('@/app/lib/i18n/use-locale-router', () => ({
  useLocaleRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathnameWithoutLocale: () => '/auth/login',
}));

vi.mock('@/app/components/auth/social-login-buttons', () => ({
  default: () => null,
}));

vi.mock('@/app/components/providers/snackbar-provider', () => ({
  useSnackbar: () => ({ showMessage: vi.fn() }),
}));

vi.mock('@/app/lib/analytics', () => ({
  track: vi.fn(),
  setPersonProperties: vi.fn(),
}));
vi.mock('@/app/lib/backend-url', () => ({ getBackendHttpUrl: () => 'https://api.example.com' }));

const { default: AuthPageContent } = await import('../auth-page-content');

function submitLogin() {
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'climber@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter22' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

function submitRegister() {
  fireEvent.click(screen.getByRole('tab', { name: 'Create account' }));
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Crusher' } });
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'climber@example.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'hunter2222' } });
  fireEvent.change(screen.getByLabelText('Confirm Password'), { target: { value: 'hunter2222' } });
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }));
}

describe('AuthPageContent — login server errors', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.clearAllMocks();
    // The network-failure path console.errors by design.
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    // Failed assertions must not leak a fetch stub into later tests.
    vi.unstubAllGlobals();
  });

  it('shows the invalid-credentials alert when signIn reports an auth error', async () => {
    mockSignIn.mockResolvedValueOnce({ error: 'CredentialsSignin', ok: false });
    render(<AuthPageContent />);

    submitLogin();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Invalid email or password/i);
  });

  it('requests a link once for an unverified login and accepts an address correction with a fresh password', async () => {
    mockSignIn.mockResolvedValueOnce({ error: 'EmailNotVerified', ok: true, url: null });
    const transport = vi.fn().mockImplementation(async () => Response.json({ status: 'sent' }));
    vi.stubGlobal('fetch', transport);
    render(
      <React.StrictMode>
        <AuthPageContent />
      </React.StrictMode>,
    );
    submitLogin();
    expect((await screen.findByRole('status')).textContent).toContain('climber@example.com');
    expect(transport).toHaveBeenCalledExactlyOnceWith(
      'https://api.example.com/auth/account-email',
      expect.objectContaining({
        body: JSON.stringify({ action: 'resend', email: 'climber@example.com', locale: 'en-US' }),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
    expect((screen.getByLabelText('Current password') as HTMLInputElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('New email'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send verification link' }));
    expect((await screen.findByRole('status')).textContent).toContain('new@example.com');
    expect(transport).toHaveBeenNthCalledWith(
      2,
      'https://api.example.com/auth/account-email',
      expect.objectContaining({
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'change',
          email: 'climber@example.com',
          newEmail: 'new@example.com',
          password: 'password',
          locale: 'en-US',
        }),
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(screen.getByDisplayValue('new@example.com')).toBeTruthy();
    expect((screen.getByLabelText('Password') as HTMLInputElement).value).toBe('');
    expect(mockSignIn).toHaveBeenCalledOnce();
  });

  it('never signs in after registration when mail failed and lets the climber request a new link', async () => {
    const transport = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ requiresVerification: true, emailSent: false }, { status: 201 }))
      .mockResolvedValueOnce(Response.json({ status: 'sent' }));
    vi.stubGlobal('fetch', transport);
    render(<AuthPageContent />);
    submitRegister();
    expect((await screen.findByRole('alert')).textContent).toContain('Failed to send verification email');
    expect(screen.queryByRole('button', { name: 'Use a different email' })).toBeNull();
    expect(transport).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Resend email' }));
    expect((await screen.findByRole('status')).textContent).toContain('climber@example.com');
    expect(transport).toHaveBeenCalledTimes(2);
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('does not enable address correction after an unsuccessful legacy resend', async () => {
    const transport = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ requiresVerification: true, canCorrectEmail: false, emailSent: true }))
      .mockResolvedValueOnce(Response.json({}, { status: 429 }));
    vi.stubGlobal('fetch', transport);
    render(<AuthPageContent />);
    submitRegister();
    fireEvent.click(await screen.findByRole('button', { name: 'Resend email' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: 'Use a different email' })).toBeNull();
  });

  it('keeps legacy verification working only when the new issuer explicitly reports disabled', async () => {
    mockSignIn.mockResolvedValueOnce({ error: 'EmailNotVerified', ok: true });
    const transport = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ status: 'disabled' }))
      .mockResolvedValueOnce(Response.json({ message: 'sent' }));
    vi.stubGlobal('fetch', transport);
    render(<AuthPageContent />);
    submitLogin();
    expect((await screen.findByRole('status')).textContent).toContain('climber@example.com');
    expect(transport).toHaveBeenNthCalledWith(
      2,
      '/api/auth/resend-verification',
      expect.objectContaining({ body: JSON.stringify({ email: 'climber@example.com' }) }),
    );
    expect(screen.queryByRole('button', { name: 'Use a different email' })).toBeNull();
  });

  it('shows retryable authentication failure for backend unavailability, keeping the form open', async () => {
    mockSignIn.mockResolvedValueOnce({ error: 'AuthBackendUnavailable', status: 503, ok: false });
    render(<AuthPageContent />);
    submitLogin();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Authentication failed/i);
    expect(alert.textContent).not.toMatch(/Invalid email or password/i);
    expect((screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('maps registration backend unavailability to translated auth-failed text without exposing its code', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({ error: 'AuthBackendUnavailable' }) }),
    );
    render(<AuthPageContent />);
    submitRegister();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Authentication failed/i);
    expect(alert.textContent).not.toContain('AuthBackendUnavailable');
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('keeps committed registration separate from a failed automatic login without repeating registration', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 201, json: async () => ({ requiresVerification: false }) });
    vi.stubGlobal('fetch', fetchMock);
    mockSignIn.mockResolvedValueOnce({ error: 'AuthBackendUnavailable', status: 503, ok: false });
    render(<AuthPageContent />);
    submitRegister();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Authentication failed/i);
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(mockSignIn).toHaveBeenCalledOnce();
  });

  it('shows the generic auth-failed alert when signIn throws (network down)', async () => {
    mockSignIn.mockRejectedValueOnce(new Error('fetch failed'));
    render(<AuthPageContent />);

    submitLogin();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Authentication failed/i);
    // The form must stay interactive — no frozen state.
    expect((screen.getByRole('button', { name: 'Sign in' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('surfaces a register API error in the register form alert', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({ ok: false, json: () => Promise.resolve({ error: 'Email already registered' }) }),
    );
    render(<AuthPageContent />);

    submitRegister();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Email already registered/i);
  });

  it('surfaces a thrown register fetch (network down) in the register form alert', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('network down')));
    render(<AuthPageContent />);

    submitRegister();

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/Registration failed\. Please try again/i);
  });

  it('does not resurface a stale register error after a tab round-trip', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error('network down')));
    render(<AuthPageContent />);

    submitRegister();
    await screen.findByRole('alert');

    fireEvent.click(screen.getByRole('tab', { name: 'Sign in' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Create account' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('moves focus to the first invalid field after a failed-validation submit', async () => {
    render(<AuthPageContent />);

    // Submit with both fields empty — validation fails, no signIn call.
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));

    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByLabelText('Email'));
    });
    expect(mockSignIn).not.toHaveBeenCalled();
  });

  it('does not resurface a stale login error after a tab round-trip', async () => {
    mockSignIn.mockRejectedValueOnce(new Error('fetch failed'));
    render(<AuthPageContent />);

    submitLogin();
    await screen.findByRole('alert');

    fireEvent.click(screen.getByRole('tab', { name: 'Create account' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Sign in' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
