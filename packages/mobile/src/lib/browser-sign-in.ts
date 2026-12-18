import { generateNonce } from './auth-nonce';
import { AppState, Linking, Platform } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import type { OAuthSignInResult, AuthProvider } from './auth';
import { runAuthDiagnostic, classifySignInResult } from './auth-diagnostics';
import type { DiagnosticOperation } from './mobile-diagnostics';
import { createTimeoutSignal } from './abort-timeout';
import { storeTokens } from './auth-store';
import { raceBrowserSignIn } from './auth-session-race';
import { parseDeepLinkQueryParams } from './deep-link-query';
import { BACKEND_URL, WEB_BASE_URL } from './env';
import { clientIdentityHeaders } from './client-identity';
import { parseVerifiedAuthResult } from './verified-auth-result';
import { rememberDeviceTokenFromReply } from './device-token-store';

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
  void rememberDeviceTokenFromReply(data, { jwt: data.jwt });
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
        if (
          currentState === 'active' ||
          currentState === 'background' ||
          currentState === 'inactive' ||
          currentState === 'unknown' ||
          currentState === 'extension'
        ) {
          return currentState;
        }
        return null;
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
  if (race.type === 'error') {
    return { success: false, status: null, error: 'browser_unavailable' };
  }

  // The Android Custom Tab opened but neither a callback nor a terminal close
  // signal arrived within the bounded race. Keep this distinct from both a
  // browser presentation error and an intentional user cancellation.
  if (race.type === 'timeout') {
    return { success: false, status: null, error: 'browser_timeout' };
  }

  // The user closed the browser before the callback deep link arrived.
  if (race.type === 'cancel') {
    return { success: false, cancelled: true };
  }

  const params = parseDeepLinkQueryParams(race.url);
  const error = params.get('error');
  if (error) {
    return { success: false, status: null, error };
  }
  const transferToken = params.get('transferToken');
  if (!transferToken) {
    return { success: false, status: null, error: 'no_transfer_token' };
  }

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
