import { runAuthDiagnostic, classifySignInResult } from './auth-diagnostics';
import type { DiagnosticOperation } from './mobile-diagnostics';
import { AppState, Linking, Platform } from 'react-native';
import * as AppleAuthentication from 'expo-apple-authentication';
import * as WebBrowser from 'expo-web-browser';
import { getRandomBytes, digestStringAsync, CryptoDigestAlgorithm, CryptoEncoding } from 'expo-crypto';
import { GoogleSignin, statusCodes } from '@react-native-google-signin/google-signin';
import { createTimeoutSignal } from './abort-timeout';
import {
  captureAuthCredentialGeneration,
  clearTokensForGeneration,
  getRefreshToken,
  isAuthCredentialGenerationCurrent,
  storeTokens,
} from './auth-store';
import { raceBrowserSignIn } from './auth-session-race';
import { isAppleSignInCancellation, nativeSignInErrorCode } from './native-auth-analytics';
import { parseDeepLinkQueryParams } from './deep-link-query';
import { BACKEND_URL, WEB_BASE_URL } from './env';
import { clientIdentityHeaders } from './client-identity';
import { parseVerifiedAuthResult, type VerifiedAuthResult } from './verified-auth-result';

export type AuthProvider = 'google' | 'apple';

/**
 * Whether the build shipped the Google config the native flow needs, so the
 * login screen can hide the button instead of advertising a sign-in that would
 * fail on tap. Mirrors the app.config.ts plugin gating: the webClientId is
 * always required (it's the idToken audience), and on iOS the reversed-client
 * URL scheme that the google-signin config plugin registers must be present too
 * (an Apple-only build omits it). Android needs no URL scheme.
 */
export function isGoogleSignInConfigured(): boolean {
  if (!process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID) return false;
  // iOS additionally needs the iOS client ID: GoogleSignin.configure reads it
  // for the native flow, and app.config.ts derives the required URL scheme from
  // it. The scheme-only override isn't enough — configure would have no client
  // ID and signIn() would throw. (EXPO_PUBLIC_* are inlined at JS-bundle build
  // time, so an OTA update must be built with the same Google config as the
  // binary it lands on.)
  if (Platform.OS === 'ios') return Boolean(process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID);
  return true;
}

type ForwardedName = { firstName?: string; lastName?: string };

// `networkCause` splits the two ways a request ends with error 'network':
// our 15 s abort ('timeout', the server was slow) and a fetch that never
// connected ('unreachable'). Only set when error is 'network'.
export type NetworkCause = 'timeout' | 'unreachable';

type NativeAuthFailure = { success: false; status: number | null; error: string; networkCause?: NetworkCause };

// A native OAuth attempt resolves to one of: success, an explicit user
// cancellation (no error shown), or a real failure carrying the server's
// status/error (mapped to a translated message by the caller).
export type OAuthSignInResult =
  | ({ success: true } & Partial<VerifiedAuthResult>)
  | { success: false; cancelled: true }
  | { success: false; redirecting: true }
  | NativeAuthFailure;

/**
 * POST a verified provider identity token to the backend, which verifies it
 * against the provider's JWKS and returns our mobile JWT pair. Mirrors
 * signInWithCredentials' failure shape so the analytics classifier is reused.
 */
async function oauthNativeSignInInternal(
  operation: DiagnosticOperation,
  provider: AuthProvider,
  identityToken: string,
  extra?: { nonce?: string; name?: ForwardedName },
): Promise<OAuthSignInResult> {
  let response: Response;
  const timeoutSignal = createTimeoutSignal(15_000);
  operation.step('request');
  try {
    response = await fetch(`${BACKEND_URL}/auth/native/oauth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...clientIdentityHeaders() },
      body: JSON.stringify({ provider, identityToken, nonce: extra?.nonce, name: extra?.name }),
      signal: timeoutSignal,
    });
  } catch {
    // Network failure / timeout. The caller maps this to a translated message.
    return {
      success: false,
      status: null,
      error: 'network',
      networkCause: timeoutSignal.aborted ? 'timeout' : 'unreachable',
    };
  }

  operation.step('response', { status: response.status });
  if (!response.ok) {
    let serverError = `HTTP ${response.status}`;
    try {
      const parsed = (await response.json()) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.length > 0) {
        serverError = parsed.error;
      }
    } catch {
      // Body wasn't JSON; fall back to the HTTP status string above.
    }
    return { success: false, status: response.status, error: serverError };
  }

  const data = (await response.json()) as { jwt: string; refreshToken: string; expiresAt: string };
  operation.step('credential_persist');
  await storeTokens(data.jwt, data.refreshToken, data.expiresAt);
  return { success: true, ...parseVerifiedAuthResult(data) };
}

// CSPRNG nonce, as lowercase hex. We hand Apple SHA-256(nonce) and send the raw
// value to the backend, which re-hashes to bind the token to this attempt — so
// the raw nonce never lives in the identity token (Apple echoes the request
// nonce verbatim).
function generateNonce(): string {
  const bytes = getRandomBytes(16);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function signInWithAppleInternal(operation: DiagnosticOperation): Promise<OAuthSignInResult> {
  operation.step('provider_prepare', { kind: 'apple' });
  const rawNonce = generateNonce();
  // Hand Apple the hash; the token's `nonce` claim will be this value (Apple
  // echoes it unmodified). The backend re-hashes the raw nonce we send below.
  const hashedNonce = await digestStringAsync(CryptoDigestAlgorithm.SHA256, rawNonce, {
    encoding: CryptoEncoding.HEX,
  });
  let credential: AppleAuthentication.AppleAuthenticationCredential;
  try {
    operation.step('provider_present');
    credential = await AppleAuthentication.signInAsync({
      requestedScopes: [
        AppleAuthentication.AppleAuthenticationScope.FULL_NAME,
        AppleAuthentication.AppleAuthenticationScope.EMAIL,
      ],
      nonce: hashedNonce,
    });
  } catch (error) {
    // Matches the `.code` AND Apple's cancel message, because some builds reject
    // with the message only. Without the message arm the cancel escapes to the
    // caller's outer catch, where iOS unconditionally runs the browser OAuth
    // fallback — backing out of the Apple sheet then opened a web sign-in (#3088).
    if (isAppleSignInCancellation(error)) return { success: false, cancelled: true };
    throw error;
  }

  if (!credential.identityToken) {
    return { success: false, status: null, error: 'no_identity_token' };
  }

  // Apple delivers the name only on the first authorization; forward it when
  // present so a brand-new account gets a display name.
  const identityToken = credential.identityToken;
  const fullName = credential.fullName;
  const name: ForwardedName | undefined =
    fullName && (fullName.givenName || fullName.familyName)
      ? { firstName: fullName.givenName ?? undefined, lastName: fullName.familyName ?? undefined }
      : undefined;

  return runAuthDiagnostic(
    'login.exchange',
    (exchange) => oauthNativeSignInInternal(exchange, 'apple', identityToken, { nonce: rawNonce, name }),
    classifySignInResult,
    { kind: 'apple' },
    false,
    operation.id,
  );
}

let googleConfigured = false;
function configureGoogleSignin(): void {
  if (googleConfigured) return;
  // webClientId is required to receive an idToken; iosClientId scopes the
  // native flow on iOS. Both are inlined at build time (EXPO_PUBLIC_*).
  //
  // No androidClientId on purpose: @react-native-google-signin resolves the
  // Android OAuth client by package name + signing-certificate SHA-1 (registered
  // in the webClientId's Google Cloud project), not by an id string — passing one
  // is ignored. EXPO_PUBLIC_GOOGLE_ANDROID_CLIENT_ID exists only for backend-
  // audience parity. If Android sign-in fails before any network call, the
  // running build's SHA-1 likely isn't registered (see docs/operations/android-sideload-build.md).
  GoogleSignin.configure({
    webClientId: process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID,
    iosClientId: process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID,
  });
  googleConfigured = true;
}

function isGoogleCancellation(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: unknown }).code === statusCodes.SIGN_IN_CANCELLED
  );
}

async function signInWithGoogleInternal(operation: DiagnosticOperation): Promise<OAuthSignInResult> {
  operation.step('provider_prepare', { kind: 'google' });
  configureGoogleSignin();
  try {
    // No-op on iOS; on Android ensures Play Services is present/updatable.
    await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    operation.step('provider_present');
    const response = await GoogleSignin.signIn();
    if (response.type === 'cancelled') {
      return { success: false, cancelled: true };
    }
    const idToken = response.data.idToken;
    if (!idToken) {
      return { success: false, status: null, error: 'no_id_token' };
    }
    return runAuthDiagnostic(
      'login.exchange',
      (exchange) => oauthNativeSignInInternal(exchange, 'google', idToken),
      classifySignInResult,
      { kind: 'google' },
      false,
      operation.id,
    );
  } catch (error) {
    if (isGoogleCancellation(error)) return { success: false, cancelled: true };
    // An error that isn't one of the library's known status codes is, on Android,
    // almost always a config problem: the running build's signing-cert SHA-1 isn't
    // registered as an Android OAuth client for the package (the classic Play
    // Services flow called this DEVELOPER_ERROR; the newer Credential Manager flow
    // surfaces an unmapped error). It's a Google Cloud fix, not a code one — spell
    // it out for local dev. Release builds carry the code into PostHog via
    // login.tsx's failure_detail/tag.
    if (__DEV__) {
      const errorCode = nativeSignInErrorCode(error);
      const isKnownStatus = errorCode !== undefined && Object.values(statusCodes).includes(errorCode);
      if (!isKnownStatus)
        console.warn(
          `[auth] Google sign-in failed with an unmapped error (code: ${errorCode ?? 'none'}). On Android ` +
            "this is typically a config issue — the build's signing-certificate SHA-1 isn't registered as an " +
            "Android OAuth client for com.boardsesh.app in the webClientId's Google Cloud project. Get the " +
            'SHA-1 via `apksigner verify --print-certs <apk>` (see docs/operations/android-sideload-build.md).',
        );
    }
    throw error;
  }
}

// The browser-OAuth fallback's deep-link return URL. Matches the web app's
// NATIVE_OAUTH_CALLBACK_SCHEME (packages/web/app/lib/auth/native-oauth-config.ts):
// /api/auth/native/callback redirects here with `?transferToken=…` on success.
const NATIVE_OAUTH_REDIRECT = 'com.boardsesh.app://auth/callback';

/**
 * Exchange a single-use transfer token (minted by the web app's
 * /api/auth/native/callback after a browser Google sign-in) for our mobile JWT
 * pair, and store it. Mirrors oauthNativeSignIn's failure shape so the analytics
 * classifier is reused.
 */
async function exchangeTransferToken(
  operation: DiagnosticOperation,
  transferToken: string,
): Promise<OAuthSignInResult> {
  let response: Response;
  const timeoutSignal = createTimeoutSignal(15_000);
  operation.step('request');
  try {
    response = await fetch(`${BACKEND_URL}/auth/native/exchange`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...clientIdentityHeaders() },
      body: JSON.stringify({ transferToken }),
      signal: timeoutSignal,
    });
  } catch {
    // Network failure / timeout. The caller maps this to a translated message.
    return {
      success: false,
      status: null,
      error: 'network',
      networkCause: timeoutSignal.aborted ? 'timeout' : 'unreachable',
    };
  }

  operation.step('response', { status: response.status });
  if (!response.ok) {
    let serverError = `HTTP ${response.status}`;
    try {
      const parsed = (await response.json()) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.length > 0) {
        serverError = parsed.error;
      }
    } catch {
      // Body wasn't JSON; fall back to the HTTP status string above.
    }
    return { success: false, status: response.status, error: serverError };
  }

  let data: { jwt: string; refreshToken: string; expiresAt: string };
  try {
    data = (await response.json()) as { jwt: string; refreshToken: string; expiresAt: string };
  } catch {
    // A 200 with an unreadable body — keep this function's "never throws" contract.
    return { success: false, status: response.status, error: 'invalid_response' };
  }
  operation.step('credential_persist');
  await storeTokens(data.jwt, data.refreshToken, data.expiresAt);
  return { success: true, ...parseVerifiedAuthResult(data) };
}

/**
 * Browser-based OAuth sign-in — the fallback for when the native provider SDK
 * can't complete on the device. Opens the web app's /auth/native-start page in an
 * in-app browser, which runs the proven NextAuth flow for `provider`, mints a
 * single-use transfer token on success, and deep-links back to
 * NATIVE_OAUTH_REDIRECT; we then exchange that token for our JWT pair. Reuses the
 * same handoff the web app already serves (the Strava/Aurora pattern), with no
 * native OAuth SDK involvement, so it's immune to the native SDK's per-OS-version
 * breakage. The web /auth/native-start page already allows both 'google' and
 * 'apple' (its ALLOWED_PROVIDERS), and the callback + exchange are
 * provider-agnostic, so the only per-provider difference is this query param.
 *
 * Uses raceBrowserSignIn (openBrowserAsync + an OS deep-link race), NOT
 * WebBrowser.openAuthSessionAsync: the latter's ASWebAuthenticationSession fails
 * to present on iOS 26 (PostHog shows sub-second web_fallback "cancels" en masse
 * with only a handful of successes), and expo collapses that failure into an
 * indistinguishable {type: 'cancel'}. openBrowserAsync opens an
 * SFSafariViewController that presents reliably, and the server's callback page
 * (packages/web/app/api/auth/native/callback/route.ts) deep-links back via a
 * JS/meta-refresh redirect built for exactly this hand-off — the same one the
 * legacy Capacitor app shipped with. Android keeps listening after its Custom
 * Tab reports `opened`, then uses an observed background/foreground round trip
 * plus a bounded callback grace to distinguish a returned callback from cancel.
 *
 * Never throws: every outcome maps to an OAuthSignInResult (success / cancelled /
 * failure) so the caller treats it exactly like the native path.
 */
async function signInWithProviderWeb(
  operation: DiagnosticOperation,
  provider: AuthProvider,
): Promise<OAuthSignInResult> {
  const attemptId = generateNonce();
  const nativeCallbackUrl = `${WEB_BASE_URL}/api/auth/native/callback?next=${encodeURIComponent('/')}&provider=${provider}&attemptId=${attemptId}`;
  const startUrl = `${WEB_BASE_URL}/auth/native-start?provider=${provider}&callbackUrl=${encodeURIComponent(nativeCallbackUrl)}`;

  // Register the Linking url-listener BEFORE opening the browser (raceBrowserSignIn
  // does this) so no deep link can arrive un-listened. dismissBrowser is async-
  // wrapped so a synchronous throw from it can't reject the race's success branch.
  operation.step('browser_present');
  const race = await raceBrowserSignIn(
    {
      platform: Platform.OS === 'android' ? 'android' : 'ios',
      addUrlListener: (listener) => Linking.addEventListener('url', listener),
      addAppStateListener: (listener) => AppState.addEventListener('change', listener),
      getCurrentAppState: () => {
        const currentState = AppState.currentState;
        return currentState === 'active' ||
          currentState === 'background' ||
          currentState === 'inactive' ||
          currentState === 'unknown' ||
          currentState === 'extension'
          ? currentState
          : null;
      },
      openBrowser: (url) => WebBrowser.openBrowserAsync(url),
      dismissBrowser: async () => WebBrowser.dismissBrowser(),
      setTimer: (callback, delayMs) => setTimeout(callback, delayMs),
      clearTimer: (timer) => clearTimeout(timer),
    },
    startUrl,
    NATIVE_OAUTH_REDIRECT,
  );

  // The in-app browser failed to present. This is the iOS 26 dead-end we're
  // fixing — a real "couldn't open the browser", not a user cancel and not a
  // network-class server failure. Its own analytics reason so it's visible.
  if (race.type === 'error') return { success: false, status: null, error: 'browser_unavailable' };

  // The Android Custom Tab opened but neither a callback nor a terminal close
  // signal arrived within the bounded race. Keep this distinct from both a
  // browser presentation error and an intentional user cancellation.
  if (race.type === 'timeout') return { success: false, status: null, error: 'browser_timeout' };

  // The user closed the browser before the callback deep link arrived.
  if (race.type === 'cancel') return { success: false, cancelled: true };

  const params = parseDeepLinkQueryParams(race.url);
  const error = params.get('error');
  if (error) return { success: false, status: null, error };
  const transferToken = params.get('transferToken');
  if (!transferToken) return { success: false, status: null, error: 'no_transfer_token' };

  operation.step('exchange');
  return exchangeTransferToken(operation, transferToken);
}

// Browser Google fallback — for when native GoogleSignin can't present its OAuth
// browser (iOS 26.5.1 fails with GIDSignIn "Unable to open Safari" before any
// network call). Native OAuth returns directly to the app through a transfer
// token, so /auth/native-start has no separate login/register destination.
// Registration attribution remains with useNativeOAuthSignIn; the argument is
// intentionally unused here to keep the native and web platform APIs aligned.
export function signInWithGoogleWeb(_isRegistration = false): Promise<OAuthSignInResult> {
  return runAuthDiagnostic(
    'login.browser',
    (operation) => signInWithProviderWeb(operation, 'google'),
    classifySignInResult,
    { kind: 'google' },
    true,
  );
}

// Browser Apple fallback — for when native Sign in with Apple throws a non-cancel
// error (ASAuthorizationError.unknown / code 1000: device not signed into iCloud,
// 2FA disabled, transient Apple ID issues), which otherwise dead-ends the user.
// As above, registration attribution is recorded by the hook rather than routed
// through the native browser handoff.
export function signInWithAppleWeb(_isRegistration = false): Promise<OAuthSignInResult> {
  return runAuthDiagnostic(
    'login.browser',
    (operation) => signInWithProviderWeb(operation, 'apple'),
    classifySignInResult,
    { kind: 'apple' },
    true,
  );
}

export type CredentialsSignInResult = ({ success: true } & Partial<VerifiedAuthResult>) | NativeAuthFailure;
export type RegistrationResult =
  | ({ success: true; authenticated?: true } & Partial<VerifiedAuthResult>)
  | { success: true; authenticated: false; requiresVerification: true }
  | { success: true; authenticated: false; requiresVerification: false; autoLoginUnavailable: true }
  | NativeAuthFailure;

async function signInWithCredentialsInternal(
  operation: DiagnosticOperation,
  email: string,
  password: string,
): Promise<CredentialsSignInResult> {
  let response: Response;
  operation.step('request');
  try {
    response = await fetch(`${BACKEND_URL}/auth/native/credentials`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...clientIdentityHeaders() },
      body: JSON.stringify({ email, password }),
      signal: createTimeoutSignal(15_000),
    });
  } catch {
    // Network failure / timeout. The caller maps this to a translated message.
    return { success: false, status: null, error: 'network' };
  }

  operation.step('response', { status: response.status });
  if (!response.ok) {
    let serverError = `HTTP ${response.status}`;
    try {
      const parsed = (await response.json()) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.length > 0) {
        serverError = parsed.error;
      }
    } catch {
      // Body wasn't JSON; fall back to the HTTP status string above.
    }
    return { success: false, status: response.status, error: serverError };
  }

  const data = (await response.json()) as { jwt: string; refreshToken: string; expiresAt: string };
  operation.step('credential_persist');
  await storeTokens(data.jwt, data.refreshToken, data.expiresAt);
  return { success: true, ...parseVerifiedAuthResult(data) };
}

/**
 * Create a Boardsesh account and sign the new user straight in. Mirrors
 * signInWithCredentials: the backend's /auth/native/register returns the same
 * JWT pair, so a 2xx response means the account exists AND the device is
 * authenticated. A 409 (preserved in `status`) is how the UI tells "this email
 * already has an account" apart from a real failure. `name` is optional.
 */
async function registerWithCredentialsInternal(
  operation: DiagnosticOperation,
  email: string,
  password: string,
  name?: string,
): Promise<RegistrationResult> {
  let response: Response;
  operation.step('request');
  try {
    response = await fetch(`${BACKEND_URL}/auth/native/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...clientIdentityHeaders() },
      body: JSON.stringify({ email, password, ...(name ? { name } : {}) }),
      signal: createTimeoutSignal(15_000),
    });
  } catch {
    // Network failure / timeout. The caller maps this to a translated message.
    return { success: false, status: null, error: 'network' };
  }

  operation.step('response', { status: response.status });
  if (!response.ok) {
    let serverError = `HTTP ${response.status}`;
    try {
      const parsed = (await response.json()) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.length > 0) {
        serverError = parsed.error;
      }
    } catch {
      // Body wasn't JSON; fall back to the HTTP status string above.
    }
    return { success: false, status: response.status, error: serverError };
  }

  const data = (await response.json()) as { jwt: string; refreshToken: string; expiresAt: string };
  operation.step('credential_persist');
  await storeTokens(data.jwt, data.refreshToken, data.expiresAt);
  return { success: true, ...parseVerifiedAuthResult(data) };
}

export type PasswordResetResult = { success: true } | NativeAuthFailure;

/**
 * Request a password reset email. Calls the web API's forgot-password endpoint.
 * Always returns success=true on 2xx even though the backend is intentionally
 * non-committal about whether the email exists (user enumeration prevention).
 */
async function requestPasswordResetInternal(
  operation: DiagnosticOperation,
  email: string,
): Promise<PasswordResetResult> {
  let response: Response;
  operation.step('request');
  try {
    response = await fetch(`${WEB_BASE_URL}/api/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email }),
      signal: createTimeoutSignal(15_000),
    });
  } catch {
    return { success: false, status: null, error: 'network' };
  }

  operation.step('response', { status: response.status });
  if (!response.ok) {
    let serverError = `HTTP ${response.status}`;
    try {
      const parsed = (await response.json()) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.length > 0) {
        serverError = parsed.error;
      }
    } catch {
      // Body wasn't JSON; fall back to the HTTP status string.
    }
    return { success: false, status: response.status, error: serverError };
  }

  return { success: true };
}

/**
 * Submit a new password using a reset token from the email link.
 * Calls the web API's reset-password endpoint.
 */
async function resetPasswordInternal(
  operation: DiagnosticOperation,
  email: string,
  token: string,
  newPassword: string,
  confirmPassword: string,
): Promise<PasswordResetResult> {
  let response: Response;
  operation.step('request');
  try {
    response = await fetch(`${WEB_BASE_URL}/api/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, token, password: newPassword, confirmPassword }),
      signal: createTimeoutSignal(15_000),
    });
  } catch {
    return { success: false, status: null, error: 'network' };
  }

  operation.step('response', { status: response.status });
  if (!response.ok) {
    let serverError = `HTTP ${response.status}`;
    try {
      const parsed = (await response.json()) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.length > 0) {
        serverError = parsed.error;
      }
    } catch {
      // Body wasn't JSON; fall back to the HTTP status string.
    }
    return { success: false, status: response.status, error: serverError };
  }

  return { success: true };
}

async function signOutForGenerationInternal(
  operation: DiagnosticOperation,
  signOutGeneration: number,
): Promise<boolean> {
  operation.step('credential_read');
  let refreshToken: string | null = null;
  try {
    refreshToken = await getRefreshToken();
  } catch {
    // Revocation is best-effort. A keychain read failure must not prevent the
    // deletion/tombstone path below from removing locally usable credentials.
  }
  if (!isAuthCredentialGenerationCurrent(signOutGeneration)) return false;
  const clearedGeneration = signOutGeneration + 1;
  operation.step('credential_clear');
  const clearPromise = clearTokensForGeneration(signOutGeneration);
  if (refreshToken) {
    // Best-effort server-side revocation — don't block on failure
    fetch(`${BACKEND_URL}/auth/native/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...clientIdentityHeaders() },
      body: JSON.stringify({ refreshToken }),
    }).catch(() => {});
  }
  try {
    const cleared = await clearPromise;
    return cleared && isAuthCredentialGenerationCurrent(clearedGeneration);
  } catch (error) {
    if (!isAuthCredentialGenerationCurrent(clearedGeneration)) return false;
    throw error;
  }
}

export async function signOut(): Promise<void> {
  await signOutForGeneration(captureAuthCredentialGeneration());
}

export function oauthNativeSignIn(
  provider: AuthProvider,
  identityToken: string,
  extra?: { nonce?: string; name?: ForwardedName },
): Promise<OAuthSignInResult> {
  return runAuthDiagnostic(
    'login.exchange',
    (operation) => oauthNativeSignInInternal(operation, provider, identityToken, extra),
    classifySignInResult,
    { kind: provider },
  );
}
export function signInWithApple(): Promise<OAuthSignInResult> {
  return runAuthDiagnostic('login.native', signInWithAppleInternal, classifySignInResult, { kind: 'apple' }, true);
}
export function signInWithGoogle(): Promise<OAuthSignInResult> {
  return runAuthDiagnostic('login.native', signInWithGoogleInternal, classifySignInResult, { kind: 'google' }, true);
}
export function signInWithCredentials(email: string, password: string): Promise<CredentialsSignInResult> {
  return runAuthDiagnostic(
    'login.credentials',
    (operation) => signInWithCredentialsInternal(operation, email, password),
    classifySignInResult,
    undefined,
    true,
  );
}
export function registerWithCredentials(email: string, password: string, name?: string): Promise<RegistrationResult> {
  return runAuthDiagnostic(
    'register.credentials',
    (operation) => registerWithCredentialsInternal(operation, email, password, name),
    classifySignInResult,
    undefined,
    true,
  );
}
export function requestPasswordReset(email: string): Promise<PasswordResetResult> {
  return runAuthDiagnostic(
    'password_reset.request',
    (operation) => requestPasswordResetInternal(operation, email),
    classifySignInResult,
    undefined,
    true,
  );
}
export function resetPassword(
  email: string,
  token: string,
  newPassword: string,
  confirmPassword: string,
): Promise<PasswordResetResult> {
  return runAuthDiagnostic(
    'password_reset.submit',
    (operation) => resetPasswordInternal(operation, email, token, newPassword, confirmPassword),
    classifySignInResult,
    undefined,
    true,
  );
}
export function signOutForGeneration(signOutGeneration: number): Promise<boolean> {
  return runAuthDiagnostic(
    'sign_out',
    (operation) => signOutForGenerationInternal(operation, signOutGeneration),
    (performed) => ({ outcome: performed ? 'success' : 'superseded' }),
    { generation: signOutGeneration },
  );
}
