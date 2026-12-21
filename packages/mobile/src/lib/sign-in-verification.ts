import { Platform } from 'react-native';
import { requestAccountEmail, type AccountEmailReply } from '@boardsesh/auth-protocol/account-email-client';
import { createTimeoutSignal } from './abort-timeout';
import { BACKEND_URL, webApiUrl } from './env';

export type VerificationDelivery = { status: AccountEmailReply['status']; legacy?: boolean };

export async function requestSignInVerification(email: string, locale: string): Promise<VerificationDelivery> {
  const reply = await requestAccountEmail(BACKEND_URL, { action: 'resend', email, locale });
  if (reply.status !== 'disabled' || Platform.OS !== 'web') {
    return reply;
  }

  // Expo web may still use the legacy www verification flow during rollback.
  // Never retry against www after an ambiguous failure or a rate limit.
  try {
    const response = await fetch(webApiUrl('/api/auth/resend-verification'), {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      redirect: 'error',
      signal: createTimeoutSignal(15_000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Accept-Language': locale },
      body: JSON.stringify({ email }),
    });
    if (response.status === 429) {
      return { status: 'rate_limited', legacy: true };
    }
    return { status: response.ok ? 'sent' : 'unavailable', legacy: true };
  } catch {
    return { status: 'unavailable', legacy: true };
  }
}
