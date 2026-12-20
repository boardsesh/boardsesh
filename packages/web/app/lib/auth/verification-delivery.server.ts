import { requestAccountEmail } from '@boardsesh/auth-protocol/account-email-client';
import { getBackendHttpUrl } from '@/app/lib/backend-url';

export async function requestVerificationDelivery(request: Request, email: string) {
  const locale = request.headers.get('accept-language')?.split(',')[0]?.slice(0, 64);
  const result = await requestAccountEmail(
    getBackendHttpUrl(),
    { action: 'resend', email, locale },
    undefined,
    (url, options) => fetch(url, { ...options, signal: AbortSignal.timeout(10_000) }),
  );
  return result.status === 'sent';
}
