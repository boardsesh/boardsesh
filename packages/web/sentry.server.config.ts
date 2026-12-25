// This file configures the initialization of Sentry on the server.
// The config you add here will be used whenever the server handles a request.
// https://docs.sentry.io/platforms/javascript/guides/nextjs/

import * as Sentry from '@sentry/nextjs';
import { isProductionSentryEnvironment, resolveSentryEnvironment } from '@boardsesh/db/client/config';
import { redactQueryValuesFromEvent, redactQueryValuesFromLog } from '@boardsesh/db/client/redact-query-values';
import { readOnlyCode } from '@boardsesh/db/client/source-lines';
import { boundedStackParser } from '@boardsesh/db/client/stack-lines';
import {
  redactSensitiveSpanUrls,
  resolveWebTracesSampleRate,
  tagRailwayRequestId,
  WEB_IGNORED_SPANS,
  WEB_TRACE_PROPAGATION_TARGETS,
} from './app/lib/observability/sentry-tracing';
import { tagPostgresError } from '@/app/lib/observability/postgres-error-tags';
import { redactShareCapabilitiesFromEvent } from '@/app/lib/observability/redact-share-capabilities';
import { redactOriginProof } from '@/app/lib/observability/redact-origin-proof';

Sentry.init({
  dsn: 'https://f55e6626faf787ae5291ad75b010ea14@o4510644927660032.ingest.us.sentry.io/4510644930150400',

  // Report only from a real production deployment. This used to be
  // `VERCEL_ENV === 'production'`, which is unset on Railway and on every other
  // host — the swap would have taken web Sentry dark at exactly the moment the
  // telemetry mattered most (#4651). resolveSentryEnvironment() is the same
  // helper the backend's instrument.ts uses, and it already covers a Railway
  // deployment (NODE_ENV and SENTRY_ENVIRONMENT both unset, non-private
  // DATABASE_URL) as well as branch deploys (SENTRY_ENVIRONMENT=preview).
  enabled: isProductionSentryEnvironment(),

  environment: resolveSentryEnvironment(),

  // Reading a stack happens before every hook, on text that can hold a climber's
  // own. See db/client/stack-lines.
  stackParser: boundedStackParser(Sentry.defaultStackParser),

  // Normalise postgres.js and Drizzle wrapper shapes into queryable SQLSTATE
  // tags. Production alerts can now match `postgres.error_code:53300` without
  // relying on an English message or one particular error wrapper.
  // The last steps before an event leaves, so nothing added later can carry the
  // Cloudflare origin proof header (#7766) or the values a failed query was called
  // with (#9156). See redact-origin-proof.ts and db/client/redact-query-values.ts.
  beforeSend: (event, hint) => redactQueryValuesFromEvent(redactOriginProof(tagPostgresError(event, hint)), hint),
  beforeSendTransaction: (event, hint) => redactQueryValuesFromEvent(redactOriginProof(event), hint),
  beforeSendLog: redactQueryValuesFromLog,

  // Enable logs to be sent to Sentry
  enableLogs: true,

  // Off (#2644). Sentry runs under legitimate interest whatever a visitor's
  // analytics consent, so it collects no IP address, IP headers or request
  // bodies. Request headers that aren't IP headers still reach the event, which
  // is what keeps the Railway request-id tag working (see tagRailwayRequestId).
  // https://docs.sentry.io/platforms/javascript/guides/nextjs/configuration/options/#sendDefaultPii
  sendDefaultPii: false,

  // A sampler rather than a flat `tracesSampleRate`, because two routes have to
  // come out at zero — see resolveWebTracesSampleRate for which and why. The
  // rate and its arithmetic live in app/lib/observability/sentry-tracing.ts.
  tracesSampler: (samplingContext) =>
    resolveWebTracesSampleRate({
      name: samplingContext.name,
      method: samplingContext.normalizedRequest?.method,
      url: samplingContext.normalizedRequest?.url,
    }),

  // Node defaults this to *every* host. Must be set. See the constant.
  tracePropagationTargets: WEB_TRACE_PROPAGATION_TARGETS,

  // Keeps OAuth codes and session ids out of span URLs now that spans record
  // one per sampled request. See the constant's doc comment.
  beforeSendSpan: (span) => redactQueryValuesFromEvent(redactOriginProof(redactSensitiveSpanUrls(span))),

  // Next.js render internals, the tunnel's forward to Sentry, and GraphQL
  // document parsing. ~2.2M stored spans in 14 days. See the constant.
  ignoreSpans: WEB_IGNORED_SPANS,

  // Web is a GraphQL CLIENT (graphql-request to the backend), not a server.
  // The Graphql integration only wraps `graphql`'s parse inside graphql-request
  // and produced ~246k `graphql.parse` spans in 7 days with no diagnostic value;
  // the outbound `http.client` span to the backend already carries the latency.
  // 'Graphql' is INTEGRATION_NAME in @sentry/node's tracing/graphql integration.
  // RequestData is replaced because `sendDefaultPii` does not cover request bodies,
  // and sign-in, registration and password routes carry credentials there.
  // Console attaches the lines printed before an error to its event. Those stay in our
  // own logs.
  // ContextLines keeps its place: after it, the SDK rewrites the file names it reads.
  integrations: (defaultIntegrations) => [
    ...defaultIntegrations
      .filter(({ name }) => name !== 'Graphql' && name !== 'RequestData' && name !== 'Console')
      .map((integration) => (integration.name === 'ContextLines' ? readOnlyCode(integration) : integration)),
    Sentry.requestDataIntegration({ include: { data: false } }),
  ],
});

// Join key between a Railway HTTP log line and a Sentry event. Registered as a
// processor rather than folded into `beforeSend` so it applies to transactions
// as well as errors.
Sentry.addEventProcessor(tagRailwayRequestId);
// A share link's capability (?invite=, ?wall=, a recap's ?sig=) never leaves in an event.
Sentry.addEventProcessor(redactShareCapabilitiesFromEvent);
