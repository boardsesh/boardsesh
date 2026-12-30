import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import VerifyEmailContent from '../verify-email-content';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  wsToken: vi.fn(),
  router: { replace: vi.fn() },
  guardedFetch: vi.fn(),
}));
vi.mock('@/app/components/providers/session-provider', () => ({ useBrowserSession: mocks.session }));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: mocks.wsToken }));
vi.mock('@/app/lib/i18n/use-locale-router', () => ({ useLocaleRouter: () => mocks.router }));
vi.mock('@/app/lib/backend-url', () => ({ getBackendHttpUrl: () => 'https://api.example.com' }));
vi.mock('@/app/lib/auth/session-guard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/app/lib/auth/session-guard')>()),
  guardedFetch: mocks.guardedFetch,
}));
vi.mock('react-i18next', () => ({
  useTranslation: (namespace?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(namespace, key, options),
    i18n: { language: 'en-US' },
  }),
}));

const email = 'current@example.com';
const idle = { status: 'idle', email };
const editable = { ...idle, hasPassword: true };
const replacement = 'permanent@example.com';
const pending = { ...editable, pendingEmail: replacement };
const endpoint = 'https://api.example.com/auth/account-email';
const callback = 'callbackUrl=%2Fapi%2Flinks%2Fauth%2Fverify-email';

function signedIn(id: string) {
  mocks.session.mockReturnValue({
    status: 'authenticated',
    data: { user: { id, email: 'outdated@example.com' }, authSessionId: 'session-' + id },
  });
  mocks.wsToken.mockReturnValue({ token: 'bearer-' + id, isLoading: false });
}

function respond(reply: object) {
  mocks.guardedFetch.mockResolvedValueOnce(Response.json(reply));
}

function clickSend() {
  fireEvent.click(screen.getByRole('button', { name: 'Send verification link' }));
}

function editAddress(targetEmail = replacement) {
  fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }));
  fireEvent.change(screen.getByLabelText('New email'), { target: { value: targetEmail } });
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'existing-password' } });
}

beforeEach(() => {
  vi.resetAllMocks();
  signedIn('first');
  window.history.replaceState(
    {},
    '',
    '/api/links/auth/verify-email?email=wrong@example.com&callbackUrl=/wrong#token=wrong',
  );
});
afterEach(() => {
  window.history.replaceState({}, '', '/');
});

describe('Website verification invitation', () => {
  it('waits for the session and sends signed-out visitors to login with a fixed return path', () => {
    mocks.session.mockReturnValue({ status: 'loading' });
    const page = render(<VerifyEmailContent />);
    expect(mocks.router.replace).not.toHaveBeenCalled();
    mocks.session.mockReturnValue({ status: 'unauthenticated' });
    page.rerender(<VerifyEmailContent />);
    expect(mocks.router.replace).toHaveBeenCalledWith('/auth/login?' + callback);
    expect(mocks.wsToken).toHaveBeenLastCalledWith(false);
    expect(mocks.guardedFetch).not.toHaveBeenCalled();
  });

  it('only sends on request and uses the displayed address, then checks again after confirmation', async () => {
    respond(idle);
    render(<VerifyEmailContent />);
    await screen.findByText(email);
    expect(screen.getByRole('link', { name: 'Switch account' }).getAttribute('href')).toBe('/auth/signout?' + callback);
    const requestOptions = {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      headers: expect.objectContaining({ Authorization: 'Bearer bearer-first' }),
    };
    expect(mocks.guardedFetch).toHaveBeenCalledTimes(1);
    expect(mocks.guardedFetch).toHaveBeenCalledWith(
      endpoint,
      expect.objectContaining({ ...requestOptions, body: JSON.stringify({ action: 'verification-status' }) }),
    );
    respond({ status: 'sent' });
    clickSend();
    expect((await screen.findByRole('status')).textContent).toContain('Open the link in the latest email');
    expect(mocks.guardedFetch).toHaveBeenLastCalledWith(
      endpoint,
      expect.objectContaining({
        ...requestOptions,
        body: JSON.stringify({ action: 'verify-current', email, locale: 'en-US' }),
      }),
    );
    respond(idle);
    await act(async () => {
      fireEvent.focus(window);
    });
    expect(screen.getByRole('button', { name: 'Resend email' })).toBeTruthy();
    respond({ status: 'confirmed', email });
    fireEvent.focus(window);
    expect(await screen.findByText('Email verified')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(mocks.guardedFetch).toHaveBeenCalledTimes(4);
  });

  it('offers an account switch and no delivery if a provider already verified the address', async () => {
    respond({ status: 'confirmed', email });
    render(<VerifyEmailContent />);
    await screen.findByText('Email verified');
    expect(screen.getByText(email)).toBeTruthy();
    expect(screen.getByText(/If you received the invitation at a different address, switch accounts/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Switch account' })).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    expect(mocks.guardedFetch).toHaveBeenCalledTimes(1);
  });

  it.each([idle, { ...idle, hasPassword: false }, { ...editable, requiresPasswordReset: true }])(
    'only offers a replacement when a usable password is explicitly available',
    async (account) => {
      respond(account);
      render(<VerifyEmailContent />);
      await screen.findByText(email);
      expect(screen.queryByRole('button', { name: 'Use a different email' })).toBeNull();
    },
  );

  it('sends to the replacement with the current password and bearer, then refreshes after confirmation', async () => {
    respond(editable);
    render(<VerifyEmailContent />);
    await screen.findByText(email);
    editAddress(replacement.toUpperCase());
    expect(screen.getByText(/Keep using your current email/)).toBeTruthy();
    expect(screen.queryByText(/notify your old email/)).toBeNull();
    expect(mocks.guardedFetch).toHaveBeenCalledOnce();
    respond({ status: 'sent' });
    respond(pending);
    clickSend();
    expect((await screen.findByRole('status')).textContent).toContain(replacement);
    await waitFor(() => expect(mocks.guardedFetch).toHaveBeenCalledTimes(3));
    expect(screen.getByText(/then select Verify email/)).toBeTruthy();
    expect(screen.getByText(email)).toBeTruthy();
    expect(mocks.guardedFetch).toHaveBeenNthCalledWith(
      2,
      endpoint,
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: 'Bearer bearer-first' }),
        body: JSON.stringify({
          action: 'change',
          email,
          newEmail: replacement.toUpperCase(),
          password: 'existing-password',
          locale: 'en-US',
        }),
      }),
    );
    expect(window.location.href).not.toContain(replacement);
    expect(window.location.href).not.toContain('existing-password');
    respond({ status: 'confirmed', email: replacement });
    fireEvent.focus(window);
    await screen.findByText('Email verified');
    expect(screen.getByText(replacement)).toBeTruthy();
    expect(screen.queryByText(email)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps correction available after sending to the original inbox and clears a rejected password', async () => {
    respond(editable);
    render(<VerifyEmailContent />);
    await screen.findByText(email);
    respond({ status: 'sent' });
    clickSend();
    await screen.findByRole('status');
    editAddress();
    respond({ status: 'invalid' });
    clickSend();
    await screen.findByText(/Check your email and password/);
    expect((screen.getByLabelText('Current password') as HTMLInputElement).value).toBe('');
    expect(screen.getByDisplayValue(replacement)).toBeTruthy();
  });

  it('rechecks a pending change after failed delivery and lets the owner cancel it', async () => {
    respond(editable);
    render(<VerifyEmailContent />);
    await screen.findByText(email);
    editAddress();
    respond({ status: 'unavailable' });
    respond(pending);
    clickSend();
    expect((await screen.findByRole('status')).textContent).toContain(replacement);
    expect(screen.getByRole('alert').textContent).toContain('couldn’t complete');
    fireEvent.click(screen.getByRole('button', { name: 'Resend email' }));
    expect(screen.getByDisplayValue(replacement)).toBeTruthy();
    expect((screen.getByLabelText('Current password') as HTMLInputElement).value).toBe('');
    respond(pending);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(mocks.guardedFetch).toHaveBeenCalledTimes(4));
    respond({ status: 'cancelled' });
    respond(editable);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel change' }));
    await screen.findByRole('button', { name: 'Use a different email' });
    expect(mocks.guardedFetch).toHaveBeenNthCalledWith(
      5,
      endpoint,
      expect.objectContaining({
        body: JSON.stringify({ action: 'cancel' }),
        headers: expect.objectContaining({ Authorization: 'Bearer bearer-first' }),
      }),
    );
  });

  it('shows the confirmed replacement when confirmation wins a race with cancellation', async () => {
    respond(pending);
    render(<VerifyEmailContent />);
    await screen.findByText(email);
    respond({ status: 'cancelled' });
    respond({ status: 'confirmed', email: replacement });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel change' }));
    await screen.findByText('Email verified');
    expect(screen.getByText(replacement)).toBeTruthy();
    expect(screen.queryByText(email)).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('clears the editing form and password when the signed-in account changes', async () => {
    respond(editable);
    const page = render(<VerifyEmailContent />);
    await screen.findByText(email);
    editAddress();
    signedIn('other');
    respond({ ...editable, email: 'other@example.com' });
    page.rerender(<VerifyEmailContent />);
    await screen.findByText('other@example.com');
    expect(screen.queryByLabelText('Current password')).toBeNull();
    expect(screen.queryByDisplayValue(replacement)).toBeNull();
  });

  it('never falls back to anonymous delivery when a session token is unavailable', async () => {
    mocks.wsToken.mockReturnValue({ error: 'Session expired' });
    render(<VerifyEmailContent />);
    expect(screen.getByRole('alert').textContent).toContain('couldn’t complete');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(mocks.guardedFetch).not.toHaveBeenCalled();
  });

  it.each([
    ['disabled', 'Email verification is unavailable'],
    ['invalid', 'Check which account'],
    ['expired', 'Check which account'],
    ['unavailable', 'couldn’t complete'],
    ['rate_limited', 'Too many attempts'],
  ])('stops after a %s delivery response without silently resending', async (status, message) => {
    respond(idle);
    respond({ status });
    render(<VerifyEmailContent />);
    await screen.findByText(email);
    clickSend();
    expect((await screen.findByRole('alert')).textContent).toContain(message);
    expect(screen.queryByRole('button', { name: 'Send verification link' })).toBeNull();
    expect(screen.queryByText(email)).toBeNull();
    expect(mocks.guardedFetch).toHaveBeenCalledTimes(2);
  });

  it('ignores a delayed status response while sending and disables duplicate sends', async () => {
    const status = Promise.withResolvers<Response>();
    const delivery = Promise.withResolvers<Response>();
    respond(idle);
    mocks.guardedFetch.mockReturnValueOnce(status.promise).mockReturnValueOnce(delivery.promise);
    render(<VerifyEmailContent />);
    await screen.findByText(email);
    fireEvent.focus(window);
    clickSend();
    clickSend();
    fireEvent.focus(window);
    expect(mocks.guardedFetch).toHaveBeenCalledTimes(3);
    await act(async () => delivery.resolve(Response.json({ status: 'sent' })));
    await act(async () => status.resolve(Response.json({ status: 'unavailable' })));
    expect(screen.getByRole('button', { name: 'Resend email' })).toBeTruthy();
  });

  it('discards an old delivery response after the visitor switches accounts', async () => {
    const delivery = Promise.withResolvers<Response>();
    respond(idle);
    mocks.guardedFetch.mockReturnValueOnce(delivery.promise);
    respond({ status: 'idle', email: 'new@example.com' });
    const page = render(<VerifyEmailContent />);
    await screen.findByText(email);
    clickSend();
    signedIn('second');
    page.rerender(<VerifyEmailContent />);
    expect(screen.queryByText(email)).toBeNull();
    await screen.findByText('new@example.com');
    await act(async () => delivery.resolve(Response.json({ status: 'sent' })));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(screen.getByText('new@example.com')).toBeTruthy();
    expect(mocks.guardedFetch).toHaveBeenLastCalledWith(
      endpoint,
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer bearer-second' }) }),
    );
  });
});
