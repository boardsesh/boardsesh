# Expo web deployment: dev /app proxy vs prod subdomain (app.boardsesh.com)

The Expo app's browser target ships in two serving shapes, both gated on
`BOARDSESH_WEB=1`:

- **Development** — Next proxies `/app` to the live Metro dev server.
- **Production** — a standalone static export served at the **root of
  `app.boardsesh.com`** (Cloudflare Pages), published by `production-deploy.yml`'s
  `deploy-app-web` job.

The export's base URL is the only difference between the two shapes, and it is
driven by `BOARDSESH_WEB_BASE_URL` (read by `resolveWebPlatforms` in
`packages/mobile/app.config.ts`, default `/app`). That env var is only read when
`BOARDSESH_WEB=1`, so native builds (flag unset) resolve a byte-identical config
and keep their OTA fingerprint.

PR previews reuse the standalone export at `https://pr-N.boardsesh.com`, on
Cloudflare Pages Free, when app inputs change. They use production login and
backend data. Setup, fork approval and cleanup are documented in
[Expo web PR previews](./expo-web-previews.md).

`/app` on `www.boardsesh.com` is **not** a production surface. Since W-24
(#4438) it is the dev Metro proxy plus the local static bake behind
`vp run dev:mobile:web-static`, and nothing else — see
[Retired: the /app static path](#retired-the-app-static-path-w-24-4438).

## Development: proxy to Metro

`vp run dev:mobile:web` starts Metro alongside Next and sets
`BOARDSESH_EXPO_WEB_ORIGIN` to Metro's origin. `next.config.mjs` then installs
`beforeFiles` rewrites that forward `/app`, `/app/wasm/*`, `/app/:path*`,
`/packages/mobile/*`, and `/assets*` to Metro. `beforeFiles` (not the default
phase) so a stale local export sitting in `packages/web/public/app` can never
shadow the live dev server. The dev export keeps `baseUrl` `/app`.

Metro cold-bundles on every start here (`--clear`), so first paint takes minutes
and can outrun the orchestrator's readiness window on a loaded machine. Set
**`BOARDSESH_EXPO_WEB_READY_TIMEOUT_MS`** to extend it
(`scripts/lib/expo-web-readiness.ts`) rather than assuming the proxy is broken.
The default is 120 s; `vp run test:e2e:expo-web` raises it to 300 s for CI.
The no-Metro-race alternative is `vp run dev:mobile:web-static`, below.

## Scope: what the browser app is

A **locale-neutral, `noindex` utility surface**, not a search or marketing
surface. Keep it out of the sitemap and out of locale routing: it has no `/es`,
`/fr` or `/de` route tree, which is why www's hand-off CTA strips the locale
prefix (`packages/web/app/lib/app-handoff.ts`) and why the anonymous read-only
matcher runs `stripLocalePrefix` before matching. In production the `noindex`
comes from `deploy/app-subdomain/_headers`; on the dev `/app` proxy it comes
from the `middleware.ts` carve-out (`next.config.mjs` has owned no `/app` header
rule since W-24).

## Production: standalone subdomain at app.boardsesh.com

The browser app is exported with `BOARDSESH_WEB_BASE_URL=/` so every asset and
route is rooted at the origin, then served as a plain static directory at the
root of `app.boardsesh.com` by a static host / CDN / Vercel project. Next is not
in this path — the subdomain is its own deployment.

### Preparing a production export

When a release also changes www or the backend, `prepare-app-web` starts the
export after change detection. It packages the standalone directory, including
Metro’s hidden font paths, in an archive scoped to that run and attempt.
`deploy-app-web` waits for the required migration and backend rollout, downloads
that exact artifact from the same run and verifies its SHA-256 before extraction.
For browser-only releases it exports directly. Both paths verify the production
origins and telemetry before adding older chunks. A failed preparation or digest
mismatch stops publication. Rerun the full workflow if a rerun outlives the
seven-day retention period. `APP_WEB_DEPLOY_HOLD` suppresses both jobs.

### Comparing PR and main exports

Set the repository variable `EXPO_WEB_COMPARE=true` to sample matching
same-repository PRs. Clear it to stop. The optional workflow has read-only
permissions and no production environment. Keep it outside required checks and
disable it if queue time for required checks increases.

Compare the **Expo browser export** summaries for the PR merge tree and the
corresponding main push. Match the source tree and Node version first, then
compare the archive SHA-256. A different digest for the same inputs means the
export needs investigation before reuse. A matching digest is an observation
only. Production never downloads PR artifacts or trusts a PR-reported digest.

### Building the artifact

```
bash scripts/build-expo-web-export.sh --subdomain
# → packages/web/public/app-standalone (gitignored), baseUrl /
```

`--subdomain` sets `BOARDSESH_WEB_BASE_URL=/` and defaults the output to
`packages/web/public/app-standalone`; pass an explicit output dir as a trailing
arg to point it elsewhere (a CI artifact dir, a deploy staging path). The recipe
is otherwise identical to the `/app` build: it installs the isolated
`packages/mobile/web-runtime` deps (react-native-web stays out of the native
fingerprint graph), runs `BOARDSESH_WEB=1 BOARDSESH_WEB_BASE_URL=/
EXPO_NO_WEB_SETUP=1 vp exec expo export --platform web`, and asserts the shell +
board-renderer WASM assets landed.

The export always passes `--clear` to wipe Metro's transform cache first.
`expo export` reuses that cache across `EXPO_PUBLIC_*` env changes — it does
not key on env — so a rebuild with a different backend/WS URL can silently
ship a bundle with the _previous_ build's values baked in. Every caller of
this script builds the artifact once (Docker builder stage, CI deploy, the
bundle check), so the cache buys nothing and the staleness risk is real.
Deploy pipelines should also set `BOARDSESH_EXPORT_EXPECT_URLS` (space-
separated substrings, e.g. `"https://ws.boardsesh.com https://www.boardsesh.com"`)
so the script greps the emitted JS bundles for each expected origin and fails
loudly if one is missing — the direct detector for a stale-env artifact
reaching production.

#### PWA manifest (patched per export)

Two of the export's inputs are baseUrl-blind. `packages/mobile/public/index.html`
is a checked-in template whose `<link rel="manifest">` href is a fixed
`/app/manifest.json` (the value the dev Metro proxy needs), and
`packages/mobile/public/manifest.json` is copied verbatim with `start_url`/`scope`
written for root serving. Neither knows which baseUrl an export was built with.

Do **not** hand-edit that href to `/manifest.json` to "fix" the install prompt —
it is the value the dev Metro proxy needs, a single literal cannot be right for
both baseUrls, and `packages/mobile/src/__tests__/web-shell-appearance.test.ts`
reds if you try. The same suite pins `%WEB_TITLE%` / `%LANG_ISO_CODE%` in the
template, because the patcher treats their survival into an export as proof that
`copyPublicFolderAsync` clobbered Expo's rendered shell with the raw template.

`scripts/lib/patch-expo-web-pwa-manifest.mjs` runs after the WASM assertion and
rewrites both from `WEB_BASE_URL`:

| mode          | href                 | `start_url` / `scope` |
| ------------- | -------------------- | --------------------- |
| default       | `/app/manifest.json` | `/app/`               |
| `--subdomain` | `/manifest.json`     | `/`                   |

`start_url` carries a trailing slash because PWA scope matching is a path-prefix
string compare — `/app` does not sit inside `/app/`.

It then re-reads both files from disk and asserts the values landed. That
read-back is the point: before it existed, the subdomain export shipped the
template's `/app/manifest.json`, `_redirects`' `/* /index.html 200` answered that
path with the SPA shell, and the browser got HTML where a manifest belongs — no
install prompt, a console error every load, HTTP 200 the whole way. The patch
runs in **both** modes so the CI gate (`vp run check:mobile-web-bundle`, which
only ever exercises the default mode) covers the code path that ships.

`deploy-app-web`'s post-deploy smoke re-checks it against the live subdomain
(`PWA manifest → JSON with start_url/scope /`): the shell's href, the fetched
content-type, and the manifest body's `start_url`/`scope`. Body included because
a manifest can serve as perfectly valid JSON at the right URL and still put
`start_url` outside `scope` — parses clean, never offers the install prompt.

Known dev gap: under the Metro proxy the shell and manifest come straight from
Metro and never pass through this script, so an install prompt in dev keeps
`start_url: "/"`. The href is already correct there via `next.config.mjs`'s
`/app/manifest.json` → Metro `/manifest.json` rewrite.

### What the host must do

- **Serve the export directory at the origin root.** `index.html`, `_expo/*`,
  `assets/*`, and `wasm/*` are all referenced from `/` (not `/app`).
- **SPA fallback: any path that is not a real file → `/index.html`.** Expo
  Router is a single-page app; deep links like
  `https://app.boardsesh.com/auth/callback?transferToken=…` (the sibling CTA
  redirect) must serve the exported shell, not 404. On Vercel this is a
  `cleanUrls`/rewrite-to-`/index.html` catch-all; on nginx it's
  `try_files $uri /index.html;`; on S3+CloudFront it's the 404 → `/index.html`
  error-document mapping.
- **Immutable caching for content-hashed assets.** `_expo/*` and `assets/*` are
  content-hashed and can be cached forever (`Cache-Control: immutable`);
  `index.html` and `wasm/*` (fixed names) should not.

### Chunk-load recovery: tabs that outlive a deploy

Every route is its own content-hashed chunk (`asyncRoutes`, #5467), and Pages
serves only the current deployment's files. A tab opened before a deploy keeps
the old entry's chunk map, so the first time it opens a route it has not loaded
yet, it asks for a file the new deploy removed. `functions/_middleware.ts`
answers that with a real 404, and Expo's loader rejects with
`AsyncRequireError`. With several app deploys a day, this was 9 of the 11
production `AsyncRequireError`s in the week after #5467 (#5611). The other two
were chunks that were live but never arrived, in in-app browsers.

The tab cannot fix this itself. Expo Router wraps each route in `React.lazy`,
and React keeps a failed lazy load failed for the life of the page, so "Try
again" throws the same error and "Go home" asks for another missing chunk. Only
a full page load helps, because it fetches the current `index.html` and the
current chunk map. Two places do that reload:

- **Any route but the root.** The root `ErrorBoundary` (`app/_layout.tsx`)
  hands a chunk error to `ChunkLoadErrorScreen`, which calls
  `recoverFromChunkLoadError` (`src/lib/chunk-load-recovery.web.ts`). That
  sends a `HEAD` probe for the chunk, reports the failure to Sentry with
  `chunk_load_cause` (`stale-deploy` for a 404, `transient` for any other
  answer, `network` for none, `offline`) and a fingerprint by cause rather than
  by hashed filename, then reloads.
- **The root `_layout` chunk.** The boundary lives inside that chunk, so an
  inline script in `public/index.html` covers it. The root layout sets
  `window.__BOARDSESH_ROOT_LAYOUT_LOADED__` as it evaluates
  (`markRootLayoutLoaded`). While that flag is unset, the script handles any
  unhandled `AsyncRequireError` the way the boundary does. It sends a `HEAD`
  probe for the failed chunk (3 s) and reloads only if the probe gets an HTTP
  answer. With no answer, which covers a captive portal, an origin outage, or
  an in-app browser that claims to be online, a reload would land on the
  browser's network-error page. So it keeps the shell and leaves the guard
  unspent. Whenever it may not reload, it paints a Reload panel over the page
  (a `<body>` child, never inside React's `#root`). Once the flag is set, it
  stands down. The script is ES5-only, which a test pins, because the
  formatter also rewrites it.

An unhandled `AsyncRequireError` alone does not prove the root chunk failed.
Expo Router calls `loadRoute()` for every layout at startup and drops the
promise (`getRoutesCore.js`), so any layout chunk failure also surfaces as an
unhandled rejection, on top of whatever the boundary catches. Two things
follow. The shell keys on the flag, not on the rejection. And Sentry's
`beforeSend` (`applyChunkLoadFingerprint` in `src/lib/sentry.ts`) groups every
`AsyncRequireError` as `['chunk-load-error', <cause>]`, with `unknown` for the
unhandled copy that has no probe result, so neither path splits into one issue
per hashed filename.

Both paths share one loop guard in `sessionStorage`:

- at most one automatic reload per 60 s (`boardsesh:chunk-reload-at`);
- at most three automatic reloads per tab, ever (`boardsesh:chunk-reload-count`).
  Without the cap, a network that stalls every chunk past the window would
  reload once a minute for as long as the tab stayed open.

These keys are the one sanctioned `sessionStorage` use in the mobile package.
IndexedDB won't do, for three reasons:

- the shell script needs a synchronous read before the entry bundle runs;
- IndexedDB is origin-wide, so every tab would share one guard and one tab's
  reload would spend another's;
- some in-app browsers block IndexedDB outright.

There is no automatic reload when the browser is offline, when the probe gets
no answer, or when `sessionStorage` is blocked. Each of those cases shows a
Reload button instead. The native fork `chunk-load-recovery.ts` is a constant
module, so the store fleet's crash screen is unchanged. Any CSP on the app
subdomain must allow the inline script; see `deploy/app-subdomain/README.md`.

A reload keeps the URL, including `?sessionId`, and the solo queue is already
persisted, so the climber comes back where they were.

Most tabs never need that reload: each deploy also keeps the JS chunks of the
deploys from the last 3 days (#5780). See "Chunk carry-over" in
`deploy/app-subdomain/README.md`. The reload remains the fallback for a tab
older than that, or for a deploy where the carry-over failed open.

### Cross-origin backend

Because the app runs on `app.boardsesh.com` and the backend on
`ws.boardsesh.com` (`EXPO_PUBLIC_BACKEND_URL`), GraphQL and authenticated API
requests are cross-origin.
The backend CORS allow-list (`packages/backend/src/handlers/cors.ts`) includes
`https://app.boardsesh.com` (configurable via `APP_ORIGIN`, prod default) plus
its numbered preview form `https://{N}.app.boardsesh.com`. No auth token is ever
persisted in the browser's AsyncStorage.

### Browser authentication

The signed-in browser account menu puts **Sign out** immediately below the
profile header, including while profile details are still loading. It uses the
same confirmation and durable sign-out as Settings → Account. Closing a tab or
restarting a computer does not request sign-out.

Expo web shares the NextAuth session cookie issued by `www.boardsesh.com`; it
does not use the native transfer-token or refresh-token flow. Credentials calls
the narrowly CORS-enabled NextAuth endpoints on www, then
`packages/mobile/src/lib/auth-store.web.ts` reads the HttpOnly session through
`/api/auth/session` and keeps the backend JWE from `/api/internal/ws-auth` in
memory only.

Google and Apple buttons use the same browser NextAuth providers as the classic
web app. They navigate to `/auth/native-start` on www, which performs the
CSRF-backed provider POST, and pass the initiating Expo export as the callback:
`/app` for the same-origin build or `/` for `app.boardsesh.com`. The NextAuth
redirect allow-list accepts only the configured app origin and numbered app
previews, and the shared `.boardsesh.com` session cookie is available when the
Expo export reloads.

A browser page holds one account for its whole life (#7596). The first
signed-in login a page confirms (user id plus auth session id) is latched in
`browser-page-retirement.web.ts`. A later confirmed session that differs from
it retires the page: another account, a new login of the same user, or a
signed-out cookie, including this tab's own sign-out and another tab's
confirmed sign-out. Signing in on a page that never had an account latches
that login and retires nothing.

A retired page refuses new requests before they reach the network, drops
answers that arrive after the change, closes its WebSocket and opens no new
one, and drops toasts. The auth provider runs the old account's cleanup, then
calls `location.replace` with `EXPO_BASE_URL` (`/app` on www, `/` on
`app.boardsesh.com`), so the next account starts in a fresh document and Back
cannot bring the old one back. Signing out on Expo web therefore reloads the
page.

Every authenticated request goes through `browser-session-guard.web.ts`. A request is
refused if the credential generation moves while it waits for its token, and
checked once more for a retired page right before it is sent. An answer is
delivered only while the page is live and still has the login the request was
sent as. A generation change that keeps the same login (another tab's rotation
hint, a sign-out that has only started) does not drop it, so a mutation the
server committed does not report an error. A dropped answer has its body
cancelled and rejects with `SessionSupersededError` (`name: 'AbortError'`,
`code: 'superseded'`): error reporting ignores it, the connectivity store does
not count it as a backend failure, and callers show nothing.

The page re-reads who owns the cookie on window focus, at most once every 30
seconds, and straight away when the back/forward cache restores it (`pageshow`
with `persisted`). Both read `/api/internal/ws-auth`, which decodes the cookie
without rewriting it, and ask for a full session read only when the login
moved. A restored page that had already retired reloads. Returning to a hidden
tab (`visibilitychange`, which react-native-web reports as AppState `active`)
keeps the full `/api/auth/session` read it had before #7596, without a
throttle: that read is also how a returning tab gets a fresh backend token,
and changing it would mean changing the shared auth provider that ships to
phones. NextAuth rewrites the session cookie on that read today.

### Browser Bluetooth

Board connection checks the exposed Web Bluetooth API rather than the browser
name. When that API is missing, the app shows a Material dialog with **Close**
and **WebBT setup**, while leaving climb and grade browsing available. Native
permission/radio handling and the LED transport are unchanged.

Firefox on desktop can expose the API through
[WebBT](https://github.com/stevennyman/webbt#installation). Its official setup
requires both the Firefox extension and the companion WebBT Server, followed by
a page reload. WebBT calls its Linux support experimental because of BlueZ
connection reliability. An exposed API or a mocked write does not prove a real
board lit: Firefox/Linux lighting still needs a physical-board check. This
change does not add an extension-specific transport or claim that check passed.

### Climb video share links

`www.boardsesh.com/video?id=<uuid>` (and `/es/video`, …) is the share link for one hosted climb video. iPhones with the app open it there, because `/video` stays claimed by the app's universal links. Everyone else watches it on www, signed in or not: `packages/web/app/(public-entity)/video/page.tsx` renders the same HTML for every id, and its island reads a lower-case UUID `id` in the browser, asks for the video and plays it on a press. A missing or malformed id gets the same "This video isn't available" as a refused one, without asking. The browser app's `/video?id=` route below is unchanged; www no longer redirects to it. `/video-rules` is a separate web-only page.

### Signed-out read-only routes (the `?next=` return)

The Next front door on `www` links every climb page into `app.boardsesh.com` at
the same path. The browser export serves those paths to visitors who have never
signed in, so the climb survives the login round trip.

Relaxed shapes (`packages/mobile/src/lib/routing/read-only-routes.ts`), matched
on shape only — never against the board catalogue, so a URL whose board is gone
reaches that route's own not-found rather than a login wall:

- `/b/{slug}`, `/b/{slug}/{angle}/list`, `/b/{slug}/{angle}/{view|play}/{climb}`
- `/{board}/{layout}/{size}/{sets}/{angle}/list` and `…/{angle}/{view|play}/{climb}`
- every one of the above under an `/es`, `/fr` or `/de` prefix — web keeps the
  locale in the path, those URLs match no Expo route, so the matcher runs
  `stripLocalePrefix` first
- `/video?id={uuid}`, one climb video. The only shape judged with its query,
  because the id is all that names the video, so it is matched on the whole
  string in exactly one form (`video-link-path.ts`): one `id` parameter holding
  a lower-case UUID, nothing else, no fragment, no locale prefix (`+not-found`
  drops the query when it strips a locale, so `/es/video?id=…` would lose the
  video anyway). `buildLoginHrefWithReturn` keeps `window.location.search` for
  this shape only; any other query, OAuth residue included, still gets the bare
  login. The server answers a signed-out caller with whatever the watching
  switch lets anybody watch (`docs/operations/hosted-beta.md`), and www's
  `/video` page plays it that way without an account. The browser app still
  asks for nothing until the visitor signs in: `VideoScreen.web.tsx` sends a
  signed-out visitor to login, and they land on the video after. The browser player is a plain `<video controls>` on the
  video's MP4 with the climb, the climber and **Open climb**; the pager,
  comments, likes, Compare tries and posting stay on the phone. A video they
  may not watch, a malformed id and one that never existed all read "This
  video isn't available".

**Native is untouched.** The relaxation lives in `anonymous-auth-gate.web.ts`;
the native fork `anonymous-auth-gate.ts` is a constant module (`false`,
`() => false`, `() => '/auth/login'`, `() => null`), so the gate in
`auth-provider.tsx` behaves exactly as it does on the store fleet today. Every
merge to `main` touching `packages/mobile/**` auto-publishes a production OTA
onto every installed binary, which is why this is a fork rather than a
`Platform.OS` check — and why both the module's inertness and the rendered gate
are asserted by test.

A relaxed route mounts, discovers it needs an account, and hands off to
`/auth/login?next=<path>` rather than resolving anything anonymously: the
config-tuple form mints a `UserBoard` through `createBoard`, which is
`requireAuthenticated`. `auth-required` is therefore the terminal status for
every relaxed route today, and the visitor lands on the climb after signing in.

`next` passes two independent gates before it is followed: `isSafeReturnPath`
(app-relative, length-capped, no scheme, no `//`, no backslash, no control
characters, checked at every depth of percent-decoding) and
`isReadOnlyAnonymousPath`, which pins the destination to a shape the gate itself
could have produced. The decoding matters because Expo Router decodes a path
twice while routing, and anything starting `//` after that is opened as an
external URL: `isSameOriginPath` (`same-origin-path.ts`) is the check, and
`+not-found` and the consent-gate replay apply it directly. Values are read from
`window.location.pathname` with `EXPO_BASE_URL` stripped (`/app` on the
www-mounted export, `/` on the subdomain) and written back base-relative, since
Expo Router re-applies the base. The browser-OAuth path carries `next` on the
NextAuth `callbackUrl` (`src/lib/auth.web.ts`) — the document navigates away, so
the address bar does not survive the round trip on its own.

`Board Route Handoff` fires once per board-route open on **both** platforms with
`{ kind, status, source }`; it is the only signal for whether deep links resolve
on the native fleet as well as on `app.boardsesh.com`. Two things about the
wiring are load-bearing for reading the funnel:

- `status: 'resolved'` is fired **imperatively** from inside the hand-off, not
  derived from a rendered status. The hand-off effect calls
  `router.replace` / `router.back` in the same body, React batches that with any
  state update queued in the same flush, and the navigator drops the redirector
  in the very render that would have carried the new status — so a
  status-derived success leg never commits and the funnel reads as ~100%
  failure. `join/[sessionId]` fires `Session Joined` the same way.
- `status: 'not_found'` is **held back** for a parsed URL while the device is
  offline. That state is the transient one `useAdoptedBoard`'s reconnect watcher
  heals, so reporting it would file a failure for every offline cold open that
  later lands, and count the same open twice. A URL that did not parse reports
  either way.

### Telemetry (baked at build time)

`deploy-app-web` builds the export with `EXPO_PUBLIC_SENTRY_DSN`,
`EXPO_PUBLIC_POSTHOG_KEY` and `EXPO_PUBLIC_SENTRY_ENVIRONMENT=production-web`
set in `production-deploy.yml`'s **workflow-level** `env:` block.

These are not optional and they are not runtime config. `EXPO_PUBLIC_*` values
are inlined into the JS bundle by `expo export`, and both SDKs decide whether
they are enabled at module load from the baked value — `isSentryEnabled`
(`packages/mobile/src/lib/sentry.ts`) and `isAnalyticsEnabled`
(`packages/mobile/src/lib/posthog-client.ts`). Drop either key and the deploy
still succeeds; it just publishes a production browser app with crash reporting
or analytics silently off.

Two constraints on where they live:

- **Workflow level, not job level.** `scripts/mobile-ci-env-parity.test.ts`
  extracts workflow-level `env:` at 2-space indent; a job-level block is
  invisible to it, and the test guarding these three keys would pass over a
  workflow that had quietly dropped them.
- **`production-web`, not `production`.** `environment` is init-only in both
  SDKs, so this build-time value is the only thing separating browser-app events
  from the native fleet in Sentry and PostHog.

The deploy greps the emitted bundles for both keys and the environment tag and
fails if any is missing — `expo export` reuses Metro's transform cache across
env changes, so "the workflow set it" and "the bundle contains it" are separate
claims.

Neither SDK has a `.web.ts` fork or a `WEB_SHIM_MODULES` entry, so the
react-native builds run as-is under react-native-web. If either turns out not to
initialise there, the fork target is `@sentry/browser` + `posthog-js-lite` — the
pair the classic web app already uses.

### Freezing the subdomain deploy

The web and backend deploys used to honour `check-rollback`, which detected a
pinned Vercel Instant Rollback and staged instead of promoting. That probe went
away with Vercel, so every surface now uses the same shape: an explicit,
operator-set hold. `deploy-app-web` gates on a repo variable:

- Set **`APP_WEB_DEPLOY_HOLD`** to any non-empty value to hold
  `app.boardsesh.com` at its current deployment. Without it, a Pages dashboard
  rollback is clobbered by the next merge touching `packages/mobile`,
  `packages/shared`, `packages/shared-schema`,
  `scripts/build-expo-web-export.sh`, or `deploy/app-subdomain`.
- Clear the variable to resume. Nothing queues while held — the next qualifying
  merge deploys.
- A held run posts to the Discord deploy channel, because a skipped job is only
  grey in the run summary and a forgotten hold would otherwise strand the
  browser app on an old bundle.
- `notify-failure` fires on `failure`/`cancelled` only, so a held (skipped) job
  raises no false alarm.

#### Holding and releasing

Anyone with **admin** or **maintain** on the repo can set it: GitHub →
Settings → Secrets and variables → Actions → **Variables** → _Repository
variables_, or from the CLI:

```
gh variable set APP_WEB_DEPLOY_HOLD --body "2026-08-12 incident: Pages pinned to <deployment>"
gh variable list                       # confirm it is set
gh variable delete APP_WEB_DEPLOY_HOLD # release
```

Three things to get right:

- **Repository variable, not an environment variable.** The gate is the
  job-level `if:` on `deploy-app-web`, which GitHub evaluates before the job's
  `environment: Production` is resolved — a variable scoped to that environment
  is not reliably visible there, and a hold that silently does nothing is worse
  than no hold at all.
- **Not a secret, but never empty.** The gate reads
  `vars.APP_WEB_DEPLOY_HOLD == ''`, so what holds the deploy is a **non-empty
  value**, not the variable merely existing — set it with an empty body (the
  `gh variable set` prompt accepts one) and you get a hold that does nothing at
  all. Always pass `--body`, and spend it on the incident reference: it is what
  the next person sees in Settings. The value is only ever compared against the
  empty string, never used as a credential, so it needs no secret handling.
- **Clear it before the next intended deploy.** The hold is not time-boxed and
  nothing queues behind it. Every qualifying merge while it is set skips the
  subdomain and pings Discord, and those commits stay unshipped until it is
  cleared.

Releasing does not redeploy by itself. After `gh variable delete`, in order of
blast radius:

1. **Re-run the held run** — Actions → the run that was held → _Re-run all jobs_.
   This is what the held-run Discord ping tells you to do. `detect-changes` and
   every job `if:` re-evaluate on a re-run, so it ships exactly what that push
   qualified for: after a mobile-only merge, the subdomain and nothing else.
2. **Wait for the next qualifying merge**, if nothing is urgent.
3. **`gh workflow run production-deploy.yml`** to ship current `main` now. Mind
   the blast radius: a manual dispatch marks web, backend _and_ app as changed
   (see `detect-changes`), so it redeploys www and the backend as well, not just
   the subdomain.

The hold covers `app.boardsesh.com` only. `deploy-web-railway` and
`deploy-production-backend` still deploy while it is set; www's own hold is
`WEB_DEPLOY_TARGETS=none`.

`notify-success` reports a held subdomain as `held (APP_WEB_DEPLOY_HOLD set)`
instead of `unchanged`. It derives that from `deploy-app-web` skipping, not by
re-reading the variable: that job declares `environment: Production`, where a
step-level `vars.` lookup would also resolve environment-scoped variables the
job-level gate cannot see, and print "held" for a deploy that actually shipped.

`deploy/app-subdomain/__tests__/production-deploy-hold.test.ts` asserts the gate,
its Discord counterpart, that held line, and that the export's `EXPO_PUBLIC_*`
stay at workflow level. The `deploy-config` step of the `guards` job in `.github/workflows/ci.yml`
runs it on every PR touching `production-deploy.yml`.

### Infra follow-ups (not provisioned here)

These are DNS / hosting operations outside this repo's build:

1. **DNS** — point `app.boardsesh.com` at the static host / CDN / Vercel
   project.
2. **Static host** — a project (Vercel static / S3+CloudFront / nginx) that
   serves the `--subdomain` export at root with the SPA fallback above.
3. **Deploy wiring** — produce the `--subdomain` export in whatever pipeline
   publishes the subdomain and upload it (the artifact is `baseUrl /`, distinct
   from the `/app` export the web Docker image bakes).
4. **Backend env** — set `APP_ORIGIN` if the app is ever served from a non-prod
   origin (defaults to `https://app.boardsesh.com`).

## Retired: the /app static path (W-24, #4438)

`www.boardsesh.com/app` used to be a second serving shape: Next serving a
static export out of `packages/web/public/app`, with two afterFiles rewrites for
the SPA fallback and two `/app/*` header rules. It never actually served anyone
— the Vercel build (`vercel.json`'s command resolves to
`generate:openapi && next build`) never ran the export, so the rewrite target did
not exist and `/app` 404'd in production, at 0 pageviews over the 90 days to
2026-08-15 against 55,442 total www pageviews.

What changed:

- **`next.config.mjs` bakes no `/app` rewrite outside `NODE_ENV=development`.**
  The static fallback survives only for the dev bake below. No production build —
  Vercel or `Dockerfile.web` — can serve `/app`, which is the property #3795
  (web → Railway, whose image builds from `Dockerfile.web`) needs before it lands.
- **`headers()` owns no `/app` rule.** `noindex` and immutable caching moved to
  the surface that serves the app, `deploy/app-subdomain/_headers`. The dev proxy
  is an external rewrite, so Next forwards Metro's own headers past `headers()`
  entirely; `middleware.ts` stamps `noindex`/XFO/nosniff/HSTS there and is pinned
  against Metro by `expo-web-header-parity.test.ts`.
- **`Dockerfile.web` runs no export.** The builder-stage `ARG BOARDSESH_WEB` and
  the `apk add bash` that existed for it are gone too. The **runner-stage**
  `ARG`/`ENV` stays: `BOARDSESH_WEB` is still read at request time for the
  cross-subdomain Expo auth bridge (`app/layout.tsx`) and the `/app` middleware
  carve-out. `--build-arg BOARDSESH_WEB=0` is **no longer a rollback lever** —
  there is nothing left to roll back, and setting it to 0 only breaks sign-in on
  the subdomain. Nothing in CI builds this Dockerfile, so
  `scripts/__tests__/dockerfile-web-no-expo-export.test.ts` is the guard.
- **No redirect.** `/app` still 404s. Nothing linked to it, no sitemap entry, no
  `robots.txt` `Disallow`, and it was `noindex` from the start.

### What still uses the `/app` export

`scripts/build-expo-web-export.sh [output-dir]` (no `--subdomain`, baseUrl
`/app`, default output `packages/web/public/app`, gitignored) remains a dev and
CI recipe:

- **`vp run dev:mobile:web-static`** (`scripts/dev-expo-web-static.sh`) bakes it
  with the Tailscale origin inlined and starts the dev stack with
  `BOARDSESH_WEB=1` and no proxy origin, so Next serves it at `/app` over the
  tailnet for real-device QA. This is the loop the `NODE_ENV=development` gate
  exists to keep alive.
- **`vp run build:expo-web`** — the same bake by hand.
- **`vp run check:mobile-web-bundle`** — CI bundle check; exports to a temp dir
  via the same script.

### Swipeable rows and browser touch scrolling

The browser-only `ReanimatedSwipeable` adapter preserves vertical touch scrolling
in climb and logbook rows. RNGH v3 can replace a gesture configuration after its
detector sets `touchAction="pan-y"`; that replacement resets the DOM style to
`none`. The adapter's scoped CSS keeps only the library's immediate pan/tap hosts
at `pan-y`, including after rerenders. The adapter emits a React stylesheet
resource, hoisted and deduplicated by its `href`, rather than importing CSS:
Metro's `--no-dev` proxy extracts CSS imports without injecting them into the
page. This keeps the same policy in the dev proxy and static export. Its wrapper uses `display: contents` and
forwards the original props and ref. Nested controls retain their own policies;
horizontal row gestures still reach RNGH.

Metro redirects the exact Swipeable import only for web and bypasses the adapter's
own upstream import. Native dependencies and resolution stay unchanged. Remove
this adapter when the upstream web implementation preserves detector-owned DOM
policies across gesture config updates, after verifying both real touch scrolling
and horizontal action reveals. The Expo-web smoke uses CDP touch input, checks the
computed hit-path policy for diagnostics, and still requires actual list movement.
