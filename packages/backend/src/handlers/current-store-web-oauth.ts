import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DbInstance } from '@boardsesh/db/client';
import {
  WEB_OAUTH_COMMAND_PATHS,
  PRE_ENFORCEMENT_WEB_OAUTH_PATHS,
  preEnforcementWebOAuthCommandSchema,
  preEnforcementWebOAuthReplySchema,
  parseWebAuthMode,
  webOAuthCommandSchema,
  webOAuthReplySchema,
  webOAuthReplyStatus,
  webSessionMode,
} from '@boardsesh/auth-protocol';
import { parseCutoffEnforcement } from '../auth/credential-cutoffs';
import { identityMirrorMode } from '../auth/authority/mirror-configuration';
import { runPreEnforcementWebOAuth } from '../auth/current-store/pre-enforcement-web-oauth';
import { getCredentialDatabase } from '../auth/credential-database';
import {
  currentStoreAuthorityConfiguration,
  currentStoreRpcSecret,
} from '../auth/current-store/authority-configuration';
import { isWebPasswordCommandFresh, WebPasswordCommandError } from '../auth/current-store/command-context';
import { recordWebOAuthIntent, resolveWebOAuthIdentity } from '../auth/current-store/web-oauth-identity';
import { checkRateLimit, RateLimitError } from '../utils/rate-limiter';
import { logger } from '../utils/logger';
import { authenticatesPrivateAuth, readPrivateAuthCommand } from './current-store-private-transport';
import { sendJson } from './http-utils';

type Environment = Readonly<Record<string, string | undefined>>;
export function currentStoreWebOAuthConfiguration(environment: Environment = process.env) {
  const mode = parseWebAuthMode(environment.CURRENT_STORE_WEB_OAUTH_MODE);
  if (mode === 'legacy') {
    return { mode } as const;
  }
  const authority = currentStoreAuthorityConfiguration(environment);
  const rpcSecret = currentStoreRpcSecret(environment);
  const nextAuthSecret = environment.NEXTAUTH_SECRET;
  if (!nextAuthSecret) {
    throw new Error('Missing web OAuth actor key');
  }
  return { mode, authority, rpcSecret, nextAuthSecret } as const;
}

function configurationForPath(requestUrl: string | undefined) {
  if (requestUrl === PRE_ENFORCEMENT_WEB_OAUTH_PATHS.intent || requestUrl === PRE_ENFORCEMENT_WEB_OAUTH_PATHS.resolve) {
    const mode = parseWebAuthMode(process.env.CURRENT_STORE_PRE_ENFORCEMENT_WEB_OAUTH_MODE);
    if (mode === 'legacy') {
      return { mode } as const;
    }
    const nextAuthSecret = process.env.NEXTAUTH_SECRET;
    if (
      !nextAuthSecret ||
      process.env.DEBUG_SQL === 'true' ||
      identityMirrorMode() !== 'off' ||
      parseCutoffEnforcement(process.env.AUTH_CUTOFF_ENFORCEMENT) !== 'enforce'
    ) {
      throw new Error('Pre-enforcement OAuth unavailable');
    }
    return { mode: 'pre-enforcement', rpcSecret: currentStoreRpcSecret(process.env), nextAuthSecret } as const;
  }
  return currentStoreWebOAuthConfiguration();
}

type EnabledConfiguration = Exclude<ReturnType<typeof configurationForPath>, { mode: 'legacy' }>;
function parseCommand(body: unknown, configuration: EnabledConfiguration) {
  if (configuration.mode === 'pre-enforcement') {
    const command = preEnforcementWebOAuthCommandSchema.parse(body);
    return {
      command,
      run: (database: DbInstance) => runPreEnforcementWebOAuth(database, configuration.nextAuthSecret, command),
    };
  }
  const command = webOAuthCommandSchema.parse(body);
  return {
    command,
    run: (database: DbInstance) =>
      command.operation === 'intent'
        ? recordWebOAuthIntent(database, configuration.authority, configuration.nextAuthSecret, command)
        : resolveWebOAuthIdentity(database, configuration.authority, configuration.nextAuthSecret, command),
  };
}

/** Authenticated web assertion only; never accepts a browser-supplied user ID. */
export async function handleCurrentStoreWebOAuth(
  request: IncomingMessage,
  response: ServerResponse,
  database?: DbInstance,
) {
  let configuration: ReturnType<typeof configurationForPath>;
  try {
    configuration = configurationForPath(request.url);
  } catch {
    sendJson(response, 503, { error: 'unavailable' });
    return;
  }
  if (configuration.mode === 'legacy') {
    sendJson(response, 404, { error: 'disabled' });
    return;
  }
  if (
    !authenticatesPrivateAuth(request.headers.authorization, configuration.rpcSecret) ||
    request.headers.origin !== undefined
  ) {
    sendJson(response, 401, { error: 'unauthorized' });
    return;
  }
  const paths = configuration.mode === 'pre-enforcement' ? PRE_ENFORCEMENT_WEB_OAUTH_PATHS : WEB_OAUTH_COMMAND_PATHS;
  let operation: 'intent' | 'resolve' | undefined;
  if (request.url === paths.intent) {
    operation = 'intent';
  } else if (request.url === paths.resolve) {
    operation = 'resolve';
  }
  if (!operation) {
    sendJson(response, 404, { error: 'disabled' });
    return;
  }
  if (request.method !== 'POST' || request.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    sendJson(response, 400, { error: 'invalid_request' });
    return;
  }
  let requestCommand: ReturnType<typeof parseCommand>;
  try {
    requestCommand = parseCommand(await readPrivateAuthCommand(request), configuration);
    if (requestCommand.command.operation !== operation) {
      throw new Error('Invalid OAuth operation');
    }
  } catch {
    if (!response.destroyed) {
      sendJson(response, 400, { error: 'invalid_request' });
    }
    return;
  }
  const { command, run } = requestCommand;
  if (!isWebPasswordCommandFresh(Date.parse(command.issuedAt))) {
    sendJson(response, 400, { error: 'expired_request' });
    return;
  }
  // A sign-in that asks for a web session needs its own mode (#7596 B5a),
  // checked before any limiter key or database work.
  if (command.operation === 'resolve' && 'webSession' in command && command.webSession !== undefined) {
    try {
      if (webSessionMode(process.env) !== 'backend-staging') {
        sendJson(response, 404, { error: 'disabled' });
        return;
      }
    } catch {
      sendJson(response, 503, { error: 'unavailable' });
      return;
    }
  }
  try {
    checkRateLimit(`current-store-web-oauth:${operation}`, 180, 60_000);
    const commandDatabase =
      database ??
      (await getCredentialDatabase(configuration.mode === 'pre-enforcement' ? 'private-registration-v1' : undefined));
    const result = await run(commandDatabase);
    if (result.outcome === 'unavailable') {
      sendJson(response, 503, { error: 'unavailable' });
      return;
    }
    const reply = (
      configuration.mode === 'pre-enforcement' ? preEnforcementWebOAuthReplySchema : webOAuthReplySchema
    ).parse(result);
    sendJson(response, webOAuthReplyStatus(reply), reply);
  } catch (error) {
    if (error instanceof WebPasswordCommandError) {
      sendJson(response, 400, { error: 'expired_request' });
      return;
    }
    const headers =
      error instanceof RateLimitError ? { 'Retry-After': String(Math.max(1, error.retryAfterSeconds)) } : undefined;
    logger.warn('Current-store web OAuth identity unavailable', { operation });
    sendJson(response, 503, { error: 'unavailable' }, headers);
  }
}
