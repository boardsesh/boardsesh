import { z } from 'zod';

/** Only the authenticated web service can attest to the originating visitor. */
export const WEB_VERIFICATION_DELIVERY_PATH = '/api/internal/auth/current-store/account-email/v1/deliver';
export const webVerificationDeliverySchema = z.strictObject({
  email: z.string().trim().max(320).email(),
  locale: z.string().max(64).optional(),
  clientKey: z.string().min(1).max(64),
  issuedAt: z.number().int(),
});

/** A staged www server must be able to reject a legacy automatic date, even when
 * the old backend's EMAIL_VERIFICATION_ENABLED switch was already on. */
export const passwordEmailDecision = z
  .object({
    userId: z.string().min(1),
    required: z.boolean(),
    verified: z.boolean(),
    policy: z.literal('address-v1').optional(),
    // A website enforcing new signups must reject verdicts from an older or differently configured writer.
    signupRequiredFrom: z.number().int().optional(),
  })
  .strict();

export type AccountEmailRequest =
  | { action: 'resend'; email: string; locale?: string }
  | { action: 'verification-status' }
  | { action: 'verify-current'; email: string; locale?: string }
  | { action: 'change'; email: string; password: string; newEmail: string; locale?: string }
  | { action: 'status' | 'cancel' }
  | { action: 'confirm'; token: string };

const replySchema = z.object({
  status: z.enum([
    'sent',
    'confirmed',
    'cancelled',
    'idle',
    'pending',
    'disabled',
    'invalid',
    'unavailable',
    'expired',
    'conflict',
    'rate_limited',
    'password_required',
  ]),
  email: z.string().optional(),
  pendingEmail: z.string().optional(),
  canResend: z.boolean().optional(),
  hasPassword: z.boolean().optional(),
  requiresPasswordReset: z.boolean().optional(),
});

export type AccountEmailReply = z.infer<typeof replySchema>;

/** Settings and current-address verification use the session guard. Login and confirmation have no session. */
export async function requestAccountEmail(
  backendUrl: string | null,
  request: AccountEmailRequest,
  bearer?: string,
  transport: typeof fetch = fetch,
): Promise<AccountEmailReply> {
  if (!backendUrl) {
    return { status: 'unavailable' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await transport(`${backendUrl.replace(/\/+$/, '')}/auth/account-email`, {
      method: 'POST',
      signal: controller.signal,
      credentials: 'omit',
      redirect: 'error',
      headers: {
        'Content-Type': 'application/json',
        ...(bearer && request.action !== 'resend' && request.action !== 'confirm'
          ? { Authorization: `Bearer ${bearer}` }
          : {}),
      },
      body: JSON.stringify(request),
    });
    if (response.status === 429) {
      return { status: 'rate_limited' };
    }
    const parsed = replySchema.safeParse(await response.json());
    if (
      parsed.success &&
      (response.ok ||
        ['invalid', 'expired', 'conflict', 'disabled', 'password_required', 'rate_limited'].includes(
          parsed.data.status,
        ))
    ) {
      return parsed.data;
    }
  } catch {
    // A network failure, interrupted session or invalid response must not leak the request.
  } finally {
    clearTimeout(timeout);
  }
  return { status: 'unavailable' };
}
