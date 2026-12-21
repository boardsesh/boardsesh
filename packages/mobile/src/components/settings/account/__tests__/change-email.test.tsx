// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const account = vi.hoisted(() => ({
  generation: 1,
  platform: 'ios',
  userId: 'climber',
  token: 'token' as string | null,
  missingProfile: false,
  authenticated: true,
  foreground: true,
  fetch: vi.fn(),
  replace: vi.fn(),
  open: vi.fn(),
  openBrowser: vi.fn(),
}));

vi.mock('react-native', () => {
  const Container = ({ children }: { children: ReactNode }) => createElement('div', null, children);
  return {
    PlatformColor: (name: string) => name,
    DynamicColorIOS: ({ light }: { light: string }) => light,
    Platform: {
      get OS() {
        return account.platform;
      },
    },
    StyleSheet: { create: (styles: unknown) => styles },
    ScrollView: Container,
    KeyboardAvoidingView: Container,
    View: Container,
    Linking: { openURL: account.open },
  };
});
vi.mock('expo-router', () => ({ useIsFocused: () => true }));
vi.mock('../../../../lib/routing/scoped-navigation', () => ({ scopedRouter: { replace: account.replace } }));
vi.mock('expo-web-browser', () => ({ openBrowserAsync: account.openBrowser }));
vi.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'it' },
    t: (key: string, options?: { email: string }) => (options ? `${key} ${options.email}` : key),
  }),
}));
vi.mock('../../../../providers/theme-provider', () => ({ useTheme: () => ({ systemColors: {} }) }));
vi.mock('../../../../providers/auth-provider', () => ({ useAuth: () => ({ isAuthenticated: account.authenticated }) }));
vi.mock('../../../../lib/graphql/hooks', () => ({
  useProfile: () => ({ data: account.missingProfile ? null : { id: 'climber', email: 'me@example.com' } }),
}));
vi.mock('../../../../lib/auth-store', () => ({
  getAuthToken: async () => account.token,
  captureAuthCredentialGeneration: () => account.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => account.generation === generation,
}));
vi.mock('../../../../lib/auth-interceptor', () => ({ authenticatedFetch: account.fetch }));
vi.mock('../../../../lib/local-user-id', () => ({ readLocalUserId: async () => account.userId }));
vi.mock('../../../../lib/app-visibility', () => ({ useIsAppBackgrounded: () => !account.foreground }));
vi.mock('../../../ActivityIndicator', () => ({ ActivityIndicator: () => null }));
vi.mock('../../../Text', () => ({
  Text: ({ children }: { children: ReactNode }) => createElement('span', null, children),
}));
vi.mock('../../../Button', () => ({
  Button: ({ title, onPress, disabled }: { title: string; onPress: () => void; disabled: boolean }) =>
    createElement('button', { onClick: onPress, disabled }, title),
}));
vi.mock('../../../AuthFieldset', () => ({
  AuthFieldset: ({
    fields,
  }: {
    fields: { label: string; value: string; onChangeText: (text: string) => void; error?: string }[];
  }) => (
    <>
      {fields.map((field) => (
        <label key={field.label}>
          {field.label}
          <input value={field.value} onChange={(event) => field.onChangeText(event.target.value)} />
          {field.error}
        </label>
      ))}
    </>
  ),
}));

import { ChangeEmailScreen } from '../ChangeEmailScreen';

const current = { status: 'idle', email: 'me@example.com', hasPassword: true };
const pending = { ...current, status: 'pending', pendingEmail: 'next@example.com' };

beforeEach(() => {
  account.fetch.mockReset();
  account.replace.mockReset();
  account.open.mockReset();
  account.openBrowser.mockReset();
  account.authenticated = true;
  account.platform = 'ios';
  account.generation = 1;
  account.userId = 'climber';
  account.token = 'token';
  account.missingProfile = false;
  account.foreground = true;
});

function show() {
  const client = new QueryClient();
  const page = () => (
    <QueryClientProvider client={client}>
      <ChangeEmailScreen />
    </QueryClientProvider>
  );
  const rendered = render(page());
  return { refocus: () => rendered.rerender(page()), client };
}

function request(call: number) {
  const [, options] = account.fetch.mock.calls[call] as [string, RequestInit];
  if (typeof options.body !== 'string') {
    throw new Error('Expected a JSON request body');
  }
  return JSON.parse(options.body) as Record<string, string>;
}

describe('Change email settings', () => {
  it.each(['disabled', 'missing endpoint', 'blocked preflight'])(
    'offers a way back to Account without retrying a stale link (%s)',
    async (reason) => {
      if (reason === 'blocked preflight') {
        account.platform = 'web';
        account.fetch.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      } else {
        account.fetch.mockResolvedValueOnce(
          reason === 'disabled' ? Response.json({ status: 'disabled' }) : new Response(null, { status: 404 }),
        );
      }
      show();
      expect(await screen.findByText('accountEmail.changesUnavailable')).toBeTruthy();
      expect(screen.queryByText('accountEmail.unavailable')).toBeNull();
      expect(screen.queryByRole('button', { name: 'reauthenticate.retry' })).toBeNull();
      expect(screen.queryByLabelText('accountEmail.newEmail')).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'accountEmail.backToAccount' }));
      expect(account.replace).toHaveBeenCalledWith('/settings/account');
      expect(account.fetch).toHaveBeenCalledOnce();
    },
  );

  it('retires an open form when the backend turns off new changes', async () => {
    account.fetch
      .mockResolvedValueOnce(Response.json(current))
      .mockResolvedValueOnce(Response.json({ status: 'disabled' }))
      .mockResolvedValueOnce(Response.json({ status: 'disabled' }));
    show();
    fireEvent.change(await screen.findByLabelText('accountEmail.newEmail'), { target: { value: 'new@example.com' } });
    fireEvent.change(screen.getByLabelText('accountEmail.password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'accountEmail.submit' }));
    expect(await screen.findByText('accountEmail.changesUnavailable')).toBeTruthy();
    expect(screen.queryByLabelText('accountEmail.password')).toBeNull();
    expect(request(2)).toEqual({ action: 'status' });
  });

  it.each([false, true])(
    'shows an actual pending recipient even after an ambiguous delivery (resend %s)',
    async (resend) => {
      account.fetch
        .mockResolvedValueOnce(Response.json(resend ? pending : current))
        .mockRejectedValueOnce(new Error('timeout'))
        .mockResolvedValueOnce(Response.json({ ...pending, pendingEmail: 'corrected@example.com' }));
      show();
      if (resend) {
        fireEvent.click(await screen.findByRole('button', { name: 'accountEmail.resend' }));
      }
      fireEvent.change(await screen.findByLabelText('accountEmail.newEmail'), {
        target: { value: 'corrected@example.com' },
      });
      fireEvent.change(screen.getByLabelText('accountEmail.password'), { target: { value: 'pw' } });
      fireEvent.click(screen.getByRole('button', { name: 'accountEmail.submit' }));
      expect(await screen.findByText('accountEmail.pending corrected@example.com')).toBeTruthy();
      expect(screen.getByText('accountEmail.unavailable')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'accountEmail.cancelChange' })).toBeTruthy();
      expect(request(2)).toEqual({ action: 'status' });
    },
  );

  it('offers inbox recovery when a provider verified an existing password account', async () => {
    account.fetch.mockResolvedValueOnce(Response.json({ ...current, requiresPasswordReset: true }));
    show();
    expect(await screen.findByRole('button', { name: 'forgotPassword.heading' })).toBeTruthy();
    expect(screen.queryByLabelText('accountEmail.password')).toBeNull();
  });

  it('can retry a rate-limited status read', async () => {
    account.fetch
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(Response.json(current));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'reauthenticate.retry' }));
    expect(await screen.findByLabelText('accountEmail.newEmail')).toBeTruthy();
  });

  it('keeps the current address, requires a password and can cancel a pending change', async () => {
    account.fetch
      .mockResolvedValueOnce(Response.json(current))
      .mockResolvedValueOnce(Response.json({ status: 'sent' }))
      .mockResolvedValueOnce(Response.json({ status: 'cancelled' }))
      .mockResolvedValueOnce(Response.json(current));
    const { client } = show();
    const field = await screen.findByLabelText('accountEmail.newEmail');
    fireEvent.change(field, { target: { value: 'next@example.com' } });
    const send = screen.getByRole('button', { name: 'accountEmail.submit' });
    expect(send.hasAttribute('disabled')).toBe(true);
    fireEvent.change(screen.getByLabelText('accountEmail.password'), { target: { value: 'current-pass' } });
    fireEvent.click(send);
    expect(await screen.findByText('accountEmail.sent next@example.com')).toBeTruthy();
    expect(screen.getByText('me@example.com')).toBeTruthy();
    expect(request(0)).toEqual({ action: 'status' });
    expect(request(1)).toEqual({
      action: 'change',
      email: 'me@example.com',
      newEmail: 'next@example.com',
      password: 'current-pass',
      locale: 'it',
    });
    expect(JSON.stringify(client.getQueriesData({ queryKey: ['accountEmail'] }))).not.toContain('current-pass');
    fireEvent.click(screen.getByRole('button', { name: 'accountEmail.cancelChange' }));
    expect(await screen.findByText('accountEmail.cancelled')).toBeTruthy();
    expect(request(2)).toEqual({ action: 'cancel' });
    expect(request(3)).toEqual({ action: 'status' });
    expect(screen.getByLabelText('accountEmail.newEmail')).toBeTruthy();
    expect(screen.queryByText('accountEmail.sent next@example.com')).toBeNull();
  });

  it.each([false, true])(
    'keeps the form closed after a rollback cancellation with initial canResend=%s',
    async (canResend) => {
      account.fetch
        .mockResolvedValueOnce(Response.json({ ...pending, canResend }))
        .mockResolvedValueOnce(Response.json({ status: 'cancelled' }))
        .mockResolvedValueOnce(Response.json({ status: 'disabled' }));
      show();
      const cancel = await screen.findByRole('button', { name: 'accountEmail.cancelChange' });
      expect(!!screen.queryByRole('button', { name: 'accountEmail.resend' })).toBe(canResend);
      fireEvent.click(cancel);
      expect(await screen.findByText('accountEmail.changesUnavailable')).toBeTruthy();
      expect(screen.queryByLabelText('accountEmail.newEmail')).toBeNull();
      expect(request(2)).toEqual({ action: 'status' });
    },
  );

  it('keeps cancellation available when delivery stops during a resend', async () => {
    account.fetch
      .mockResolvedValueOnce(Response.json(pending))
      .mockResolvedValueOnce(Response.json({ status: 'disabled' }))
      .mockResolvedValueOnce(Response.json({ ...pending, canResend: false }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'accountEmail.resend' }));
    fireEvent.change(screen.getByLabelText('accountEmail.password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'accountEmail.submit' }));
    expect(await screen.findByRole('button', { name: 'accountEmail.cancelChange' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'accountEmail.resend' })).toBeNull();
    expect(screen.queryByLabelText('accountEmail.password')).toBeNull();
    expect(request(2)).toEqual({ action: 'status' });
  });
  it('requires the password again to resend and surfaces conflicts', async () => {
    account.fetch
      .mockResolvedValueOnce(Response.json(pending))
      .mockResolvedValueOnce(Response.json({ status: 'conflict' }, { status: 409 }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'accountEmail.resend' }));
    expect(screen.getByDisplayValue('next@example.com')).toBeTruthy();
    expect(account.fetch).toHaveBeenCalledOnce();
    fireEvent.change(screen.getByLabelText('accountEmail.password'), { target: { value: 'pw' } });
    fireEvent.click(screen.getByRole('button', { name: 'accountEmail.submit' }));
    expect(await screen.findByText('accountEmail.conflict')).toBeTruthy();
    expect(request(1)).toMatchObject({ action: 'change', newEmail: 'next@example.com' });
    expect(screen.queryByDisplayValue('pw')).toBeNull();
  });

  it.each(['ios', 'android'])(
    'opens password setup in a browser sheet on %s and refreshes on return',
    async (platform) => {
      account.platform = platform;
      account.fetch
        .mockResolvedValueOnce(Response.json({ ...current, hasPassword: false }))
        .mockResolvedValueOnce(Response.json(current));
      show();
      fireEvent.click(await screen.findByRole('button', { name: 'accountEmail.setPassword' }));
      await waitFor(() =>
        expect(account.openBrowser).toHaveBeenCalledWith('https://www.boardsesh.com/settings#password'),
      );
      expect(account.open).not.toHaveBeenCalled();
      expect(await screen.findByLabelText('accountEmail.newEmail')).toBeTruthy();
      expect(request(1)).toMatchObject({ action: 'status' });
    },
  );

  it('opens the first-password page directly on Expo web', async () => {
    account.platform = 'web';
    account.fetch.mockResolvedValueOnce(Response.json({ ...current, hasPassword: false }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'accountEmail.setPassword' }));
    expect(account.open).toHaveBeenCalledWith('https://www.boardsesh.com/settings#password');
    expect(account.openBrowser).not.toHaveBeenCalled();
  });

  it('can direct a provider-only user to support', async () => {
    account.fetch.mockResolvedValueOnce(Response.json({ ...current, hasPassword: false }));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'accountEmail.support' }));
    expect(account.open).toHaveBeenCalledWith('mailto:support@boardsesh.com');
  });

  it('does not send a request when opening the route signed out', () => {
    account.authenticated = false;
    show();
    expect(screen.getByText('error.messages.SessionRequired')).toBeTruthy();
    expect(account.fetch).not.toHaveBeenCalled();
  });

  it('offers a retry when a profile is missing instead of waiting forever', async () => {
    account.missingProfile = true;
    show();
    expect(await screen.findByRole('button', { name: 'reauthenticate.retry' })).toBeTruthy();
    expect(account.fetch).not.toHaveBeenCalled();
  });

  it.each(['switched user', 'missing token'])('blocks a stale account with a %s', async (reason) => {
    account.fetch.mockResolvedValueOnce(Response.json(current));
    show();
    const field = await screen.findByLabelText('accountEmail.newEmail');
    fireEvent.change(field, { target: { value: 'next@example.com' } });
    fireEvent.change(screen.getByLabelText('accountEmail.password'), { target: { value: 'pw' } });
    if (reason === 'switched user') {
      account.userId = 'someone-else';
    } else {
      account.token = null;
    }
    fireEvent.click(screen.getByRole('button', { name: 'accountEmail.submit' }));
    expect(await screen.findByText('accountEmail.unavailable')).toBeTruthy();
    expect(account.fetch).toHaveBeenCalledOnce();
  });

  it('refreshes when returning after confirming in a browser', async () => {
    account.fetch
      .mockResolvedValueOnce(Response.json(pending))
      .mockResolvedValueOnce(Response.json({ ...current, email: pending.pendingEmail }));
    const { refocus } = show();
    await screen.findByText('accountEmail.pending next@example.com');
    account.foreground = false;
    await act(async () => refocus());
    account.foreground = true;
    await act(async () => refocus());
    await waitFor(() => expect(screen.getByText('next@example.com')).toBeTruthy());
    expect(screen.queryByText('accountEmail.pending next@example.com')).toBeNull();
  });
});
