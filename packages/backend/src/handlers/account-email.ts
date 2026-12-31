import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import {
  accountEmailOptional,
  accountEmailProofsEnabled,
  accountEmailRequired,
  accountEmailRequiredFor,
  accountEmailSignupRequired,
} from '@boardsesh/db/queries/account-email';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import {
  WEB_VERIFICATION_DELIVERY_PATH,
  webVerificationDeliverySchema,
  type AccountEmailReply,
} from '@boardsesh/auth-protocol/account-email-client';
import { emailSchema } from '@boardsesh/email';
import { db } from '../db/client';
import { applyCorsHeaders } from './cors';
import { authenticateSessionRequest } from './session-auth';
import { authenticateIdentityPassword } from '../auth/authority/password-verification';
import { passwordGuessLimiter } from '../auth/password-guess-limit';
import {
  accountEmailSettings,
  accountEmailVerificationStatus,
  confirmAccountEmail,
  issueAccountEmail,
} from '../auth/account-email/requests';
import {
  alertPreviousInbox,
  allowVerificationResend,
  deliverNotice,
  limitAccountEmail,
  verifyCurrentEmail,
} from '../auth/account-email/delivery';
import { getTrustedClientIp } from '../utils/client-ip';
import { checkRateLimitRedis } from '../utils/redis-rate-limiter';
import { RateLimitError } from '../utils/rate-limiter';
import { currentStoreRpcSecret } from '../auth/current-store/authority-configuration';
import { isWebPasswordCommandFresh } from '../auth/current-store/command-context';
import { authenticatesPrivateAuth, readPrivateAuthCommand } from './current-store-private-transport';
import { readBodyUpTo, sendJson } from './http-utils';

export const accountEmailEndpoints = [
  ['/auth/account-email', handleAccountEmail],
  [WEB_VERIFICATION_DELIVERY_PATH, handleWebVerificationDelivery],
] as const;

const locale = z.string().max(64).optional();
const email = z.string().trim().max(320).email();
const recipientEmail = z.string().trim().max(320).pipe(emailSchema);
const requestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('resend'), email, locale }),
  z.object({ action: z.literal('verification-status') }),
  z.object({ action: z.literal('verify-current'), email: recipientEmail, locale }),
  z.object({
    action: z.literal('change'),
    // Older native signups accepted malformed addresses. Let their owners correct them.
    email: z.string().trim().min(1).max(320),
    password: z.string().min(1).max(128),
    newEmail: recipientEmail,
    locale,
  }),
  z.object({ action: z.literal('confirm'), token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }),
  z.object({ action: z.enum(['status', 'cancel']) }),
]);
type Command = z.infer<typeof requestSchema>;

const MAX_COMMAND_BYTES = 8192;

async function parseBody(req: IncomingMessage) {
  if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    return null;
  }
  const body = await readBodyUpTo(req, MAX_COMMAND_BYTES);
  if (body === null) {
    return null;
  }
  try {
    return requestSchema.safeParse(JSON.parse(body.toString('utf8'))).data;
  } catch {
    return null;
  }
}

async function changeEmail(
  input: Extract<Command, { action: 'change' }>,
  actorId?: string,
): Promise<AccountEmailReply> {
  await limitAccountEmail(input.email, 'password');
  const guess = await passwordGuessLimiter().admit({ email: input.email, deviceToken: undefined });
  if (guess.outcome === 'refused') {
    throw new RateLimitError(guess.retryAfterSeconds);
  }
  let verdict: 'rejected' | 'accepted' | 'no_verdict' = 'no_verdict';
  try {
    const password = await authenticateIdentityPassword(db, input.email, input.password);
    verdict = password ? 'accepted' : 'rejected';
    // Don't spend a replacement inbox's allowance for a correction that
    // needs a signed-in owner. The issuer rechecks the locked account.
    if (!password || (actorId ? password.userId !== actorId : !accountEmailRequiredFor(password.createdAt))) {
      return { status: 'invalid' };
    }
    await limitAccountEmail(input.newEmail, 'change');
    const { reply, notice } = await issueAccountEmail(db, {
      purpose: 'change',
      actorId,
      password,
      email: input.email,
      newEmail: input.newEmail,
      locale: input.locale ?? 'en',
    });
    if (notice && !(await deliverNotice(notice))) {
      return { status: 'unavailable' };
    }
    return reply;
  } finally {
    await guess.settle(verdict);
  }
}

async function execute(req: IncomingMessage, command: Command): Promise<AccountEmailReply | 'unauthorized'> {
  if (command.action === 'confirm') {
    if (!accountEmailProofsEnabled()) {
      return { status: 'disabled' };
    }
    const { reply, notice } = await confirmAccountEmail(db, command.token);
    // The account has already switched. A failed security alert must not
    // mislead the owner into retrying a consumed confirmation.
    if (notice) {
      void alertPreviousInbox(notice);
    }
    return reply;
  }
  const required = accountEmailRequired();
  if (!accountEmailProofsEnabled() || (command.action === 'resend' && !accountEmailSignupRequired())) {
    return { status: 'disabled' };
  }
  if (
    (command.action === 'verification-status' || command.action === 'verify-current' || command.action === 'change') &&
    !required &&
    !accountEmailOptional()
  ) {
    return { status: 'disabled' };
  }
  if (command.action === 'resend') {
    // Don't reveal whether the address exists, is ambiguous, or was verified.
    const floor = new Promise<void>((resolve) => setTimeout(resolve, 1500));
    try {
      if (!(await allowVerificationResend(db, command.email))) {
        return { status: 'sent' };
      }
      const { notice } = await issueAccountEmail(db, {
        purpose: 'verify',
        email: command.email,
        locale: command.locale ?? 'en',
      });
      if (notice) {
        void deliverNotice(notice);
      }
    } finally {
      await floor;
    }
    return { status: 'sent' };
  }
  // The issuer checks whether this particular owner needs verification under lock.
  if (command.action === 'change' && req.headers.authorization === undefined && accountEmailSignupRequired()) {
    return changeEmail(command);
  }
  const actor = await authenticateSessionRequest(req);
  if (!actor.ok) {
    return actor.status === 503 ? { status: 'unavailable' } : 'unauthorized';
  }
  if (command.action === 'verification-status') {
    return accountEmailVerificationStatus(db, actor.userId);
  }
  if (command.action === 'verify-current') {
    return verifyCurrentEmail(db, actor.userId, command.email, command.locale ?? 'en');
  }
  if (command.action === 'change') {
    if (!required) {
      // Reject stale or unrelated inboxes before charging their password limits.
      // The issuer rechecks ownership and proof under lock after authentication.
      const current = await accountEmailVerificationStatus(db, actor.userId);
      if (
        current.status !== 'idle' ||
        !current.hasPassword ||
        !current.email ||
        normalizeAccountEmail(current.email) !== normalizeAccountEmail(command.email)
      ) {
        return { status: 'invalid' };
      }
    }
    return changeEmail(command, actor.userId);
  }
  const settings = await accountEmailSettings(db, actor.userId, command.action === 'cancel');
  if (!required && settings.status === 'pending') {
    return { ...settings, canResend: false };
  }
  return !required && settings.status === 'idle' && !settings.requiresPasswordReset ? { status: 'disabled' } : settings;
}

function limitVisitor(clientKey: string) {
  return checkRateLimitRedis(clientKey, 'account-email', 60, 60_000);
}

/** Website registrations and resends share the visitor's public budget, never the www server's IP. */
async function handleWebVerificationDelivery(req: IncomingMessage, res: ServerResponse) {
  try {
    if (process.env.DEBUG_SQL === 'true' || !accountEmailSignupRequired()) {
      return sendJson(res, 503, { error: 'disabled' });
    }
    if (
      req.headers.origin !== undefined ||
      !authenticatesPrivateAuth(req.headers.authorization, currentStoreRpcSecret(process.env))
    ) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    if (req.method !== 'POST' || req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
      return sendJson(res, 400, { error: 'invalid_request' });
    }
    const parsed = webVerificationDeliverySchema.safeParse(await readPrivateAuthCommand(req, 8192).catch(() => null));
    if (!parsed.success || !isWebPasswordCommandFresh(parsed.data.issuedAt)) {
      return sendJson(res, 400, { error: 'invalid_request' });
    }
    const { clientKey, email, locale } = parsed.data;
    await limitVisitor(clientKey);
    const reply = await execute(req, { action: 'resend', email, locale });
    sendJson(res, 200, reply);
  } catch (error) {
    if (!res.destroyed) {
      sendJson(res, error instanceof RateLimitError ? 429 : 503, { status: 'unavailable' });
    }
  }
}

async function handleAccountEmail(req: IncomingMessage, res: ServerResponse) {
  if (!applyCorsHeaders(req, res)) {
    return;
  }
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Content-Type', 'application/json');
  let result: AccountEmailReply;
  try {
    if (process.env.DEBUG_SQL === 'true') {
      throw new Error('Unsafe account email logging');
    }
    await limitVisitor(getTrustedClientIp(req));
    const command = await parseBody(req);
    const reply = command && (await execute(req, command));
    if (reply === 'unauthorized') {
      // Session guards refresh on 401. A wrong password with a live bearer
      // remains an application error and must not trigger a session refresh.
      return sendJson(res, 401, { status: 'invalid' });
    }
    result = reply ?? { status: 'invalid' };
  } catch (error) {
    result = { status: error instanceof RateLimitError ? 'rate_limited' : 'unavailable' };
  }
  if (result.status === 'rate_limited') {
    res.statusCode = 429;
  } else if (result.status === 'unavailable') {
    res.statusCode = 503;
  }
  res.end(JSON.stringify(result));
}
