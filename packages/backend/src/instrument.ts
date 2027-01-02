// Sentry initialization. MUST be imported before anything else in the backend
// entry point so OpenTelemetry can patch HTTP/Postgres/Redis/etc. modules
// before they're loaded. See https://docs.sentry.io/platforms/javascript/guides/node/install/
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const inheritedEnvKeys = new Set(Object.keys(process.env));
const dotenvConfigPath = process.env.DOTENV_CONFIG_PATH;
if (dotenvConfigPath) {
  dotenv.config({ path: dotenvConfigPath });
} else {
  dotenv.config();
}

function applyGeneratedDevDbEnv(): void {
  const sourceFile = fileURLToPath(import.meta.url);
  const generatedEnvFile = resolve(dirname(sourceFile), '../../..', '.boardsesh', 'dev-db.env');
  if (!existsSync(generatedEnvFile)) {
    return;
  }

  const lines = readFileSync(generatedEnvFile, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmedLine = line.trim();
    if (!trimmedLine || trimmedLine.startsWith('#')) {
      continue;
    }

    const separatorIndex = trimmedLine.indexOf('=');
    if (separatorIndex <= 0) {
      continue;
    }

    const key = trimmedLine.slice(0, separatorIndex);
    if (!/^[A-Z0-9_]+$/.test(key)) {
      continue;
    }
    if (inheritedEnvKeys.has(key)) {
      continue;
    }

    process.env[key] = trimmedLine.slice(separatorIndex + 1);
  }
}

applyGeneratedDevDbEnv();
dotenv.config({ path: '.env.development.local', override: true });

import * as Sentry from '@sentry/node';
// Leaf config module — pure env-detection helpers with no side effects and no
// postgres/driver imports, so pulling it in here can't defeat the OTel patching
// this file must run before.
import { isProductionSentryEnvironment, resolveSentryEnvironment } from '@boardsesh/db/client/config';
// Same rule: pure functions over text, whose only imports are leaves like this one.
import { redactQueryValuesFromLog } from '@boardsesh/db/client/redact-query-values';
import { readOnlyCode } from '@boardsesh/db/client/source-lines';
import { boundedStackParser } from '@boardsesh/db/client/stack-lines';
// Same rule: a leaf of pure functions and constants, no imports of its own.
import { BACKEND_TRACE_PROPAGATION_TARGETS, resolveBackendTracesSampleRate } from './lib/sentry-sampling';
// Same rule again: pure functions over leaves like these.
import { keepQueryValuesOffConsole } from './lib/redact-console';
import { redactSentryPayload } from './lib/redact-sentry-payload';

// Report only from the *production* environment. Railway prod leaves NODE_ENV
// unset, so we can't gate on `NODE_ENV === 'production'` (that regressed prod to
// silence — issue #3603 / #3183); but "any non-dev, non-test runtime" was too
// broad and let preview/staging backends (branch-deploy.yml runs them with
// NODE_ENV=production) pollute the prod project, disguised as `environment:
// production`. resolveSentryEnvironment() collapses both: prod resolves to
// 'production' and stays on, while preview/staging declare SENTRY_ENVIRONMENT and
// opt out. It also treats a private DATABASE_URL and a GitHub Actions runner as
// non-production, which is what keeps a laptop or an e2e job running
// `pnpm --filter boardsesh-backend run start` (no NODE_ENV, so prod-shaped to every other check) from
// filing its dev-database failures against prod. See @boardsesh/db/client/config.
const dsn =
  process.env.SENTRY_DSN ??
  'https://f55e6626faf787ae5291ad75b010ea14@o4510644927660032.ingest.us.sentry.io/4510644930150400';

// Before `init`, because Sentry prints a crash or an unhandled rejection from then on.
keepQueryValuesOffConsole();

Sentry.init({
  dsn,
  enabled: isProductionSentryEnvironment() && Boolean(dsn),
  enableLogs: true,
  // Off, like the web service (#2644). Sentry runs under legitimate interest
  // whatever a climber's analytics consent, so it must not collect personal
  // data by default: no IP address and no IP headers. The backend never
  // attaches a user identity to Sentry events. See docs/analytics/analytics-consent.md.
  sendDefaultPii: false,
  // `sendDefaultPii` does not cover request bodies. Sign-in and token routes
  // carry passwords and refresh tokens there, so keep bodies out of every event.
  // Without Console, which attaches the lines printed before an error to its event.
  // Those stay in our own logs.
  integrations: (defaultIntegrations) => [
    ...defaultIntegrations
      .filter(({ name }) => name !== 'RequestData' && name !== 'Console')
      .map((integration) => (integration.name === 'ContextLines' ? readOnlyCode(integration) : integration)),
    Sentry.requestDataIntegration({ include: { data: false } }),
  ],
  // Reading a stack happens before every hook, on text that can hold a climber's
  // own. See db/client/stack-lines.
  stackParser: boundedStackParser(Sentry.defaultStackParser),
  // Custom headers are still captured with PII off. Keep the origin proof out
  // of errors, transactions, and independently streamed spans, the recap share
  // link's `sig` out of the URLs they copy (lib/redact-recap-signature), the
  // values of a failed query (db/client/redact-query-values) and the arguments of
  // Redis commands (lib/redact-redis-spans) out of all of them.
  beforeSend: redactSentryPayload,
  beforeSendTransaction: redactSentryPayload,
  beforeSendSpan: (span) => redactSentryPayload(span),
  // `enableLogs` is on and logs pass none of the hooks above.
  beforeSendLog: redactQueryValuesFromLog,
  // Platform-neutral — no RAILWAY_*-style branching. See resolveSentryEnvironment.
  environment: resolveSentryEnvironment(),
  serverName: 'boardsesh-backend',

  // Per-path rates, because this service is ~260x the web app's request volume
  // and a flat rate would either blow the span budget or leave every non-GraphQL
  // route with too few samples to have a p75. All the arithmetic is in
  // ./lib/sentry-sampling — including why the /graphql branch must ignore
  // `samplingContext.parentSampled`.
  tracesSampler: (samplingContext) =>
    resolveBackendTracesSampleRate({
      name: samplingContext.name,
      attributes: samplingContext.attributes,
      normalizedRequest: samplingContext.normalizedRequest,
      parentSampled: samplingContext.parentSampled,
    }),

  // Node defaults this to *every* host. Must be set: this process calls the
  // Aurora APIs, Instagram/TikTok oEmbed and R2. See the constant.
  tracePropagationTargets: BACKEND_TRACE_PROPAGATION_TARGETS,
});

// Which of the 5 replicas an event came from. `serverName` above is the same
// string on all of them, so without this a pathology confined to one replica
// (a wedged Redis subscription, a leaked connection pool) reads as a diffuse
// site-wide problem. Railway sets RAILWAY_REPLICA_ID in the container.
const replicaId = process.env.RAILWAY_REPLICA_ID;
if (replicaId) {
  Sentry.setTag('railway_replica_id', replicaId);
}

// Sentry's default integrations install two process handlers when it is enabled.
// onUncaughtExceptionIntegration captures the error and exits, as Node would.
// onUnhandledRejectionIntegration runs in its default `warn` mode: it captures
// the rejection, logs it and continues, where Node alone would exit. With Sentry
// disabled neither is installed, and both exit the process: index.ts then has
// lib/uncaught-errors print them. Don't add manual process.on() handlers here:
// they'd shadow Sentry's, and a bare captureException without exit leaves the
// process in an undefined state (per Node docs).
