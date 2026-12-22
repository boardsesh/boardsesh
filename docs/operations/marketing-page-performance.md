# Marketing page loading

The homepage and English app guides use `MarketingDocument`. It renders the
public header, page content, footer and consent controls without the application
playlist, profile bridge, snackbar or persisted React Query providers.
`ApplicationDocument` retains the providers needed by settings, profiles, gym
management and other interactive routes. Separate App Router root layouts keep
request-dependent application metadata and providers out of the marketing render.
The route groups preserve the public URLs.

Public gym details and climb views have a separate request-dependent public
entity document. It reuses the marketing consent coordinator, guarded account
runtime and public navigation, while retaining application typography and
request-based locale/metadata. Gym management and posters, board lists and
account pages retain the application document. Navigating between these three
document roots requires a document navigation; locale prefixes do not change
which root owns a URL.

Public entity content remains server-rendered. Gym interaction islands mirror
the accepted account into the marketing query client instead of starting another
session authority or restoring the application query cache. Closed dialogs load
when requested, and discussion loading follows viewport visibility or expansion.
An activation must survive the host chunk loading: claim/report taps cannot rely
on a listener that has not mounted yet. Account changes invalidate queued actions.

Treat the production startup comparison as an evidence gate, not a prediction
from import counts. Compare identical seeded content and record both transferred
and decoded script bytes, long tasks, LCP, CLS, build identities and browser
settings. Deferred scripts requested during the measurement window still count.
Development server timings are for functional checks only.

Marketing headings use the existing system font stack. Application headings
retain Geist on demand; its preload is disabled because Turbopack shares that
font's CSS across the document roots. Verify the emitted HTML and browser
requests when changing font configuration: removing the marketing import alone
does not remove the other root's font preload.

The English homepage and translated homepages are pre-rendered with a fifteen
minute regeneration interval. English app guides and the comparison page are
pre-rendered from their public catalogs. Translated homepages use real locale
paths, so the HTML language, metadata and cache key agree without reading request
headers during rendering. Application pages retain request-based locale handling.

## Translation boundary

Marketing resolves page copy, footer labels, privacy controls and optional UI
labels on the server. Interactive components receive serializable text rather
than loading the browser translation engine for already-rendered copy. The
document's explicit locale travels through a small React context so links and
screenshots keep the correct language without depending on translation state.
Application pages retain their existing i18next provider and translated adapters.

The deferred homepage beta rail seeds its own common beta-video translations
inside its existing viewport-triggered module. Its heading and lead remain in
the first HTML. The hero poster, store badges and FAQ answers also remain
server-rendered; video playback, preview selection and privacy choices retain
their interactive controls. Development translation editing keeps its catalog
provider inside the development-only editor boundary.

## Account and consent

Marketing loads one guarded browser session owner asynchronously. The first
HTML includes a working sign-in link in a reserved account slot. Account state
never becomes an input to shared marketing HTML.

Runtime configuration comes from the dependency-free, uncached health endpoint.
It enables the Expo browser auth bridge, updates the developer documentation
link and controls monthly support banner eligibility without freezing service
settings into the static document. The account lookup does not wait for this
request. Once a session is accepted, the Expo bridge posts NextAuth's session
notification directly. Broadcasting must not issue a second session request
or rotate the cookie again.

The device consent coordinator is available immediately. Signed-in preference
synchronization loads separately, after the session is accepted. Analytics stays
blocked while account authority is unresolved. The homepage beta section loads
its query dependencies near the viewport. Its in-memory client does not restore
the application's persisted queries; requests remain scoped to the accepted
account and login session.

Marketing event handlers use a small capture facade. It loads the analytics SDK
only for eligible events and rechecks consent, session ownership and location
before sending a cold event. Navigation waits at most 250 milliseconds for both
the import and flush. Operational flags and early crash reporting retain their
existing startup paths. The region lookup owns its dynamically loaded GraphQL
transport; its five-second deadline includes loading the modules.

Closed language menus and privacy dialogs load on interaction. Their immediate
controls remain usable while a chunk loads or fails. Chinese translation
onboarding waits for account and consent authority, a visible document and an
unseen dismissal preference before loading its dialog.

The shared playlist hooks remain in use on mobile. Web playlist detail supplies
its own GraphQL transport and no longer needs a global playlist adapter. Profile
header bridges mount only for profile routes.

The shared footer disables automatic route prefetching on its internal links,
including the home mark and trademark link. Scrolling those secondary links into
view must not fetch their destinations before navigation. They remain crawlable
anchors with locale handling and click analytics. Header links and the primary
app handoff retain their existing behavior.

## Poster publication

The homepage poster has generated 360, 540, 640 and 720 pixel WebP variants. The
server HTML includes responsive `srcset` URLs from the immutable static catalog,
so the poster does not wait for the Next image optimizer. Publication and
freshness follow [the static asset contract](static-assets.md). Video playback,
reduced motion and data saver behavior remain independent of poster loading.

## Deployment warming

After successful origin smoke verification, Production Deploy runs
`scripts/warm-marketing-pages.ts`. It reads the public release identity, then
requests only the exact anonymous document paths admitted by the marketing cache
policy. Each request has no cookies, authorization, query string or Flight
headers. It consumes the complete HTML response and checks content, shared
caching and the document's build-stamped `boardsesh-release` metadata.

An older document can remain at an edge after origin health reports the new
release. The warmer reports that document as skipped and leaves its existing TTL
alone. It never purges caches, forces regeneration or reports old HTML as warmed
for the new release. Failures are advisory and cannot roll back a healthy deploy.
The runner warms only the edge locations reached by its requests.

## Verification

### Public entity startup comparison

`Public page startup comparison` runs on changes to its workflow, or on manual
dispatch with full baseline and candidate SHAs. A dispatch from `main` accepts
only commits already on `main`; to measure an unmerged commit, dispatch it from
a branch. It builds the revisions
sequentially on one isolated runner, stamps and verifies their release identities,
then serves both against one digest-pinned seeded database and backend. No
production credentials or deployed page hosts are used.

The runner uses pinned Playwright Chromium with a 412×915 viewport, DPR 2,
4× CPU slowdown, 150 ms latency, 1.6 Mbps download and 750 Kbps upload. Two
batches of five cold contexts per revision and route alternate revision order.
Each trial observes 15 seconds after navigation commit without scrolling or
interaction. CDP tracing and JavaScript coverage add overhead to both revisions;
these are instrumented comparisons, not predictions of field loading times.

Artifacts retain build identities, screenshots, traces, source coverage, client
reference manifests and per-trial metrics. Initial external scripts, all script
resources requested within the observation window, and inline script bytes are
reported separately. The comparison requires lower median initial and complete
window decoded JavaScript bytes and long-task duration for both fixtures. LCP,
its element and CLS are reported without claiming a field threshold. Missing or
incomplete measurements fail rather than counting as an improvement.

Use a production build for LCP comparisons; development compilation timings do
not represent page performance. Keep Lighthouse version, browser, device and
throttling settings fixed. Alternate routes, use fresh browser profiles and
record five trials per route, then repeat the batch. The acceptance target is a
default mobile Lighthouse median below 2.5 seconds for both `/` and
`/apps/kilter`. Record applied-throttling results separately.

Keep the release and requested asset fingerprints, HTML cache status, LCP
element, transferred bytes, phase timings, CLS and accessibility results with
each batch. Confirm sign-in, cross-tab sign-out, account switching during a
request, consent withdrawal, beta visibility, locale/canonical metadata,
navigation and zoom. Existing consented web-vitals events provide field p75;
report sample counts and avoid attributing mixed-release observations to one
change.

Pre-rendering removes request-time rendering work at origin. It does not remove
the CSS, fonts, images or JavaScript needed by the browser. Measure both origin
responses and CDN hits before attributing an LCP change to static rendering.

## Public page reads

An anonymous climb view under `/b` requests the board geometry and discovery
flags. For an active catalogue board, the slug lookup checks link access in
the same database statement. A linked gym adds one listing lookup. A denied
active slug still blocks fallback to a previous owner's merged board. Merges,
signed-in reads and spray walls keep their specific access checks. Board
resolution is shared by metadata and the page within one render only.

Public MoonBoard lists sorted by most ascents at 25° or 40° can take their
first page from the first 2,048 stats rows in index order. All eligibility
checks run before the final page limit. If the qualifying rows cannot fill
the page **and** its lookahead, the search discards the sample and runs the
full query. Each attempt draws on the [same request deadline](db-connectivity.md).
Check sparse layouts separately when comparing database timings.

A gym search that selects only directory fields batches board angles and
staff status across one page, signed in or not. Those fields read the same
for every viewer. Selecting a viewer field such as `canClaim` reads each gym
on its own. The public directory's four facet counts use a separate GraphQL
request that selects only totals. Ordinary page and count entries retain
separate five-minute and 15-minute lifetimes. Requests that populate the
edge read both live. Counts, filters and chips only include publicly listed
boards. Gym editors see their accessible private boards on the gym detail
page. A board visibility or setup change expires the gym listings. A spray
wall change also expires filtered gym results because a linked wall can
affect a multi-board search.

Profile queries use the browser's persistence lifetime only in the browser.
The server uses infinite query GC time to avoid scheduling timers that keep
the whole request alive. Anonymous metadata and the profile page may share
the public profile and statistics within one render. Viewer-specific reads stay
separate. Only the owner's overview loads local board mappings. Logbooks use
the effective difficulty without joining the grade and star rating tables.
A denied overview skips activity reads and hides previous activity immediately.
Back navigation rechecks conflicting access or follow status and stale grants
before restoring activity. The statistics page applies per-tick visibility
independently.

## Public climb streaming

Both catalogue climb route families keep climb resolution, access checks,
redirects and all-angle statistics ahead of the main render. Angle statistics
are authoritative inputs to canonical selection, metadata, ratings and JSON-LD.
The main response includes the heading, facts, board image, description and
angle links. Beta, related climbs and the app showcase consume one shared
supplementary-content promise behind server Suspense boundaries. They remain
server-rendered; loading does not mean the climb has no beta or related climbs.
Existing empty and unavailable states remain distinct after completion.

Only an eligible anonymous catalogue document with a neutral shell can opt
into Cloudflare caching. Related content, purge readiness and the primary
visibility check share a 350 ms budget. With less than 50 ms left, skip the
primary read. A timeout keeps the response private and the same content
promise continues through Suspense. A late result cannot attach tags.
Named board and Flight responses remain private. The admission guard retains
its slot through the final HTTP write, including pending supplementary sections.

The 2 December 2026 investigation confirmed an avoidable dependency on related
content in both page functions. Its cited production trace lasted 1,032 ms with
207 ms of visible backend HTTP work. Those spans do not attribute the remaining
time. Use the bounded climb timings to distinguish cached reads, database work,
angle statistics, related content and page preparation before assigning a
production bottleneck. Durations alone do not establish a cache hit: stale
entries may refresh in the background. Existing sampling and privacy rules
continue to apply.

`climb.page.prepare` ends when the route returns its element tree; it does not
measure the subsequent server-component render or completed HTTP response.
Translations and front-door component preparation can still account for time
outside that span. Do not attribute that gap to related content by subtraction.

For comparisons, pin baseline/candidate source SHAs, production artifacts,
seeded database, browser version, viewport and throttling. Run builds and trials
sequentially in isolation. Record raw TTFB, first visible main content, LCP, CLS,
sample counts and the LCP element. Use fresh browser contexts for each trial;
report genuinely reset server/data caches separately from warmed server caches.
Use five trials per route/cache state and repeat the batch. A test-only backend
relay can delay related content by two seconds while forwarding required reads
unchanged; it must never become a production setting.

Use an ordinary browser user agent for early-delivery comparisons. Installed
Next.js treats some crawlers, including `Chrome-Lighthouse`, as buffered HTML
consumers. Verify their completed HTML/metadata separately without changing bot
policy. Development timings and component-only streams are not production Next
HTTP or field-LCP evidence. Record any missing comparison as unverified.

### Optional paired production-build comparison

Dispatch the existing CI workflow at the candidate commit with
`public_climb_baseline` set to the full instrumented baseline ancestor SHA.
The empty default keeps ordinary CI unchanged. The isolated runner saves the
candidate standalone runtime, verifies ancestor/dependency-lock compatibility,
builds the baseline sequentially, restores candidate source even on failure,
and measures the two saved builds against the same seeded database. The harness inserts one attested CI-only named
board for the existing test user, without updating or deleting seeded rows; the
exporter remains read-only unless the explicit isolated-fixture flag is passed. It does not
create worktrees, deploy, alter a shared database, or publish artifacts externally.

The paired JSON artifact records source SHAs, build IDs, Chromium version,
390×844 viewport, no artificial CPU/network throttling, and every raw trial.
For each build and route family it records five cold-app-cache and five warm
trials, repeated in two batches (80 browser navigations total). Cold resets only
the owned standalone Next cache and restarts the backend/web processes; PostgreSQL
buffers remain warm and no Redis is configured. Every trial gets a fresh browser
context. Warm trials reuse the processes warmed by the last cold trial. The
browser records navigation TTFB, first observed heading/facts/board-image markup,
latest LCP and CLS two seconds after network idle. These are fixed local-runner
observations, not a forecast for production users. The separate candidate smoke
still injects the related-only delay and captures loading/completed screenshots.

`paired-measurements.json` is rewritten after every trial and uploaded with
runtime/build logs even if later measurements fail. A failed baseline build or
missing fixture is an explicit failure, not a successful comparison. Until that
CI run completes, no cold/warm or before/after improvement has been verified.
