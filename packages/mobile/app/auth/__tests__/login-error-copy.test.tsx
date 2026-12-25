// @vitest-environment jsdom
vi.mock('../../../src/components/AccessibleTextInput', async () => {
  const { TextInput } = await import('react-native');
  return { AccessibleTextInput: TextInput };
});
vi.mock('expo-router/react-navigation', () => ({ useHeaderHeight: () => 0 }));
vi.mock('../../../src/hooks/use-bold-text', () => ({ useBoldText: () => false }));
vi.mock('../../../src/components/PressableSurface', async () => {
  const { Pressable } = await import('react-native');
  const { createElement } = await import('react');
  return {
    PressableSurface: (props: React.ComponentProps<typeof Pressable>) =>
      createElement(Pressable, { ...props, onPress: props.disabled ? undefined : props.onPress }),
  };
});
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// A backend 5xx, or any gateway error whose body is not JSON, reaches the screen
// as the literal string `HTTP <status>` (src/lib/auth.ts). Rendering that put
// "HTTP 504" in the login form during a backend deploy — untranslated in every
// locale. These pin the mapping from failure shape to on-screen copy.

const auth = vi.hoisted(() => ({ signInWithCredentials: vi.fn() }));
const analytics = vi.hoisted(() => ({ track: vi.fn(), setPersonProperties: vi.fn() }));
const reporting = vi.hoisted(() => ({ reportError: vi.fn() }));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
const form = vi.hoisted(() => ({
  setters: {} as Record<string, (text: string) => void>,
  submit: null as (() => void) | null,
}));
const challenge = vi.hoisted(() => ({ platform: 'android', request: vi.fn() }));
vi.mock('@boardsesh/auth-protocol/account-email-client', () => ({
  requestAccountEmail: challenge.request,
}));

vi.mock('../../../src/lib/analytics', () => ({
  track: analytics.track,
  setPersonProperties: analytics.setPersonProperties,
}));
vi.mock('../../../src/providers/auth-provider', () => ({
  useAuth: () => ({ signInWithCredentials: auth.signInWithCredentials }),
}));
vi.mock('../../../src/lib/error-reporting', () => ({ reportError: reporting.reportError }));
vi.mock('../../../src/lib/login-analytics', () => ({ useTrackLoginSucceeded: () => vi.fn() }));
vi.mock('../../../src/components/share-video/WaitingVideoLine', () => ({ WaitingVideoLine: () => null }));
vi.mock('../../../src/hooks/use-native-oauth-sign-in', () => ({
  useNativeOAuthSignIn: () => ({ signIn: vi.fn(), inProgress: false }),
}));
vi.mock('../../../src/components/auth/OAuthProviderButtons', () => ({
  OAuthProviderButtons: () => null,
  useOAuthProviders: () => ({ loading: false, error: null, apple: false, google: false }),
}));
vi.mock('../../../src/lib/routing/anonymous-auth-gate', () => ({ readPostLoginReturnHref: () => null }));
vi.mock('../../../src/lib/discord', () => ({ openDiscordInvite: vi.fn() }));
vi.mock('../../../src/lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../src/providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({ colorScheme: 'light', systemColors: {}, brandColors: {} }),
}));
// Echo the translation key and its substitutions to exercise the displayed wait.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'es' },
    t: (key: string, substitutions?: Record<string, unknown>) => [key, ...Object.values(substitutions ?? {})].join(' '),
  }),
}));
vi.mock('expo-router', () => ({ Stack: { Screen: () => null }, useRouter: () => router }));
vi.mock('expo-image', () => ({ Image: () => null }));
vi.mock('react-native', () => ({
  KeyboardAvoidingView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Platform: {
    get OS() {
      return challenge.platform;
    },
  },
  Pressable: ({ children, onPress }: { children?: ReactNode; onPress?: () => void }) =>
    createElement('button', { onClick: onPress }, children),
  ScrollView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  StyleSheet: {
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(10).filter(Boolean)),
    create: (styles: unknown) => styles,
  },
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../../../src/components/AuthFieldset', () => ({
  AuthFieldset: ({
    fields,
    onSubmit,
  }: {
    fields: Array<{ key: string; onChangeText: (text: string) => void }>;
    onSubmit?: () => void;
  }) => {
    fields.forEach((field) => {
      form.setters[field.key] = field.onChangeText;
    });
    form.submit = onSubmit ?? null;
    return createElement('div');
  },
}));
vi.mock('../../../src/components/Button', () => ({
  Button: ({ title, onPress, loading }: { title: string; onPress?: () => void; loading?: boolean }) =>
    createElement('button', { onClick: onPress, disabled: loading }, title),
}));

import LoginScreen from '../login';

beforeEach(() => {
  challenge.platform = 'android';
  challenge.request.mockReset();
  auth.signInWithCredentials.mockReset();
  analytics.track.mockClear();
  reporting.reportError.mockClear();
  form.setters = {};
  form.submit = null;
});

async function submitLogin() {
  render(createElement(LoginScreen));
  await act(async () => {
    form.setters.email?.('climber@example.com');
    form.setters.password?.('supersecure1');
  });
  await act(async () => {
    form.submit?.();
  });
}

describe('LoginScreen verification', () => {
  it.each(['ios', 'android', 'web'])('sends once and lets a climber correct the address on %s', async (os) => {
    challenge.platform = os;
    challenge.request.mockResolvedValue({ status: 'sent' });
    auth.signInWithCredentials.mockResolvedValue({
      success: false,
      status: 403,
      error: 'email_not_verified',
      emailSent: true,
    });
    await submitLogin();
    expect(await screen.findByText('accountEmail.verifyToContinue climber@example.com')).toBeTruthy();
    expect(challenge.request).toHaveBeenCalledTimes(os === 'web' ? 1 : 0);
    if (os === 'web') {
      expect(challenge.request).toHaveBeenCalledWith(expect.any(String), {
        action: 'resend',
        email: 'climber@example.com',
        locale: 'es',
      });
    }
    expect(reporting.reportError).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'accountEmail.useDifferent' }));
    await act(async () => {
      form.setters.newEmail(' corrected@example.com ');
      form.setters.password('entered-again');
    });
    await act(async () => {
      form.submit?.();
    });
    expect(challenge.request).toHaveBeenLastCalledWith(expect.any(String), {
      action: 'change',
      email: 'climber@example.com',
      newEmail: 'corrected@example.com',
      password: 'entered-again',
      locale: 'es',
    });
    expect(screen.getByText('accountEmail.sent corrected@example.com')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'accountEmail.signIn' }));
    expect(screen.queryByText('accountEmail.checkInbox')).toBeNull();
  });

  it('retires correction and resend when the service stops issuing links', async () => {
    challenge.platform = 'ios';
    challenge.request.mockResolvedValue({ status: 'disabled' });
    auth.signInWithCredentials.mockResolvedValue({
      success: false,
      status: 403,
      error: 'email_not_verified',
      emailSent: true,
    });
    await submitLogin();
    fireEvent.click(await screen.findByRole('button', { name: 'accountEmail.useDifferent' }));
    await act(async () => {
      form.setters.newEmail('corrected@example.com');
      form.setters.password('entered-again');
    });
    await act(async () => {
      form.submit?.();
    });
    expect(await screen.findByText('accountEmail.changesUnavailable')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'accountEmail.resend' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'accountEmail.useDifferent' })).toBeNull();
    expect(screen.getByRole('button', { name: 'accountEmail.signIn' })).toBeTruthy();
  });

  it('shows a retry instead of claiming delivery when the native sender failed', async () => {
    auth.signInWithCredentials.mockResolvedValue({
      success: false,
      status: 403,
      error: 'email_not_verified',
      emailSent: false,
    });
    challenge.request.mockResolvedValue({ status: 'rate_limited' });
    await submitLogin();
    expect(screen.getByText('verifyRequest.toasts.failed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'accountEmail.resend' }));
    expect(await screen.findByText('accountEmail.rateLimited')).toBeTruthy();
    expect(screen.queryByText('accountEmail.afterConfirm')).toBeNull();
  });
});

describe('LoginScreen error copy', () => {
  it('shows translated copy, never the raw "HTTP 504", when the gateway times out', async () => {
    auth.signInWithCredentials.mockResolvedValue({ success: false, status: 504, error: 'HTTP 504' });

    await submitLogin();

    await waitFor(() => expect(screen.getByText('login.toasts.authFailed')).toBeTruthy());
    expect(screen.queryByText('HTTP 504')).toBeNull();
  });

  it('still reports the gateway failure to Sentry with the raw status', async () => {
    auth.signInWithCredentials.mockResolvedValue({ success: false, status: 504, error: 'HTTP 504' });

    await submitLogin();

    await waitFor(() => expect(reporting.reportError).toHaveBeenCalled());
    expect(reporting.reportError.mock.calls[0][1]).toMatchObject({
      extra: { status: 504, server_error: 'HTTP 504' },
    });
  });

  it('maps a rate limit to its own copy without reporting an error', async () => {
    auth.signInWithCredentials.mockResolvedValue({
      success: false,
      status: 429,
      error: 'Rate limit exceeded. Try again in 42 seconds.',
    });

    await submitLogin();

    await waitFor(() => expect(screen.getByText('login.toasts.tooManyAttempts')).toBeTruthy());
    // The backend's message is untranslated English, so it must not reach the form.
    expect(screen.queryByText(/Rate limit exceeded/)).toBeNull();
    expect(reporting.reportError).not.toHaveBeenCalled();
  });

  it.each([
    [42, 'login.toasts.retryInSeconds 42'],
    [61, 'login.toasts.retryAfter summary.minutes 2'],
    [3601, 'login.toasts.retryAfter summary.hoursAndMinutes 1 1'],
    [86_400, 'login.toasts.retryAfter summary.hours 24'],
  ])('shows the translated wait for a %i-second hold', async (retryAfterSeconds, expected) => {
    auth.signInWithCredentials.mockResolvedValue({
      success: false,
      status: 429,
      error: 'Rate limit exceeded',
      retryAfterSeconds,
    });

    await submitLogin();
    await waitFor(() => expect(screen.getByText(expected)).toBeTruthy());
    expect(reporting.reportError).not.toHaveBeenCalled();
  });

  it('keeps wrong-password as a plain user error, not telemetry', async () => {
    auth.signInWithCredentials.mockResolvedValue({ success: false, status: 401, error: 'Invalid credentials' });

    await submitLogin();

    await waitFor(() => expect(screen.getByText('login.toasts.invalidCredentials')).toBeTruthy());
    expect(reporting.reportError).not.toHaveBeenCalled();
  });

  it('keeps the offline message for a transport failure', async () => {
    auth.signInWithCredentials.mockResolvedValue({ success: false, status: null, error: 'network' });

    await submitLogin();

    await waitFor(() => expect(screen.getByText('nativeStart.networkError')).toBeTruthy());
  });
});
