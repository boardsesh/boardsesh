import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { tFromCatalog } from '@/app/__test-helpers__/i18n-mock';
import AccountEmailSection from '../account-email-section';

const { guardedFetch } = vi.hoisted(() => ({ guardedFetch: vi.fn() }));
vi.mock('react-i18next', () => ({
  useTranslation: (ns?: string) => ({
    t: (key: string, options?: Record<string, unknown>) => tFromCatalog(ns, key, options),
    i18n: { language: 'en-US' },
  }),
}));
vi.mock('@/app/lib/backend-url', () => ({ getBackendHttpUrl: () => 'https://api.example.com/' }));
vi.mock('@/app/lib/auth/session-guard', () => ({ guardedFetch }));
vi.mock('@/app/hooks/use-ws-auth-token', () => ({ useWsAuthToken: () => ({ token: 'session' }) }));

const email = 'current@example.com';
const newEmail = 'new@example.com';
const account = { email, hasPassword: true, status: 'idle' };
function respond(reply: object) {
  guardedFetch.mockResolvedValueOnce(Response.json(reply));
}
function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }));
}
function password() {
  fireEvent.change(screen.getByLabelText('Current password'), { target: { value: 'existing-password' } });
}

beforeEach(() => {
  guardedFetch.mockReset();
});

describe('Changing account email', () => {
  it.each(['disabled', 'unavailable'] as const)('rechecks pending changes after a %s reply', async (status) => {
    const paused = status === 'disabled';
    const pending = { ...account, status: 'pending', pendingEmail: newEmail };
    respond(paused ? pending : account);
    respond({ status });
    respond({ ...pending, canResend: !paused });
    render(<AccountEmailSection hasPassword />);
    await screen.findByText(email);
    click(paused ? 'Resend email' : 'Change email');
    fireEvent.change(screen.getByLabelText('New email'), { target: { value: newEmail } });
    password();
    click('Send verification link');
    await waitFor(() => expect(guardedFetch).toHaveBeenCalledTimes(3));
    expect(await screen.findByRole('button', { name: 'Cancel change' })).toBeTruthy();
    expect(screen.getByText(/Waiting for confirmation/).textContent).toContain(newEmail);
    expect(!!screen.queryByRole('button', { name: 'Resend email' })).toBe(!paused);
    expect(!!screen.queryByRole('alert')).toBe(!paused);
  });

  it('hides a disabled form after rollback when there is no pending change', async () => {
    respond(account);
    respond({ status: 'disabled' });
    respond({ status: 'disabled' });
    render(<AccountEmailSection hasPassword />);
    await screen.findByText(email);
    click('Change email');
    fireEvent.change(screen.getByLabelText('New email'), { target: { value: newEmail } });
    password();
    click('Send verification link');
    await waitFor(() => expect(screen.queryByText(email)).toBeNull());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('directs an account with an untrusted password to inbox recovery', async () => {
    respond({ ...account, requiresPasswordReset: true });
    render(<AccountEmailSection hasPassword />);
    expect((await screen.findByRole('link', { name: 'Reset Password' })).getAttribute('href')).toBe(
      '/auth/forgot-password',
    );
    expect(screen.queryByRole('button', { name: 'Change email' })).toBeNull();
  });

  it('sends confirmation only to a distinct address, then keeps the original until the change completes', async () => {
    respond(account);
    respond({ status: 'sent' });
    respond({ ...account, status: 'pending', pendingEmail: newEmail });
    respond({ ...account, email: newEmail });
    render(<AccountEmailSection hasPassword />);
    await screen.findByText(email);
    click('Change email');
    password();
    fireEvent.change(screen.getByLabelText('New email'), { target: { value: email.toUpperCase() } });
    click('Send verification link');
    expect(await screen.findByText(/different from your current email/)).toBeTruthy();
    expect(guardedFetch).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText('New email'), { target: { value: newEmail } });
    click('Send verification link');
    expect((await screen.findByRole('status')).textContent).toContain(newEmail);
    expect(screen.getByText(email)).toBeTruthy();
    expect(guardedFetch).toHaveBeenNthCalledWith(
      2,
      'https://api.example.com/auth/account-email',
      expect.objectContaining({
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer session' },
        body: JSON.stringify({ action: 'change', email, newEmail, password: 'existing-password', locale: 'en-US' }),
      }),
    );
    await waitFor(() => expect(guardedFetch).toHaveBeenCalledTimes(3));
    fireEvent.focus(window);
    expect(await screen.findByText(newEmail)).toBeTruthy();
    expect(screen.queryByText(email)).toBeNull();
  });

  it('resends only with a password and offers cancel for a pending address', async () => {
    const pending = { ...account, status: 'pending', pendingEmail: newEmail };
    respond(pending);
    respond({ status: 'invalid' });
    respond(pending);
    respond({ status: 'cancelled' });
    respond(account);
    render(<AccountEmailSection hasPassword />);
    await screen.findByText(email);
    click('Resend email');
    expect(screen.getByDisplayValue(newEmail)).toBeTruthy();
    password();
    click('Send verification link');
    expect((await screen.findByRole('alert')).textContent).toMatch(/check your email and password/i);
    expect((screen.getByLabelText('Current password') as HTMLInputElement).value).toBe('');
    click('Cancel');
    await screen.findByRole('button', { name: 'Cancel change' });
    click('Cancel change');
    expect(await screen.findByText('Email change cancelled.')).toBeTruthy();
    expect(guardedFetch).toHaveBeenNthCalledWith(
      4,
      'https://api.example.com/auth/account-email',
      expect.objectContaining({ body: JSON.stringify({ action: 'cancel' }) }),
    );
    expect(screen.getByText(email)).toBeTruthy();
  });

  it('retains cancellation when new links are paused', async () => {
    respond({ ...account, status: 'pending', pendingEmail: newEmail, canResend: false });
    render(<AccountEmailSection hasPassword />);
    expect(await screen.findByRole('button', { name: 'Cancel change' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Resend email' })).toBeNull();
  });
  it('offers first-password setup and support for a provider-only account', async () => {
    respond({ ...account, hasPassword: false });
    render(<AccountEmailSection hasPassword />);
    expect((await screen.findByRole('link', { name: 'Set a password' })).getAttribute('href')).toBe('#password');
    expect(screen.getByRole('link', { name: 'Contact support' }).getAttribute('href')).toBe(
      'mailto:support@boardsesh.com',
    );
    expect(screen.queryByRole('button', { name: 'Change email' })).toBeNull();
  });
});
