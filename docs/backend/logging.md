# Backend Logging

Hosted gym MCP tools execute GraphQL directly, so they bypass Yoga's error
reporting hook. Database failures use `maskDatabaseError()` to report the
original driver exception to Sentry before masking it. Other unexpected tool
failures are reported once with `source=gym-mcp` and the tool name. Railway
warnings contain only the fixed operation and SQLSTATE, or the tool and error
type; they exclude tool inputs, SQL text and exception messages. The client
continues to receive the generic `INTERNAL_SERVER_ERROR` response.

The backend uses [winston](https://github.com/winstonjs/winston) for structured logging. There is one singleton logger at `packages/backend/src/utils/logger.ts`; all backend code calls `logger.info` / `logger.warn` / `logger.error` rather than `console.*`. The lint rule `no-console` is set to `error` for `packages/backend/src/**/*.ts` (configured under `lint.overrides` in the root `vite.config.ts`), so reintroducing `console.*` fails CI. Test files keep the global allow list for `warn`/`error`/`info` since test infra uses console for orchestration.

## Output formats

The logger picks its format from `NODE_ENV`:

- **Development** (`NODE_ENV !== 'production'`): one line per event, colorized, in the shape
  `[i:abcd1234] [info] message {…fields}`. The leading `[i:abcd1234]` tag is the first 8 chars of the pubsub instance UUID — the same prefix style the previous `installInstanceLogTag` console-patch produced, so existing grep workflows keep working. When the backend runs without Redis (local-only mode) there is no instance id and the prefix is omitted.
- **Production**: JSON, one object per line. Each event includes `level`, `message`, `timestamp`, `service: "backend"`, `pid`, and (when set) `instanceId`. JSON is the lowest-common-denominator format that works on Railway, plain Docker, and any successor host — staying portable is a goal from `CLAUDE.md`.

`error` and `warn` events go to `stderr`; `info` and `debug` go to `stdout`. This intentionally follows Node's `console.error` / `console.warn` stream behavior while keeping lower-severity logs on stdout. `debug` only emits when `LOG_LEVEL=debug`.

Operational note: configure log collection to ingest both stdout and stderr. Docker, Railway, and most drains can display a combined view, but a collector that tails only stdout will miss warnings and errors.

## Configuration

- `LOG_LEVEL` — minimum level emitted (`error`, `warn`, `info`, `debug`). Defaults to `info`. Set `LOG_LEVEL=debug` to raise verbosity for a single subsystem investigation without a deploy.
- `NODE_ENV` — selects dev vs prod format as described above.

The logger never reads any Railway-specific env var. If you need to ship logs somewhere else, point the host's log aggregator at the backend's stdout/stderr.

## Instance ID wiring

The `instanceId` field comes from `pubsub.getInstanceId()`, which is itself populated from the Redis adapter's `uuidv4()` at Redis-connect time. The logger module knows nothing about pubsub directly — `server.ts` calls `setInstanceIdProvider(() => pubsub.getInstanceId())` immediately after `await pubsub.initialize()`. The provider is read at log time, so:

- Log calls before pubsub init have no `instanceId` — usually only the very first `instrument.ts` / Sentry startup is in that window.
- Log calls after pubsub init read the current id.
- In local-only / no-Redis mode the provider returns `null` and the prefix / field is omitted.

This indirection also keeps the logger module free of project imports, so `pubsub`, `redis-adapter`, and friends can import the logger without creating a cycle.

## Spying on the logger in tests

After the migration the previous `vi.spyOn(console, 'error')` calls no longer capture anything (winston writes via `process.stdout.write`, not `console.*`). To suppress / assert log output in a test:

```ts
import { logger } from '../utils/logger';

const errSpy = vi.spyOn(logger, 'error').mockImplementation(() => logger);
// …run code under test…
expect(errSpy).toHaveBeenCalledWith(expect.stringContaining('expected message'));
errSpy.mockRestore();
```

The `() => logger` return matches winston's method signature (each level method returns the logger instance for chaining).

## Why winston (and not Pino / native console / pretty-printed wrapper)

- The previous global `console.*` patch (`installInstanceLogTag`) leaked the instance prefix into every third-party library's output. Replacing it with a structured logger gives us per-call control without monkey-patching.
- Winston was chosen over Pino for its mature format-combine API — the `instanceIdFormat` step uses a closure to read the provider at log time, which avoids the alternative of mutating `defaultMeta` from `server.ts` and depending on import-evaluation order.
- The dev format intentionally mirrors the old console-patch output (`[i:abcd1234] ` prefix) so grep / tail workflows don't change.

## Sentry forwarding

`logger.error(message, err)` automatically forwards to `Sentry.captureException` via `SentryWinstonTransport` (`packages/backend/src/utils/sentry-transport.ts`), which is attached alongside the Console transport in `createBackendLogger`. The captured event carries `tags: { source: 'winston-logger' }`, the log message as `extra.logMessage`, and the current `instanceId` when present.

Two rules to remember when adding an `error` log:

- **Pass the underlying `Error` as the trailing arg.** `logger.error('Auth check failed:', err)` reaches Sentry. `logger.error('Auth check failed')` does not — message-only error logs are intentionally skipped to keep Sentry quiet, since most are operational status lines. Wrap raw strings in `new Error(...)` if you want them captured.
- **`logger.warn` is never forwarded.** Use `logger.error` (with an `Error`) for events that should page; keep `logger.warn` for noisy operational lines (origin rejections, retry counters, etc.).

The transport is gated to prod-like environments (`!isLocalDevelopment() && !isTestEnvironment()`, from `@boardsesh/db/client/config`), matching the same gate on `Sentry.init({ enabled })` in `instrument.ts`, so dev and test runs do not emit Sentry events even when an `Error` is attached. This is deliberately **not** a bare `NODE_ENV === 'production'` check: the Railway backend deploy leaves `NODE_ENV` unset, so the old equality gate silently disabled Sentry in production (issues #3603 / #3183).

Specialised error paths still call `Sentry.captureException` directly (`graphql/yoga.ts`, `websocket/setup.ts`, `handlers/sync.ts`, `index.ts`, `services/github-mirror-report.ts`) — those exist to attach finer-grained tags or filter out noisy client-input `GraphQLError`s before capture. The winston transport is the default; direct capture is the exception.

`services/github-mirror-report.ts` is the pattern to copy when a failure needs per-event context. It pairs a **message-only** `logger.error` (which the transport deliberately skips) with its own `Sentry.withScope` capture, so the event carries the row that was lost and the user whose write it was — a `logger.error(msg, err)` there would file a second, poorer copy of the same failure.

### Query values never leave

A failed query ends in the values it was called with: emails, user ids, comment text. Sentry gets the SQL with its `$1` placeholders and the SQLSTATE, never the values (#9156). `@boardsesh/db/client/redact-query-values` does that for the backend and the web server in one place, as the last step of `beforeSend`, `beforeSendTransaction`, `beforeSendSpan` and `beforeSendLog`, so a new `captureException` or `Sentry.logger` call needs nothing extra.

| Text | What Sentry gets |
| --- | --- |
| `Failed query: select … where a = $1\nparams: me@example.com` | `Failed query: select … where a = $1\nparams: [redacted]` |
| `Key (email)=(me@example.com) already exists.` | `Key (email)=([redacted]) already exists.` |
| `invalid input syntax for type uuid: "x"` | `invalid input syntax for type uuid: "[redacted]"` |
| `duplicate key value violates unique constraint "users_email_unique"` | Unchanged: constraint, table and column names stay |

Rules behind it:

- **When unsure, text goes.** The cut is at the first `params:`, because a value can contain newlines and `params:` too. SQL that has `params:` in a literal loses its tail. Quoted text in a Postgres message counts as a value unless it follows a word such as `column` or `constraint`. Any other Postgres detail, the context and the internal query are dropped whole.
- **An attached error counts too.** Sentry copies an error's own fields into `extra`, contexts, breadcrumbs and log attributes, so `params`, `detail`, `where` and the message inside `stack` are recognised by the shape of the object.
- **Stack frames can come out of a value.** Sentry reads the stack as text, message included, and takes `see you at me@example.com` for a frame. The live error behind the event decides which frames are real: one stays when it is printed behind the message in the error's own stack, or in the SQL that is kept. So `Promise.all (index 1)` stays, and issues group as before. When that can't be told, the frames go: an event with a value but no live error (`captureEvent` by hand), or an error whose message was shortened after its stack was printed. Sentry stops at 50 frames, so a value with 50 lines that read as one leaves an event without real frames.
- **The time has to grow in line with the text.** All of this runs synchronously, on text a climber can send: an import body goes up to 200 MB. A pattern or a search that rescans the text from every match stops the whole replica. `redact-exceptions.test.ts` times the hook on long values made to provoke that, so add the new wording there when you add a pattern.
- **Sentry reads the stack before any hook.** Its own parser has the same problem with some lines, so both configs pass `boundedStackParser` (`@boardsesh/db/client/stack-lines`) as `stackParser`. It hands the SDK's parser only the lines that give a frame, each cut to a length it reads in one go. It also keeps the event when a value reads as a file name the SDK can't decode, which on its own throws out of `captureException`. The frames of a stack V8 prints come out the same, which `sentry-stack-lines.test.ts` compares with the installed SDK. Keep the option when you change `Sentry.init`.
- **Sentry reads files too.** To show the lines of code around a frame it opens the file the frame names, also before any hook. `readOnlyCode` (`@boardsesh/db/client/source-lines`) wraps that integration in both configs, so it only opens files that hold code. The scheduler reads none. Keep the wrapper when you change `integrations`, and in the web config its place in the list: the SDK rewrites file names after it.
- **It never throws.** If redaction itself fails, the event goes out without its text, as `Query value redaction failed`.
- **The process logs are not covered.** `logger.error(message, err)` still prints the full error to stdout.

A Postgres message in words the helper doesn't know still goes out when somebody copies only its text into a message or a string, without the error itself. Pass the error.

SQL built with `sql.raw` has no placeholders, so a value in it is part of the SQL and is sent. Pass values as parameters.

### Job queue diagnostics

`services/job-queue-errors.ts` follows the same single-capture pattern for pg-boss
errors. Logs and the Sentry `job_queue` context retain the SQLSTATE or known
socket/driver code, allowlisted error type and queue name, failure category,
client owner (`backend` or `worker`), and configured pool size. The reporter
recognizes pg-pool's uncoded connection-acquisition timeout and pg-boss 12's
queue annotation in worker error messages. Unknown identifiers become `unknown`.

Raw messages, stacks, causes, SQL, connection strings and job payloads are not
forwarded. Sentry receives a new exception containing only the safe failure
category and code, with searchable `postgres.error_code` and `job_queue.*` tags.
Its fingerprint uses owner, code, failure category and allowlisted queue; worker
IDs and raw messages do not split issues. New events therefore split out of the
old generic `JOB_QUEUE_ERROR` issue (BOARDSESH-P5). Only production captures to
Sentry; local and preview environments retain the structured log.

### Dedup and DB-error masking

Two small helpers keep the direct-capture paths from double-reporting and from leaking SQL:

- **`utils/sentry-dedupe.ts`** — a resolver that captures a failure itself (e.g. `updateProfile`, `createSession`) calls `markErrorReported(err)`; the generic `graphql/yoga.ts` handler checks `wasErrorReported(err)` (which also inspects a `GraphQLError`'s `originalError`) and skips its own capture, so one failure yields one Sentry event. If you see a backend error reported exactly once with rich tags, that's this marker at work.
- **`graphql/mask-error.ts`** — in prod-like environments `graphql/yoga.ts` installs a targeted `maskError`. It sanitizes **only** raw database errors (drizzle's `Failed query: …` wrapper, or anything with a PostgresError code on its cause chain) into a generic `GraphQLError`, captures the real cause to Sentry (deduped as above) with the SQL but not its values, and passes every other error through unchanged. Global masking stays off so intentional `throw new Error(message)` resolver copy still reaches clients.

#### Why masked DB errors carry an explicit fingerprint

Every error the mask reports is a `PostgresError` raised from the same two frames inside `postgres.js`, so Sentry's default grouping — exception type plus stack — put **all** of them in one issue. That bucket (`BOARDSESH-AK`) held 34 distinct `(pgCode, resolver)` pairs when it was measured over 90 days: 585 events of `53100` (disk-full) next to 6 of `42703` (undefined column).

A mixed bucket does not just read badly, it reports every cause's impact as every other cause's impact. Sentry titles an issue from whichever sample event it picks, so this one was titled from a `42703` sample and triaged as **issue #4737: "presence_seq column missing, 32 users, P2"**. The 32 users were the disk-full failures; the six `42703` events were a single developer's local backend leaking as `environment: production`. Nothing was wrong with `presence_seq` in production.

So `maskDatabaseError` sets `fingerprint: ['graphql-yoga-mask', <SQLSTATE or driver code>, <schema field name>]`. A fingerprint decides **how many Sentry issues can exist**, so every component has to be bounded and server-controlled. Two things are deliberately kept out, both with tests in `mask-error.test.ts`:

- **The response path — this is the subtle one.** `GraphQLError.path` is built from *response keys*, which are the client's aliases: `query { zzArbitrary: gym }` produces the path `zzArbitrary` while the field is still `gym`. Keying on it would let anyone who can send a query mint unlimited issues by rotating aliases — fragmentation strictly worse than the single bucket this replaces. The identity comes from `error.nodes` instead, where the `FieldNode` keeps the schema name in `name.value` and the alias separately in `alias`.
- **The message.** It carries per-event noise (`could not resize shared memory segment "/PostgreSQL.523119486" to 1048576 bytes` differs every time), so grouping on it would trade one giant issue for thousands of singletons.

Because the key is a single schema field name, list indices never enter it — `userTicks.3.climb` and `userTicks.90.climb` are both just `climb`.

**Only the leaf field is available.** `maskError` is handed the error alone, with no `info`, so `parentType.name` cannot be included and two same-named fields on different types share one identity. That is a bounded, accepted imprecision; a client-controlled key is not an acceptable alternative. If you ever need `Query.board` precision, it has to come from an envelop hook that sees `info`, not from the error.

The two tags say different things and should not be confused:

| Tag | Meaning |
| --- | --- |
| `graphqlField` | The schema field that failed. The resolver identity, identical however the client aliased it. Group and search on this. |
| `graphqlResponsePath` | The alias-bearing response path, e.g. `myAlias.ticks.3.climb`. Locates the exact position in one event; never group on it. |

The older `graphqlPath` tag is gone: it read as a resolver name while carrying whatever the client called the field, which would mislead exactly the triage this fingerprint exists to enable.

Adding or changing this fingerprint splits existing issues: old events keep their grouping and new events land in fresh, per-cause issues. That is the intended one-off cost.

## Backend memory samples

Every backend instance emits `event: "backend.memory"` once per 60 seconds.
Samples include release, deployment/replica identity, uptime, process memory in
bytes (`rss`, `heapUsed`, `heapTotal`, `external`, `arrayBuffers`), connection
and pubsub counts, room/grace-timer/pending-write counts, metadata and geometry
cache sizes, renderer cache/queue statistics, and Sharp cache/task counters.
The timer is unref'd and is cleared during server shutdown. Samples contain
counts rather than tokens, user IDs, URLs, or cached payloads.

`memory.peakRssBytes` is the process-lifetime RSS high-water mark from
[`process.resourceUsage().maxRSS`](https://nodejs.org/api/process.html#processresourceusage),
converted from KiB to bytes. It preserves short spikes between samples if the
process survives to emit another sample; it resets on process restart. Do not
sum replica peaks as though they occurred simultaneously, or treat a lifetime
peak as current usage. A process killed before its next sample may lose the
last spike's telemetry.

`arrayBuffers` is included in `external`; do not sum them. RSS also includes
native allocations and is not equivalent to live JavaScript heap. Serialized
metadata-cache weights bound retained payloads but do not measure V8 overhead.
Instagram and TikTok each retain at most 1,000 entries and 4 MiB of serialized
keys/payloads. Their existing 10-minute success and 2-minute transient-error
TTLs remain; the sampler also sweeps expired entries while traffic is idle.

Compare replicas with the same release, uptime, and workload before aggregating
service memory. For the reported growth within hours, compare 24 hours before
and after rollout at the same replica count. Track connection/subscriber counts
after disconnects and empty rooms after their 60-second grace window. A low
cold-start reading alone does not establish a fix. Keep renderer budgets and
replica counts fixed during the comparison; correlate continued RSS growth
with heap, external memory, render jobs, and Sharp task counts before tuning.
The reported 30-day history includes spikes near 12 GB, whereas the last seven
days stayed near or below 3 GB. Treat these as separate windows: correlate peak
timestamps with releases, restarts, replica count, rendering, uploads, and bulk
imports/exports. Seven quieter days do not establish that a leak is fixed.
Heavy bot traffic was blocked during this period, making request-driven work
and cache growth important leads rather than confirmed causes. Compare request
volume and endpoint mix as well as uptime; bots can also amplify retention
bugs. Without matching traffic, lower post-rollout memory alone is inconclusive.

The local reconnect soak (`vp exec node --expose-gc --import tsx
scripts/backend-memory-churn.ts 1800`) exercises active and quiet subscriptions
for 30 minutes, asserting channel counts return to zero and sampling memory
each minute. Forced GC is diagnostic-only; it is never used in production.
This test covers subscription retention, not a full backend traffic workload.

## Short links

Each active replica emits `public_share.usage` per operation and status, and
`public_share.allocations` for created and reused codes. The reporter flushes
once a minute and on HTTP shutdown. It records counts and latency buckets
without codes, URLs, user identifiers or IPs. See the [share-link runbook](../operations/public-share-links.md#monitoring-and-recovery)
for aggregation, growth checks and the restore drill.

## Client identity and the per-minute usage summary

Every Boardsesh client says which app it is. The contract lives in
`packages/shared-schema/src/client-identity.ts`: a string such as
`boardsesh-mobile/2.6.0 (ios; build 45)`, `boardsesh-mobile-web/2.6.0 (web)` or
`boardsesh-web/0.1.0`. HTTP requests send it in the `x-boardsesh-client`
header. WebSocket handshakes send it as `connectionParams.clientIdentity`,
because browsers cannot set headers on the upgrade request. The backend does
not read a WebSocket upgrade header.

The backend parses it into `ConnectionContext.clientIdentity` and keeps the
trimmed string, capped at 200 characters, as `clientIdentityRaw`. The value is
used for attribution only. Nothing is gated on it, and `applyRateLimit` keys
ignore it, so one user's budget is shared across every app they use. A missing
or malformed value is reported as `unknown`. The "Client connected",
anonymous-cap rejection and `[rate-limit] rejected` log lines carry it as
`client`.

`services/client-usage.ts` counts every GraphQL operation by client name,
version and transport (`http` from a Yoga plugin, `ws` from the graphql-ws
per-operation `context` hook). Once a minute each replica logs one
`[client-usage] per-minute summary` line with the 50 busiest buckets, a
`droppedBuckets` count and `totalOperations`. These operational summaries go
to structured logs only, not PostHog. A minute with no operations emits
nothing. The version is client-authored, so the counter map holds at most
1,000 buckets between flushes; new keys past that fold into a `(overflow)`
bucket. The counters are per replica: sum across replicas for a fleet total.

Known gap: Live Activity requests made from Swift or Kotlin send no identity,
so their operations count as `unknown`.

## Partner API diagnostics

`services/public-api-usage.ts` logs `[public-api-usage] per-minute summary`
for each app and surface, including request counts, 4xx/5xx/429 counts,
connection-cap refusals, pending-auth address refusals and bounded p95 latency.
`services/partner-webhooks/feed-health.ts` logs `[PartnerFeed] feed health`
with the oldest running write's age and the change-log horizon distance.
Neither routine diagnostic stream sends PostHog events.

The partner alerts use `logger.error` with an `Error`, so the Sentry transport
captures them in production: an app's error or 429 ratio over the last hour,
connection-cap refusals, requests refused while the database, an admission
queue or a gym MCP metadata fetch was busy (warn below its floor), gym MCP
metadata sites refused after repeated timeouts, stored assistants whose metadata
document turned invalid, webhook endpoints failing for over 48 hours, connection
notices undelivered for over an hour or given up, and write transactions older
than five minutes. Each has a cooldown so repeated failures do not flood Sentry. The table of
messages, thresholds and what to do is
[Partner alerts](../integrations/integration-platform.md#partner-alerts). Use
structured logs for routine diagnostics and Sentry for these actionable
failures; business events and aggregate growth snapshots remain in PostHog.

## Web board lookup timeouts (#8584)

Start with a production BOARDSESH-J7 event. Find its `railway_request_id` in
the web logs as `requestId` on `[boardBySlug] web lookup`. Follow that line's
`lookupId` into the backend logs on the same deployment window. Each fetch
attempt gets a new random ID. Only that ID crosses the service boundary.
Never use it to grant access or identify a viewer.

- `[boardBySlug] slow read` breaks down the parent resolver into lookup,
  access and projection. It appears after one second of resolver time.
- `[boardBySlug] HTTP lookup` includes time before and after the parent and
  snapshots near 1,000 and 2,800 ms, if the request lasted that long. A
  disconnect or failed traced read also produces a line. A fast backend can
  finish before a downstream web timeout and leave no slow log.
- `reads.unassigned` counts pending statements that have yet to get a
  connection, including new connections being established. `reads.assigned`
  can include pipeline waits. `reads.unknown` means the driver did not
  expose assignment. None of these numbers measures SQL execution time.
- `searches.queued` counts pages and counts waiting outside postgres.js.
  `searches.limit` is their combined concurrency limit on this process.
  After admission, `searches.waiting` counts transactions awaiting BEGIN and
  `searches.acquired` counts transactions from BEGIN through settlement.
  Only compare them with the primary pool size when `searches.sharedPool`
  is true. Other traffic can also occupy connections.
- `[climbSearch] admission refused` reports the operation, the same counters
  and a reason of `full` or `timeout`. Compare those warnings with
  `[SearchClimbsMetrics]` latency for successful searches and board lookup
  failures. HTTP disconnects leave the queue without an overload warning.

The web deadline is three seconds. A fresh HTTP request can try again.
An expired route lookup stops starting new statements. A statement already
submitted to postgres.js can finish later. Compare J7 and HTTP failures per
route and release, including search latency and overload responses, before
changing concurrency or pool size.

## Out of scope

- A request-id propagation layer is a separate concern (separate issue).
- Per-subsystem log-level matrices (e.g. promote `pubsub` to `debug` while leaving `events` at `info`) are not wired — set `LOG_LEVEL=debug` globally if you need that, or add a `child()` logger per subsystem when the need is real.
- Sentry breadcrumbs auto-generated from `console.*` no longer fire for backend log calls (we routed off console) — irrelevant now that the winston transport handles forwarding directly.
