import type { TFunction } from 'i18next';
import { isAuthBackendUnavailable } from '@boardsesh/auth-protocol/client-errors';

export const KNOWN_AUTH_ERROR_CODES: ReadonlySet<string> = new Set([
  'Configuration',
  'AccessDenied',
  'Verification',
  'OAuthSignin',
  'OAuthCallback',
  'OAuthCreateAccount',
  'OAuthEmailRequired',
  'EmailCreateAccount',
  'Callback',
  'OAuthAccountNotLinked',
  'OAuthLinkRequired',
  'SessionRequired',
]);

export function getAuthErrorMessage(error: string | null | undefined, t: TFunction<'auth'>): string {
  // The sentence the sign-in form has for the same answer.
  if (isAuthBackendUnavailable(error)) {
    return t('login.toasts.authFailed');
  }
  if (error && KNOWN_AUTH_ERROR_CODES.has(error)) {
    return t(`error.messages.${error}`);
  }
  return t('error.messages.default');
}
