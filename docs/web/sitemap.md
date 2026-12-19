# Sitemaps

`/sitemap.xml` is a `<sitemapindex>`, not a `<urlset>` — Next's `MetadataRoute.Sitemap`
cannot express one, so it is a route handler (`packages/web/app/sitemap.xml/route.ts`).
It points at a handful of shard files under `/sitemaps/`, each served by its own route.

Everything below lives in `packages/web/app/lib/seo/sitemap/`.

## The registry

`shard-registry.ts` is the single source of truth. The index and the route files both
read it, so a shard cannot exist in one and not the other — a unit test walks
`app/sitemaps/` on disk in both directions to pin that.

Two kinds of shard:

|                   | fixed (`SHARD_REGISTRY`)                           | paged (`PAGED_SHARD_REGISTRY`)                   |
| ----------------- | -------------------------------------------------- | ------------------------------------------------ |
| members           | `static`, `boards`, `gyms`, `playlists`, `build-plans`, `app-guides` | `setters`, and `climbs` when enabled             |
| file              | one `/sitemaps/<id>.xml`                           | `/sitemaps/<id>/1.xml.gz … N.xml.gz`             |
| index asks it for | the whole item list                                | `summary()` only — count + newest timestamp      |
| N comes from      | —                                                  | `ceil(itemCount / urlsPerShard)` at request time |

`N` is derived from the summary on every request, never from the filesystem: Next has
no partial dynamic segments, so a `climbs-1.xml` shape would hardcode today's page
count into the directory tree.

`setters` is paged for volume, not for locale expansion: ~108,000 distinct
`(board_type, setter_username)` pairs against `MAX_ITEMS_PER_SHARD`'s 9,000, so
one file cannot hold them at any expansion.

## Compressed paged files

The index advertises gzip files for the large climb and setter shards, as supported
by the [sitemap protocol](https://www.sitemaps.org/protocol.html). A request for
`/sitemaps/climbs/1.xml.gz` builds and privacy-filters the XML, then compresses it
asynchronously. Legacy `.xml` URLs return a `307` redirect to the equivalent
`.xml.gz` file. The handler checks the publication switch, page syntax and current
page count before redirecting, but does not build the XML or read its candidate
URLs. Disabled climbs still return `410`; invalid pages return `404`, and a failed
summary returns `503`. The temporary redirect uses `private, no-store` so a later
withdrawal or rollback takes effect at the legacy URL immediately.
Fixed shards and `/sitemap.xml` keep their current URLs.

These are gzip **files** (`Content-Type: application/gzip`), without HTTP
`Content-Encoding`. Crawlers receive compressed bytes even when they omit
`Accept-Encoding`. Do not add a second content encoding or decompress the file in
a proxy. The production smoke downloads and decompresses the advertised climb
file, then validates the XML, source header and privacy cache policy.

The gzip response retains `Cache-Control: private, no-store`: publication,
moderation and spray-wall visibility are checked on every request. Nothing stores
compressed output between requests. Byte and URL budgets still apply to the
uncompressed XML before compression; the fixture test requires a full climb shard
to compress to less than one fifth of its original size. This is a transfer-size
check, not a measured production cost saving.

## The build-plans shard

`/sitemaps/build-plans.xml` remains empty while the Build plans pages carry
`noindex`, including when local or staged access enables the `cnc-packs` flag.
The shard is declared `expectsUrls: false`, so an empty pre-launch answer is valid.

A launch follow-up must change page indexability and sitemap publication together,
after licence approval. Public marketing and licence pages can then join the
all-locales hreflang expansion. Per-buyer order pages remain excluded permanently.

## The app-guides shard

`/sitemaps/app-guides.xml` lists the English `/apps` hub, its board app guides,
and `/compare/spray-wall-apps`. It uses the editorial update date from each
guide's registry entry. Locale-prefixed aliases redirect to the English URL,
and the shard publishes only canonical URLs.

## The climb sitemap switch

Climb sitemaps are **published** (#4648). The surface was paused while www ran on
Vercel, where ~53,000 URLs of crawl drove a render and transfer spike the platform
billed by the invocation; the container on Railway has no per-request ceiling to
buy back, so the pages went out again.

The gate itself stayed, as a kill switch. Publication is on only when the
server-side environment variable `CLIMB_SITEMAPS_ENABLED` is exactly `true`.
Unset values and variants such as `1` or `TRUE` read as off. `Dockerfile.web`
bakes `ENV CLIMB_SITEMAPS_ENABLED=true` into the runner stage, so the deployed
default lives in the repository; a Railway service variable overrides an image
`ENV`, so setting it to anything else on the web service and redeploying
withdraws the whole surface with no code change and no image rebuild.

Disabled mode has one contract across every entry point:

- `/sitemap.xml` omits every `/sitemaps/climbs/N.xml` entry intentionally. It does
  not read the climb store, name `climbs` in `X-Sitemap-Degraded`, or shorten the
  index cache window.
- Direct `/sitemaps/climbs/*.xml` requests return `410 Gone` with
  `Cache-Control: public, s-maxage=3600, must-revalidate`. The one-hour expiry lets
  a later re-enable become visible without leaving crawler retries uncached.
- `/sitemap.xml` does not schedule the climb-store `after()` refresh.
- An authenticated `/api/internal/refresh-sitemap-climbs` request returns
  `{ "shard": "climbs", "skipped": "disabled" }` without scanning the database.
  Authentication still runs first, so an unauthenticated request remains `401`.

The tables, refresh code, and enabled read behavior remain in place either way,
and all other sitemap shards are unaffected by the switch. Turning it off and back
on costs nothing but a redeploy: the store is a cache, and the `after()` self-heal
below repopulates it on the first crawl.

## Crawl traffic and cache boundaries

The August 2026 Vercel cost investigation (#4650) is historical. www now deploys
only to Railway (`.github/workflows/production-deploy.yml`), so its old invocation
bills, Vercel metric commands and pending container-sizing worksheet are not
current operating instructions. Its durable lessons still apply:

- A user-agent classifier prevents known crawlers from following sticky-locale
  redirects; it cannot identify a headless browser using an ordinary browser
  user agent. The August sample included about 2,500 climb URLs and 2,031 distinct
  PostHog persons with one pageview each. That is historical evidence of the
  limitation, not a current traffic count. Classification lives in
  `packages/web/app/lib/is-crawler.ts`; automated-AI access policy is separately
  enforced by `crawler-policy.ts`.
- Analytics pageviews only count clients that execute the analytics code. They
  do not measure total crawl requests, origin renders or CPU. Invocation counts,
  request wall time and billed provisioned memory are likewise not process CPU,
  peak concurrency or resident memory. Size containers from current peak/load
  evidence, including PostgreSQL connection pressure.
- Permit shared caching only for explicitly reviewed routes and responses.
  Session-derived HTML, private content and privacy-filtered sitemap output must
  not enter a shared cache. Indexability does not imply cacheability, and a cache
  header alone does not prove a deployed edge actually caches a response.
- Measure the actual locale and URL variants before changing their indexability
  or hreflang to reduce load. Broad crawl surfaces and cache misses need current
  evidence. Keep route cache policy, authentication/privacy checks and sitemap
  publication consistent; do not turn historical cost estimates into SEO policy.

The historical investigation remains available in
[issue #4650](https://github.com/boardsesh/boardsesh/issues/4650) and Git history.
Use current origin/edge evidence when diagnosing a new crawl incident.

## Where board configurations come from

Two shards need the list of board configurations to build URLs from, and they do
**not** ask the same question. `board-config-source.ts` is the seam.

`getAllBoardConfigsOrThrow` (`server-popular-configs.ts`) answers _which board
pages are worth building_. It reads `popularBoardConfigs` from the backend, which
builds its universe with a `GROUP BY` over `board_product_sizes_layouts_sets` —
the Aurora sync tables. That is the right universe for the home rail and the
mobile board picker, and it is why MoonBoard was in no sitemap for so long:
nothing writes a psls row for MoonBoard. The only writers are the Aurora
importers and no migration seeds one, so MoonBoard was never ranked out — it was
never a candidate.

The sitemap's question is _which climbs are worth indexing_, and MoonBoard is the
largest board in the addressable set. Its configuration is not in the database at
all; it is the static `MOONBOARD_LAYOUTS` / `MOONBOARD_SETS` tables that
`getDefaultRenderBoard` already resolves for every renderer we ship. So
`board-config-source.ts` synthesises one `PopularBoardConfig` per MoonBoard
layout that has listed, non-draft climbs, and appends them to the listed configs
— rather than changing what `popularBoardConfigs` returns, which would couple a
backend deploy to a sitemap change and move the board picker underneath it.

The synthetic configs carry `boardCount: 0` and `totalAscents: 0`, which is
honest (there is no `user_boards` row shape behind them) and nothing more. It
does not hold them last in any ordering: `isBetterConfig` only ranks candidates
within one `boardType:layoutId` group, so the source is additive in **content**
and not in **ordinal** — see "Adding a board also moves `ordinal`" below. The
`climbCount` is `1`, a presence flag and not a count: both shards read it only as
a `> 0` gate, and there is exactly one synthetic config per layout group, so
`isBetterConfig` never compares two of them. The gate is one `EXISTS` per known
layout, answered by the first matching row of `board_climbs_layout_filter_idx`
(listed, non-draft, non-hidden). It replaced a grouped `count(*)` over every
MoonBoard row: on the prod replica that was a 287k-row bitmap heap scan at
224.8 ms and 34,956 buffers per call, and the `EXISTS` form is 0.17 ms and 28
buffers for the same seven layouts. Both caches around it (the Data Cache entry
and the in-process TTL) hold it for 6 h, the same window the setter and climbs
shards use; a layout gains or loses its first listed climb on an import, not on
a crawl.

### Two callers, two fail policies

|                                   | caller                 | on a MoonBoard gate failure     |
| --------------------------------- | ---------------------- | ------------------------------- |
| `getSitemapClimbConfigsOrThrow()` | the climb shards       | **throws**                      |
| `getBoardsShardConfigsOrThrow()`  | `/sitemaps/boards.xml` | logs, serves the listed configs |

The strict one has to be strict. The climbs shard resolves its groups twice per
crawl — once for the summary the index sizes pages from, once for the item build
— and `pagedShardRouteHandler` throws "cache epochs disagree" the moment those two
see different group sets. A tolerated failure there is worse than a 503.

The tolerant one has no second builder to disagree with, and the arithmetic is
lopsided: MoonBoard contributes 8 of `boards.xml`'s 668 items on the dev image
against the listed configs' 660. Before this module existed no database failure
could reach that shard at all — it was a GraphQL fetch behind a backend Redis
cache with a one-year TTL — so 503ing 660 working Kilter/Tension/Decoy URLs
because the MoonBoard gate timed out would be a regression bought with nothing. A
failed **listed** fetch still throws on both paths: that is the leg whose loss
would tell Google the boards were deleted.

That backend cache is written by a daily pg-boss job
(`packages/backend/src/services/popular-board-configs.ts`), never on deploy and
never by a reader. The warm-up used to `DEL` the key on every deploy and
recompute it, so every `/sitemaps/boards.xml` request in that window waited on a
2–3 minute statement, hit the 10 s abort and 503ed, which failed the web deploy
smoke on 2026-09-26. Now the key is only missing when Redis itself has lost it.
Then the backend answers `[]` and queues a refresh, and
`getAllBoardConfigsOrThrow` treats an empty list as a failed fetch and throws,
so the shard 503s until the job has refilled the key (about 30 s). It never
publishes a boards shard with no boards.

The gate query carries a 10 s budget applied _inside_ the shared single-flight
promise, so a give-up is not memoised and the next caller retries instead of
joining a stall that already gave up. Nothing else bounds it: the pool sets
`connect_timeout: 30` and `statement_timeout` is off by default (PgBouncer
rejects it as a startup parameter — see `docs/operations/db-connectivity.md`).

### The refresher is the only door

Since the climb store landed, adding a board to the sitemap means adding it to
`buildAllTier2UrlRows()`, and nowhere else is sufficient. The shard pages do not
build anything: they read `sitemap_climb_urls`, and that table is written by one
refresher whose only selection entry point is that function. A config that
reaches `/sitemaps/boards.xml` and the live summary fallback but not the
refresher produces a store that has never heard of the board and a shard that
emits nothing new — a change that looks complete in review and ships a no-op.
`__tests__/moonboard-reaches-the-store.test.ts` exists to red exactly that
half-done edit.

Adding a board also moves `ordinal`, because `resolveClimbSitemapGroups` orders
by board type rather than appending — the sort is a plain lexicographic compare
on `boardType`, so `moonboard` landed between `kilter` and `soill` rather than on
the end. On the dev image that pushed 15,032 Soill/Tension/Touchstone URLs from
pages 3–5 onto pages 8–9. That is a catalogue change, which is what `ordinal` is
allowed to move for; each page stays self-contained and its `<lastmod>` is
recomputed from the rows it actually holds. A board type that must NOT move the
existing ordinals needs an explicit rank in that sort — `boardCount` and
`isBetterConfig` cannot deliver it, since neither is consulted across groups.

## Catalogue board aliases

Catalogue `/b/{slug}/{angle}/view/...` and `/list` aliases emit `noindex, follow`.
Public aliases keep the catalogue canonical; private, unlisted and hidden content
keeps its existing canonical exclusions. Share links and app handoff still work.
Spray climb views keep their own visibility and indexation policy because their
`/b/` URL is their only canonical surface.

Applebot gets a separate `robots.txt` group discouraging `/b/*/*/view/` in
each locale. Longer allow patterns preserve the canonical climbs of published
spray walls using the sitemap visibility checks and a fresh slug lookup. Unlisted boards and boards attached
to undiscoverable gyms stay out of that list. If the lookup takes over one
second, fails, or cannot produce a safe, bounded list, Applebot follows the
default group. This guidance leaves direct requests and link previews intact.
After deployment, check the Applebot group on `/robots.txt` and compare Railway
Applebot requests to board aliases and catalogue URLs separately.

No current sitemap builder publishes catalogue climb aliases. The climb source
sets `boardSlug` only for spray groups; catalogue groups build config-tuple URLs,
and the boards shard does the same for list pages. Search Console's historical
“Submitted” status does not identify a current shard. After deployment, inspect a
known catalogue alias again after Google recrawls it to confirm exclusion by
`noindex`; the code change alone cannot confirm recrawl or index removal.

## Public spray walls

A spray wall is a climber's own wall, so SW-03 kept the whole board type out of
both shards. SW-16 (#5449) narrowed that to one exception: the **climbs** of a
wall whose owner marked it public are submitted for crawling. Everything else
about the exclusion stands.

Where the walls come from: `spray-wall-configs.ts`, a second config source next
to the MoonBoard one and behind the same two caches. A wall has no
`board_product_sizes_layouts_sets` row that `getAllBoardConfigsOrThrow()` would
return — the rows it does have are deliberately `is_listed = false` — so this
asks its own question instead of changing what the home rail reads. A wall
qualifies only when all of this is true:

- `user_boards.is_public` is set. That is the owner's own decision and the only
  consent that exists. `is_unlisted` is not a second door: unlisted means
  "reachable if you have the link", and a sitemap is the opposite of being
  handed a link.
- `spray_walls.current_version_id` is not null, so the wall has a published
  photo. A draft wall has no holds anyone but its owner can set on.
- Neither `user_boards.deleted_at` nor `spray_walls.deleted_at` is set.
- The wall has a `user_boards.slug`, and at least one listed, non-draft,
  non-hidden climb.

The URLs are the `/b/{slug}/{angle}/view/{name}-{uuid}` shape, not the
config-tuple tree. `/spray/...` is not routed on www at all, so those URLs would
404; the slug front door is where a spray climb page already sends its own
canonical, built with the same `constructBoardSlugViewUrl` and the same resolved
climb name, so the submitted URL and the page's canonical are byte-identical.
The slug travels on the config as `sprayWallSlug`, and `isIndexableClimbConfig`
treats its presence as the permission: a spray config without one is dropped,
whoever built it.

`buildChosenSubquery` in `climb-query.ts` carries
`sprayClimbVisibilityCondition(..., null)` as a belt underneath that. It is not
the gate that decides anything in normal operation — the config source is — but
if a private wall's layout ever reached a group, the query returns no rows
instead of the wall's whole catalogue. The `null` is the viewer: a sitemap has
no reader to be, so only walls an anonymous visitor could already see may appear.

`/sitemaps/boards.xml` is unchanged. A wall has no `/b/{slug}/{angle}/list` page
on www, so there is no board URL to emit and `getBoardsShardConfigsOrThrow()`
never calls the spray source.

Expect most walls to contribute nothing. A wall's climbs clear
`TIER_2_MIN_ASCENTS` (10 ascents at the published angle) like every other climb
in the shard, and a home wall rarely has ten people logging the same problem.
That is the tier-2 rule working, not a bug in this source — the walls that do
clear it are gym spray walls with real traffic.

## Canonical climb configuration

A catalogue climb's URL uses the existing default board for its layout when
the climb fits. Otherwise it uses the tallest compatible catalogue size, with
width and then size ID as tie-breakers. The chosen size carries all its
available hold sets and must have a readable URL that resolves to the same
tuple. Original and Homewall have separate layouts and coordinate frames.
Woods keeps its physical size and spray keeps its public wall slug.

Climb metadata, structured data, setter links and sitemap URL generation share
this size and hold-set rule. Board browsing and app handoff use the user's board
context. The sitemap still uses the popular group for eligibility, including
its size and hold-set filters. It then uses each eligible climb's own
compatibility to build the published URL.

## Physical board climb links

A physical board link preserves the gym, board and angle for the person
opening it. On catalogue climbs those URLs are alternate copies. List rows,
captions, angle links, gym previews and similar climbs retain the physical
href with `rel="nofollow"` and prefetch disabled. Crawlers can ignore the
hint. Canonical catalogue links and spray-wall climb links remain discoverable.
See [Cloudflare cache eligibility](../operations/cloudflare.md#public-catalogue-climb-html).

## Translated climb views

Catalogue climb views in both the config-tuple and `/b` route trees, including
spray climbs, emit `noindex, follow` for every non-default locale. They keep the
English canonical URL and share-card metadata. Climb names are user content,
so these translated views remain shareable without adding another indexed page
for each language. English views keep their existing indexing rules; private,
unlisted, and hidden content keeps its stricter visibility metadata.

The climb sitemap remains default-locale-only and advertises no translated
copies. Climb views emit no `hreflang` alternates. After deployment, inspect a
translated climb URL in Search Console to confirm Google has recrawled the
`noindex`; a local metadata test cannot establish Google's indexing state.

## One rule picks the published angle

The angle is a path segment (`/{board}/{layout}/{size}/{sets}/{angle}/view/…`),
so two builders that pick different angles for the same climb publish two URLs
for one page. `published-angle.ts` is the single rule, and both callers build
their query from it: the climbs shard (`climb-query.ts`) and the setter front
door (`server-setter-data.ts`).

It shipped as two hand-written `ORDER BY`s and they disagreed on 28 tier-2
climbs — every one a setter row linking to a URL the shard never submitted.
After the change, 0 of 85,596 disagree, pinned by a byte-comparison of the two
real builders' rendered SQL in `server-setter-data.test.ts`.

Two parts are easy to get wrong:

- **`publishableAngles` reads `getRoutableBoardAngles`, not `ANGLES`.** `ANGLES`
  is the picker — 5-degree steps, and only 25° and 40° on MoonBoard — while the
  write contracts accept every integer 0-90 and `parseBoardAngleSegment`
  resolves all of them. Picking from `ANGLES` refuses to publish pages that
  exist. Grasshopper additionally carries -5°, which is a real URL there and a
  404 on every other board, so the setter-side guard is a `CASE` over the row's
  own `board_type`.
- **`nulls last` on the ascent count** is load-bearing on the setter side and a
  no-op on the shard side (which already filters `ascensionist_count >= 10`).
  Postgres sorts NULLs first under a bare `DESC`, which would hand a climb the
  angle of a stats row recording no ascents at all.

## The setter identity clock

`/sitemaps/setters/N.xml` dates each setter from `GREATEST` of two things: the
newest of their visible climbs' content clocks, and an **identity** clock. The
identity half exists because the page's `<h1>`, summary, avatar and
`ProfilePage` JSON-LD come from `users` / `user_profiles` through
`user_board_mappings` — rename a mapped setter and every one of those changes
while the climb rows sit still.

Three things about it are easy to get wrong, and all three shipped before being
caught (#5200, #5206, #5207):

- **`user_profiles.updated_at` has to be stamped on write.** The column only
  carries `defaultNow()`, so without `updateProfile` setting it explicitly it
  records profile *creation* and the clock never moves for the exact edit it
  exists to catch.
- **`board_username` needs its own index.** The lateral runs once per eligible
  setter (~31k per refresh) inside the expensive catalogue scan.
  `user_board_mappings`' other indexes all lead with
  `user_id` or `board_type`, so before `board_user_mapping_username_idx` this
  was a sequential scan each time.
- **`linked_at` is aggregated per user, not read off a row.** It has to be in
  the fold — it is the only clock that moves when an account is newly linked,
  which is when the rendered identity flips from the raw username to that
  user's name. But one user can hold the same setter name on several boards
  (the unique index is `(user_id, board_type)`), and those rows share a
  `user_id` and a profile, so no `ORDER BY` over user columns separates them.
  Reading `linked_at` off whichever row `LIMIT 1` reached would let `<lastmod>`
  move — or go backwards — after a plan change alone. `max()` grouped by user
  is the honest clock.

The page resolves the same identity in `fetchSetterIdentity`, with the same
`ORDER BY`, so the clock describes what a reader actually sees.

### Persisted setter summary and cold starts

The index reads `sitemap_shard_refreshes` on the primary, keyed by `setters`.
It no longer computes the full setter list on a cold Next Data Cache miss:
that scan averaged 13.4 seconds and peaked at 33.7 seconds, exceeding the
index's three-second budget. Configuration grouping, setter selection, identity
clocks, routable angles and row validation now live in
`@boardsesh/db/queries/sitemap`, shared by the web page builders and backend.

The backend's HTTP cron-only `refreshSetterSitemapSummary(force: Boolean = false)`
computes and validates the complete list before atomically replacing the count
and newest content timestamp. A primary transaction holds an advisory lock,
uses a serial plan and bounds SQL statements at 45 seconds. Empty lists,
unencodable usernames, invalid dates and query failures retain the previous row.
Concurrent refreshes return a benign `locked` result. `force` bypasses the
six-hour freshness check only; validation and locking always apply.

The scheduler calls the mutation with `force: true` at `10 */6 * * *` UTC,
offset from the climb refresh. Forced scheduling avoids skipping the next tick
because the previous scan finished several seconds after its scheduled minute.
Stale summaries remain readable. Missing or corrupt summaries degrade the index
under its existing 60-second cache policy without running a foreground scan.
The index schedules backend recovery with `after()`, using a single in-flight
call per web process, a 60-second retry floor and a 90-second HTTP timeout.

Deploy the backend and scheduler first, invoke the authenticated mutation once
and confirm a positive count, then deploy web. Restarting web should retain
setter pages in `/sitemap.xml` without `X-Sitemap-Degraded: setters`. The direct
setter pages keep their six-hour item cache, primary privacy rechecks,
`private, no-store` responses and fail-closed handling of summary/page mismatch.
If the summary row is lost later, the next index crawl triggers recovery.

Build-plans remains intentionally absent while its pages are `noindex`,
including when access is enabled. Its registry entry opts out of empty-result
warnings; unexpected failures still log and degrade normally.

## Degrade at the index, fail closed at the shard

The doctrine splits by layer, and the split is deliberate.

- A **shard route** 503s when its builder throws, or when a shard that expects URLs
  builds none. Telling Google those pages no longer exist is worse than telling it to
  retry — a 5xx keeps the last good copy, a short 200 does not.
- The **index** degrades instead. A builder that throws, misses `SHARD_DEADLINE_MS`
  (3 s), comes back unexpectedly empty, or blows the URL budget is logged loudly, its
  `<sitemap>` entry is omitted, and the index still answers 200 with whatever built.

A degraded index gets `s-maxage=60, must-revalidate` instead of the usual hour plus a
day of `stale-while-revalidate`, and names what it dropped in the `X-Sitemap-Degraded`
response header. Sixty seconds keeps "partial beats nothing" without pinning a
cacheable lie at the edge for 25 hours.

The index only 503s when there is nothing left to publish at all.

## The climb store

The climbs shard is the largest surface by two orders of magnitude — roughly 52,000
URLs across six pages — and used to be the one least able to meet the 3 s deadline.
Its summary is two numbers, but the COST of those two numbers was the full
`DISTINCT ON (climb_uuid)` tier-2 scan once per `(board_type, layout_id)` group,
sixteen groups, sequential (concurrent heavy scans against a pool of ten is the #4461
starvation). Measured on the full-board dev image, the largest single group: 16.7 s
cold, 3.8 s warm, 0.95 s fully warm. No cache temperature meets 3 s, so any request
that missed both cache layers dropped every climb URL out of the index for at least a
minute (#4523). The shard pages had the same disease with a worse bill: page N was a
JS slice of the whole ordered list, so a cold `/sitemaps/climbs/N.xml` cost the full
scan plus URL rendering — 51 s in production, once per page on a cold crawl (#4552).

So the answers are stored instead of recomputed, in two tables written by one
refresher inside one transaction:

- **`sitemap_shard_refreshes`** (`packages/db/src/schema/app/sitemap-shard-refreshes.ts`)
  — one row per shard: `shard_id`, `item_count`, `last_modified`, `computed_at`.
  Keyed by shard rather than modelled on climbs, because `playlists` (#4524) has the
  same shape of problem.
- **`sitemap_climb_urls`** (`packages/db/src/schema/app/sitemap-climb-urls.ts`) — the
  rendered tier-2 URL list, one row per submitted URL: `ordinal` (int PK), `path`,
  `last_modified`, `board_type`, `layout_id`. `ordinal` is the 0-based emission order
  (groups in `resolveClimbSitemapGroups` order, then `uuid ASC` within a group), so a
  page is `WHERE ordinal >= start AND ordinal < start + perPage` — measured at 21 ms
  for a 10,000-row range against a 53,000-row stand-in with no index beyond the PK.
- **`climb-store.ts`** — `fetchClimbShardSummary()` reads the summary row (~1 ms) for
  the registry's `summary()`; `buildClimbShardPage()` reads an ordinal range for the
  registry's `buildPage()`; `refreshClimbSitemapStore()` writes both. The summary is
  DERIVED from the built URL rows (count + max `last_modified`), so one set of
  sixteen scans feeds both tables and they can never describe different sets.
  That is also why a page read takes its total from the summary's `item_count`
  rather than a `count(*)` over `sitemap_climb_urls`: the two are committed in one
  transaction, and the one-row read replaced a ~130k-row scan (10.5 ms and ~400
  block reads) on every page fetch.

The URL table also buys the index a **per-page `<lastmod>`**
(`fetchStoredClimbPageLastmods`, a `max(last_modified)` per ordinal bucket): one
stats update no longer makes all six pages look changed. It is strictly
best-effort — an empty store or a failed aggregate falls back to the shard-wide
value and never degrades the shard.

Both tables are a **cache, not a source of truth**, and are retained even when the
switch is off. Truncating them loses no source data: the read paths fall back to the
live scan they replaced, and the next refresh repopulates them. Truncate them
together: the page read takes its total from the summary row, so a summary left
behind over an empty URL table reads as a torn page and 503s until the next
refresh, instead of falling back.

### Read behaviour

| store state         | what happens                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| fresh row           | served — the only path that meets the deadline                                                                              |
| no row              | falls back to `fetchTier2Summary()`, i.e. the old live scan. Correct, but slow enough to lose the shard                     |
| row older than 48 h | still **served**, plus a `console.error`. A sitemap whose `<lastmod>` drifted by a day beats a shard missing from the index |
| read throws         | falls back to the live scan, plus a `console.error`. The realistic cause is the migration not having been applied           |

The page read (`buildClimbShardPage`) follows the same doctrine: no summary row
(nothing has ever been refreshed) or a read that throws falls back to the live
grouped build —
the 51 s path, correct and never worse than before the store existed. It is
TTL-cached per instance, so only the first request into an empty store pays it
(measured on the dev image with MoonBoard in: 22.7 s for the first hit against a
warm database, dev route compile included, then 0.40 s and 0.48 s; the same scan
costs 64.9 s cold — see "What the refresh costs" below, it is the same builder).
The `after()` self-heal only fires on `/sitemap.xml`, so a crawler that lands on
a page URL first has to be allowed to finish that slow build rather than be cut
off. On the Railway container it is, with nothing to configure: the route carries
no `maxDuration`, for the same reason `/sitemap.xml` dropped its own (#4648) —
there is no per-invocation ceiling to raise. There is no staleness bound on
pages; the summary row's 48 h shout covers the store as a whole, since both
tables share one refresh.

### Saying which path served (#4583)

The fallback is correct, and that is exactly the problem: an empty store produces a
complete, correct sitemap, so nothing external goes red while every crawler fetch
behind it pays the scan. The climbs shard was absent from the production index on
every request from the day W-23 landed until #4661, and the reason it stayed there
for weeks is that a degrade only ever reached a `console.error`.

So a fallback names itself, on two channels:

- **`X-Sitemap-Climbs-Source: store | live`** on `/sitemap.xml` and on every
  `/sitemaps/climbs/N.xml`. Set from the `source` the summary and page builds have
  already returned — never a fresh read. That matters: the index races each summary
  against `SHARD_DEADLINE_MS` and `withDeadline` cannot cancel the loser, so a
  diagnostic that issued its own query could outlive the deadline it describes and
  hold the whole index open to `maxDuration`. A rejected or timed-out summary
  reports no source at all rather than guessing, since `X-Sitemap-Degraded` already
  covers that case. On a page the build's own answer wins over the summary's: a
  fresh summary row against an empty URL table is exactly the state the deploy that
  added the store was in.
- **A Sentry event**, from `reportStoreFallback` in `climb-store.ts`, at most once
  per reason per instance per six hours (`summary-empty`, `summary-read-failed`,
  `page-empty`, `page-read-failed`). The page-path event fires _before_ the 51 s
  fallback build, so a request killed partway through cannot swallow it.

`scripts/production-smoke.ts` asserts this header on every deploy, and the
assertion is deliberately the inverse of what it used to be. While publication was
paused the smoke required the header to be **absent**, the index to omit climb
shard URLs, and a direct climb shard request to return the cacheable 410 — so
re-enabling the surface could not be done by changing an environment variable
alone. #4648 restored publication together with both source diagnostics. The
index must carry climb `<loc>` entries, `/sitemaps/climbs/1.xml.gz` must contain valid XML,
and both must name a source. #6254 subsequently changed the rendered page
response to `private, no-store` for publication revocation. The tripwire still
works in the other direction — an image that lost `CLIMB_SITEMAPS_ENABLED` turns the post-deploy smoke red instead
of silently withdrawing 53,000 URLs. A `live` source is a WARN rather than a FAIL:
correct, complete, and paying the scan the store exists to retire.

Since the privacy controls in #6254, climb and setter pages and the playlist
shard recheck their cached URL candidates before rendering them. For climbs and
setters the recheck keeps only listed, published, unhidden climbs that are not on
a spray wall hidden from an anonymous reader: a published, listed climb is public
whoever set it, so no account or item audience is consulted. These responses
still use `private, no-store`, because unlisting a climb, a community hide or a
spray wall going private can withdraw a URL, and neither browsers nor shared CDNs
may reuse the XML after that. The playlist shard answers `private, no-store` too,
because a playlist keeps its owner's audience. The materialised climb store still
avoids the expensive grouped scan; response caching must not bypass the live
visibility filter. The production smoke requires both directives and rejects
`public` and freshness caching directives, while retaining the XML, nonempty URL,
status and source checks.

The index still uses `s-maxage=3600`, so its source and `X-Sitemap-Degraded`
diagnostics can be up to an hour old when a CDN ignores the smoke's
`Cache-Control: no-cache` request header. The climb page's source diagnostic is
read on a fresh request under its no-store policy. Sentry events have no CDN lag.

### Who refreshes it

Three paths, in order of who does the work:

1. **The scheduler.** `refresh-sitemap-climbs` in
   `packages/scheduler/src/jobs/registry.ts` triggers
   `/api/internal/refresh-sitemap-climbs` at `0 */6 * * *` UTC with a 15-minute
   `timeoutMs`, and Sentry raises a missed-occurrence issue on
   `scheduler-refresh-sitemap-climbs` if a run does not check in. The six-hour
   refresh bounds staleness of the stored candidates and their `<lastmod>` values without
   repeating sixteen `DISTINCT ON` scans on each crawler request. Current
   publication consent is checked separately on every page render; the
   refresh interval is not a response-cache window.
   `SCHEDULER_DISABLED_JOBS=refresh-sitemap-climbs` unschedules it without a deploy. See [scheduler.md](../backend/scheduler.md).

   This replaces the bespoke one-shot Railway cron service an earlier draft of
   the runbook called for. The scheduler is that service and already has the
   monitors, the per-job timeout and the kill switch.

2. **The `after()` self-heal** on `/sitemap.xml` itself. After the response has
   flushed — so it cannot touch the 3 s deadline or the latency a crawler sees — the
   index kicks a refresh if the summary row is missing or past 48 h, **or if
   `sitemap_climb_urls` is empty**. That last probe matters on the deploy that adds
   the URL table: an older summary row can still be fresh while the new table is
   empty, so a summary-only check would wait for the age threshold while every page
   request took the 51 s fallback. Single-flighted per instance behind a 15-minute floor.
   This keeps the enabled surface scheduler-independent: a missing or old store
   degrades to "healed by the next crawl", not to a permanently broken sitemap.
3. **By hand**, after re-enabling the switch or a deploy that leaves the store empty:

   ```
   curl --fail-with-body --silent --show-error \
     -H "Authorization: Bearer $CRON_SECRET" \
     https://www.boardsesh.com/api/internal/refresh-sitemap-climbs
   ```

   Neither the scheduler nor the `after()` hook makes this necessary — both fire
   on their own — but it closes the window immediately and reports refusals
   directly: a 409 prints why the refresh was declined and exits non-zero, while
   the self-heal only writes that to the log. While the switch is off, the same
   authenticated curl returns `skipped: "disabled"` and performs no scan.

### Post-deploy verification, and the way back

Publication is on, so there is no re-enable to run. What follows is the check
list for a deploy that touches this surface and the way to withdraw it again.

**After a deploy**, `production-smoke.ts` already asserts the shape: the index
lists `/sitemaps/climbs/1.xml.gz`, the shard answers 200 with gzip XML, and both name a
source. Read the source it reports. `store` is healthy; `live` is a WARN that
means the store is empty or unreadable and every page fetch behind it is
rebuilding the whole ordered list, so trigger a refresh by hand and confirm it
comes back `store`:

```sh
curl --fail-with-body --silent --show-error \
  -H "Authorization: Bearer $CRON_SECRET" \
  https://www.boardsesh.com/api/internal/refresh-sitemap-climbs
```

A stored, non-empty refresh answers 200 with `"skipped": null` and an
`itemCount` in the tens of thousands. A 409 names the refusal — see the table
below — and leaves both tables untouched.

**Watch, for the first day**, the two open connection-pressure issues (#4842,
#4861) that this surface's crawl load feeds: `/health/db`, the web service's 500
rate, and `pg_stat_activity` web connections.

**To withdraw the surface again**, set `CLIMB_SITEMAPS_ENABLED` to `false` on
the Railway `web` service (Variables → the web service → deploy the staged
change). The service variable overrides the image `ENV`, so this takes effect on
the next deploy with no code change and no rebuild. Within one CDN window the
index stops listing climb pages and `/sitemaps/climbs/*.xml` returns the
cacheable 410. The store keeps its rows; nothing needs repopulating on the way
back. The post-deploy smoke will then go red on the enabled contract, which is
the intended tripwire — flip the smoke back in the same change if the withdrawal
is meant to last.

**A DNS rollback to Vercel withdraws this surface.** `CLIMB_SITEMAPS_ENABLED`
is baked into `Dockerfile.web`, which only the Railway image build reads, and
`WEB_DEPLOY_TARGETS` still lists `vercel` for the rollback window
([production-deploy.md](../operations/production-deploy.md#web-deploy-targets)). So the
Vercel deployment serves the withdrawn contract — no climb entries in the index,
410 from `/sitemaps/climbs/*.xml` — and rolling www back to it drops ~53,000
URLs until `CLIMB_SITEMAPS_ENABLED=true` is set on the Vercel project and it
redeploys. That deployment's `/sitemap.xml` also runs on the platform's default
function duration now that #4648 removed `maxDuration = 300`, which was the
Vercel Pro ceiling. Nothing catches either: the Vercel post-deploy smoke is
commented out in `production-deploy.yml`.

**Do not** re-add a schedule to `packages/web/vercel.json`, and do not stand up
a second cron service: the refresh runs on the Railway scheduler
(`refresh-sitemap-climbs`), and `registry.test.ts` reds if a path is scheduled
on both sides.

### What the refresh costs

Worth stating as a range, because the spread between a warm and a cold Postgres
is wide enough to mislead if only one end is quoted. All measured on the full
dev image (648k climbs, 85,347 tier-2 URLs across 13 groups, MoonBoard included),
through the real cron route:

| database state                          | `scanDurationMs` | measured                       |
| --------------------------------------- | ---------------- | ------------------------------ |
| cold — container restarted, empty store | **64.9 s**       | #4578 review, reproduced twice |
| warm, repeat runs on a loaded box       | 20.0 – 28.4 s    | #4578 review, three runs       |
| warm, quiet box                         | 8.9 – 12.2 s     | #4578 authoring, two runs      |

Budget against the **cold** number. `maxDuration` on the refresh route is still
300 s — vestigial on the container, load-bearing only on the frozen Vercel
rollback deployment; scaling 64.9 s by production's projected 126,642 rows over
the dev image's 85,347 gives roughly **96 s**, so that margin is about 3x, not
the 24x the warm figure suggests. The same scan is what `buildClimbShardPage`
falls back to when the store is empty, and on the container that fallback has no
ceiling to run into.

### Refusals, and how to get out of one

The endpoint can skip before or during a refresh. Disabled mode answers 200 before
the refresher runs. Of the four refresher-level cases, two are benign concurrency and
answer 200; two mean the store is frozen and answer **409**.

| `skipped`    | status | meaning                                                                                                                       |
| ------------ | ------ | ----------------------------------------------------------------------------------------------------------------------------- |
| `disabled`   | 200    | the switch is off; no database scan runs                                                                                      |
| `locked`     | 200    | another instance holds the write lock                                                                                         |
| `superseded` | 200    | another instance wrote a newer answer while this one was scanning                                                             |
| `empty`      | 409    | the scan computed 0 climbs. Never stored — a stored zero makes the index drop the shard, which is the bug this table prevents |
| `shrank`     | 409    | the scan computed less than half the stored count                                                                             |

A refusal protects **both** tables: a declined refresh leaves `sitemap_climb_urls`
exactly as it was, so the shrink guard cannot half-apply and strand the pages on a
different catalogue than the summary advertises.

`?force=1` bypasses the shrink guard, and only the shrink guard. Use it when the
catalogue genuinely shrank; without it, a real shrink would make every scheduled run
decline forever while the read path kept serving a frozen count. It never bypasses the
lock and never lets a zero be stored.

### Locking

The sixteen scans run **outside** any transaction — they take tens of seconds, and
holding a pooled connection idle-in-transaction for that long against a pool of ten is
the starvation the sequential loop already exists to avoid. Only the writes are
transactional — the summary upsert plus the URL swap (`DELETE` then re-insert in
chunks of 1,000 rows, because 5 columns × ~52,000 rows in one statement blows
Postgres's 65,535 bind-parameter cap) — and the transaction takes
`pg_try_advisory_xact_lock` as its first statement. One transaction for both tables
is what gives the count the index advertises and the rows the pages serve a single
epoch; MVCC keeps concurrent page reads on the previous rows until the commit.

Transaction-scoped, never session-scoped. `pg_try_advisory_lock` plus a release in a
`finally` is not mutual exclusion on this client: drizzle's `execute()` runs on an
arbitrary pooled connection while `transaction()` reserves a different one, so the
writer would not hold the lock it took and the unlock could land on a connection that
never owned it. Behind PgBouncer transaction-pooling it is worse than useless.
`packages/db/src/schema/app/sync-daemon-leases.ts` documents the same trap at length.

That lock serialises the _write_. Two instances can still _compute_ concurrently; the
`superseded` check means the later finisher writes nothing instead of clobbering a
newer answer.

## The playlists cache

`playlists` is a fixed shard, so the index asks it for the whole item list — one
indexed query for every public playlist holding at least one climb. Uncached, that
ran live on every `force-dynamic` index request. Measured across 12 distinct origin
computations of the production index on 2026-08-19, `playlists` was named in
`X-Sitemap-Degraded` in 4 of them, dropping 10,752 locale-expanded URLs each time
(#4524). The shard route itself measured 1.3–4.3 s per CDN miss.

It gets the boards treatment, not the climbs treatment, and the difference is a size
question. The rows are the whole answer and they are small: 2,688 rows of
`{ uuid, updatedAtIso }` is ~200 KB of JSON, ~840 KB at the hard `MAX_ITEMS_PER_SHARD`
cap. That was measured against Vercel's 2 MB Data Cache entry ceiling; off Vercel the
thing to stay small against is the standalone server's in-process incremental-cache
budget, and a megabyte of rows fits where the climb item list (>10 MB) would evict
everything around it. That size gap is the whole reason climbs needed the
Postgres-backed store instead. So
playlists caches the answer, which fixes the index _and_ `/sitemaps/playlists.xml`;
a summary would have fixed only the index.

Two layers, in `playlist-query.ts`:

- **Next Data Cache** (`unstable_cache`, 1 hour, tag `sitemap-playlists`) — shared
  across instances, so a cold lambda does not re-run the query.
- **In-process TTL + single-flight** (1 hour) — `unstable_cache` does not dedupe
  concurrent misses, and a crawl burst is the index plus the shard route arriving
  together. Nothing is stored on rejection, so a failure is never memoised.

### Dates do not survive the Data Cache

`unstable_cache` JSON-serialises. A cached `Date` comes back a **string**, and
`renderLastMod` calls `lastModified.toISOString()` on it — a TypeError that 503s
`/sitemaps/playlists.xml` and degrades the index harder than no cache at all. So the
cache stores `updatedAtIso` and the wrapper rehydrates with `new Date(...)`, once per
TTL. A naive `unstable_cache` wrapper makes this bug worse; do not "simplify" that
pair away. The climbs summary has the same pattern for the same reason.

The round trip is lossless without a `to_char`: `playlists.updated_at` is a
`timestamp` holding UTC and comes back through drizzle's timestamp decoder
(`new Date(value + '+0000')`). `climb-query.ts` needs `to_char` only because its raw
`sql` fragment bypasses that decoder.

### Why the warm lives in `after()`

`/sitemap.xml` calls `after(warmPlaylistSitemapCache)`. That is not belt-and-braces —
without it the fix only heals probabilistically.

On a first-population miss, `unstable_cache` registers its cache write in
`workStore.pendingRevalidates` only **after** the callback resolves, while the route
module snapshots `Object.values(workStore.pendingRevalidates)` into `pendingWaitUntil`
at response time. An index that abandoned the query at the 3 s deadline has already
returned, so its eventual write goes into an array nobody is holding and a container
that restarts or a serverless instance that freezes drops it — and the next request
misses again. Running the same
fetch inside `after()` puts it under `withExecuteRevalidates`, whose `finally` diffs
the store and awaits writes that appeared while the callbacks ran. The abandoned
query is covered too, because the warm shares its in-flight promise.

The warm returns without touching Postgres when the in-process cache is fresh, and a
persistently failing query is held off by a 60 s per-instance floor rather than
re-running on every crawl hit.

### The statement timeout

The query runs inside an explicit transaction with `SET LOCAL statement_timeout = '15s'`.
`withDeadline` stops _waiting_ at 3 s but does not cancel, so before this an abandoned
query kept a connection out of a pool of ten for as long as it liked.

Fifteen seconds bounds a pathological plan; it is deliberately not tuned to the
index's deadline, because `/sitemaps/playlists.xml` legitimately takes up to ~4 s and
a deadline-tight timeout would break a working URL. A 57014 surfaces as a throw, which
the index already degrades on and the shard route already 503s on.

`SET LOCAL` in a transaction is the only form available: the `DB_STATEMENT_TIMEOUT_MS`
startup parameter is deliberately off because PgBouncer transaction pooling rejects it
and fails every connection (`packages/db/src/client/postgres.ts`, `docs/operations/db-connectivity.md`).

## What is still slow

`/sitemaps/climbs/N.xml` is fixed (#4552) — a stored page reads in
milliseconds. What remains slow is the **fallback**: an empty
`sitemap_climb_urls` (a truncation or local dev) still takes the 51 s live build until
the first refresh runs. The self-heal's empty-table probe bounds that window to one
crawl of `/sitemap.xml`; the manual curl closes it immediately. Disabled requests do
not reach either path; they return the cacheable 410.

That one crawl really does degrade, and it is worth knowing what it looks like so
nobody mistakes it for a regression. Measured on the dev image with the store
truncated, over the thirteen groups the code resolved when this branch was
cut — the shape is what matters here, and the counts are owed a re-measure
since `main` widened the tier-2 angle predicate to the routable set: `/sitemap.xml`
answers 200 in 4.3 s with `X-Sitemap-Degraded: climbs` and no climbs pages
listed, then the `after()` self-heal writes 85,347 rows and every request after
it is healthy at ~0.1 s. Do not reach for concurrency here — a fan-out over the
group list was tried and dropped, because a cold thirteen-group scan does not fit
in `SHARD_DEADLINE_MS` at any lane count and the pool is ten connections wide
(#4461). The answer to a slow fallback is a refreshed store.

Both shard paths now check bytes, and they check different numbers on purpose
(#4618, closed by #4648).

`MAX_SHARD_BYTES` (45 MB) is the **protocol backstop** on any file, fixed or
paged: sitemaps.org rejects one over 50 MB uncompressed and Search Console
rejects it whole rather than reading part of it, so 503-and-retry beats serving
it. 45 MB is that limit with the same 10% headroom `MAX_URLS_PER_SHARD` keeps
against 50,000 URLs. Until #4648 the fixed path had no byte check at all, and the
constant it was missing was Vercel's 4.5 MB response ceiling — a number *below*
what the URL cap allowed, which is what made #4618 a bug rather than a gap.

`pagedShardByteBudget(urlsPerShard)` is the **working guard** on a paged page:
its own page size at 500 bytes/URL, so the climbs pages get 5 MB rather than 45.
A ceiling eighteen times the page it guards cannot see the regression that
matters, which is a per-URL cost that multiplied rather than a shard that grew.

The arithmetic, re-measured on www on 2026-09-02. `/sitemaps/playlists.xml` serves
2,615,676 bytes across 3,020 `<url>` entries: **866 bytes per URL** for an
`all-locales` shard, dominated by the five-entry `xhtml:link` block. (#4618 records
~216 B/URL, from before the alternates block existed, so every row in its table
understates the cost by about four times.) A climbs page is `default-locale-only`
with no alternates block and costs ~250 B/URL, so fanning it out to locales — the
change `entries.ts` warns against — would take a page from 2.5 MB to 8.7 MB. That
is what the 5 MB page budget catches and a 45 MB one would not.

One thing still follows, not urgent: at 866 B/URL, `MAX_ITEMS_PER_SHARD` (9,000
items × 5 locales → 45,000 URLs) lets a fixed shard reach ~**39 MB**, a little
more now that each URL carries a sixth `xhtml:link` for Italian. That is legal and it
still serves, and it is a lot of file to hand a crawler. Paging `playlists` onto
the `PagedSitemapShard` machinery — which would give it a page-sized budget the
way climbs has one — is #5073.

## Operational gotchas

- **A deploy that changes climb URL shape needs a manual refresh.**
  `sitemap_climb_urls.path` is rendered at refresh time, so new URL logic keeps
  serving the old shape until the next scheduled run, the self-heal's staleness
  threshold, or someone runs the curl above. The old URLs still resolve and point at
  the climb's selected canonical angle and board configuration. Run the refresh
  after deploying a canonical configuration change to replace the old paths promptly.
- **`scripts/production-smoke.ts` pins the published state.** It fails if the index
  stops listing climb pages, if the shard stops answering 200 XML, or if either
  drops its source header. Withdrawing the surface therefore takes a smoke change
  as well as the environment variable — the same tripwire that used to point the
  other way.

## Setter structured data

Setter pages emit a `ProfilePage` whose sole `mainEntity` is the named `Person`,
plus a sibling `ItemList` for crawlable climb links. The list's `url` names the
current document, including `?page=N`; its positions remain global. Empty lists
and climbs without canonical links are omitted.

Do not connect that list using `mainEntityOfPage`. Schema.org defines it as the
inverse of `mainEntity`, which adds the list as another main entity of the
profile. Google's ProfilePage feature accepts only `Person` or `Organization`
there. See [Google's ProfilePage requirements](https://developers.google.com/search/docs/appearance/structured-data/profile-page)
and [Schema.org's inverse-property definition](https://schema.org/mainEntityOfPage).

After deployment, run populated and empty-list markup through Google's Rich
Results Test, then check `/setter/kk88` and `/setter/Panda11` in URL mode.
Search Console's URL Inspection reflects Google's last crawl; confirm the
error clears after recrawling rather than treating local tests as crawl evidence.
