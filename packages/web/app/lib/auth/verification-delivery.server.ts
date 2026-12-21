import 'server-only';
import {
  WEB_VERIFICATION_DELIVERY_PATH,
  webVerificationDeliverySchema,
} from '@boardsesh/auth-protocol/account-email-client';
import { createAuthCommandTransport } from './auth-command-transport.server';
import { verificationDeliveryKey } from './trusted-client-ip.server';

export async function requestVerificationDelivery(request: Request, email: string) {
  try {
    const transport = createAuthCommandTransport({ paths: [WEB_VERIFICATION_DELIVERY_PATH], timeoutMs: 10_000 });
    const command = webVerificationDeliverySchema.parse({
      email,
      locale: request.headers.get('accept-language')?.split(',')[0]?.slice(0, 64),
      clientKey: verificationDeliveryKey(request),
      issuedAt: Date.now(),
    });
    const { status, body } = await transport.post(WEB_VERIFICATION_DELIVERY_PATH, command);
    return status === 200 && typeof body === 'object' && body !== null && 'status' in body && body.status === 'sent';
  } catch {
    // Registration may already have committed. Preserve its verification prompt.
    return false;
  }
}
