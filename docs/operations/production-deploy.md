# Production deploys: the concurrency group, and what to do when main stops shipping

`production-deploy.yml` is the only main-push production deployer. Every push to
`main` starts a run; web, backend, and mobile OTA staging can run in parallel.
Service deploys gate on successful builds; mobile OTA promotion additionally
requires the live backend to serve the staged GraphQL schema.

Migrations run as the dedicated `boardsesh_migrator` role against a known,
direct PostgreSQL endpoint (`migrate.ts` also holds one session for `SET ROLE`,
which a transaction-pooling proxy could not keep). Before migrating, the job runs `verify-direct-database.ts`: it compares
the non-credential `host:port/database` of the `MIGRATOR_DATABASE_URL` secret
with the Production-environment variable `DATABASE_DIRECT_ENDPOINT`, then runs a
TLS `SELECT 1`. Any other endpoint, a missing variable, a failed login or a network
error stops the deploy; there is no fallback to the runtime URL.
`DATABASE_DIRECT_ENDPOINT` must exist before this step reaches `main`, set to the
endpoint `MIGRATOR_DATABASE_URL` uses today. Change it deliberately if Railway
replaces the database's TCP proxy; a password rotation does not change it.

## Architecture

Production is five services, each answering to a different platform:

| Service                       | Runs on                        |
| ------------------------------ | ------------------------------- |
| Web (`packages/web`)           | Railway (`web` container).      |
| Backend (`packages/backend`)   | Railway.                        |
| `app.boardsesh.com`            | Cloudflare Pages.               |
| `video.boardsesh.com`          | A Cloudflare Worker with containers, by [its own workflow](#the-video-server). |
| Database                       | Railway PostgreSQL.             |

Every run of `production-deploy.yml` follows the same shape:
`resolve-web-targets` decides whether this run may deploy www, `build-web` and
`build-backend` build in parallel, the gated `migrate` job runs once every
attempted build has passed, and only then do the deploy jobs run —
`deploy-web-railway` and `deploy-production-backend`. Whether the web deploy
runs at all is controlled by the `WEB_DEPLOY_TARGETS` Production-environment
variable — see [Web deploy targets](#web-deploy-targets) below.

When a server image is also changing, `prepare-app-web` exports the browser
app in parallel. Only the verified archive from this run is eligible for release.
See [Expo browser deployment](expo-web-deployment.md) for the optional PR
comparison. PR results never gate a merge or supply production bytes.

`deploy-app-web` publishes the browser app after any required database migration
and backend deployment succeed. Releases that only change the app can publish
when both of those jobs skip.

`stage-mobile-ota` calls the mobile publisher to upload the exact iOS and Android
exports to the tester-only `pr-staging` branch during those builds. It archives
both exports and their runtime fingerprints. `promote-mobile-ota` waits for the
attempted builds and backend deploy, checks the live schema once, then uploads
the archived bytes to the existing `production` branch. It never maps the
production channel to staging and never re-exports JS. A staging failure does
not hold web/backend, but marks the run failed and alerts the deploy channel.
The stage captures each platform's production manifest ID before it publishes;
promotion fails if a manual or native republish changed either ID meanwhile.
If the live schema is not ready, promotion fails closed; the next cumulative
run picks up the unpromoted mobile change. See [mobile OTA updates](mobile-ota-updates.md).
New main pushes do not cancel or invalidate an in-flight staged OTA: the runs
are serialized, and the next run publishes the remaining commits. The live
schema check and per-platform production manifest baseline still protect each
promotion. An in-flight run does not overwrite a newer main commit with its
generated changelog; the next run refreshes that file.

www left Vercel on 2026-09-01 (#4655); the workflow's Vercel half — the second
`next build` inside `build-web`, the `deploy-web` job, and the `check-rollback`
Instant Rollback probe — was deleted on 2026-09-02. See
[hosting migration compatibility](#hosting-migration-compatibility) for the
history and [Rollback runbook](#rollback-runbook-web-on-railway) for what
replaced Instant Rollback.

### The video server

`deploy-hosted-beta.yml` (**Video Server Deploy**) deploys `video.boardsesh.com`. It starts when a run of
`production-deploy.yml` on `main` succeeds, ships the commit of that run, and does nothing when neither the Worker nor
its encoder changed. See [how the video server deploys](hosted-beta.md#how-the-video-server-deploys).

It is not a job in `production-deploy.yml` because of what a failure would do there. Two things look for the last
production run that **succeeded**: `detect-changes`, for its baseline, and the
[daily stable app update](mobile-ota-updates.md), for the update to release. With a failed video job in the run, app
updates would wait, and the next run would deploy the backend and www again. Letting the job fail without failing the run
would move the baseline past a video change that never went out.

- It has its own concurrency group. A video deploy never holds up a production deploy.
- **Renaming `Production Deploy` stops it.** GitHub finds the run by that name. A test compares the two files.

## Build a backend artifact while publishers are paused

`backend-artifact-build.yml` has separate manual, main-only `build` and `promote`
modes for maintenance that must keep `production-deploy.yml` disabled. The default
`build` mode uses the production backend
Docker context, stamps the exact source revision, builds Linux AMD64, and
attests the digest. Its only registry tag is
`r2-scheduler-<full-sha>-<run-id>-<run-attempt>`; rerunning creates a new tag.
The build does not update `production`, `staging`, `latest`, or the shared build
cache. The explicit `promote` mode verifies provenance, merged-main ancestry,
the six disabled and drained publishers, and the expected current digest before
moving only `boardsesh-daemon:production`. It shares the normal deploy concurrency
lock and verifies that the promoted digest is unchanged. Neither mode has
Production secrets, migration, web, static, OTA, or Railway deployment jobs.
Registry tag writes have no compare-and-swap: exclude other manual tag writers
throughout promotion. A failed or timed-out publication needs registry
reconciliation before retrying or deploying.

During the R2 cutover, both the backend producer and the batch worker must
contain the six-hour snapshot lease fix. Enqueueing stamps `expireInSeconds`
into each pg-boss job: updating only the consumer cannot change a job created
with the old 2,700-second expiry. An isolated export or a new worker image alone
therefore does not prove that normal snapshot production is ready.

1. Keep the six OTA-writing workflows disabled and drained, including
   Production Deploy. Keep snapshot scheduling frozen at 13 backend families
   and the batch worker paused. Capture the current daemon `production` digest
   and the exact live Railway backend deployment for rollback.
2. Dispatch `gh workflow run backend-artifact-build.yml --ref main`. After the
   run succeeds, record its source revision, unique tag, immutable image, and
   attestation from the run summary. Inspect that revision for the lease fix
   and any other changes relative to the current backend; this workflow does
   not run database migrations.
3. Verify the immutable image provenance against this workflow, the exact
   source revision, and `refs/heads/main`. Confirm the pulled image's stamped
   release and snapshot family options without opening a database connection.
   The worker needs its own attested image containing the same fix.
4. Dispatch the separate `promote` mode with the accepted digest/source and a
   freshly inspected production digest. It moves only the canonical daemon
   `production` tag. Then redeploy only the Railway backend
   from its existing `ghcr.io/boardsesh/boardsesh-daemon:production` source.
   Preserve all runtime variables and the 13-family freeze. Verify the exact
   new deployment, release, health, schema, and frozen-family startup on both
   replicas before accepting it. On failure, restore the captured Railway
   deployment and keep the publishers frozen. The canonical tag remains on the
   new digest until a separate, reviewed tag repair or restoration; do not
   resume normal deploys over the rollback.
5. After full R2 artifact verification and both producer/consumer deployments,
   keep the 13-family freeze while manually enqueueing the normal snapshot
   family's nightly acceptance job with `{ mode: 'nightly', skipPrune: true }`.
   Confirm `expire_seconds = 21600` and `heartbeat_seconds = 120` before
   unpausing the worker. Require that job and a subsequent
   `{ mode: 'live-scan', skipPrune: true }` job to complete without stale layouts.
   Restore normal 14-family scheduling only after both acceptance jobs pass;
   leave OTA writers frozen until the separate OTA storage gate passes.

For step 3, substitute the recorded digest and source revision below. GHCR
authentication is required; these values are public artifact metadata.

```bash
gh attestation verify "oci://ghcr.io/boardsesh/boardsesh-daemon@${BACKEND_ARTIFACT_DIGEST}" \
  --repo boardsesh/boardsesh \
  --signer-workflow boardsesh/boardsesh/.github/workflows/backend-artifact-build.yml \
  --source-ref refs/heads/main \
  --source-digest "$BACKEND_ARTIFACT_SOURCE_SHA" \
  --deny-self-hosted-runners
```

Step 4 requires another explicit dispatch. Use the accepted metadata and a fresh
production-tag inspection; the workflow refuses a changed baseline.

```bash
gh workflow run backend-artifact-build.yml --ref main \
  --field mode=promote \
  --field artifact_digest="$BACKEND_ARTIFACT_DIGEST" \
  --field artifact_source_sha="$BACKEND_ARTIFACT_SOURCE_SHA" \
  --field expected_current_digest="$BACKEND_PRODUCTION_BASELINE_DIGEST"
```

The promotion uses a [single-source manifest copy](https://docs.docker.com/reference/cli/docker/buildx/imagetools/create/)
with `--prefer-index=false`; it neither rebuilds the daemon nor deploys Railway.

## Serial-plan verification after migrations

**Disabled on 2026-09-25 pending [#5767](https://github.com/boardsesh/boardsesh/issues/5767)** (`if: false` on the job; production still resolves the setting to `2`, and the job made every deploy run red while the deploys succeeded). The paragraph below describes it as designed.

After a successful `migrate`, `verify-serial-plan` checks whether application
connections resolve `max_parallel_workers_per_gather` to `0` (#5352). It uses
`DATABASE_URL` from the `Production` environment. When the value is already `0`,
it issues no DDL. Otherwise, an optional `ADMIN_DATABASE_URL` may apply the
database default, provided it reaches the same live PostgreSQL server and
database as the application connection. A maintenance-database or different
server URL is refused before any DDL. The job then
checks again through a new application connection.
The application probe stays in an open transaction while the admin probe and
ALTER share another, including when either URL passes through a transaction pooler.

Missing privileges or a still-nonzero runtime value make this job fail and
print the operator remediation. Existing role overrides or pooled server
connections can retain their prior value after the database default changes;
confirm the application's `/health/db` reading after connections have cycled.
The database ownership contract for the migration role stays unchanged. See
[the database connectivity runbook](db-connectivity.md#why-the-migration-cannot-apply-in-production-5352-round-5b)
for the local check-only command and the separately authorized operator action.

The deploy jobs continue independently after migration. `notify-failure`
includes verification failures, and `notify-success` waits for verification and
suppresses the success announcement if it fails or is cancelled. The overall
workflow remains active until this job finishes, so it still occupies the
`production-deploy` concurrency group. Its `Production` environment gate can
also park a run; the same [watchdog](#the-watchdog) rules apply. Configuring the
optional administrator secret or manually changing production defaults remains
an operator action; refreshing this PR does not perform either.

Replacing the database has a separate
[verify-before-cutover requirement](db-connectivity.md#preserving-the-default-through-a-database-restore).
A restored migration ledger does not reapply database defaults, and a restore
without `--create` must explicitly set and verify them before receiving traffic.

## Web deploy targets

Railway is the only web deployer (image `ghcr.io/boardsesh/boardsesh-web`,
config `railway.web.toml`). The Production-environment variable
`WEB_DEPLOY_TARGETS` is what holds a web deploy:

| `WEB_DEPLOY_TARGETS` | Railway | Notes                                         |
| -------------------- | ------- | --------------------------------------------- |
| unset or empty       | yes     | The default.                                  |
| `railway`            | yes     | The same, written out.                        |
| `none`               | no      | The web hold. Discord gets `notify-web-held`. |

A literal `vercel` entry is **accepted and ignored**, with a `::warning::`
naming it. That tolerance exists so the scrub could merge in either order
relative to someone editing the variable: the live value was `vercel,railway`
when it landed, and a resolver that threw on it would have skipped every web
deploy until somebody noticed. Remove the entry from the variable and the
tolerance can go with it.

Anything else — an unknown or empty list entry, `none` mixed with a real
target, a non-UUID `RAILWAY_WEB_SERVICE_ID`, or a `RAILWAY_WEB_ORIGIN` that is
not a direct HTTPS `*.up.railway.app` origin — fails `resolve-web-targets`,
which skips every web deploy and fires `notify-failure`. The resolver publishes
the validated service ID and origin as outputs; deploy jobs never reread the raw
variables after that point.

The GHCR image is built and pushed on **every** run regardless of the setting,
including under `none`. The image is the artifact; publishing it costs nothing
and is what lets a later `railway redeploy` promote without a rebuild.

`WEB_DEPLOY_TARGETS` is read by a job (`resolve-web-targets`) rather than by a
job-level `if:`, and that is load-bearing: a job-level `if:` is evaluated before
the environment is attached, so `vars.` there only ever sees **repository**
variables. An environment-scoped setting read that way would silently resolve to
empty.

Like every job in this workflow that reads Production-environment config,
`resolve-web-targets` declares `environment: Production` and so can park at the
environment gate the same way any other job can — see [The watchdog](#the-watchdog)
below for what that looks like and how it clears.

Production-environment config this needs:

| Name                     | Kind | Purpose                                                                    |
| ------------------------ | ---- | -------------------------------------------------------------------------- |
| `WEB_DEPLOY_TARGETS`     | var  | The switch above. Absent is fine — it means `railway`.                      |
| `RAILWAY_WEB_SERVICE_ID` | var  | The Railway `web` service. Required before targeting railway.               |
| `RAILWAY_WEB_ORIGIN`     | var  | Direct `https://*.up.railway.app` smoke origin; custom domains are rejected. |

### Web response retention and out-of-memory recovery

Public catalogue requests pass through a small Node HTTP preload before Next's
standalone handler. It limits active renders across IPs and user agents, including
HTML and RSC requests in every locale. The default is 16 concurrent renders with
no waiting queue. `WEB_PUBLIC_RENDER_MAX_CONCURRENCY` accepts 1–256; invalid values
use 16. `WEB_PUBLIC_RENDER_TIMEOUT_MS` accepts 1–60000 and defaults to 10000 ms.
Climb views and lists, setter pages, profiles (including statistics), playlists
and gym pages share that budget. Health, authentication, APIs, app traffic and
static assets are exempt. Both the web container and Railway check `/api/health`.
The crawler rules in `/robots.txt` depend on the public spray wall catalogue.

Search and archive crawlers share up to **eight of the 16 renders** per web
process, across IPs, agents, routes and locales. A crawler over its allowance gets `429` with
`Retry-After: 10` and `no-store`. This happens before Next starts work.
The shared capacity and heap checks take precedence and still return `503`.
`WEB_PUBLIC_CRAWLER_MAX_CONCURRENCY` accepts 1–256, defaults to 8 and is
capped at the process maximum. Setting it to the process maximum disables
the separate allowance.

The preload matches self-declared indexers in the User-Agent. This is a
load control only. Share previews, user-triggered AI fetches and production
probes fall outside the crawler allowance. Check `activeCrawlers`, `peakCrawlers`, `crawlerMaximum` and
the change in `crawlerRejected` on one replica in `[PublicPageLoadGuard]`.
Compare that change with `capacity` and `pressureRejected` to distinguish
crawler throttling from overload.

Anonymous board climb views (`/b/{board}/{angle}/view/{climb}`, including
locales, HEAD and RSC) share **six of the 16 renders** per process across all
clients. This leaves two slots for other traffic even when eight unrelated
crawler renders are running. Catalogue climbs, board lists and board roots
stay outside this limit. A declared crawler fetching an anonymous board climb
counts against both limits. After the global checks, the crawler check runs
first, then the board check. Either rejection returns the same uncached `429`
and 10-second retry hint. No rejected request occupies a slot.

The preload treats a nonempty legacy session cookie (including numeric chunks)
or a Boardsesh login or bridged session cookie as a scheduling hint only.
Cookies can be forged. The normal session and visibility checks still run,
and the process and crawler limits still apply. No board HTML is cached here.
`WEB_ANONYMOUS_BOARD_MAX_CONCURRENCY` accepts 1–256, defaults to 6 and is
clamped to the process maximum. Set it to the process maximum to disable the
extra limit. Watch `activeAnonymousBoards`, `peakAnonymousBoards`,
`anonymousBoardMaximum` and the change in `anonymousBoardRejected` per process
beside `capacity` and `pressureRejected` during a burst.

A full budget answers `503`, `Retry-After: 5` and `no-store`, without entering
Next or setting cookies. A render deadline does the same before headers; after
streaming starts it closes the response, which reaches Next's cancellation hook.
A slot is released only after both the response terminates and the original
handler settles. A hung backend cannot return a slot by merely closing a socket.
The normal Next standalone bootstrap and its SIGTERM draining remain in charge.

On 2026-11-25 UTC, Railway MCP read-back verified
`boardsesh-web` / `production` has `deploy.drainingSeconds: 10`; it was previously
absent. This configuration applies on the next deployment. No redeployment was
triggered for that setting change, so the read-back is not evidence that the
currently running deployment has activated the new drain window.

The guard also stops admission at 70% of V8's actual heap limit and resumes at
60%, independent of the larger container memory ceiling. Every 30 seconds of
activity it emits one `[PublicPageLoadGuard]` aggregate with counters, active and
peak renders, heap usage/limit, pressure duration and event-loop p99. It never
records request paths or identities. Pressure that does not recover remains
visible in `pressureMs`; there is no automatic restart concealing retained
objects. Refusing renders can leave V8 idle with collectible objects. The Railway
web image and soak enable `--expose-gc`. After 30 seconds of pressure the reporter
requests an asynchronous major collection at most once a minute, with no overlap.
Check `collectionRequests` and `collectionErrors` alongside `pressureMs`. If heap
stays above 60% after collection, investigate retained objects. Admission stays
closed until measured heap recovers. Without the flag, natural GC still applies.

After five continuous minutes of pressure, the next 30-second report sends
one Sentry error per process and episode with `component=public-page-load-guard`.
The recovery log records the first measurement at or below 60%. Rejection and
collection counts are process totals. Compare their changes on the same replica.

On 17 December 2026 UTC, one web replica rejected catalogue traffic for over
18 hours while health checks still passed. Check the affected replica's
`pressureMs`, `active` and `admitted` alongside Railway HTTP status counts for
`/view/`. If admission stays closed after repeated collections, retain the
aggregate logs and deployment ID. Use the normal production replacement
procedure for the last known good image. Confirm real climb HTML returns 200,
the missing-climb probe returns 404 with CDN no-store, and admissions increase
on the replacement. Watch pressure and 503 counts for 24 hours.

The isolated production soak uses an already-built standalone artifact and the
seeded local database/backend. Build the artifact with the CI Docker web context;
do not run `vp run build` against a developer's active Next cache. Export at least
10,000 distinct real public climb paths to a JSON array, then run:

```sh
vp exec node packages/web/scripts/public-page-soak.mjs \
  --standalone-dir <standalone/packages/web> --paths-file <climb-paths.json> \
  --minutes 60 --requests-per-minute 800 --output <soak-report.json>
```

`DATABASE_URL` and `BACKEND_INTERNAL_URL` must point to loopback fixtures; the
harness refuses configured production database/backend hosts and non-loopback
HTTP fetches. `BACKEND_INTERNAL_URL` includes the full `/graphql` endpoint path.
An isolated Docker run may opt into the Docker host alias with
`--allow-docker-host`. The test-only sampler records natural heap usage every
minute and requests full GC at the start and end of the final 30 minutes.
That keeps forced collections from masking pressure recovery each minute. Both the
pre-GC and post-GC values are recorded. The driver rotates each path through
HTML and Flight over three passes. It rejects redirects and checks the content
type and climb headings for each format. The report counts successful HTML and
Flight responses separately in `renderedClimbs`. Passing requires 60 minutes, no heap
exhaustion, render timeouts, transport errors or 500/502 responses, at most
16 active renders, and at most 64 MiB retained-heap growth over the final
30 minutes. Both retention samples follow a drain of in-flight requests.
Valid climb bodies must reach 90% of the target rate (`renderedRateFraction`).
The attempted rate (`achievedRateFraction`) counts rejections too.
The report records source hashes, optional beta/related-section failures and
Next's final shutdown code/duration. At least half of successful bodies must
include available related content; heap-pressure rejections or a forced shutdown
make the run fail. Stop the producer before judging Next's drain behavior.
A shorter diagnostic run intentionally cannot pass. For local diagnosis add
`--minutes 2 --snapshot-dir <private-ignored-directory>` to capture a drained
post-GC heap each minute. Use a separate standalone directory away from the
typecheck build. Include matching public board-slug URLs for burst testing.
Snapshots may contain secrets. Keep them local, exclude them from artifacts
and delete them after inspecting the retaining paths.
The ordinary HTTP tests separately exercise overload, deadlines and cancellation;
a synthetic HTTP handler alone does not prove production Next retention.

Climb documents default to private/no-store on the browser and shared caches.
A production web process with working purge credentials can give Cloudflare
30 days for eligible anonymous catalogue HTML. Follow the [activation and
rollback procedure](cloudflare.md#public-catalogue-climb-html) before enabling
or scaling this feature. The backend recommendation cache retains candidate
IDs and checks visibility on each origin render.

The `Public page sustained load` Actions workflow runs this check on a fresh
Linux runner with current production web/backend images, the digest-pinned
seeded development database and Redis. It has a 120-minute job limit, including
the 60-minute measurement. Internal PRs that change
`.github/workflows/public-page-soak.yml` trigger it; after the workflow reaches
the default branch, use Actions → Public page sustained load → Run workflow
and select the ref to validate. Ordinary app PRs and schedules do not start it.
Download `public-page-soak-<run-id>-<attempt>` for the canonical corpus,
report, runtime/fixture logs and host/container resource samples, including on
failure. A failed or missing report leaves the sustained-load gate unmet.

For board links under `/b/`, check the board lookup deadline separately.
Next can retry metadata with the same request headers after a page fails.
Keep only a numeric expiry per request and slug so retries share the original
three seconds. On Node 22, keeping an `AbortSignal.timeout()` signal in this
map can retain a completed render even after the timeout fires. Node's timeout
registry holds a timer whose async context reaches the headers. The headers
then keep the signal reachable through the weak map, preventing cleanup.
Run `vp test run --project web --reporter=agent board-lookup-deadline.test.ts`
to check collection and the remaining retry budget when changing this code.

The web-local [Next 16.4.6 patch](../../packages/web/patches/next@16.4.6.patch)
releases request state from closed responses. Next's response adapter registers
close callbacks with `once`, including its CJS, ESM and bundled production
implementations. The generated App Router page and API-route templates also
register their raw response hooks once: those hooks bypass the response adapter
and feed `AfterContext` directly. Keep both CJS and ESM templates covered when
upgrading Next. Every raw response hook invokes callbacks immediately when the
response is already closed, preserving the original response as their receiver.
Aborted route loading and stale-cache background rendering can reach this case;
registering another event listener would wait for a close event that already ran.
New work units first registered with `after()` after closure retain Next's
existing render/action phase. This patch preserves that upstream behavior and
does not modify `AfterContext` internals.
Previously, callbacks remained attached after close and could
keep `AfterContext`, work-unit stores and render/fetch state alive whenever
another owner retained the response. A controlled test holding 100 closed
responses retained all 100 request graphs before the change and none afterwards;
callback order, `after()` tasks and fetch-metric cleanup were preserved.

In the production Turbopack App Router renderer, the patch also replaces the
lazy stack of the successful render's cache abort reason with a fixed string.
The signal still aborts with the original Error type and message. Failure stacks
are unchanged. V8's unformatted stack held the Node Immediate receiver, whose
queue links reached other requests' async stores. A long-lived socket retaining
one render could therefore keep many completed responses alive. In a two-minute
local board-slug burst at 2,400 attempts/minute, the second drained snapshot
showed 898 responses on that chain before the change and zero after it. This
reproduces a retention mechanism locally. No production heap was captured.
On Next upgrades run the installed-renderer retention fixture and repeat the
soak before removing the patch or changing the runtime variant.

The same patch removes a duplicate upstream-response abort listener from the
HTTP proxy. Its common cleanup already destroys that response on downstream
close. The pre-response abort hook remains and is one-shot. This removes the
extra listener on the `/monitoring` tunnel without increasing EventEmitter
limits. Regression coverage exercises normal delivery, gzip, client disconnects
and upstream errors. When upgrading Next, verify these lifecycle contracts
against the installed package before retiring the patch. Keep web-only patches
under `packages/web/patches`; the mobile fingerprint hashes the root `patches`
directory.

Next 16.4.6 includes [the Flight client-abort fix](https://github.com/vercel/next.js/pull/96715)
upstream, so the local patch no longer modifies Flight stream helpers.
It registers a one-shot close callback before React pipes into the destination,
and aborts an unfinished render with the `ResponseAborted` cancellation reason.
Next's existing error handler recognizes that reason and leaves genuine render
errors reportable. Both module formats and every bundled App Router runtime
carry the upstream fix. The installed-package regression test uses real React
Flight rendering and loopback HTTP disconnects,
and verifies that pending components stop rendering after cancellation.

During the 2026-11-23 incident, Railway retained
five `FATAL ERROR: ... JavaScript heap out of memory` messages. Node 22's unset
heap setting resolved to approximately 1,956 MiB, and the pre-crash GC output
reported about 1,830 MiB still used. The container's peak RSS was about 2.55 GB,
below its 4,000,000,000-byte limit. The temporary service variable
`NODE_OPTIONS=--max-old-space-size=2560` added headroom during investigation;
it is not the retention fix. Restore the prior unset value after verifying
the repaired build. Old-space limits are in MiB and do not include all process
memory. Leave room for young-generation memory, native allocations and buffers;
see [Node's memory-limit guidance](https://nodejs.org/download/release/latest-v22.x/docs/api/cli.html#--max-old-space-sizesize-in-mib).

For a repeat incident:

1. Read the failed deployment's fatal line and GC output. Separate a V8 heap
   failure from a container memory-limit kill and database-read timeouts.
2. Check `NODE_OPTIONS`, the actual runtime heap limit, container memory usage
   and HTTP error rate before changing a limit. A green `/api/health` alone
   does not establish that database-backed pages work.
3. After a variable change, follow its exact deployment ID to `SUCCESS` and
   verify the live health response's deployment and release identities.
4. Verify closed responses no longer retain render-close callbacks, then
   observe memory and 5xx responses under real traffic across the prior failure
   interval. The observed restarts were roughly 18–20 minutes apart. Continued
   growth needs retention investigation, rather than repeated limit increases.
   Verify the deployment after restoring the prior `NODE_OPTIONS` value too.

The same incident emitted `MaxListenersExceededWarning` for 11 `close` listeners
on individual responses. A bounded runtime capture located the warning in
Next's `httpxy.handleResponse → Readable.pipe → ServerResponse.once` proxy path.
That stack identified the threshold crossing; it did not prove an accumulating
proxy leak. A local proxy/compression/Sentry experiment reproduced warnings
without accumulating responses, while the separate render-state experiment
established the retained callback edge. Do not globally increase listener
limits or describe warning suppression as an OOM fix. Prefer a bounded warning
stack and allocation sample; close any diagnostic inspector and remove temporary
hooks afterwards. Heap-object queries can trigger full GC. A near-limit full
heap snapshot needs additional memory and can interrupt the service.

## Railway deploy identity and automatic recovery

Both Railway services use `.github/actions/railway-redeploy`. Before changing
anything, the action finds the latest successful deployment, verifies that its
`meta.image` exactly matches the image the workflow just built, and snapshots
the deployment IDs already present. This catches a web/backend service-ID swap
before it can mutate production. Application sleeping must remain disabled for
both services; the action refuses a `SLEEPING` baseline because it cannot prove
which sleeping deployment is the current rollback target. The action accepts
uppercase or lowercase UUID hex and normalizes service IDs to lowercase before
passing them to Railway's case-sensitive operations.

The action downloads the immutable Railway CLI v4.66.0 Linux X64 release asset,
checks its reviewed SHA-256 digest before extraction, and runs
`redeploy --from-source`; plain `redeploy` reuses the prior deployment snapshot
and does not resolve a moved image tag. The CLI must return its exact reviewed
JSON acknowledgement; a timeout, command failure, or malformed response emits
a dedicated reconciliation error, skips smoke, and stops without guessing
which deployment to recover. After a confirmed trigger, the action accepts
exactly one new deployment, verifies the same image, locks that
deployment ID, and polls only that ID. It requires three consecutive `SUCCESS`
list reads before returning so a delayed concurrent deployment cannot hide
behind an early success. Railway marks a queued deployment `CANCELLED` when a
newer one supersedes it, so exactly one superseded queue entry sitting beside
exactly one live successor counts as one redeploy, not two: the action ignores
the cancelled row and locks the live successor, and the post-lock fence ignores
it too. A cancelled row with no live successor visible is quarantined by ID
across the next polls and, if nothing succeeds it, fails without automatic
recovery — the successor may simply not be visible yet, and a rollback then
would race it. Two cancelled rows, multiple live new deployments, a cancelled
locked deployment, or an unknown status fail closed without automatic recovery.
Three consecutive read failures or a timeout before an exact lock do the same;
after a validated exact lock, they may enter the verified rollback preflight,
which rechecks that deployment as the sole newest row before mutating. CLI and
GraphQL calls have their own timeouts, and failure logs never dump raw production
output into GitHub.

After a confirmed trigger, transport failures while reading the deployment list
get three bounded tries. A readable list with a wrong image, timestamp,
identity, or candidate count is an identity failure and is not retried: waiting
for the rows to change could make the workflow adopt a different deployment
than the one it triggered.

Once the action has locked the exact new deployment ID, a known failed terminal
status, bounded read failure, timeout, or hard smoke failure can restore the
captured deployment through the shared `railway-rollback` action. If the
trigger response is ambiguous, the locked identity changes or disappears, the
locked deployment is cancelled, or no sole safe ID can be locked, recovery
deliberately stops instead of guessing; reconcile the service in Railway before retrying.
The helper requires Railway's
`canRollback=true`, requires the failed deployment to remain the sole newest
deployment, sends the project token with `Project-Access-Token`, and calls
Railway's Boolean rollback mutation once. It then discovers exactly one
post-mutation deployment and verifies its exact scope and target image before
requiring Railway to report that ID as both latest and solely active.

The preflight refuses visible in-flight or intervening successful deployments,
and post-mutation polling refuses any new concurrent ID. Railway does not offer
an expected-current compare-and-swap on this mutation, so do not start a manual
Railway deploy while the production workflow is running. A dashboard mutation
that lands in the final read/mutation race can make both deployments start; the
workflow detects the extra ID and stops, but cannot atomically prevent it.
The exclusion window begins when **Capture the last-known-good Railway
deployment** starts, not when the later CLI trigger runs, and lasts until the
action finishes or the reconciliation steps below declare the service quiet.

### Ambiguous trigger reconciliation

If **Trigger Railway redeploy from the configured image source** times out,
fails, or returns anything except the exact success acknowledgement, Railway
may still have accepted it. The action deliberately does not guess at a new ID
or fire a rollback mutation in that state.

1. Do not rerun the workflow. For web, set `WEB_DEPLOY_TARGETS=none`. Do not
   merge another production change; cancel only runs that are still queued and
   have not entered migration or deployment.
2. Open the affected Railway service's deployment list. Use the capture step's
   timestamp, previous deployment ID, and baseline IDs to identify every row
   created after capture, including `CANCELED` or `CANCELLED` rows.
3. If there is no post-capture row and the service is quiet, clear the web hold
   if applicable and rerun the failed workflow.
4. If there is exactly one live post-capture deployment, verify its service,
   environment, image, and commit, wait for it to finish, then run the same
   public smoke manually. Roll it back from the Railway dashboard to the
   captured previous deployment if any identity or smoke check fails.
5. If multiple live rows exist, the image is unclear, or the service is still
   changing, use Railway's dashboard to restore the captured previous
   deployment. Wait until it is the sole active successful deployment before
   clearing the hold or retrying CI.

The live smokes use the same recovery path. They bind both Railway's deployment
ID and the image's immutable `github.sha`. The backend smoke requires the exact
identity, a healthy `/health` response, the shipped GraphQL schema, and both
board-render cache paths. Postgres reachability is diagnostic data in `/health`;
a required Redis disconnect is unhealthy. Smoke makes up to 12 attempts at
five-second intervals before a persistent failure restores the prior backend. A
web mismatch or functional smoke failure restores the prior web deployment,
verifies the restored service's functional surfaces, and then turns the job red.
That rollback is unconditional. While Vercel still served www the web smoke was
a shadow signal and a failure only posted a warning; Railway is the live origin
now, so a failed smoke must actually restore the last-known-good deployment.

### Private server traffic

`BACKEND_INTERNAL_URL` selects server-only GraphQL traffic. The URL resolver
converts its WebSocket scheme to HTTP for server requests; browsers keep the
public WebSocket endpoint. Public media and board-image URLs must use
`getPublicBackendHttpUrl` so private hostnames never escape into client assets.
The backend listener supports the hosting platform's private IPv6 network.
Check current service configuration before changing routes or replica counts;
historical deployment IDs and short observation windows are not capacity gates.

### Single replica (web)

The Railway web service runs **exactly one replica**. Next's
`unstable_cache` and `revalidateTag` are per-instance: a second replica would
serve its own divergent cache, and a `revalidateTag` on one would leave the
other stale with nothing to reconcile them. Keep it at one replica until a Redis
`cacheHandler` exists (#4658). Scale the backend horizontally instead — it is
stateless and coordinates through Redis.


### Railway custom-domain verification (learned the hard way, 2026-09-01)

Railway attaches a custom domain only after TWO records exist, and its API
reports only one of them:

1. The CNAME (`www` → `<target>.up.railway.app`) — the only record
   `domain-status` ever lists. Behind the Cloudflare proxy it is invisible to
   Railway's checker, but that does not matter given record 2.
2. An ownership TXT: `_railway-verify.<host>` = `railway-verify=<token>`,
   shown **only in the Railway dashboard's domain panel**. Without it the
   domain sits at `verified: false` forever — while `domain-status` shows the
   DNS as `PROPAGATED` and the certificate as `VALIDATING_OWNERSHIP` with no
   error. The certificate may even be issued and waiting; the host simply
   never attaches, and Railway's edge serves `Application not found` (404)
   for the hostname.

TXT records pass through the Cloudflare proxy, so the domain verifies with
the proxy ON: no DNS-only toggle is needed, and the proxied flip is safe once
the TXT exists. Add the TXT (and confirm `verified: true`) BEFORE merging any
origin-flip PR, and never delete the `_railway-verify.*` records — `www`,
`updates` and `ota` each keep one.

## Deployment teardown (draining)

Railway's draining time — the gap between SIGTERM and SIGKILL on the outgoing
deployment — [defaults to **0 seconds**](https://docs.railway.com/deployments/deployment-teardown#draining-time).
Both signals arrive together, so an old replica is killed with requests still in
flight and the caller gets a severed response. Behind the Cloudflare proxy that
surfaces as a **504**, which is how this was found: a mobile sign-in against
`POST /auth/native/credentials` failed during a backend cutover.

`drainingSeconds` is set in config-as-code for both services:

| Service | File | Value | Force-exit timer |
| --- | --- | --- | --- |
| `boardsesh-backend` | `railway.toml` | 15s | 10s (`FORCE_SHUTDOWN_TIMEOUT_MS`) |
| `boardsesh-web` | `railway.web.toml` | 10s | none (Next owns the handler) |

**It must be an unquoted number.** `railway.schema.json` types the field as
`{"type": "number"}`. The prose docs at docs.railway.com show it quoted
(`"drainingSeconds": "10"`), contradicting their own schema — a string risks
being rejected and silently restoring the 0s default, which looks identical to
having configured nothing. `shutdown.unit.test.ts` fails on a quoted value.

Backend draining must stay **above** `FORCE_SHUTDOWN_TIMEOUT_MS`
(`packages/backend/src/shutdown-timing.ts`). Railway SIGKILLs once the window
closes, so a force timer above it would never fire and the process would die
mid-flush instead of exiting on its own terms. That invariant is pinned by a
test.

### Stop accepting before the slow teardown

`packages/backend/src/index.ts` starts `httpServer.close()` **first**, then tears
down the WebSocket server, then awaits the HTTP close. The order is deliberate.

`wss.close()` does not resolve until every client is gone — the server is
attached with `options.server`, so `ws` waits on `clients.size` — and a peer that
never answers our close frame keeps it pending past `FORCE_SHUTDOWN_TIMEOUT_MS`
(ws only abandons the close handshake after 30s). With the listener closed after
the WebSocket teardown, the force exit therefore fires first and the process
spends its whole final 10s still accepting HTTP requests it then severs: the very
failure draining exists to stop.

`close()` stops the listener but its callback waits for open connections, so
starting it early costs nothing. There is deliberately **no**
`closeIdleConnections()` call: `close()` is documented to close "all connections
… which are not sending a request or waiting for a response", with a v19.0.0
change note of "The method closes idle connections before returning"
([nodejs.org](https://nodejs.org/api/http.html#serverclosecallback)), and we pin
Node 22. If a future Node reverses that, re-add the call and delete the test that
asserts its absence.

A successful graceful shutdown logs `HTTP server closed` and `Database pools
closed`. If those never appear, the window is not being honoured.

### The web service relies on Next's own handler

Next registers its own SIGTERM handler
(`dist/server/lib/start-server.js`), which calls `server.close()` and then
`nextServer.close()`, `flushAllTraces()` and `process.exit(143)`. Because Node
closes idle connections on `close()`, that settles once in-flight renders finish,
so the web replica drains and exits on its own inside the window.

Next calls `server.closeAllConnections()` only when `isDev`, and the generated
standalone `server.js` runs with `isDev: false` — but that is correct for
production: `closeAllConnections()` would kill *active* requests for a fast dev
restart, which is the opposite of draining. No custom handler is needed, and
writing one would mean owning the entrypoint (`NEXT_MANUAL_SIG_HANDLE` plus a
hand-written server) since the standalone `server.js` is generated at build time.

### No overlapSeconds

`overlapSeconds` (the other teardown knob) keeps both deployments serving at
once. It is deliberately unset. With the C15 code defaults, the two backend
replicas use 2 x (`DB_POOL_MAX` 5 + the 2-connection admission pool +
`PGBOSS_POOL_SIZE` 2) = 18 connections. On a 15 s drain, the full-fleet ceiling
is 87 while the web service's explicit `DB_POOL_MAX=10` is unchanged; setting
the separate web cap to 4 lowers that ceiling to 81. Both fit under the 97
non-superuser slots of `max_connections=100`. The homelab sync runners still
set `max: 5` in code and ignore `DB_POOL_MAX`, so a cap of 3 needs a separate
code follow-up before relying on the 57 steady / 75 draining projection.
PgBouncer remains parked; see
[db-connectivity.md](db-connectivity.md#pgbouncer-parked) for why and when to
revisit it. Railway only sends SIGTERM once the replacement deployment is
already healthy, so there is no capacity gap for overlap to cover; draining
alone addresses the severed-request case.

## Hosting migration compatibility

The September 2026 Vercel-to-Railway move is complete. Railway is the only
production web deployer; the old dual-deploy and DNS rollback procedures are
retired. Use the [current rollback runbook](#rollback-runbook-web-on-railway)
for an incident.

A future hosting move must preserve session and provider identity, public
canonical URLs, localized routes, API contracts, share images and mobile app
association files. Verify the candidate origin directly before routing traffic;
DNS, redirects or cached www responses cannot establish deployment identity.
Keep the current authentication secrets and provider callback configuration
consistent across the transition, and verify an existing browser session still
works afterward. Public and server-only backend routes remain separate.

The apex redirect and www DNS are managed by [Cloudflare](cloudflare.md).
Cloudflare origin changes must follow a verified deployment, with cache policy,
TLS, health, error rate, database connections and rollback readiness checked.
No completed historical measurement substitutes for those checks on a new move.

## Rollback runbook (web on Railway)

After same-origin Next assets ship, choose only a rollback image with production
retained-asset support. A pre-compatibility image cannot serve missing chunks for
cached HTML or open tabs. Keep that floor even when restoring a CDN asset prefix;
see [the retained asset contract](static-assets.md#retained-nextjs-build-assets).
The automated path proves its exact rollback deployment before ready image aliases
move and again before redeploy. A held build still runs the alias proof using the
actual Production service ID and origin variables.

> **Order matters, and nothing enforces it.** Set the hold **before** you roll
> back in the Railway dashboard. `check-rollback` used to read Vercel's Instant
> Rollback state and refuse to promote over a mitigation; Railway exposes no
> equivalent signal — a dashboard rollback leaves the service's configured image
> on `:production`, which is exactly what the next run repoints — so a merge to
> `main` will redeploy straight over your mitigation if the hold isn't set.

1. **Hold.** Set `WEB_DEPLOY_TARGETS=none` so further pushes to `main` stop
   shipping web images while you work. The GHCR image still builds and pushes
   every run; `notify-web-held` pings Discord so the hold isn't silent.
2. **Dashboard rollback.** Railway → the `web` service → Deployments → pick the
   last-good deployment → Rollback. This is the same `deploymentRollback`
   GraphQL mutation the automated recovery uses after a failed redeploy or hard
   smoke.
3. **Belt-and-braces.** If the dashboard rollback isn't enough — the bad image
   is still tagged `:production` in GHCR — retag a known-good digest and
   redeploy:
   ```
   docker pull ghcr.io/boardsesh/boardsesh-web:sha-<good>
   docker tag  ghcr.io/boardsesh/boardsesh-web:sha-<good> ghcr.io/boardsesh/boardsesh-web:production
   docker push ghcr.io/boardsesh/boardsesh-web:production
   railway redeploy --service "$RAILWAY_WEB_SERVICE_ID" --yes --from-source
   ```
4. **Fix forward.** Revert the offending commit on `main` and let CI build and
   ship the corrected image, then clear the hold.

There is no longer a second origin to fall back to: the Vercel deployment that
served as the warm rollback during the cut-over window is gone. Steps 2 and 3
above — the dashboard rollback and the immutable `:sha-<short>` retag — are the
web rollback levers.

## Measure deployment time

Run `vp exec tsx scripts/deploy-timings.ts 30` with a GitHub login that can read
Actions. It returns JSON for the latest 30 successful main pushes that shipped
a service and the 30 before those. The median target is below 300 seconds.
Compare equivalent service lists and check the slowest 10% as well. The report
lists failed, cancelled and no-deploy runs separately.

The clock starts when GitHub creates the workflow run (the closest available
proxy for push time). It stops when the last deployment or mobile verification
job completes. Job timings include queue time, duration, completion offset and
individual steps in seconds. Use the last completion offset rather than adding
parallel jobs. The final job time includes follow-up work like notifications.
Partial retries count from the original run creation time.

The December 18 baseline through [run 50193737388](https://github.com/boardsesh/boardsesh/actions/runs/50193737388)
was 1,055.5 seconds at the median and 1,716 seconds at p90. One of 30 shipped
in under five minutes. Measure another 30 after rollout before claiming a win.

The web context keeps all workspace manifests for the frozen install and copies
only the web dependency tree into the source layer. GitHub-hosted runners discard
the VM after the job, so they skip Buildx removal. Persistent runners still
remove the local builder reference. The migration job installs the database
workspace and its dependency tree. It runs the connection and migration checks
on every eligible release. Railway summaries show observed state transitions
and the final confirmation time, including time waiting for the platform.

## Benchmark Next asset publication

`benchmark-next-static-assets.yml` is a manual, main-only benchmark on a
GitHub-hosted runner with the existing Production storage credentials. Run it
after the workflow has merged; the Production environment permits only `main`.
Choose an immutable digest of `ghcr.io/boardsesh/boardsesh-web` whose Next assets
have already passed production publication. The default is the 284-file image
used for the November 17, 2026 timing investigation.

The workflow extracts `.next/static` without starting the image. It first proves
that every object already exists with matching bytes and metadata through signed
S3 reads. It then calls the production publisher with four workers at 5, 10, 20,
20, 10, and 5 request starts per second, retaining all storage, hash, caching and
CORS validation. For the default image, allow approximately 19 minutes. Choose
a quiet period without another asset publisher running for comparable results.
The run summary and `next-static-benchmark-*` JSON artifact record the
measurements; partial results are retained on failure.

This performs conditional `PUT` requests with `If-None-Match: *`, which should
return 412 for these existing objects. It never overwrites or deletes objects.
If an object is deleted after preflight, the conditional upload can recreate the
same immutable bytes; the benchmark stops when it detects a created object,
unexpected request errors or retries. The measurements cover an already-published
asset set, not first-upload propagation. The workflow does not promote an image,
deploy an application, or change the production rate.

The Production variable `NEXT_STATIC_REQUESTS_PER_SECOND` accepts `10` or `20`.
Unset it to restore the default of five. Other values also use five. Before
raising the limit, check the retained benchmark and test first uploads on an
isolated store and CDN. Verify hashes, metadata and headers on both CDN requests.
During publication the first retry lowers the shared rate to five for the rest
of the job. Reset the variable on throttling or verification errors. Integrity
failures still block image promotion.

## Where the images are built

`build-web` and `build-backend` run on GitHub-hosted runners, like every other
job. The `DEPLOY_RUNNER_LINUX` wiring is still in the workflow (unset, the
default, means `ubuntu-latest`) but nothing legal can be pointed at it: the
bs-ci homelab fleet was retired in September 2026, and the September 2026
capacity review decided against a cloud runner pool. The org moved to the
GitHub Team plan (60 concurrent jobs instead of 20) and ci.yml went from 26 jobs
to 16 instead. The numbers, the rejected options and the queued-age watchdog
that tells us if a deploy ever waits again are in [ci-runners.md](ci-runners.md).

`["self-hosted","bs-ci"]` is no longer a legal value for this variable; the
labels match nothing.

The homelab deploy path for `boardsesh-worker` images (see
[`docs/operations/homelab-deploys.md`](homelab-deploys.md)) is a separate trust domain
from the retired CI fleet above: it dispatches to a runner in a different,
private repo rather than running self-hosted jobs here.

### Why a second variable

`CI_RUNNER_LINUX` routes CI. This is deliberately separate, because the two are
different decisions: moving CI between runner pools must not silently move
where production images are built, and taking the deploy builds off a pool
after a security review must not cost the CI speedup. The separation carries
over unchanged to any future cloud pool.

### The former persistent-BuildKit design

`scripts/ci/ensure-buildkitd.sh` + `scripts/ci/buildkitd.toml` implement a
BuildKit daemon that outlives an ephemeral job, so `--mount=type=cache`
survives between deploys — the pnpm store, and Turbopack's build database for
`next build`. It attaches with buildx's `remote` driver, **not**
`docker-container`: `docker/setup-buildx-action`'s post step runs
`docker buildx rm`, which under the docker-container driver would delete the
shared daemon and its cache. The scripts are retained but unused until the
runner variable is removed. `scripts/__tests__/ci-self-hosted-secret-boundary.test.ts`
still holds the invariant that routed jobs may carry only `GITHUB_TOKEN`
(with the named `build-web`/`build-backend` allowlist), while `DATABASE_URL`
(`migrate`) and `RAILWAY_TOKEN` (every deploy job) stay GitHub-hosted.

### If a runner destination ever wedges a deploy

`runs-on` resolves at dispatch, so a queued job whose labels never come online
holds the `production-deploy` concurrency group (`cancel-in-progress: false`)
and every later push queues behind it silently — `notify-failure` never fires
because nothing failed. `production-deploy-watchdog.yml` cancels a run parked
that way after 45 minutes without job progress, escalating to force cancellation
when needed. Replacement dispatches are limited to one per head SHA.
`ci-lane-watchdog.yml` is the earlier signal: every 15 minutes it posts to
Discord when a deploy or OTA job has been queued longer than 5 minutes. Both
watchdogs key on **queued age**, never on registered-runner counts — an on-demand
pool legitimately has zero registered runners while idle. Any future
self-hosted destination needs its own queued-age health failsafe.

## Migrations stay backward-compatible

A rollback reverts the running web image, never the database — `migrate` has
already run against the new schema and there's no down-migration. During any
redeploy window, the previous image and the new schema have to coexist, so
every migration must be additive: add columns and tables before code reads
them, keep old columns until no deployed image still references them, and
split destructive changes across releases. If a change can't be made
backward-compatible, it can't be rolled back by image alone.

Migration `0265_privacy_reconcile_tick_tombstones` ran in production on
2026-10-12 at 06:47:17 UTC: it removed 0 tick stamps and remapped 3 session
policies to `unlisted`. Never roll the backend back to a build from before
#6345: an older backend reads an `unlisted` session as open, so those sessions
would be listed in Climbing, nearby discovery and the global comment feed.

Once migration `0275_drop_sync_deletion_stream_columns` has run, never roll the
backend back to `549969d683` or any other build containing #6339's code
(`5f8f9bace2`, live 2026-10-13 from 01:56 UTC until #6431 deployed). Its
`syncDeletions` page query names `stream_at` and `is_membership_withdrawal`,
which `0275` dropped, so every deletion sync would fail. Any build from #6431 on
is a safe target. See [sync-deletions-cutoff.md](../data/sync-deletions-cutoff.md).

### Credential cutoff rollback floor

BA-04 PR 2 (#7420) makes every backend reader refuse a credential stamped
before the climber's last password reset, change, set or deletion
([better-auth-migration.md](../auth/better-auth-migration.md), "Credential cutoffs").
An older backend ignores `auth_subject_cutoffs.generation`, so rolling back below
it brings every session that a reset ended back to life, and no code can stop it.

- **The floor is the merge commit of #7420.** Record its SHA here when it merges:
  `floor: (not merged yet)`.
- **It binds once any cutoff row exists.** Check on the standby:
  `SELECT count(*) FROM auth_subject_cutoffs;` Zero means no staged writer has run
  and any build is still a safe rollback target. One or more means never deploy a
  backend build older than the floor.
- **Below the floor is never the rollback.** To undo PR 2's behaviour, set
  `AUTH_CUTOFF_ENFORCEMENT=observe` on the backend service: readers then admit
  what only a cutoff refuses, as the build before did. The backend refuses to
  start with `observe` while any `CURRENT_STORE_*` writer mode is on, so turn
  those modes back to `legacy` first.
- Never delete cutoff rows to make a rollback safe. They are the record of who
  was signed out.

## Required GitHub configuration

Web-specific config lives in the **Production** GitHub environment alongside
the backend and database secrets. This is what the workflow reads for the two
web deploy targets:

| Name                       | Kind   | Purpose                                                                          |
| --------------------------- | ------ | --------------------------------------------------------------------------------- |
| `WEB_DEPLOY_TARGETS`        | var    | `railway` (or unset) / `none` — see the table above.                             |
| `DEPLOY_RUNNER_LINUX`       | var    | Where build-web/build-backend run. Unset = `ubuntu-latest`; see "Where the images are built". |
| `RAILWAY_WEB_SERVICE_ID`    | var    | The Railway `web` service. Required before targeting railway.                    |
| `RAILWAY_WEB_ORIGIN`        | var    | Direct `https://*.up.railway.app` smoke origin; custom domains are rejected.     |
| `RAILWAY_TOKEN`             | secret | Production-environment Railway project token used by both verified deploy paths. |
| `NEXT_PUBLIC_WS_URL`        | var    | Backend WS URL baked into the web image.                                        |
| `NEXT_PUBLIC_POSTHOG_KEY`   | var    | Public PostHog key baked into the web image. Client analytics goes dark without it. |
| `NEXT_PUBLIC_APP_STORE_PROVIDER_ID` | var | App Store provider id (digits) baked into the web image for the `pt` param on App Store links. Empty is harmless: links carry `ct` and `mt` only. |
| `NEXT_PUBLIC_META_PIXEL_ID` | var | Meta Pixel id (digits) baked into the web image. Unset: no Meta script loads. See [ad pixels](../analytics/analytics-consent.md#ad-pixels). |
| `NEXT_PUBLIC_REDDIT_PIXEL_ID` | var | Reddit Pixel id (`a2_…`) baked into the web image. Unset: no Reddit script loads. |
| `SENTRY_AUTH_TOKEN`         | secret | Source-map upload during the web image build.                                    |
| `SMOKE_KIOSK_GYM_SLUG`      | var    | Fixture the post-deploy smoke reads.                                             |
| `SMOKE_EMBED_BOARD_UUID`    | var    | Fixture the post-deploy smoke reads.                                             |

### Runtime variables on the Railway web service

The table above is **build-time** configuration: GitHub reads it, and the
`NEXT_PUBLIC_*` entries are inlined into the web image as it is built. Anything
set on the Railway `web` service itself is **runtime** configuration — read per
request, changeable without a rebuild.

| Name                        | Kind | Purpose                                                                                     |
| --------------------------- | ---- | ------------------------------------------------------------------------------------------- |
| `SUPPORT_MONTHLY_LINKS_AUD` | var  | Monthly Stripe Payment Links in AUD on `/support`, as a JSON list (below).                  |
| `SUPPORT_MONTHLY_LINKS_USD` | var  | The same list in USD.                                                                       |
| `STRIPE_DONATE_URL`         | var  | One-off Stripe Payment Link in AUD on `/support`. Unset hides it.                           |
| `STRIPE_DONATE_URL_USD`     | var  | One-off Stripe Payment Link in USD on `/support`. Unset hides it.                           |
| `STRIPE_BILLING_PORTAL_URL` | var  | Stripe customer-portal login link, shown to monthly supporters as "Change or stop it".      |

None of these has a `NEXT_PUBLIC_` prefix, on purpose. A prefixed name is
inlined at build time, and neither `Dockerfile.web` nor `production-deploy.yml`
passes one as a build arg, so a `NEXT_PUBLIC_STRIPE_DONATE_URL` could never be
set in production at all. `/support` reads them from a server component, so the
unprefixed names resolve from the service environment on every request, and a
change takes effect without a redeploy of the image.

#### The `/support` link contract

Amounts and prices live in Stripe and in the labels typed into these vars.
They never go in the repo, the i18n catalogs, an issue or an analytics event.

- **Monthly lists.** `SUPPORT_MONTHLY_LINKS_AUD` and `SUPPORT_MONTHLY_LINKS_USD`
  each hold a JSON array of 1 to 6 `{ "label": "...", "url": "..." }` objects,
  in the order the buttons show. A label is the amount only, 1 to 40
  characters, written in the currency it charges (`<currency symbol><amount>`,
  with no "/month" or "monthly"). The page wraps it in the localized
  `support.chooser.perMonth` template, so `/es`, `/fr` and `/de` add their own
  per-month wording. Shape:
  `[{"label":"<amount>","url":"https://buy.stripe.com/<id>"}]`.
- **Hosts.** Every Payment Link must be `https://buy.stripe.com/...` or
  `https://donate.stripe.com/...`, with no port or credentials. The portal
  link must be `https://billing.stripe.com/...`.
- **Fail closed.** A value that is not JSON, has the wrong shape, or carries
  one URL that fails the host check is treated as unset. A monthly list is all
  or nothing: one bad entry hides the whole list rather than linking somewhere
  unintended.
- **Fallback.** With neither monthly var set, `/support` renders the page it
  had before monthly links: GitHub Sponsors up top and the one-off card.
  Setting either monthly var switches the page to monthly first, with "Give
  once" beside it and GitHub Sponsors as the third option.
- **Currency.** The page offers every currency that has a link. It opens on
  USD for a visitor Cloudflare places in the US and on AUD for everyone else,
  with a visible switch. The country comes only from `CF-IPCountry` on a
  request whose last `X-Forwarded-For` hop is a Cloudflare address
  (`@boardsesh/consent/edge-country`, the same ranges the backend trusts; see
  [Cloudflare](cloudflare.md#observe-country-header)). A request that did
  not come through Cloudflare reads as "not the US". `?currency=aud` or
  `?currency=usd` overrides the default, for a post aimed at one audience.
  Because the default differs per visitor, `/support` must never join the www
  HTML edge-cache rule.
- **Attribution.** Every Payment Link gets `client_reference_id=<src>` and
  `utm_source=<src>`, where `src` is the page's own `?src=` lowercased and cut
  to `[a-z0-9-]`, at most 40 characters, and `web-support` when empty. The
  app uses `app-<surface>`, the homepage banner `web-home-banner`.
- **Thank-you state.** Set each Payment Link's after-payment redirect to
  `https://www.boardsesh.com/support?thanks=1` (keep any `src`), and the page
  opens with a short thank-you card.
- **Names.** If a Payment Link asks for a name to credit, make that field
  optional. The page tells givers a name given at checkout may be shown
  publicly, and that leaving it blank gives anonymously.

#### The homepage support banner

`/` (and only `/`) shows a closable banner asking visitors to go monthly on
days 1 to 7 of every month, in UTC: from 00:00 on the 1st up to but not
including 00:00 on the 8th. UTC gives every visitor the same window; in Sydney
it runs from 10 or 11 am on the 1st. The static homepage HTML never includes the
banner. After hydration, the browser reads monthly-link availability from the
uncached public health response, checks the UTC date and remembered preferences,
then loads the banner. With neither `SUPPORT_MONTHLY_LINKS_AUD` nor
`SUPPORT_MONTHLY_LINKS_USD` configured, it stays hidden. Browser back navigation
and returning to the tab refresh those checks. It is a strip fixed to the
bottom of the viewport, so it never moves the hero.

It shows on every visit in the window until closed. A close hides it for the
rest of that month (`supportBanner:closedMonth` in IndexedDB,
`boardsesh-user-preferences`, holding `YYYY-MM`); it comes back on the 1st.
Reaching the thank-you state on `/support?thanks=1` hides it for good in that
browser (`supportBanner:supporter`). The window lives in
`packages/web/app/components/home/support-banner-window.ts`.

`RAILWAY_TOKEN` must be a project token created for the Boardsesh project's
Production environment, not a personal or team API token. The rollback helper
derives and checks its project/environment scope on every use. Rotate it in
Railway first, replace the GitHub Production-environment secret, then revoke the
old token after a green deploy.

## Why only one run moves at a time

```yaml
concurrency:
  group: production-deploy
  cancel-in-progress: false
```

One deploy at a time, and the one that is already executing is never killed —
you do not want a run cancelled between `migrate` and `deploy-web`. GitHub keeps
exactly one run queued behind the group and replaces it with each newer push, so
`detect-changes` baselines off the last **successful** deploy. The surviving run
therefore absorbs every push that was dropped while it waited; nothing is
skipped.

With a usable baseline, changes confined to direct `scripts/__tests__/*.test.ts` suites do not
select a production deploy target. Tests outside that directory keep their explicit exclusions.
Files under `.github/` do not select the website either, except the two actions that redeploy the
Railway services. The exclusion applies per file: runtime changes in the same commit still deploy,
and changes to the production workflow or its detector still select every target.

## The failure mode: a run that holds the group without running

`cancel-in-progress: false` protects a run that is doing nothing just as firmly
as one mid-migration. A job parked in the `waiting` state on the Production
environment gate holds the group for up to 30 days — that is GitHub's approval
timeout, and there is no shorter one. `timeout-minutes` does not help: a job's
clock starts when the job starts, and a parked job never starts.

Two things make this worse than a plain failure:

- **Nothing ships.** Every later push queues as `pending`, GitHub keeps only the
  newest, and main stops reaching production.
- **Nobody hears about it.** The parked run never fails, so `notify-failure`
  never fires and the Discord deploy channel stays quiet. Its own notify jobs
  run under `environment: Production` as well, so the gate silences them too.

This happened in August 2026: run #1337 finished `detect-changes` and
`deploy-app-web`, then parked on `check-rollback` at the environment gate — a
required-reviewer rule had been removed mid-run, and removing it does not
release a deployment already pending against it. Main went two days without a
production deploy and no alert fired.

The OTA lane wedged the same way on 2026-10-24. `mobile-ota-production.yml` run
40105607795, a `release/next` push, finished `publish` and then parked its
`notify-train-deployment` job (a Discord post) at the Production gate for 27
hours. The environment had no reviewers and every earlier run had passed it,
so the cause is unknown. The lane is `queue: max`, so 40 later runs queued
behind it, and the daily stable OTA `tick` and production-deploy's
`promote-mobile-ota` job, which take the same `mobile-ota-production` group,
waited too. Nothing alerted; it was cancelled by hand.

## The watchdog

`production-deploy-watchdog.yml` runs every 15 minutes, one matrix job per lane:
`production-deploy` (this workflow, on main) and `mobile-ota-production` (see
[The OTA lane](#the-ota-lane) below). On production-deploy it cancels a run that
holds the group with at least one parked job, no job `in_progress`, and no job
progress for 45 minutes. Progress means actual job start/completion timestamps;
queued-job timestamps and run `updated_at` changes caused by cancellation do not
reset the timer. Incomplete job lists cannot authorize an idle cancellation.
A job `pending` on another concurrency group does not count as parked: in this
workflow that is `promote-mobile-ota` waiting on the OTA publish lane, which the
`mobile-ota-production` lane watches, and counting it cancelled a deploy that
had waited 45 minutes behind a long publish.

The hold starts when the run's first job is created, not at `run_started_at`.
For a run that queued behind the group, `run_started_at` is the trigger time:
production-deploy run 40208169199 was created at 15:41 and created its first
job at 15:54 on 2026-10-25, and an OTA dispatch created at 05:25 that day only
started at 18:31. GitHub creates a run's jobs once it leaves the queue, so the
earliest job's `created_at` is the real start, and a cancellation can only add
later jobs, never an earlier one. A re-run attempt lists every job, including
the ones it carried over, with the new attempt number and a fresh `created_at`;
the carried-over jobs keep their old `started_at`/`completed_at` (run
39713346612, attempt 2). So the earliest `created_at` dates the attempt there
too. The hold start is never earlier than `run_started_at`, so this can only
delay a cancel. Without a readable job list the watchdog falls back to
`run_started_at`, then the creation time.

The watchdog also cancels any production-deploy run holding the group for six
hours, including runs with executing jobs or migrations. This absolute limit is
measured from the same hold start and applies even if job lists are unavailable.
Pending runs queued behind the holder are never cancellation targets.

Ordinary cancellation gets five minutes to finish. If the run still qualifies,
the watchdog uses GitHub's force-cancel endpoint, which bypasses `always()` job
conditions, then allows one minute to verify completion. Resumed execution stops
an idle intervention; the six-hour ceiling still applies. On production-deploy
that includes a run that reads "every job finished" after the ordinary cancel:
`sync-static-assets`, `build-web`, `migrate` and `deploy-production-backend`
run under `always()` without `!cancelled()`, so they keep going after a cancel,
and a snapshot between `build-web` finishing and `migrate` being created reads
the same way. Force-cancelling there could kill `migrate`, so the watchdog
leaves it and the ceiling is the backstop. A cancellation request being accepted
is not reported as recovery: the run must actually reach `completed`. Cancellation stages share an eight-minute budget and all API calls
have bounded timeouts within the watchdog's ten-minute job timeout.

Once completion is confirmed, the queued run can redeploy from the last
successful baseline. If cancellation empties the group, the watchdog refreshes
main's head and deployment history and dispatches a fresh run
so the wedge ends in a shipped commit; it spends at most one dispatch per head
SHA, so a gate that stays broken produces one retry and an alert rather than a
deploy loop.

If the post-cancellation GitHub read or dispatch fails, the next tick re-evaluates
the latest production run. A completed cancellation with no queued/active
successor can trigger the same one-time recovery; it is not forgotten simply
because this tick has no cancellation target. A newer failed or successful run
supersedes that recovery evidence. This also permits one recovery after an
operator cancels a push-triggered deploy; cancelling a manual dispatch consumes
the commit's retry. Recovery-only notifications describe dispatch or deferral,
not a cancellation performed by the current tick. Retry-spent ticks stay quiet.

Executing runs receive an alert after 150 minutes and cancellation at six hours.
Both thresholds are evaluated on the next scheduled check; GitHub schedule delays
can postpone that check. Failed or unconfirmed cancellation fails the watchdog,
reports the blockage, and withholds redispatch until a later check confirms recovery.
Failure notifications can run even when the watchdog step fails. The summary and
notifications only claim a run stopped after completion is observed.

One operator-facing wrinkle: the retry budget cannot tell the watchdog's own
dispatch from your `gh workflow run production-deploy.yml` on the same commit,
because production-deploy declares no dispatch inputs to mark. So a manual
dispatch spends that SHA's retry — if the run you started then stalls, the
watchdog cancels and reports it rather than starting another one.

The watchdog deliberately does **not** declare `environment: Production` —
running under the gate it exists to break would park it too. That also means it
only reads repository-level secrets; if `DISCORD_DEPLOY_WEBHOOK` is scoped to
the Production environment, the notify step no-ops and the job summary carries
the report.

### The OTA lane

The `mobile-ota-production` matrix job watches `mobile-ota-production.yml` runs
on every branch: `release/next` pushes and dispatches on main or `release/next`
all take that group. It shares the cancel machinery above (verified completion,
the five-minute grace before force-cancel, the eight-minute budget, bounded API
calls, dry run) and differs in five rules:

- **Only a job waiting at the environment gate counts as parked.** A run is
  cancelled when at least one listed job is `waiting`, none is `in_progress`,
  and no job has started or completed for 45 minutes, timed from the hold start
  described above. A job `queued` for a runner is left alone: that clears by
  itself, and cancelling it throws away that run's publish. Unlike
  production-deploy, a `waiting` run with no job listed is not a target either:
  a run fresh out of a long queue can look like that, and with no jobs its hold
  start falls back to the trigger time, hours earlier.
- **No six-hour ceiling and no running alert.** Killing an executing publish
  part-way can leave iOS published and Android not, or the production canary
  already unlocked for a publish that never lands. GitHub's own
  `timeout-minutes` (240 on `publish`) already bounds every executing job in
  that workflow; what it cannot bound is a parked job, whose clock never starts.
  The re-check before each cancel stage uses the lane's own rules, so a
  publish that starts while the watchdog is cancelling is never force-cancelled.
- **No redispatch of the stopped run as such.** The lane is `queue: max`, so
  every pending run keeps its place and starts once the group frees. The stopped
  run's own unfinished jobs are not retried, so the Discord report says for each
  stopped run whether `publish` had already succeeded (the October case: only
  the Discord post was lost) or not. The two cases nothing queued would redo are
  re-dispatched once each (see [Recovering stranded work](#recovering-stranded-work));
  for any other run, dispatch the workflow again for that branch unless a later
  run there publishes the same platforms. It cannot read this off the
  parked-job list: a job is created only once its `needs` finish, so a run
  parked at `live-store-runtimes / resolve` lists no `publish` job at all. The
  report also names the run's branch and title, which tells a train push from a
  "Republish … after native build" dispatch.
- **A run left short of `completed` after the cancel is forced.** If, five
  minutes after the ordinary cancel, every listed job has finished, the newest
  at least two minutes ago, and the run still has not reached `completed`, the
  watchdog force-cancels it. With no ceiling, nothing else would ever end it.
  It is safe on this lane because every job after the gate uses
  `always() && !cancelled()`, so nothing new starts once the cancel lands; the
  two-minute quiet window keeps a future `always()` job from reopening the
  production-deploy race above. An empty job list never counts as finished.
- **An unreadable job list turns the watchdog red.** production-deploy's ceiling
  still covers a run whose jobs it cannot read. This lane has no such backstop,
  so a holding run whose job list cannot be read fails the matrix job and is
  named in the job summary. It is not cancelled: without its jobs the watchdog
  cannot tell a parked run from a publishing one.

#### Recovering stranded work

On every tick, after any cancels, the lane checks the last 24 hours for work
that nothing queued would publish, and dispatches it once:

- **A native build's republish** (`Republish <platform> after native build
  (<fingerprint>)`), on the same branch with the same platform and fingerprint.
  This covers a republish that was cancelled and one that failed in its
  "Refuse stale public store evidence" step (it waited past the two-hour
  evidence limit for the lane). Not when its publish job had already succeeded,
  when a newer run with the same name exists, or when an earlier same-named run
  was itself cancelled or failed (so this one was already the retry).
- **The `release/next` tip**, when its own latest run was cancelled or failed
  in that same stale-evidence step, and nothing else for that commit succeeded
  or is still running. Older train pushes skip their publish as superseded once
  the tip moves, so nothing else would publish it, and "Re-run failed jobs"
  would reuse the same stale evidence. The dispatch skips the push-only
  superseded check and still checks the tip. Not when the tip already had a
  dispatched run.

When a retry is spent or something cannot be read, Discord gets the exact
`gh workflow run` command instead and the job goes red. Decisions about runs the
current tick did not stop only notify when they dispatch, or, for a
stale-evidence failure, on the ticks within 30 minutes of it, so a spent retry
does not ping the channel every 15 minutes. A cancel that lands after the tick
that sent it stopped waiting, or one an operator made, is picked up by the next
tick. To cancel a republish or the tip's run for good, cancel the watchdog's
retry too.

**Off switch.** During an incident, stop the lane from dispatching anything:
`gh variable set OTA_LANE_REDISPATCH --body off`. It still cancels parked runs,
and posts each re-dispatch it would have made as the exact `gh workflow run`
command, on the ticks within 30 minutes of the run stopping; that alone does
not turn the job red. Re-enable with `gh variable set OTA_LANE_REDISPATCH
--body on`, or delete the variable. Any value other than `off` leaves
dispatching on.

Not covered: the other workflows that take the `mobile-ota-production` group
(`mobile-ota-backport.yml`, `mobile-ota-promote-staged.yml`,
`r2-frozen-reader-publication.yml` and the stable OTA `tick` job). A run of
those parked at a gate still holds the lane unseen. production-deploy's own
`promote-mobile-ota` job is covered, by the production-deploy lane: if it parks
at its gate, its production-deploy run is the one cancelled.

Decision rules and their tests: `scripts/production-deploy-watchdog.mjs`,
`scripts/production-deploy-watchdog.test.mjs`.

## Runbook: main has not deployed

1. Open the [Production Deploy runs](https://github.com/boardsesh/boardsesh/actions/workflows/production-deploy.yml).
   A run showing **waiting** is parked at the environment gate; one showing
   **pending** is queued behind it and is fine.
2. If a run is parked, either approve its pending deployment or cancel it. The
   queued run starts on its own once the group frees.
3. Check **Settings → Environments → Production** for a required-reviewer or
   wait-timer rule that should not be there. Removing the rule does not release
   deployments already pending against it — cancel those runs too.
4. If no run holds the group and main still has not shipped, dispatch one:
   `gh workflow run production-deploy.yml`. A dispatched run deploys every
   target rather than diffing against a baseline.
5. `Production Deploy Watchdog` → **Run workflow** with **dry run** ticked
   reports what it would cancel without touching anything.
6. If the OTA lane watchdog's re-dispatches are making an incident worse,
   switch them off: `gh variable set OTA_LANE_REDISPATCH --body off`. Re-enable
   with `--body on`, or `gh variable delete OTA_LANE_REDISPATCH`.

### Login-denial rollback floor (BA-04 PR 9a)

Before any web sign-out path writes `auth_session_denials`, deploy PR 9a's
primary denial reader to every backend instance and surviving web admission
path. Both backend primary admission roles and any web primary reader role
must retain SELECT on `auth_session_denials`; the fence verifier checks the web
role explicitly. Record its eventual merge SHA here and in owner runbook #7430 before
writing the first denial. Until that record exists, the SID writer stays dark.

Once a denial exists, the minimum backend rollback build must include PR 9a's
`readHumanSubjectStates` denial query. The older #7420 generation floor does
not read this table and can resurrect an otherwise valid signed-out JWE.
`AUTH_LEGACY_BRIDGE_MODE=off` disables bridge issuance only; primary denial
checks must remain active. Never use a legacy-decoder fallback after an
admission denial or database unavailability.

PR 9a merge SHA: **pending owner merge; SID-denial writers remain unmounted**.
The native-generation reader still has the existing #7420 rollback floor.
