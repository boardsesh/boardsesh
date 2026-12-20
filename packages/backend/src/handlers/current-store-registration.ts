import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DbInstance } from '@boardsesh/db/client';
import {
  AUTH_PROTOCOL_VERSION,
  type AuthCommandReply,
  REGISTRATION_COMMAND_PATHS,
  authCommandReplySchema,
  authCommandReplyStatus,
  registrationFamilyRegisterCommandSchema,
  registrationFamilyResendCommandSchema,
  registrationFamilyVerifyCommandSchema,
} from '@boardsesh/auth-protocol';
import { getCredentialDatabase } from '../auth/credential-database';
import { currentStoreRpcSecret } from '../auth/current-store/authority-configuration';
import { isWebPasswordCommandFresh, WebPasswordCommandError } from '../auth/current-store/command-context';
import {
  registerBeforeEnforcement,
  resendBeforeEnforcement,
  verifyBeforeEnforcement,
} from '../auth/current-store/registration-family';
import { RateLimitError } from '../utils/rate-limiter';
import {
  registrationCommandGuards,
  type RegistrationCommandGuards,
} from '../auth/current-store/registration-command-limits';
import {
  PasswordCompareAbortedError,
  PasswordComparesSaturatedError,
  PASSWORD_COMPARES_RETRY_AFTER_SECONDS,
} from '../auth/current-store/password-compare-gate';
import { logger } from '../utils/logger';
import { authenticatesPrivateAuth, readPrivateAuthCommand } from './current-store-private-transport';
import { sendJson } from './http-utils';

/**
 * Backend-first addition: existing staged paths and old web callers do not
 * change. No projection/config attestation enables this pre-enforcement writer.
 * The actual manifest is checked under its shared gate in every transaction.
 */
export async function handleCurrentStoreRegistration(
  request: IncomingMessage,
  response: ServerResponse,
  database?: DbInstance,
  guards: RegistrationCommandGuards = registrationCommandGuards,
): Promise<void> {
  let secret: string;
  try {
    if (process.env.DEBUG_SQL === 'true') {
      throw new Error('Unsafe credential logging');
    }
    secret = currentStoreRpcSecret(process.env);
  } catch {
    sendJson(response, 503, { error: 'disabled' });
    return;
  }
  if (!authenticatesPrivateAuth(request.headers.authorization, secret) || request.headers.origin !== undefined) {
    sendJson(response, 401, { error: 'unauthorized' });
    return;
  }
  if (request.method !== 'POST' || request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    sendJson(response, 400, { error: 'invalid_request' });
    return;
  }
  const path = new URL(request.url ?? '/', 'http://private.invalid').pathname;
  const resolveOperation = () => {
    if (path === REGISTRATION_COMMAND_PATHS.register) {
      return 'register' as const;
    }
    if (path === REGISTRATION_COMMAND_PATHS['verify-email']) {
      return 'verify-email' as const;
    }
    if (path === REGISTRATION_COMMAND_PATHS['resend-verification']) {
      return 'resend-verification' as const;
    }
    return undefined;
  };
  const operation = resolveOperation();
  if (!operation) {
    sendJson(response, 404, { error: 'disabled' });
    return;
  }
  const resolveSchema = () => {
    if (operation === 'register') {
      return registrationFamilyRegisterCommandSchema;
    }
    if (operation === 'verify-email') {
      return registrationFamilyVerifyCommandSchema;
    }
    return registrationFamilyResendCommandSchema;
  };
  const schema = resolveSchema();
  let parsed;
  try {
    parsed = schema.safeParse(await readPrivateAuthCommand(request));
  } catch {
    if (!response.destroyed) {
      sendJson(response, 400, { error: 'invalid_request' });
    }
    return;
  }
  if (!parsed.success || parsed.data.operation !== operation) {
    sendJson(response, 400, { error: 'invalid_request' });
    return;
  }
  const command = parsed.data;
  if (!isWebPasswordCommandFresh(command.issuedAt)) {
    sendJson(response, 400, { error: 'expired_request' });
    return;
  }
  const callerGone = new AbortController();
  response.once('close', () => {
    if (!response.writableFinished) {
      callerGone.abort();
    }
  });
  if (response.destroyed) {
    callerGone.abort();
  }
  try {
    // Only the authenticated web facade supplies this context. Registration
    // charges each admitted command; a negative token is not a password guess.
    const admission = await guards.limits[operation].admit({ clientAddress: command.clientAddress });
    const work = guards.work(operation, admission.source);
    if (work.isFull()) {
      throw new PasswordComparesSaturatedError();
    }
    const reply = await work.run(async () => {
      const credentialDatabase = database ?? (await getCredentialDatabase('private-registration-v1'));
      const policy = {
        emailVerificationEnabled:
          process.env.ACCOUNT_EMAIL_VERIFICATION === 'required' || process.env.EMAIL_VERIFICATION_ENABLED === 'true',
      };
      let operationReply: AuthCommandReply;
      if (command.operation === 'register') {
        operationReply = await registerBeforeEnforcement(credentialDatabase, policy, command);
      } else if (command.operation === 'resend-verification') {
        operationReply = await resendBeforeEnforcement(credentialDatabase, command);
      } else {
        operationReply = await verifyBeforeEnforcement(credentialDatabase, command);
      }
      return authCommandReplySchema.parse(operationReply);
    }, callerGone.signal);
    sendJson(response, authCommandReplyStatus(reply), reply);
  } catch (error) {
    if (error instanceof PasswordCompareAbortedError) {
      return;
    }
    if (error instanceof WebPasswordCommandError) {
      sendJson(response, 400, { error: 'expired_request' });
      return;
    }
    const base = {
      protocolVersion: AUTH_PROTOCOL_VERSION,
      operation,
      requestId: command.requestId,
      outcome: 'error',
    } as const;
    if (error instanceof PasswordComparesSaturatedError) {
      sendJson(
        response,
        503,
        { ...base, code: 'unavailable' },
        { 'Retry-After': String(PASSWORD_COMPARES_RETRY_AFTER_SECONDS) },
      );
      return;
    }
    if (error instanceof RateLimitError) {
      const retryAfterSeconds = Math.max(1, error.retryAfterSeconds);
      sendJson(
        response,
        429,
        { ...base, code: 'rate_limited', retryAfterSeconds },
        { 'Retry-After': String(retryAfterSeconds) },
      );
      return;
    }
    // Neither SQL parameters, errors/causes nor submitted links leave this layer.
    logger.warn('[RegistrationAuth] Command unavailable', { category: 'credential-service' });
    sendJson(response, 503, { ...base, code: 'unavailable' });
  }
}
