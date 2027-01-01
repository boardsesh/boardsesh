import { createYoga } from 'graphql-yoga';
import { v4 as uuidv4 } from 'uuid';
import { GraphQLError } from 'graphql';
import { AuthCredentialRefusedError, isAuthAdmissionUnavailable } from '../auth/human-admission';
import * as Sentry from '@sentry/node';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { schema } from './index';
import { validateToken } from '../middleware/auth';
import { authenticateCronBearer } from '../middleware/cron-auth';
import type { AuthResult } from '../middleware/auth';
import { resolveWebSocketClientIp, resolveWebSocketSocketPeerIp } from '../websocket/client-ip';
import { CLIENT_PLATFORM_HEADER, type ConnectionContext } from '@boardsesh/shared-schema';
import { CLIENT_IDENTITY_HEADER } from '@boardsesh/shared-schema/client-identity';
import { operationLimitsPlugin } from './query-validation';
import { activityQuotaPlugin } from './activity-execution';
import { LoggedStack } from '../utils/logged-stack';
import { logger } from '../utils/logger';
import { wasErrorReported } from '../utils/sentry-dedupe';
import { isDatabaseLeakError, maskDatabaseError, passErrorOn, shouldMaskDatabaseErrors } from './mask-error';
import { isOperationFailure } from './operation-failure';
import { responseCompressionPlugin } from './response-compression';
import { recordUserActivity, resolveActivityPlatform } from '../services/user-activity';
import { clientUsagePlugin, resolveClientIdentity } from '../services/client-usage';
import { appleAdsTokenPrivacyPlugin, sanitizeAppleAdsLogArgument } from './apple-ads-token-privacy';
import { resolveEdgeRegionCode, resolveFlagCountry } from '../utils/flag-country';
import { getTrustedClientIp } from '../utils/client-ip';
import { boardShareTokenPrivacyPlugin, sanitizeBoardShareLogArgument } from './board-share-token-privacy';
import { addressLookupPrivacyPlugin, sanitizeAddressLookupLogArgument } from './address-lookup-privacy';
import { OFFLINE_WRITE_DELIVERY_HEADER, OFFLINE_WRITE_RELEASE_HEADER } from '@boardsesh/shared-schema';
import { parseOfflineWriteDeliveryId, parseOfflineWriteRelease } from './offline-write-delivery';

function sanitizeTokenLogArgument(argument: unknown): unknown {
  return sanitizeAddressLookupLogArgument(sanitizeBoardShareLogArgument(sanitizeAppleAdsLogArgument(argument)));
}

async function authenticateHttpBearer(authHeader: string | null): Promise<AuthResult | null> {
  if (!authHeader) {
    return null;
  }

  const bearerMatch = /^Bearer(?:\s+(.*))?$/i.exec(authHeader.trim());
  if (!bearerMatch) {
    return null;
  }

  const token = bearerMatch[1]?.trim() ?? '';
  // Preserve the deployed transport contract: an invalid or expired optional
  // credential degrades to anonymous so public operations remain available.
  // A refused one does not. Anonymous would leave the app showing a signed-in
  // climber whose every action fails; a 401 makes every shipped app refresh,
  // and the refresh's own 401 signs it out.
  try {
    return token ? await validateToken(token, { throwOnRefusal: true }) : null;
  } catch (error) {
    if (error instanceof AuthCredentialRefusedError) {
      throw new GraphQLError('Authentication is required', {
        extensions: { code: 'UNAUTHENTICATED', http: { status: 401 } },
      });
    }
    if (!isAuthAdmissionUnavailable(error)) {
      throw error;
    }
    throw new GraphQLError('Authentication is temporarily unavailable', {
      extensions: { code: 'SERVICE_UNAVAILABLE', http: { status: 503 } },
    });
  }
}

/**
 * Node server context Yoga hands to the context factory.
 *
 * `server.ts` serves `/graphql` with `yoga.handle(req, res)`, so the Node
 * request (and its TCP socket) is available on every real HTTP request. The
 * `yoga.fetch` path — used by tests and by any non-Node adapter — supplies
 * neither, hence both are optional.
 */
type NodeServerContext = { req?: IncomingMessage; res?: ServerResponse };

/**
 * Build the connection context for an HTTP GraphQL request.
 *
 * Exported so tests can drive the exact shape Yoga passes in. HTTP requests are
 * stateless and are not tracked in the connections Map; only WebSocket
 * connections are stored there (they have onDisconnect cleanup).
 *
 * The anonymous rate-limit identity comes from `resolveWebSocketClientIp`, the
 * same trusted-hop resolver the WebSocket transport uses (issue #4034):
 * `cf-connecting-ip` -> LAST `x-forwarded-for` hop -> `req.socket.remoteAddress`
 * -> undefined. Two bypasses this closes, both live before it:
 *
 *  - the FIRST forwarded hop is client-authored (Cloudflare appends rather than
 *    strips), so a scripted client could send `x-forwarded-for: <random>` per
 *    request and mint a fresh `applyRateLimit` bucket every time — or pin a
 *    victim's IP to exhaust theirs.
 *  - a direct-to-origin client sending no proxy headers at all resolved to
 *    `undefined` and fell through to the per-request `http-<uuid>` bucket, which
 *    is no limit at all. The socket fallback keys it on the real peer.
 *
 * `x-real-ip` is deliberately no longer consulted: nothing in our chain sets it,
 * so it was pure spoof surface.
 *
 * When no IP resolves (the `yoga.fetch` path) `clientIp` stays undefined and
 * `applyRateLimit` falls back to the connectionId branch, exactly as before.
 */
export async function buildHttpConnectionContext({
  request,
  req,
}: { request: Request } & NodeServerContext): Promise<ConnectionContext> {
  const authHeader = request.headers.get('authorization');
  const clientIp = resolveWebSocketClientIp(req);
  const { clientIdentity, clientIdentityRaw } = resolveClientIdentity(request.headers.get(CLIENT_IDENTITY_HEADER));

  const isCronAuthenticated = authenticateCronBearer(authHeader);
  const authResult = isCronAuthenticated ? null : await authenticateHttpBearer(authHeader);

  // First-party active-user count (#2644). Fire-and-forget: never on the
  // request's critical path, and it never throws.
  if (authResult) {
    void recordUserActivity(authResult.userId, resolveActivityPlatform(request.headers.get(CLIENT_PLATFORM_HEADER)));
  }

  return {
    connectionId: `http-${uuidv4()}`,
    transport: 'http' as const,
    offlineWriteDeliveryId: parseOfflineWriteDeliveryId(request.headers.get(OFFLINE_WRITE_DELIVERY_HEADER)),
    offlineWriteRelease: parseOfflineWriteRelease(request.headers.get(OFFLINE_WRITE_RELEASE_HEADER)),
    sessionId: undefined,
    userId: authResult?.userId,
    credentialExpiresAt: authResult?.credentialExpiresAt,
    webSignIn: authResult?.webSignIn,
    isAuthenticated: authResult !== null,
    authCredentialProvided: authHeader !== null,
    isCronAuthenticated,
    clientIp,
    socketPeerIp: resolveWebSocketSocketPeerIp(req),
    // Unlike clientIp, believes cf-connecting-ip only from a verified edge.
    trustedClientIp: req ? getTrustedClientIp(req) : undefined,
    // The trusted-edge country decides whether the analytics prompt is shown
    // (consentRegion). Without the Node request there is no peer to trust.
    edgeCountry: req ? resolveFlagCountry(req) : undefined,
    edgeRegionCode: req ? resolveEdgeRegionCode(req) : undefined,
    // Global Privacy Control: the browser sets this header, a page script cannot.
    globalPrivacyControl: request.headers.get('sec-gpc')?.trim() === '1',
    clientIdentity,
    clientIdentityRaw,
  };
}

function logYogaError(...args: unknown[]): void {
  const safeArgs = args.map(sanitizeTokenLogArgument);
  // Hand logger.error the stack of an Error, not the Error, so the
  // SentryWinstonTransport doesn't fire — this handler runs its own
  // noise-filtered capture loop below for client-input GraphQLErrors,
  // and we don't want the transport to bypass that filter.
  logger.error('[Yoga]', ...safeArgs.map((arg) => (arg instanceof Error ? new LoggedStack(arg) : arg)));
  // Skip GraphQLErrors triggered purely by client input (no originalError):
  // validation, parse, depth/cost limit, auth — high volume, low signal.
  for (const arg of safeArgs) {
    if (!(arg instanceof Error)) {
      continue;
    }
    if (arg instanceof GraphQLError && !arg.originalError) {
      continue;
    }
    // The mask reports a database error, with its field and SQLSTATE. A resolver
    // may have reported any other with finer-grained tags/context (e.g.
    // createSession); don't emit a duplicate event.
    if (isDatabaseLeakError(arg) || wasErrorReported(arg)) {
      continue;
    }
    Sentry.captureException(arg, { tags: { source: 'graphql-yoga' } });
  }
}

/**
 * The context of a request, or the error that keeps us from making it. A result can't
 * tell that error from a bad request, so it is logged and reported here. A refusal is a
 * GraphQL error, and `answerYogaError` sees to a database error.
 */
async function createHttpContext(requestContext: { request: Request } & NodeServerContext): Promise<ConnectionContext> {
  try {
    return await buildHttpConnectionContext(requestContext);
  } catch (error) {
    if (!(error instanceof GraphQLError) && !isDatabaseLeakError(error)) {
      logYogaError(error);
    }
    throw error;
  }
}

/**
 * What the client gets for an error. In local dev and tests that is the error
 * itself. In any other deploy a targeted mask answers a database error in our own
 * words and passes every other error on unchanged (see mask-error.ts, #3183).
 *
 * Yoga logs an error that is answered in other words. A failure that keeps its own
 * words is logged here.
 */
function answerYogaError(error: unknown): Error {
  const answer = shouldMaskDatabaseErrors() ? maskDatabaseError(error) : passErrorOn(error);
  if (answer === error && isOperationFailure(error)) {
    logYogaError(error);
  }
  return answer;
}

/**
 * Create and configure the GraphQL Yoga instance
 *
 * Note: This Yoga instance is primarily used for HTTP GraphQL requests.
 * WebSocket subscriptions use graphql-ws directly with the same schema
 * to maintain protocol compatibility with the frontend.
 */
export function createYogaInstance() {
  const yoga = createYoga<NodeServerContext>({
    schema,
    graphqlEndpoint: '/graphql',
    // HTTP and WebSocket requests share the same depth and cost validation rules.
    // Response compression: Railway bills uncompressed egress even though
    // Cloudflare compresses to the client. See ./response-compression.ts.
    // clientUsagePlugin counts operations per client identity for the
    // once-a-minute usage summary (services/client-usage.ts); it gates nothing.
    plugins: [
      operationLimitsPlugin(),
      activityQuotaPlugin(),
      responseCompressionPlugin(),
      clientUsagePlugin(),
      appleAdsTokenPrivacyPlugin(),
      boardShareTokenPrivacyPlugin(),
      addressLookupPrivacyPlugin(),
    ],
    // Context function - extract auth and the trusted client IP from HTTP requests.
    // `req` is the Node request `server.ts` hands to `yoga.handle`; it carries the
    // TCP socket the client cannot forge.
    context: ({ request, req }): Promise<ConnectionContext> => createHttpContext({ request, req }),
    // Disable GraphiQL in production
    graphiql:
      process.env.NODE_ENV !== 'production'
        ? {
            subscriptionsProtocol: 'WS',
          }
        : false,
    // Disable CORS - we handle it manually in the request router
    cors: false,
    // Logging - suppress debug entirely (Yoga internals like "Parsing request" are noisy)
    logging: {
      debug: () => {},
      info: (...args: unknown[]) => logger.info('[Yoga]', ...args.map(sanitizeTokenLogArgument)),
      warn: (...args: unknown[]) => logger.warn('[Yoga]', ...args.map(sanitizeTokenLogArgument)),
      error: logYogaError,
    },
    maskedErrors: { maskError: answerYogaError },
  });

  return yoga;
}
