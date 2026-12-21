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
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { grantAnalyticsForTest } from '../../../test/consent-fixture';
import { invalidateConsentAccount, updateConsentState } from '../../../src/lib/consent-state';

const analytics = vi.hoisted(() => ({ track: vi.fn(), setPersonProperties: vi.fn() }));
const auth = vi.hoisted(() => ({ register: vi.fn() }));
const router = vi.hoisted(() => ({ replace: vi.fn() }));
const oauth = vi.hoisted(() => ({
  signIn: vi.fn(async () => ({ success: true }) as unknown),
  setError: null as ((message: string | null) => void) | null,
}));
const platform = vi.hoisted(() => ({ os: 'android' as 'android' | 'ios' | 'web' }));
const fetchMock = vi.hoisted(() => vi.fn());

vi.stubGlobal('fetch', fetchMock);

// Captures the fields + submit callback AuthFieldset receives, so the test can
// drive the form like a real user (fill email/password, then submit) without
// mounting the platform-split native field/button trees.
const form = vi.hoisted(() => ({
  fieldKeys: [] as string[],
  setters: {} as Record<string, (text: string) => void>,
  submit: null as (() => void) | null,
}));

vi.mock('../../../src/lib/analytics', () => ({
  track: analytics.track,
  setPersonProperties: analytics.setPersonProperties,
}));
// The browser keeps screen-owned success; native success belongs to AuthProvider.
vi.mock('../../../src/lib/login-analytics', () => ({
  useTrackLoginSucceeded: () => (properties: Record<string, unknown>) => analytics.track('Login Succeeded', properties),
}));
vi.mock('../../../src/providers/auth-provider', () => ({ useAuth: () => ({ register: auth.register }) }));
vi.mock('../../../src/hooks/use-native-oauth-sign-in', () => ({
  useNativeOAuthSignIn: ({ setError }: { setError: (message: string | null) => void }) => {
    oauth.setError = setError;
    return { signIn: oauth.signIn, inProgress: false };
  },
}));
// true (not the earlier false) so the Google button renders — needed to drive
// the OAuth-path negative test below via a real press, not just a stubbed hook.
vi.mock('../../../src/lib/auth', () => ({ isGoogleSignInConfigured: () => true }));
vi.mock('../../../src/lib/error-reporting', () => ({ reportError: vi.fn() }));
vi.mock('../../../src/lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../../src/providers/theme-provider', () => ({
  useOptionalTheme: () => null,
  useTheme: () => ({ colorScheme: 'light', systemColors: {}, radii: { button: 10 } }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'fr' } }) }));
vi.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  useRouter: () => router,
}));
vi.mock('expo-apple-authentication', () => ({
  AppleAuthenticationButton: () => null,
  AppleAuthenticationButtonType: { CONTINUE: 'continue' },
  AppleAuthenticationButtonStyle: { WHITE: 'white', BLACK: 'black' },
}));
vi.mock('react-native-svg', () => ({
  default: ({ children }: { children?: ReactNode }) => createElement('svg', null, children),
  Path: () => null,
}));
vi.mock('react-native', () => ({
  KeyboardAvoidingView: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  Platform: {
    get OS() {
      return platform.os;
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
    form.fieldKeys = fields.map((field) => field.key);
    fields.forEach((field) => {
      form.setters[field.key] = field.onChangeText;
    });
    form.submit = onSubmit ?? null;
    return createElement('div', { 'data-testid': 'email-form' });
  },
}));
vi.mock('../../../src/components/Button', () => ({
  Button: ({ title, onPress, loading }: { title: string; onPress?: () => void; loading?: boolean }) =>
    createElement('button', { onClick: onPress, disabled: loading }, title),
}));
vi.mock('../../../src/components/Text', () => ({
  Text: ({ children }: { children?: ReactNode }) => createElement('span', null, children),
}));

import RegisterScreen from '../register';

beforeEach(() => {
  grantAnalyticsForTest();
  analytics.track.mockClear();
  analytics.setPersonProperties.mockClear();
  auth.register.mockReset();
  router.replace.mockClear();
  oauth.signIn.mockClear();
  oauth.setError = null;
  fetchMock.mockReset();
  platform.os = 'android';
  form.fieldKeys = [];
  form.setters = {};
  form.submit = null;
});

function isBefore(first: Element, second: Element): boolean {
  return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

async function fillAndSubmit() {
  render(createElement(RegisterScreen));
  await act(async () => {
    form.setters.email?.('new@example.com');
    form.setters.password?.('supersecure1');
  });
  await act(async () => {
    form.submit?.();
  });
}

describe('RegisterScreen analytics', () => {
  it('does not infer native creation when missing proof later resolves an account', async () => {
    auth.register.mockImplementation(async () => {
      invalidateConsentAccount();
      return { success: true };
    });
    await fillAndSubmit();
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
    expect(analytics.track.mock.calls.filter(([event]) => event === SHARED_EVENTS.SignupCompleted)).toHaveLength(0);
    await act(async () => {
      updateConsentState({ authSettled: true, accountResolved: true, accountId: 'new-user', sdkReady: true });
    });
    const conversions = analytics.track.mock.calls.filter(([event]) => event === SHARED_EVENTS.SignupCompleted);
    expect(conversions).toHaveLength(0);
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
  });

  it.each(['android', 'ios'] as const)('keeps %s signup creation unknown without a server receipt', async (os) => {
    platform.os = os;
    auth.register.mockResolvedValue({ success: true });

    await fillAndSubmit();

    expect(auth.register).toHaveBeenCalledOnce();
    expect(auth.register).toHaveBeenCalledWith('new@example.com', 'supersecure1', undefined);
    expect(analytics.track.mock.calls.filter(([event]) => event === SHARED_EVENTS.LoginSucceeded)).toHaveLength(0);
    expect(analytics.track.mock.calls.filter(([event]) => event === SHARED_EVENTS.SignupCompleted)).toHaveLength(0);
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
  });

  it.each([
    null,
    {},
    {
      userId: '602c83bf-e090-4c90-9f7e-000000000080',
      accountCreated: true,
      provider: 'email',
      createdAt: 'invalid-timestamp',
    },
  ])('does not infer native creation from invalid metadata %j', async (accountCreation) => {
    auth.register.mockResolvedValue({ success: true, accountCreation });

    await fillAndSubmit();

    expect(analytics.track.mock.calls.filter(([event]) => event === SHARED_EVENTS.SignupCompleted)).toHaveLength(0);
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
  });

  it('preserves the browser email-registration conversion without native receipt metadata', async () => {
    platform.os = 'web';
    auth.register.mockResolvedValue({ success: true });

    await fillAndSubmit();

    expect(analytics.track).toHaveBeenCalledWith(
      SHARED_EVENTS.SignupCompleted,
      { auth_method: 'credentials', provider: 'email', flow: 'web' },
      { timestamp: expect.any(Date) },
    );
    expect(analytics.setPersonProperties).toHaveBeenCalledWith(undefined, {
      signup_at: expect.any(String),
      signup_auth_method: 'credentials',
    });
    expect(analytics.track).toHaveBeenCalledWith(SHARED_EVENTS.LoginSucceeded, {
      auth_method: 'credentials',
      provider: 'email',
      flow: 'web',
      is_registration: true,
      screen: 'register',
    });
  });

  it('does not fire SignupCompleted when registration fails', async () => {
    auth.register.mockResolvedValue({ success: false, status: 400, error: 'Email already registered' });

    await fillAndSubmit();

    await waitFor(() => expect(analytics.track).toHaveBeenCalledWith(SHARED_EVENTS.LoginFailed, expect.any(Object)));
    expect(analytics.track).not.toHaveBeenCalledWith(SHARED_EVENTS.SignupCompleted, expect.any(Object));
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
  });

  it('treats verification-required web registration as a completed but anonymous web signup', async () => {
    platform.os = 'web';
    auth.register.mockResolvedValue({
      success: true,
      authenticated: false,
      requiresVerification: true,
      canCorrectEmail: true,
      emailSent: true,
    });

    await fillAndSubmit();

    await waitFor(() =>
      expect(analytics.track).toHaveBeenCalledWith(
        SHARED_EVENTS.SignupCompleted,
        {
          auth_method: 'credentials',
          provider: 'email',
          flow: 'web',
          requires_verification: true,
        },
        { timestamp: expect.any(Date) },
      ),
    );
    expect(analytics.track).not.toHaveBeenCalledWith(SHARED_EVENTS.LoginSucceeded, expect.any(Object));
    expect(analytics.track).not.toHaveBeenCalledWith(SHARED_EVENTS.LoginFailed, expect.any(Object));
    expect(analytics.setPersonProperties).toHaveBeenCalledWith(undefined, {
      signup_at: expect.any(String),
      signup_auth_method: 'credentials',
    });
    expect(screen.getByText('accountEmail.afterConfirm')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'accountEmail.useDifferent' })).toBeTruthy();
  });

  it('offers a cross-origin resend (via the account email endpoint) before claiming a failed verification email was delivered', async () => {
    platform.os = 'web';
    auth.register.mockResolvedValue({
      success: true,
      authenticated: false,
      requiresVerification: true,
      emailSent: false,
    });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ status: 'sent' }), { status: 200 }));

    await fillAndSubmit();

    await waitFor(() => expect(screen.getByText('login.signUp.verificationEmailNotSent')).toBeTruthy());
    expect(screen.queryByText('accountEmail.afterConfirm')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'accountEmail.resend' }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    // Login has no bearer or browser session. Target the backend directly
    // even in an export served from an independent origin.
    expect(url).toBe('https://ws.boardsesh.com/auth/account-email');
    expect(options.credentials).toBe('omit');
    expect(options.method).toBe('POST');
    if (typeof options.body !== 'string') {
      throw new Error('Expected a JSON request body');
    }
    expect(JSON.parse(options.body)).toEqual({ action: 'resend', email: 'new@example.com', locale: 'fr' });
    await waitFor(() => expect(screen.getByText('accountEmail.afterConfirm')).toBeTruthy());
    expect(screen.queryByText('login.signUp.verificationEmailNotSent')).toBeNull();
  });

  it('can still resend through www on a web rollback and hides address correction', async () => {
    platform.os = 'web';
    auth.register.mockResolvedValue({
      success: true,
      authenticated: false,
      requiresVerification: true,
      emailSent: false,
    });
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'disabled' })).mockResolvedValueOnce(Response.json({}));
    await fillAndSubmit();
    await screen.findByRole('button', { name: 'accountEmail.resend' });
    expect(screen.queryByRole('button', { name: 'accountEmail.useDifferent' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'accountEmail.resend' }));
    expect(await screen.findByText('accountEmail.afterConfirm')).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'https://www.boardsesh.com/api/auth/resend-verification',
      expect.objectContaining({ credentials: 'include', body: JSON.stringify({ email: 'new@example.com' }) }),
    );
    expect(screen.queryByRole('button', { name: 'accountEmail.useDifferent' })).toBeNull();
  });

  it('keeps the resend action available when verification delivery fails again', async () => {
    platform.os = 'web';
    auth.register.mockResolvedValue({
      success: true,
      authenticated: false,
      requiresVerification: true,
      emailSent: false,
    });
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'unavailable' }), { status: 503 }));

    await fillAndSubmit();
    fireEvent.click(await screen.findByRole('button', { name: 'accountEmail.resend' }));

    await waitFor(() => expect(screen.getByText('verifyRequest.toasts.failed')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'accountEmail.useDifferent' })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'accountEmail.resend' })).toBeTruthy();
    expect(screen.queryByText('accountEmail.afterConfirm')).toBeNull();
  });

  it('keeps native anonymous registration creation unknown without proof', async () => {
    platform.os = 'android';
    auth.register.mockResolvedValue({
      success: true,
      authenticated: false,
      requiresVerification: false,
      autoLoginUnavailable: true,
    });

    await fillAndSubmit();

    expect(analytics.track.mock.calls.filter(([event]) => event === SHARED_EVENTS.SignupCompleted)).toHaveLength(0);
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
    expect(analytics.track).not.toHaveBeenCalledWith(SHARED_EVENTS.LoginSucceeded, expect.any(Object));
    expect(analytics.track).not.toHaveBeenCalledWith(SHARED_EVENTS.LoginFailed, expect.any(Object));
    expect(screen.getByText('login.toasts.loginAfterCreate')).toBeTruthy();
  });

  it('does not fire SignupCompleted through the OAuth sign-in path', async () => {
    // Verified native creations are published by AuthProvider. Tapping an OAuth
    // option must not add another screen-owned signup conversion.
    render(createElement(RegisterScreen));

    await act(async () => {
      fireEvent.click(screen.getByText('login.providers.google'));
    });

    expect(oauth.signIn).toHaveBeenCalledWith('google');
    expect(analytics.track).toHaveBeenCalledWith(SHARED_EVENTS.AuthOptionTapped, {
      option: 'google',
      screen: 'register',
    });
    expect(analytics.track).not.toHaveBeenCalledWith(SHARED_EVENTS.SignupCompleted, expect.any(Object));
    expect(analytics.setPersonProperties).not.toHaveBeenCalled();
  });
});

describe('RegisterScreen fields', () => {
  it('asks for email, one password and an optional name, with no Confirm Password', () => {
    render(createElement(RegisterScreen));

    expect(form.fieldKeys).toEqual(['email', 'password', 'name']);
  });

  it('creates the account from email and a single password', async () => {
    auth.register.mockResolvedValue({ success: true });

    await fillAndSubmit();

    await waitFor(() => expect(auth.register).toHaveBeenCalledWith('new@example.com', 'supersecure1', undefined));
  });
});

describe('RegisterScreen errors', () => {
  it('shows an Apple or Google failure under those buttons, above the email form', async () => {
    render(createElement(RegisterScreen));

    await act(async () => {
      oauth.setError?.('nativeStart.oauthError');
    });

    const oauthError = screen.getByText('nativeStart.oauthError');
    expect(isBefore(screen.getByText('login.providers.google'), oauthError)).toBe(true);
    expect(isBefore(oauthError, screen.getByTestId('email-form'))).toBe(true);
  });

  it('clears a form error when Google is tapped, and a Google error when the form is sent', async () => {
    auth.register.mockResolvedValue({ success: false, status: 400, error: 'Email already registered' });

    await fillAndSubmit();
    await waitFor(() => expect(screen.getByText('Email already registered')).toBeTruthy());

    await act(async () => {
      fireEvent.click(screen.getByText('login.providers.google'));
    });
    expect(screen.queryByText('Email already registered')).toBeNull();

    await act(async () => {
      oauth.setError?.('nativeStart.oauthError');
    });
    expect(screen.getByText('nativeStart.oauthError')).toBeTruthy();

    await act(async () => {
      form.submit?.();
    });
    expect(screen.queryByText('nativeStart.oauthError')).toBeNull();
  });
});
