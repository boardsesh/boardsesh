import { z } from 'zod';

/** A staged www server must be able to reject a legacy automatic date, even when
 * the old backend's EMAIL_VERIFICATION_ENABLED switch was already on. */
export const passwordEmailDecision = z
  .object({
    userId: z.string().min(1),
    required: z.boolean(),
    verified: z.boolean(),
    policy: z.literal('address-v1').optional(),
  })
  .strict();

export type AccountEmailRequest =
  | { action: 'resend'; email: string; locale?: string }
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
});

export type AccountEmailReply = z.infer<typeof replySchema>;

/** Use the platform's session guard in Settings. Login and confirmation have no session. */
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
