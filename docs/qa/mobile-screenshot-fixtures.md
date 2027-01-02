# Recorded fixtures for mobile integration captures

Store screenshots now render isolated view stories with injected fixtures; see
[mobile stories](../mobile/mobile-stories.md). This runbook covers recorded backend data
used by live integration smoke, native recording workflows, and retained CPP
capture provenance. Those checks replay real recorded responses and fail when
an exercised request has no coverage. Historical store-capture procedures below
remain relevant when verifying old producer artifacts, not as story setup.

The server is `scripts/lib/screenshot-backend.ts`; everything it keys, validates
and logs is defined in the pure sibling `scripts/lib/screenshot-fixtures.ts`.

## Storage

Full recorded snapshots live outside the repository. Sanitized, hash-pinned
additions may be committed under `app-stores/screenshot-fixture-overlays/`; their
manifest binds them to an exact base snapshot. Public development storage holds
immutable compressed snapshots. `app-stores/apple/campaign-fixtures.json` pins the
iOS store campaign; `app-stores/screenshot-fixtures.json` remains the shared pin
for Android and other capture flows. Each reference records the URL, SHA-256,
compressed byte count, and file count. A checkout always fetches the same snapshot,
without S3 credentials or production access.

Custom product pages have separate target references at
`app-stores/apple/cpp-fixtures/{kilter,tension,moonboard,spray}.json`. Prepare,
publish, and replay each target using the
[CPP candidate instructions](../marketing/app-store-custom-product-pages.md#prepare-publish-and-verify-one-target).
The default publisher writes `app-stores/screenshot-fixtures.json`; do not use
its upload mode for CPPs. CPP archive export and target-reference installation
leave both that shared pin and `app-stores/apple/campaign-fixtures.json` intact.

CPP candidate preparation also records the native player's deferred detail reads.
The screenshot flow stays above the fold, while a real scroll can mount Beta
Videos and Community and request `GetBetaLinks`, `GetClimbProposals`, and
`ClimbStatsHistory`. After every native recording shard succeeds,
`cpp-prepare-record` authenticates the same screenshot account and fetches those
exact documents and variables through the existing recording proxy on loopback.
The source roster and search responses must prove each selected board and climb.
The scope is six selected hero climbs, the optional distinct accessory, and the
explicit manufacturer primary status/current scene: at most eight identities
and 24 detail queries after deduplication. The genuine status/current climb can
differ from the hero; it must match the recorded scene title, current JoinSession
and FullSync item, and canonical primary-board search evidence. Hero provenance
is checked separately. Unrelated queue items never expand this scope.
Explicitly empty spray wall editor scenes are skipped.

Preparation also completes the cached beta thumbnails named by those verified
`GetBetaLinks` responses. It deduplicates the exact native `?size=280` requests,
keeps existing valid image bytes, and records missing images through the same
proxy. Only backend-relative Instagram/TikTok cache paths qualify. A backend
redirect may lead only to that object's exact 280px variant on
`https://media.boardsesh.com`; additional redirects, other hosts and original-size
fallbacks are rejected. These public image reads carry no account credentials.
Every image must return HTTP 200 and decode completely with its declared raster
MIME type. Limits are 256 distinct requests, 2 MiB per image, 32 MiB of new image
bytes, 16 million decoded pixels per image, and 30 seconds per download.
Missing, malformed or unsupported thumbnails stop the candidate; preparation
never removes beta rows or manufactures replacement images.

The recorder preserves the actual downloaded bytes and uses their real recording
timestamps when advancing `frozenNow`. Each `CPP thumbnail evidence` log entry
binds the native request, final public source URL, response timestamps, MIME type,
dimensions, byte count and SHA-256 to the exact source GraphQL file and query
hashes. Retain these logs with candidate QA. A complete candidate resumes without
downloading its images again or moving its clock. Completing an older candidate
changes its immutable digest: publish the new snapshot and replay the complete
locale/device matrix before uploading any images captured against it.

MoonBoard preparation also records exactly one native grouped-logbook query for
**Status → Attempts**: the same screenshot account, `boardType: moonboard`,
`statusMode: attempt`, `flashOnly: false`, recent descending, limit 20, offset 0.
The original both-status response must already contain the selected primary
attempt. The returned primary ascent must remain identical, with the same UUID,
climb, board geometry, timestamp, status and note. The entire filtered page comes
from the authenticated server through the recorder; preparation never filters or
constructs its rows. Wrong accounts, changed primary entries, malformed pages,
credentials and collisions block the new candidate. Other CPP targets receive
no logbook read.

The original four-device native records remain unfiltered and retain their
original attribution. A prepared MoonBoard replay requires the exact validated
Attempts response before it can use the native localized Status menu. It selects
Attempts, waits for the menu to close, and then uses the unchanged exact primary
ascent row gate. The prepared proof is derived from the recorded response, outside
the unchanged capture scenario and retained receipt. It does not authorize a
record-mode image upload: all 16 native replay shards and independent image review
still follow, including review of any other genuine attempt notes in the page.

To prepare a retained CPP recording without repeating valid native captures,
dispatch `cpp_record_run_id` with one target, `cpp_action=capture`,
`fixtures=record`, `locales=en-US`, `flow=app-store`, and `gate=full`.
Upload and baseline flags must be false; scenario, fixture, board, render and
clock overrides must be empty. This skips bootstrap, build and capture and uses
the existing preparation job. The producer must be a completed run of this
repository's screenshot workflow, from an ancestor of the preparer, with all
four native devices successful. A failed native job may have been rerun: up to
ten attempts are reconciled using the original execution times and ordered
step outcomes. Carried successes keep their original job IDs; the bootstrap
and each device's recording and native archives must bind to exactly one
successful execution. Failed partial archives are excluded only when they bind
unambiguously to a failed execution. Duplicate successes, unknown history and
missing devices fail closed. An overall failure qualifies only when
the old preparation job rejected the owned primary queue after those captures.

Before screenshot credentials, the job verifies original artifact IDs, archive
digests and job timestamps, native PNG inventory and hashes, bootstrap scenario,
owner and canonical source checks, then checks the newest merged source again.
Each shard's exact grade count proof stays mandatory; scene identity follows
the merger's normalization of the changing count and its proof metadata.
It authenticates genuine reads through the existing preparer and archives a
candidate. The candidate's provenance receipt retains separate producer and
preparer SHAs and artifact hashes, without account or session metadata.
The candidate digest remains in its separate digest JSON; merge conflicts stay
in the preparation job log.
The original successful setup log must prove record/capture mode, en-US, the
selected target, and disabled upload/baseline flags. Before local installation,
the importer reads the producer again and rejects a changed retry or artifact
inventory. Retry receipts bind every original selected execution and excluded
failed artifact; unchanged first-attempt receipts keep their format.

When unrelated CPP definitions changed, the current importer reads the original
manifest and four caption catalogs from the verified producer commit. The full
selected target, shared manifest fields and every used caption must still match
current source. Native presentation hashes must match those exact original
manifest bytes. The receipt binds this source context and compatibility proof;
no caller-supplied hash or rewritten sidecar can substitute for it. Current
native coverage, image hashes, dimensions and recipe checks still apply.

Original native pixels remain attributed to the producer. This path publishes
no fixture or store assets; candidate QA and a full replay still follow.

CPP recording shards run one at a time because they join the same private
session; replay keeps eight parallel shards. Before authenticating or preparing
manufacturer detail coverage, the recorded primary queue must satisfy the
existing strict owned leader predicate, including positive JoinSession and
account-participant leadership. This check sends no wall-confirmation request.
The newest genuine merged response must pass; older positive snapshots never
repair a newer negative result. Empty spray editor scenes retain their explicit
no-JoinSession behavior.

Spray tablet editor captures enter the real Climbs list before opening its native
Create action. Preparation records the exact default list request for each
explicitly empty editor wall: page 0, page size 30, ascents descending, boulders,
and `crossAngleStats: false`. The original native page-size-6 seed response must
prove that the same owned, editable, private wall is empty. Both that original
response and the newly authenticated list response must contain no climbs and
`hasMore: false`; changed content stops preparation rather than expanding into
more pages or detail queries. Page-size-6 bytes are never copied into another
request key. When preparation records missing coverage, `CPP editor list evidence`
logs bind each included list response to its file hash, native document, variables
hash and recording time. Original recording bytes stay unchanged, and a new complete replay must
still verify modal visibility and the actual images.

The recorder extends a temporary copy, preserves the original fixture and static
bytes, and advances `frozenNow` using actual response timestamps. Existing exact
responses are retained; collisions, missing responses, malformed data, changed
owners or upstreams, explicit credential fields in response bodies, and newly
received live tokens block candidate output.
Other climbers' beta handles and proposal names and avatars use the same
pseudonymization rules as native recording. Manufacturer pages require this
authenticated coverage check even when they have no private photos to refresh.
This preparation creates no app content and leaves native captures, lazy-query
behavior, fixture pins, and store resources unchanged. A full native replay must
still verify the resulting candidate before its screenshots are staged.

The Apple campaign archive and reference are hash-named assets on the existing
`screenshots-baseline` GitHub prerelease. They leave its screenshot ZIPs and
baseline manifest unchanged. Adding these fixture assets does not promote a
screenshot baseline; the shared snapshot remains in the public dev bucket.

`vp run mobile:screenshot-fixtures-fetch` downloads and verifies it into
`.boardsesh/screenshot-fixtures/<sha256>/`. Default replay captures, the standalone
replay backend, and mobile test setup fetch automatically. A verified local cache
works offline; altered extracted bytes are restored from the checked archive.
A corrupt or unavailable snapshot fails instead of silently skipping drift tests.
To fetch the Apple campaign directly, pass
`-- --reference app-stores/apple/campaign-fixtures.json`. iOS store captures select
that reference automatically; other consumers retain the shared reference.

Replay has one narrow compatibility adapter for the pinned `GetBoard` and
`GetMyBoards` manufacturer-board recordings: the exact nullable `sprayImport`
selection receives `null` for known non-spray boards. It changes no artifact bytes
or hashes. Spray boards, unknown board types, non-null import state and every
other document change still fail the drift check; selection coverage checks the
same adapted response the replay server sends.

The pinned `GetUserTicks` recordings include two grade fields the logbook
no longer requests. Replay drops only `boardseshDifficulty` and
`boardseshConfidence` between `effectiveDifficulty` and `climbedAt`. When the
recording also predates `boardDisplayName`, replay supplies null after `layoutId`
so the charts keep their recorded fallback labels. It preserves the effective
grade and recorded errors. A different selection or argument
still requires a matching recording.

The pinned `GetTicks` responses predate current climb opinions. Replay accepts the
exact `currentOpinion` selection and returns null for it on every tick. Recorded
stars and grades stay on the historical tick. Any other change still fails.

For `SearchClimbs`, `GetPlaylistClimbs` and `GetSmartPlaylist`, replay fills
the new `myDifficulty` selection with null. Old playlist recordings also
receive a null `statsAngle`. Replay preserves search results’ recorded angles
and never infers a private grade from the public grade.

The pinned `GetSessionDetail`, `GetSessionGroupedFeed` and
`GetUserGroupedAscentsFeed` recordings predate each tick's nullable
`characteristics` (#5245). Replay accepts the current document only when it is the
recorded one with `characteristics` added straight after every `isNoMatch`, and
answers `null` on every tick, which is what those screens rendered when recorded.
A recording that already carries the field, a tick level without it, and every
other document change still fail the drift check.

Presence recordings also accept the exact addition of the optional `boardUuid`
declaration and argument, with unchanged response selections. Replay still requires
an exact variables hash: a request presenting a UUID needs its own recording and
cannot reuse a recorded numeric-only read. Other document changes remain drift errors.

`GetSession` accepts the exact addition of `isPermanent` (#6591), which decides
whether the join screen says everyone in the session sees your name. The field is
non-null, so replay never makes up a value. A recorded session that already holds
a boolean `isPermanent` replays unchanged; the shared and Apple campaign sets'
hand-curated session recording holds `false`. A recorded session with no
`isPermanent` takes the one value the same set's `JoinSession` replies recorded
for that session id; the CPP sets recorded `true`, because their sessions are
permanent. A null session, a non-boolean value, no `JoinSession` evidence,
evidence that disagrees, and every other document change still miss and fail
the drift check.

`GetBoard`, `GetMyBoards` and `GetGymBoardsForSwitcher` accept the exact
addition of `litByWallDevice` straight after every `hasLeds`, and replay it as
`false` on every board. The field is non-null, and `false` is not made up: the
column (`NOT NULL DEFAULT false`) gave that value to every board row that existed
when these sets were recorded. It composes with the `sprayImport` adapter above.
A recording that already holds the field, a copy anywhere but after `hasLeds`,
and every other document change still fail the drift check.

`GetSessionWorkoutHeadlines` accepts the exact addition of the nullable
`mainTargetBoardType` straight after `mainTargetGrade` (#7027), and replays it as
`null` on every headline, so a workout card reads its grade on the shared scale,
as it did when recorded. A recording that already holds the field, a copy
anywhere else or a second copy, and every other document change still fail the
drift check.

`GetPublicProfile` accepts the exact addition of the nullable
`contributionStanding { rung lifetimePoints }` straight after `isFollowedByMe`
(#8409), and replays it as `null`: no rung on the follower line and no Points
shelf, which is what a profile drew when recorded and what it draws while
`contribution-points-public` is off. A recorded null profile replays unchanged.
A recording that already holds the field, a copy anywhere else or a second
copy, a different standing selection, and every other document change still
fail the drift check.

`GetCrewFeed` accepts the exact addition of
`videos { ...ClimbVideoFields largePosterUrl } videoCount` straight after the shared session
fields, with that fragment at the end of the document (#9611). It replays as no
videos on every session card, which is how the cards looked when recorded. A
recording that already holds either field and every other document change still
fail the drift check. The three added-field adapters live in
`scripts/lib/screenshot-added-field-replay.ts`.

Recordings still go to ignored `packages/mobile/screenshot-fixtures/`, or an explicit
`--fixtures-dir`. Downloads never touch that directory. Publish a sanitized merged
recording with `vp run mobile:screenshot-fixtures-publish -- [recording-directory]`,
then commit only the updated snapshot reference. Publishing uses the dedicated
`DEV_*` S3 settings in ignored root `.env.local` and verifies the public download.
It bundles only manifest-listed fixtures and rejects sensitive request variables
or other climbers' unpseudonymised identity fields before upload.

### Refresh only the Apple campaign's recorded PrivacySettings query

The manual **Refresh Apple campaign PrivacySettings fixture** workflow records
the current `GET_PRIVACY_SETTINGS` query through the existing screenshot backend,
using the screenshot account credentials already held by CI. It has no inputs:
the query, production upstream, committed Apple pin, and candidate output are
fixed. A newly added workflow must first land on the default branch before its
manual dispatch is available; a feature-branch workflow file alone is not a
dispatchable entrypoint.
The job runs only on protected `main` under the Production deployment policy.
It checks out the dispatch's immutable main commit and verifies that checkout
before exposing screenshot credentials; branch and tag dispatches cannot record.

The helper verifies the original archive and authenticated account, records one
real response into a new directory, and uses the existing merger's `newest`
policy. It checks that only the PrivacySettings fixture is replaced: the current
document, response, and hashes travel together. All other response and photo
bytes, capture selectors, session IDs, approved account IDs, and upstream remain
unchanged. Credentials and live tokens never enter the archive, proof, or logs.
Historical per-fixture provenance stays verbatim; the new extension must match
the campaign's production upstream and authenticated account.
Existing bundled spray photos need no preparation; rerunning the photo preparer
on their reserved local URLs is not supported.

The normal recorder and merger advance `frozenNow` past the new response's
actual timestamp. They do not retain an older clock for a later read. The older
seeded histories keep their genuine timestamps, so their displayed relative
ages can change. Review those screens in the subsequent full native replay.

The workflow only emits `ios-campaign-privacy-candidate`, containing
`campaign.json.gz`, `campaign.digest.json`, and `campaign.proof.json`. Its one-query
replay proves that the current document hits the new recorded response; it does
not prove the nine native store scenes. Neither pin, the screenshot baseline,
release assets, nor App Store resources are changed.

1. After this workflow lands, dispatch it and review the candidate's proof.
2. Publish the approved immutable candidate/reference using the existing portable
   candidate process below, preserving the original archive and both pins.
3. Run the iOS screenshot workflow with `cpp_target=none`, `flow=app-store`,
   `fixtures=replay`, the candidate `fixture_snapshot`, `gate=full`, empty
   `locales`, `upload=false`, and `publish_baseline=false`.
4. Require all 16 native shards, nine scenes, five Apple locale folders, normal
   capture gates, and visual review, including histories and the first headline
   “One app for all your boards.”
5. Only after that proof, update `app-stores/apple/campaign-fixtures.json` through
   the reviewed PR and separately run the genuine regular-listing upload. Keep
   `app-stores/screenshot-fixtures.json` unchanged for Android.

### Portable candidate validation

The default publisher still uses the isolated dev bucket. When those `DEV_*`
credentials are unavailable, export the identical sanitized archive without
credentials, uploads, or a pin change:

```
vp run mobile:screenshot-fixtures-publish -- --archive /tmp/candidate.json.gz /path/to/merged-recording
```

The command prints the archive's SHA-256, compressed byte count, and file count.
Upload that immutable archive and a JSON reference with its public HTTPS URL to
an explicitly designated dev prerelease; keep the original snapshot intact.
A reference has the same `version`, `url`, `sha256`, `bytes`, and `files` shape as
`app-stores/screenshot-fixtures.json`. Never reuse a filename for different bytes.
This path publishes sanitized fixture data, not App Store or Play Store screenshots.

Both screenshot workflows accept `fixture_snapshot`, a public HTTPS URL of that
candidate reference. Use it only with `fixtures = replay`. The runner downloads
the bounded reference and verifies the archive's normal checksum, size, paths,
and decoded content before installing its local pin. A failed verification leaves
the previous pin unchanged. No source commit is needed to replay the candidate.
Android private validation also sets `share_preview = false`; keep store upload,
baseline publication, and `commit_to_main` disabled. Replay every required platform
before committing the verified candidate reference. These controls change storage
and transport only; missing queries, document drift, and capture gaps still fail.

### Spray photo transport for campaign candidates

A spray wall recording contains expiring private R2 photo URLs. Before archiving a
campaign candidate, run `vp exec tsx scripts/prepare-ios-campaign-fixtures.ts
<recording> <new-candidate> <authorized-wall-uuid> <layout-id>` with the wall whose
photo has marketing permission. The preparer downloads only that wall’s explicit
photo and thumbnail fields, preserves the original image bytes and geometry,
and replaces signed URLs with the reserved
`https://screenshot-fixtures.boardsesh.invalid` origin. It fails on another wall,
a failed or oversized download, unsupported image bytes, or remaining signed URLs.
Review the bundled photo against the permitted reference before publication.

Canonical original-photo URLs retain their genuine `spray-walls/<wall>/<photo>.jpg`
object key after a content-hash namespace in the local URL. The native hold editor
uses that key to distinguish editing existing holds from replacing a wall photo.
Equal image bytes from different original objects must keep different identities.
The stored image file remains content-addressed; signatures and private hosts are
removed. Replay accepts these exact manifest-listed paths and the older flat asset
paths, without changing the app's draft classifier or any recorded geometry.

The candidate manifest includes every bundled image. Replay validates those
references at startup and binds them to its actual local port for both HTTP and
WebSocket responses. Static responses use only bundled bytes; replay never
fetches the original image. The local photo expiry is extended solely because
these immutable fixture bytes do not expire. Keep the existing shared/Android
fixture pin intact when validating an iOS campaign candidate.

### Spray native background responses

CPP preparation also checks the native Live Activity requests for the recorded
Spray wall's owned primary session. It records the minimal native `JoinSession`
response through an authenticated connection to that existing session. This joins
presence without editing wall content or the queue; it does not replace the four
required native recordings. The exact current and adjacent climb render requests
come from the original session, board configuration and queue responses.

The public board renderer currently returns an application error for these Spray
requests. Preparation retains only a genuine HTTP 400 `application/json` response
whose sole field is `error: "Invalid board configuration"`, bounded to 1024 bytes.
Redirects, authentication failures, rate limits, HTML and server failures fail
preparation. No fallback image or response is generated. These entries retain
their status, receipt time, body hash and original source hashes; they do not count
as images or satisfy thumbnail coverage. Entries without response metadata keep
the existing HTTP 200 behavior.

Archive creation, snapshot decoding and cache reuse, retained-source checks,
candidate preparation, and replay validate those bindings. Runtime corruption
produces a strict fixture miss. A complete resume authenticates the account again
but preserves the source files and clock without another join or render download.

## The two modes

**record** proxies the app's traffic to an upstream (PROD by default), streams
the answer straight back, and writes a fixture for each new GraphQL key and each
new `/static/*` asset. Ordinary recording records nothing for a non-200, for a body with no
`data` key, or for a `200` carrying an `INTERNAL_SERVER_ERROR` extension — a
broken answer is not a fixture. First recording of a key wins; a repeat logs
`DUP` and is dropped, so the fixture set does not depend on scroll timing.

**replay** never makes an outbound request. It answers every GraphQL POST from
disk, hands out synthetic auth tokens for the recorded account, serves the
recorded asset bytes, and 404s anything it has no handler for. The one answer
that does not come from disk is a declared default for a query the set holds
nothing for (see "Replay defaults").

Before it serves anything, replay **proves the fixture set readable**: every
graphql fixture the manifest names is read and parsed and checked against the
key it was filed under (`formatVersion`, `operationName`, `documentHash`,
`variablesHash`, and a `response` that is actually there), and every static file
is stat'd against its recorded byte count. Any problem and `listen()` rejects
with one error listing every offending file — a capture is a long unattended
run, so a fixture set that cannot be replayed has to fail at second zero, not
halfway through. If a fixture goes missing or truncated _during_ a run, the
request answers the ordinary miss (200 + `errors`, or a `404` for an asset) and
logs `reason=unreadable-fixture`; it is never a 500.

A replay miss answers **HTTP 200 with a GraphQL `errors` array**, never a 5xx or
an `INTERNAL_SERVER_ERROR` extension — those are what flip the app's
connectivity store into "backend unreachable"
(`packages/mobile/src/lib/graphql/client.ts`) and swap every screen for the
connectivity banner, hiding the very miss the log is reporting. A 200 miss
instead makes `graphql-request` throw a `ClientError`, which React Query
reports as an errored query; `deriveOfflineQueryState`
(`packages/mobile/src/hooks/use-offline-query-state.ts`) then renders that
screen's own `OfflineState` placard with reason `error` — not an empty list.
The placard stays visible in the capture, which is exactly what makes a miss
noticeable at a glance, and the connectivity store itself is never tripped.

## CLI

```
vp run mobile:screenshot-backend -- --mode replay
vp run mobile:screenshot-backend -- --mode record --upstream https://ws.boardsesh.com --fresh
```

| Flag                    | Default                                                                                                                                                      |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `--mode replay\|record` | required                                                                                                                                                     |
| `--port <n>`            | `BOARDSESH_SCREENSHOT_BACKEND_PORT`, else `8090`                                                                                                             |
| `--fixtures <dir>`      | `packages/mobile/screenshot-fixtures` (relative to the repo root)                                                                                            |
| `--upstream <url>`      | `https://ws.boardsesh.com` — record only                                                                                                                     |
| `--frozen-now <iso>`    | record: the START instant (a FLOOR, not the final value — see "The frozen clock" below), defaults to now, to the second · replay: the manifest's `frozenNow` |
| `--flow <name>`         | `app-store` — record only                                                                                                                                    |
| `--fresh`               | off — record only; discards the existing fixture set first                                                                                                   |
| `--no-pseudonymise`     | off — record only; keeps other climbers' real names. Never publish a set recorded with it (see "What is pseudonymised")                                      |

It binds `0.0.0.0` so the iOS simulator (localhost) and the Android emulator
(`adb reverse`) both reach it, prints its `READY` line to stdout, and stays up
until SIGINT/SIGTERM. A recording run exits `1` if any fixture was refused for
carrying a live token; a replay run exits `1` before binding the port if the
startup check found a fixture it cannot replay, printing the list.

## Routes

| Route                              | replay                                                               | record                                                               |
| ---------------------------------- | -------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `POST /graphql`                    | keyed lookup; a batch array is a `400`                               | proxied, then recorded                                               |
| `POST /auth/native/credentials`    | synthetic tokens for the recorded email, `401` for any other         | proxied; the returned tokens stay in memory                          |
| `POST /auth/native/refresh`        | synthetic tokens with a fresh expiry                                 | proxied                                                              |
| `GET /static/*`                    | recorded bytes + recorded `Content-Type`                             | fetched with `redirect: follow`, keyed by the ORIGINAL path          |
| `GET /health`, `/health/db`        | `{"status":"healthy",...}`                                           | same                                                                 |
| `GET /__screenshot-backend/status` | the counters                                                         | same                                                                 |
| WS upgrade on `/graphql`           | manifest-listed GraphQL responses and initial subscription snapshots | ordinary recording: inert acks/pongs; verified CPP recording: scoped native session relay |
| anything else                      | `404` + `MISS route`                                                 | `404` + `MISS route`                                                 |

The catch-all is deliberately **not** proxied in either mode. A call nobody
handles is the one thing a capture has to learn about; proxying it would make a
"replay" run quietly depend on PROD.

WebSocket replay uses the same operation name, variables, document hash, response
cache, and hit/miss gate as HTTP. Queries and mutations emit `next` followed by
`complete`. Subscriptions emit their recorded initial snapshot once and remain
open; reconnecting replays the same snapshot. They never connect to production
or synthesize subsequent events. Screenshot documents start with their operation,
optionally preceded by GraphQL comments.

`QueueUpdates` and `SessionUpdates` require fixtures: missing snapshots fail the
capture gate instead of silently showing an empty shared session. The existing
passive subscriptions (climb statistics, notifications, comments, new climbs, and
board presence updates) may remain silent when their operation has no fixture in
the manifest. Once an operation has a fixture, a changed document or variables
is a miss, including for passive subscriptions.

The app does not subscribe to `PrivacyChanged`, so the replay backend gives it
no special case: like any other subscription without a fixture, it is a miss.

Ordinary record mode, including default-listing and Android recordings, only
acknowledges connections and pings over WebSocket. Its initial subscription
snapshots must be supplied in the sanitized fixture bundle using the ordinary
GraphQL fixture format and manifest entries; payloads stay in object storage.

CPP recording is the narrow exception: the backend must receive the explicit
`app-store-cpp` flow and a real `capture.cpp` scenario. It binds the account from
verified upstream authentication/profile data, checks the owned private session
and primary board configuration, and maintains one genuine upstream connection
so a dormant active session can be previewed and joined. Only the pinned native
join, queue, and roster documents for that session are relayed. Full React Native
JOIN replies and initial FullSync/roster snapshots supply fixtures; minimal
ActivityKit JOIN/Queue replies are relayed but cannot win the recorded fixture
key. Tokens remain in memory, and persisted responses use the same identity,
pseudonymisation, credential, and provenance checks as HTTP. CPP replay projects
only fields actually present in those full recorded responses for the pinned
minimal native clients; missing fields and changed scopes fail. This does not
enable general WebSocket recording or change ordinary record/replay behavior.
Use [CPP bootstrap and capture](../marketing/app-store-custom-product-pages.md#genuine-capture-data-comes-first)
for the account, permanent-session, and scenario prerequisites.

In CPP record mode, a genuine grade-count response can arrive after the phone's
interactive request deadline. Once its exact recorded proof is available, a
missing native subtitle allows at most three attempts to close and reopen the
real Filters sheet through the existing `search-results` and `search-grade`
commands. Each attempt checks the acknowledged route, selected grade bounds and
fresh sequence-bound proof, then waits up to 30 seconds for the exact native
count. A missing count or invalid proof still blocks capture. Replay flows keep
their existing count gate and do not remount the sheet.

An optional manifest `capture` object selects the existing Android campaign
scenario automatically. The campaign bundle carries:

```json
{
  "capture": {
    "sharedSessionId": "00000000-0000-4000-8000-000000000101",
    "profileSessionId": "00000000-0000-4000-8000-000000000102",
    "boards": [
      "Boardsesh HQ",
      "High Point Climbing Orlando",
      "Test User's MoonBoard 2016 Standard",
      "Test User's Woods Original 12×12",
      "Test User's Grasshopper 2020 GrandMaster",
      "St Peters 2024 Moonboard"
    ]
  }
}
```

Metadata alone does not create a session or make an arbitrary fixture set suitable
for these captures. The current Maestro flow expects a session named
`Friday board crew`, two connected test participants (Test User and Marco), six
queue entries (`6 climbs`), and `Lightest Pair of Shorts` as the current climb.
The flow accepts a populated roster (`[2-9] climbing`); the campaign bundle supplies
the two approved test identities and their real avatars. The session preview,
join response, `QueueUpdates` FullSync, `SessionUpdates` roster snapshot, and the
queries used by those screens must all describe that same sanitized scenario.
Changing the title, counts, or current climb requires updating the flow's visible
anchors together with the bundle. This ordinary Android campaign does not use
the CPP recording exception; supply its initial snapshots in the bundle explicitly.

The optional `profileSessionId` selects a separate, populated historical recap.
With six board selectors, Android adds `14-logbook` and `15-session-detail` to
the raw captures. The final profile slide combines these with `06-profile`,
placing the all-board logbook in front of the overview and recap. The listing
still contains eight images. Older bundles without this field retain their
single-screen profile slide. The recap ID must be a UUID; include its detail
query and session vote summary in the same bundle.

The history capture waits for visible Kilter, Tension, and MoonBoard row labels.
Its demo chronology must agree across user ticks, grouped logbook entries,
session feeds, and recap totals. Reuse recorded climb metadata at the correct
angle. Moving a demo tick between dates also moves it out of its old session's
totals; never stretch that session across the intervening months. Keep these
changes in the sanitized fixture snapshot, not in production accounts.

The session ID must be a UUID, and `boards` must contain at least two non-empty
selectors without control characters or `|`. Selector order is significant:
Kilter at index 0, Tension at index 1, MoonBoard 2016 at index 2, Woods Board at
index 3, Grasshopper at index 4, and MoonBoard 2024 at index 5. Those
selectors must resolve to boards and climb responses present in the same bundle.
Android uses these boards unless `--boards` explicitly overrides them, and passes
the session ID to Maestro as `SCREENSHOT_SHARED_SESSION_ID` plus the effective
selector count as `SCREENSHOT_BOARD_COUNT`. No manual environment setup is needed.
Legacy manifests and ordinary Android record mode pass an empty session ID, keeping the original
eight-shot flow even when extra boards are configured. With a shared-session ID,
the flow captures `10-wall-status` before joining the crew: it selects
`Guessing Games` locally while the live header still says
`On the wall: Lightest Pair of Shorts`. Board-presence fixtures and climb responses
must support both states. It then joins the crew for `09-live-queue`.
The queue sheet expands before capture to show
five entries from the six-climb queue; the flow waits for the fifth climb, `Wax On`,
while the header confirms `6 climbs`.

Two configured boards produce ten raw inputs. A third adds MoonBoard 2016 for
eleven. Six selectors enable all three additional compatibility captures
(`11-woods-board-view`, `12-grasshopper-board-view`, and `13-moonboard-2024-view`)
for fourteen inputs. Four or five selectors retain the eleven-input flow until
the second compatibility group is complete. The fourteen-input recipe produces
eight Google Play images: two compatibility frames, the shared queue, wall
status, climb browsing, playlists, workout generator, and profile. The original
Home and board-activity raw captures remain available but are not selected for
this listing set. Smaller scenarios retain their earlier eight-output recipes.
With `profileSessionId`, the six-board flow adds logbook and historical-session
captures for sixteen raw inputs, still producing eight Google Play images.
The profile capture starts at the all-board overview: the distinct-climb total,
layout count, and first three ranked board rows. Additional layouts expand below
these rows; filtered progress charts remain farther down the same page.
The published profile scenario includes screenshot-only demo sends on Woods Board,
Grasshopper, and MoonBoard 2024, using recorded climb metadata. Its nine-layout
history is kept consistent across profile totals, account tick queries, and the
offline sync snapshot; seeding this fixture does not write to the production account.
The older eleven/twelve-input campaign remains readable with its separate
current-climb/participant captures, but this flow no longer produces those shots.
This metadata does not enable additional iOS shots.
Sorting, snapshot uploads, and merges preserve it; merges reject conflicting
scenario metadata instead of choosing a different shared session silently.

## Keying

A GraphQL fixture is identified by `(operationName, variablesHash)` and carries
a `documentHash` alongside it.

- `documentHash` = sha256 of the query with every whitespace run collapsed to a
  single space. `graphql-request`'s `gql` tag sends its template verbatim, so the
  raw bytes carry whatever the formatter last chose; hashing them directly would
  invalidate the world on a reflow.
- `variablesHash` = sha256 of the variables as canonical JSON: object keys
  sorted at every depth, `undefined` properties dropped, arrays left in order.

Splitting the two is what lets replay say `document-changed` (the query moved,
re-record) instead of `no-fixture` (nobody ever recorded this).

`IGNORED_VARIABLE_PATHS` excludes per-run client values from the variables hash —
today the `token` of the four push-token mutations
(`RegisterActivityPushToken` / `UnregisterActivityPushToken` from older JS clients, and the
`RegisterToken` / `UnregisterToken` the Live Activity module sends under its own
names from Swift). **Only** client-generated values belong there (uuids, device
tokens, wall-clock stamps), never a data-shaping input: stripping a filter or a
cursor would collapse two different responses onto one fixture and the capture
would silently shoot the wrong data. The same list is applied at record and
replay, so the two can never disagree.

**An ignored path is hashed out AND redacted.** Two steps, both at record time:
the key ignores the value (so a later run sending a different token still hits
the fixture), and the persisted `variables` carry the literal
`<redacted:per-run>` in its place (so no client credential is published). The
variable itself stays present — a fixture that dropped it would no longer show
what the app sends. `findSensitiveVariableKeys` runs _after_ that swap and skips
a key already holding the literal, which is why an APNs push token is redacted
rather than refusing the fixture, while any other `password` / `secret` /
`token` / `credential` still refuses it outright.

### Batched operations are keyed by membership, not by the exact id list

Four operations carry a LIST OF IDS assembled at runtime, and for those an
exact-variables key can never be stable:

| Operation              | ids at             | items at                   | item id field               |
| ---------------------- | ------------------ | -------------------------- | --------------------------- |
| `ClimbStatsForClimbs`  | `climbUuids`       | `data.climbStatsForClimbs` | `climbUuid`                 |
| `GetBulkVoteSummaries` | `input.entityIds`  | `data.bulkVoteSummaries`   | `entityId`                  |
| `GetTicks`             | `input.climbUuids` | `data.ticks`               | `climbUuid`                 |
| `Favorites`            | `climbUuids`       | `data.favorites`           | none: the items are the ids |

All four are viewport batches: chunks of whatever rows had mounted when the
batch flushed (`packages/mobile/src/lib/graphql/hooks/use-social.ts` for the
vote summaries, `fetchClimbStatsForClimbs` in
`packages/mobile/src/providers/board-adapter.tsx` for the stats, the logbook
read behind every climb list for `GetTicks`). The app asks for `Favorites` no
more: its rows read the Climb later list. Its row in the table goes with the
first set recorded without it (`RETIRED_OPERATIONS` in
`screenshot-unsent-queries.ts` beside the drift test). Replay answers
instantly, so the app scrolls and flushes on a different schedule than the
recording did and asks for id subsets the recording never sent as one batch.
Android run 34240391447 failed on exactly that, and `GetTicks` failed every
iPhone capture from 2026-09-19 until it joined the table: the request was a
recorded Tension batch with one id fewer.

So replay composes them. **The exact key is still tried first** — a batch that
was recorded verbatim replays its own recorded bytes. Only when that misses does
the backend build an index for the requested operation and document over each compatible
fixture of that operation, decomposed into `id -> its recorded items`, and answer
with the items for the requested ids **in request order**, inside a recorded
response's own envelope. It logs `HIT graphql <Op> <hash12> composed=<n>`, where
`n` is the number of ids answered, and that counts as a GraphQL hit like any
other.

The following rules apply to composed batches.

- **Everything outside the id list must match.** Kilter recordings can never
  answer Tension requests. For each ID, exact documents take priority, even
  for an empty result. Only `GetTicks` can use the legacy `currentOpinion`
  adapter above when an exact document has no coverage for that ID.
- **An id the recording asked for but the backend had nothing for is a recorded
  fact, not a gap** — it composes to zero items.
- **An id no recorded batch covers is TOLERATED**, as long as at least one
  requested id was covered. The batch is answered with the items for the covered
  ids and nothing for the rest, and the hit line carries
  `uncovered=<m> ids=<up to 10>`.

  The reasoning: the read coordinator eventually asks for stats for every row
  that mounts, so every row VISIBLE while recording had its id in some recorded
  batch. A replay shows the same viewport over the same data, so an id the set
  does not know can only come from a row the recording never mounted — drawn
  past the fold, or picked by something the capture does not pin (the workout
  generator shuffles its grade pool, which is why run 34259455408 asked for a
  different set on each attempt). Such a row is not in the frame; and even if it
  were, `useEffectiveClimbStats` falls back to the search payload's own counts
  when there is no canonical row, so it renders the numbers the list already
  showed. "No row for this climb" is also exactly what the real server answers
  for a climb with no stats, so the shape is honest.

  Reported, not ignored: `findScreenshotBackendNotes` turns those lines into one
  `NOTE:` per operation — _"answered N batch(es) with M uncovered id(s) — rows
  mounted beyond the fold; re-record if a visible row shows blank stats"_ —
  printed by the capture and failing nothing.

- **A batch where NOT ONE requested id was covered is answered the same way**,
  with an empty list and `composed=0`. It used to miss, on the theory that only
  a screen the recording never reached could produce one. Android run
  37258958437 showed otherwise: all three attempts asked for the same twenty
  Grasshopper ids, two of them covered, and the one attempt where the read
  coordinator split the eighteen uncovered ids into a chunk of their own failed
  the capture. Whether a chunk holds a covered id is flush timing, so it cannot
  decide a miss. The note counts these batches apart
  (_"…, 1 of them with no recorded id at all"_).
- **A scope nothing was recorded under still misses** (`reason=no-fixture`):
  another board, another entity type, an older document. That is the "screen
  the recording never reached" signal, and it is exact.
- **An operation that never gets ONE recorded id across the whole capture
  fails it.** An empty chunk beside covered ones is timing. Every batch of an
  operation coming back empty is not: the app is asking about climbs the set
  does not know. `findScreenshotBackendProblems` sums `composed` per batched
  operation over the capture (an exact-key hit counts as covered) and reports
  _"`<Op>` was asked for N batch(es) and the recorded set covers none of the
  requested ids"_. A `composed=0` answer is also not counted as a `HIT graphql`
  for the "app never reached the replay backend" check.

What the tolerance costs: for `GetTicks`, `Favorites` and
`GetBulkVoteSummaries` an uncovered id has no fallback. The row renders as not
climbed, not favourited, no votes. That is correct for a row the recording never
drew, and wrong for a visible row whose id the recording somehow never asked
about. The whole-capture rule above catches the case where every row is wrong.
For a single wrong row the note is the only signal, so the capture also writes
its notes to the GitHub step summary, where a green run's caveats are read.

#### The composer is the safety net, not the fix

Composition can only re-assemble ids that were recorded SOMEWHERE. Run
34248313427 hit the other half of the problem: three kilter and eight tension
climbs were never in ANY recorded `ClimbStatsForClimbs` batch, because at record
time their rows had not been drawn yet. The `SearchClimbs` page they sit on is
byte-identical between the two runs — replay is just fast enough that FlashList
mounts further down it.

So screenshot mode makes the membership deterministic at the source, and the two
operations get there differently:

- **`GetBulkVoteSummaries` already was.** Its ids come from the whole loaded feed
  (`sessions` flattened across pages in `SessionsTab.tsx` / `screens/home/use-home-feed-cards.tsx`),
  never from the mounted rows, so pinning the feed to one page
  (`screenshotModeNextPageParam`) was enough — run 34248313427 logged no vote
  misses at all.
- **`ClimbStatsForClimbs` needed the batch widened.** `useEffectiveClimbStats`
  queues one read per mounted row and the coordinator flushes whatever queued by
  the end of the microtask. `useScreenshotClimbStatsPrefetch`
  (`packages/mobile/src/hooks/`) instead asks for the whole loaded page in one
  go through `prefetchClimbStatsForClimbs`
  (`packages/shared/board-react/src/use-effective-climb-stats.ts`), as soon as
  the search results land. Ids are de-duplicated and sorted, and each key is
  retained for the duration — the coordinator drops a read whose key has no
  mounted selector, which is exactly the not-yet-drawn rows this exists to
  cover.

The shared function is deliberately env-blind: `@boardsesh/board-react` is
renderer-agnostic and knows nothing about screenshot mode. The mobile hook holds
the inline `process.env.EXPO_PUBLIC_SCREENSHOT_MODE === '1'` gate and dead-strips
from normal builds with the rest of screenshot mode.

The composer stays either way, and it has to: the climbs screen is not the only
surface that batches stats. Run 34259455408 missed on the workout generator's
grade pool (`select-climbs-for-plan.ts`, `pageSize 50` / `sortBy quality`), which
**shuffles** its candidates per fetch — so the recording and the replay pick
different climbs however carefully the list is prefetched. Per-row sub-batches
still fire too (a row that mounts before the prefetch resolves, the play drawer's
single-climb read). Widening the batch shrinks the gap; the composer's tolerance
for uncovered ids is what closes it.

Adding one: read the operation document for the id list's path and the response
list's own id field (`null` when the list holds bare ids), add a row to
`BATCHED_OPERATIONS` in `scripts/lib/screenshot-fixtures.ts`, and let the drift
test check the paths against the pinned fixtures. The drift test also tells you
when one is due: it fails on any operation outside the table that the set
recorded with more than one distinct list of strings in the same variable. A
list that is a filter the screen sets on purpose (board types, tags) is the
exception: it shapes the whole response, so its exact key is right. Name it in
`EXACT_KEYED_LIST_VARIABLES` in the drift test, with the reason. Only add an operation whose response list is a
per-id lookup — never one whose items depend on the batch as a whole (a ranking,
a page, an aggregate over the set). If its ids come from mounted rows rather than
from loaded data, widen the batch in screenshot mode too — the composer alone
cannot cover an id nothing ever recorded.

### Replay defaults

A new query on a screen the capture visits misses on every replay until the set
is re-recorded. For most queries that is right: the screenshot shows the answer.
For a few, the honest answer for the screenshots account is the same whatever
was recorded, and re-recording to learn it buys nothing.

`REPLAY_DEFAULT_RESPONSES` in `scripts/lib/screenshot-replay-defaults.ts` declares those
answers. The ones a reader is most likely to meet:

| Operation          | Answer                            | Why it is honest                                                                        |
| ------------------ | --------------------------------- | --------------------------------------------------------------------------------------- |
| `GetMyClimbOpinion` | null | The captured tick form predates opinion prefills. |
| `GetGymPicks` | an empty list | Climbs reads picks for the selected board's gym. The recordings predate staff picks, so the shelf stays hidden. |
| `SyncClimbOpinions` | disabled, empty first page | The recording predates opinion sync. No opinion cursor exists. |
| `ProfileAdminFlag` | `{ "data": { "profile": null } }` | The screenshots account is not an admin, and `useIsAdmin` reads a null profile as "no". |
| `ClimbVideoAccess` | may not watch or post | Every signed-in start asks it since the `hosted-beta` flag went. The recorded screens predate videos on climbs, so none of them shows one and nothing asks for a video. |
| `GetSessionWorkouts`, `GetSessionWorkoutHeadlines` | an empty list | The pinned set's sessions were recorded before workouts were stored on the server (#6903), so the server answers an empty list for each, and session detail and the feed cards draw them as before. |

`ProfileAdminFlag` gained a caller on 2026-09-26
(`useCatalogQuerySourceState`, which asks it for every board that is not
downloaded) and failed every capture after it, sixteen times per Android run.

A default applies only while the set holds **no fixture at all** for the
operation. Record it once and the ordinary keyed lookup takes over, changed
variables included. Replay logs each use as `DEFAULT graphql <Op> <hash12>`,
never as a `HIT`, so a run answered only by defaults still fails the "app never
reached the replay backend" check, and the capture prints one `NOTE:` per
defaulted operation.

Add one only when both hold: the answer is the same for the recording account
on every screen (a capability flag, an empty inbox, never a list or a count a
screenshot shows), and the app already renders correctly on it.

Static assets are keyed on the original pathname plus its query sorted into a
stable order. PROD answers `/static/*` with a `302` to a CDN; the recorder
follows it for the bytes but files them under what the app asked for.

### Home's operations

Home v3 (#9611) added reads the pinned recording does not hold. This is where each one is answered; check it before
adding a default. A default is keyed by operation name, so it can't answer for another operation's miss.

| Home part | Operation | Replay |
| --- | --- | --- |
| Crew feed | `GetCrewFeed` | recorded (first page), `videos` added by an adapter as none |
| Crew rings, live | `FollowedLiveSessions` | recorded |
| Crew rings and New beta for your projects | `CrewVideoRings`, `ClimbVideoCounts` | never sent: `ClimbVideoAccess` defaults to may not watch |
| Playlists shelf | `GetMySmartPlaylistCounts` | recorded, from before the New list narrowed |
| New benchmarks | `GetNewBenchmarksForMe` | default: empty, no shelf |
| Climb later | `MyClimbLater` | default: empty, no section |
| This week on your board | `GetWeekOnBoard` | default: two empty lists, no section |
| At your gym | `GetGym`, `GymNotice`, `GetGymPicksForHome`, `GetGymToday` | default: no gym, so no section |
| At your gym, the comp | `GetBoardUpcomingComp` | never sent: `gym-comps` is off |
| The gym's Wi-Fi | `GymGuestWifi` | default: no network, no row. Only sent once the app found the climber at a gym |

`GetGym` is also the gym page's own read. A capture flow that opens the gym page needs it recorded, or the page
reads as a gym that is not there.

## On disk

```
packages/mobile/screenshot-fixtures/
  manifest.json
  graphql/<OperationName>/<variablesHash16>.json
  static/<key16>.<ext>
```

A graphql fixture's filename is 16 hex characters of the variables hash —
matching the static key length. Log lines still show the shorter 12-character
`FIXTURE_HASH_DISPLAY_LENGTH` prefix; only the on-disk filename uses 16.

`manifest.json` is rewritten after every new entry (temp file + rename), so a
SIGTERM mid-capture still leaves a manifest that matches the files beside it. Its
entries are sorted — graphql by operation then variables hash, static by path
then query — so re-recording an unchanged capture produces no diff. Every
`file` a manifest entry names is validated at load time: it must be a relative
path with no `..` segment, no leading `/`, no backslash, and it must actually
sit under `graphql/` or `static/` — a manifest that fails this refuses to load
rather than let a recorded path read outside the fixtures directory. The
server checks the same thing again immediately before it reads a fixture's
bytes off disk, as a second line of defense.

**Nothing header-derived is ever persisted.** Before a fixture is written its
serialized body is checked against the jwt and refresh token the recorder saw on
the proxied auth response; a match logs `REDACTED`, drops the fixture, and fails
the run at exit. The same check runs against the request's own `variables`: any
key that looks like `password`, `secret`, `token` or `credential` (at any depth,
case-insensitively — see `findSensitiveVariableKeys`) is refused before the
fixture is ever written, since a board-login mutation carries the climber's
Aurora credentials as an ordinary variable, not a header (the exception is an
ignored per-run path, already replaced by `<redacted:per-run>` — see Keying).
Replay hands out a synthetic session instead, so a fixture set is safe to publish as a development snapshot.

**The published snapshot includes `manifest.json`'s `accountEmail` in plain text.**
Record fixtures only with the dedicated screenshots account
(`test@boardsesh.com`), never a personal one — whatever email signs in during
recording ends up readable in the public snapshot.

For a normal native acceptance run, the main-only manual
`recover-native-test-account.yml` workflow can hand off the existing repository
`SCREENSHOT_USER_EMAIL` and `SCREENSHOT_USER_PASSWORD` secrets to the migration
operator. It requires exactly `test@boardsesh.com` and a printable ASCII password
of 1–128 characters, matching the normal Android login bridge. The committed
RSA4096 public recipient is pinned by its SPKI SHA256; there is no recipient
input. The workflow seals only those two fields with RSA-OAEP-SHA256 and
AES-256-GCM, then uploads only an exclusive 0600 ciphertext artifact using the
existing seven-day backup policy. Plaintext stays in process memory.

Before dispatch, check whether the account is already available in the operator's
vault; avoid a duplicate handoff. After checking the workflow's repository,
main commit and artifact identity, the operator decrypts locally in memory,
checks the envelope kind and exact two fields, and passes them over stdin to the
normal native login helper. Keep values out of arguments, logs and plaintext
files. The private key stays local. This workflow does not publish an update,
change the account, or access application storage.

`manifest.json` also carries **`accountUserId`**: the `sub` claim the recorder
decoded (unverified, in memory) out of the live jwt the upstream returned. The
id is written; the token never is. Replay needs it because the app reads its own
user id back out of its session token (`userIdFromJwt`,
`packages/mobile/src/lib/jwt-user-id.ts`) to decide what is "yours" while
offline — so the synthetic session is a real jwt _shape_: three base64url
segments, `alg: none`, the recorded id as `sub`, `iss: screenshot-replay`, and
the literal `screenshot-replay` where a signature would be. The refresh token
stays the constant `screenshot-replay-refresh`. Both are inert: nothing verifies
them, because in replay nothing but the fixture set answers a request.

## What is pseudonymised

**Nobody but the recording account is identifiable in a published set.** The
store flow walks public surfaces — Discover, the "Everyone" session feed, recent
beta — so a recording that just wrote down what PROD answered would publish real
climbers' names, handles and avatar URLs to a public repo. So the recorder
rewrites them before a response is ever written (`pseudonymiseResponse`,
`scripts/lib/screenshot-fixtures.ts`), and logs
`PSEUDONYMISED graphql <Op> <hash12> persons=<n>` when it changed something.

**The rule is narrow by design.** A field is personal only when it sits on an
object that also carries the id key naming whose field it is — the pairs live in
`PSEUDONYMISED_PERSON_FIELDS`:

| id key                    | names                                        | handles                                 | avatars                                                       | emails               |
| ------------------------- | -------------------------------------------- | --------------------------------------- | ------------------------------------------------------------- | -------------------- |
| `userId`                  | `displayName`, `userDisplayName`, `userName` | `username`, `handle`, `instagramHandle` | `avatarUrl`, `userAvatarUrl`, `userAvatar`, `profileImageUrl` | `email`, `userEmail` |
| `ownerId` / `ownerUserId` | `ownerDisplayName`, `ownerName`              | `ownerUsername`, `ownerHandle`          | `ownerAvatarUrl`, `ownerAvatar`                               | `ownerEmail`         |
| `creatorId`               | `creatorDisplayName`, `creatorName`          | `creatorUsername`, `creatorHandle`      | `creatorAvatarUrl`, `creatorAvatar`                           | `creatorEmail`       |
| `authorId`                | `authorDisplayName`, `authorName`            | `authorUsername`, `authorHandle`        | `authorAvatarUrl`, `authorAvatar`                             | `authorEmail`        |
| `id`, `uuid`              | `displayName`                                | `username`, `handle`, `instagramHandle` | `avatarUrl`, `profileImageUrl`                                | `email`              |

Nothing is matched on its name alone, which is what keeps a climb's `name`, a
playlist's `name`, a board's `name`, a gym's `name` and a session's
`sessionName` out of it — every one sits beside an `id`/`uuid` and none of them
is a `displayName`. The groups are ordered, and the first whose id key is
present claims a shared field name, so `displayName` on `{ id, userId,
displayName }` is the commenter's, not the comment's.

One field has no id to key on: a beta link's `foreignUsername`, the Instagram
handle of whoever filmed the video (`PSEUDONYMISED_HANDLE_ONLY_KEYS`). There the
handle IS the identity, so the pseudonym hashes from the handle itself.

What each becomes:

- **Display name** → `<Adjective> <Noun>` from a fixed 32 × 32 word list
  (`PSEUDONYM_ADJECTIVES` / `PSEUDONYM_NOUNS`), picked by a stable hash of the
  person's id. The same climber reads as the same person in every fixture, so a
  session feed stays coherent.
- **Handle** → `climber_<6 hex>`, same hash.
- **Avatar / profile image URL** → `null`. Every one of these is a nullable
  `String` in the schema and the app renders initials when it is null. If a
  future avatar field is non-null, replace it with a same-shaped placeholder
  string rather than making the fixture violate its own schema.
- **Email** → `climber_<6 hex>@pseudonymised.invalid` (RFC 2606, can never
  resolve).

**Our own account's data is real.** The manifest's `accountUserId` is left
untouched — the screenshots have to show a real signed-in climber, with the real
display name and avatar the store listing is meant to show. The all-zero uuid
(`NON_PERSON_USER_IDS`) is left alone too: it is what the backend puts on a
board Boardsesh itself owns, not a person.

**Additional approved test accounts.** A fixture manifest can carry
`approvedTestUserIds`, an optional array of unique lowercase account UUIDs.
Add an account only after explicit approval to display that test account's
identity. Verify its ID against the actual account or public board-owner
profile; a matching display name or email guess is insufficient. The recorder,
publisher, drift check and rewrite command all use this same exact-ID allowlist.
Other climbers, including nested people inside an approved user's response,
remain pseudonymised. Wall-presence `sentByUserId` fields follow the same rule.
Merging preserves one agreed allowlist alongside legacy shards and refuses
conflicting nonempty allowlists rather than widening them. This metadata belongs
in the CDN fixture manifest; no account-specific payload is committed to Git.

**What is deliberately NOT rewritten**, because all three look like near misses:

- `setterUsername` / `setter_username` / `faUsername`. Aurora's public
  attribution on the CLIMB — the same string the Aurora apps and boardsesh.com's
  public climb pages render — not a field on a person object. The object it sits
  on carries the id of the climber who logged the tick, not of the setter, so
  there is no id to hash a stable pseudonym from.
- A beta link's `link` and `thumbnail`. A public Instagram post URL carries no
  handle, and the recorded thumbnail fixture is keyed on its shortcode —
  rewriting either would break the asset lookup for no privacy gain.
- Bare user ids. They are opaque uuids, they are what the pseudonym hashes FROM,
  and replay needs them to keep matching the ids the app reasons about.

**The escape hatch.** `--no-pseudonymise` (on both
`vp run mobile:screenshots -- --fixtures record` and
`vp run mobile:screenshot-backend -- --mode record`) records real data. It is
record-only — replay writes nothing — and a set recorded with it must never be
published: the drift test's `carries no real climber but the recording account`
check fails on it, naming the file and the field.

**Rewriting a set that already exists.**
`vp run mobile:screenshot-fixtures-pseudonymise` applies the same function to
every graphql fixture's `response` in place (`--dir` to point it elsewhere,
`--check` to report without writing). A fixture is keyed by its document and
variables, never by its response, so nothing else moves — no hash, no filename,
no manifest entry. The one manifest change it can make is dropping a
`static/avatars/*` entry, since an avatar URL that is now `null` is an asset the
app can no longer request. Exact `/static/avatars/<user-id>.jpg` assets for the
recording account and explicitly approved test accounts are retained. It is
idempotent, so running it twice is free.

## Log grammar

Every line is single-line and prefixed `[screenshot-backend]`.

```
READY mode=replay port=8090 fixtures=<dir> frozenNow=<iso> graphql=<n> static=<n>
HIT graphql <Op> <hash12>
HIT graphql <Op> <hash12> composed=<n>
HIT graphql <Op> <hash12> composed=<n> uncovered=<m> ids=<id,id,…>
HIT static <path?query>
HIT auth credentials|refresh
DEFAULT graphql <Op> <hash12>
MISS graphql <Op> <hash12> reason=no-fixture|document-changed|anonymous-operation|unreadable-fixture variables=<canonical json>
MISS static <path?query>
MISS route <METHOD> <path>
MISS auth email=<e> expected=<e>
RECORDED graphql <Op> <hash12> -> <relative file>
RECORDED static <path?query> -> <relative file>
DUP graphql <Op> <hash12>
UPSTREAM-ERROR graphql <Op> status=<n>|code=INTERNAL_SERVER_ERROR
REDACTED graphql <Op>
PSEUDONYMISED graphql <Op> <hash12> persons=<n>
NOTE graphql <Op> <note>
WS connection_init ack
WS subscribe <Op>
WS error <message>
```

A `MISS graphql` line carries the **canonical variables** it missed on, stripped
of the ignored paths exactly as the key was, elided past
`MISS_VARIABLES_LOG_LIMIT` (600 characters) with `…`. Before that the line held
only the 12-character hash, and diagnosing a CI failure meant brute-forcing the
hash offline. The tail is optional in the parser, so a hash-only line still
parses — an unparsed `MISS` would vanish from `findScreenshotBackendProblems`
and pass a broken capture. On a composed `HIT`, `ids=` names up to
`UNCOVERED_IDS_LOG_LIMIT` (10) of the requested ids no recorded batch covers.

Only a `HIT graphql` line counts toward the "the app never reached the replay
backend" check — an app that only ever authenticated (`HIT auth`) or was only
answered by defaults (`DEFAULT graphql`) never actually exercised a screen's
recorded data, so that alone must still fail the check. `WS error`
is never a problem line — it logs a malformed frame the `ws` server rejected
(bad RSV bits, an unmasked client frame, …) so it is visible in the log, but one
bad client frame must not fail the capture or take the process down.

`PSEUDONYMISED` is never a problem line either — it is the recorder replacing
other climbers' names before writing (see "What is pseudonymised"), and
`persons=` counts the DISTINCT people rewritten in that one response.

`findScreenshotBackendProblems(logText, { mode })` turns that log into the list a
capture run should fail on — one line per distinct problem, repeats collapsed
into `×N`, each line ending in the fix. Replay fails on any `MISS`, and on a log
with no `HIT graphql` at all (the app never reached the backend, even if it did
authenticate). Record is _allowed_ to miss — that is what recording is — so it
fails only on `UPSTREAM-ERROR`, `MISS route` and `MISS auth`.

## Running a capture against fixtures

The orchestrator owns the backend's lifecycle: `--fixtures replay|record` starts
it once per platform run, points the JS bundle at it, and stops it in the same
`finally` that stops Metro.

```
vp run mobile:screenshots -- --fixtures replay --platform ios --devices common --locales all
vp run mobile:screenshots -- --fixtures record --backend prod --platform ios --devices common --locales en-US --fresh
```

| Flag                    | What it does                                                                                                                                                                                                                     |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--fixtures off`        | the default; the app talks to `--backend` and nothing changes                                                                                                                                                                    |
| `--fixtures record`     | proxy `--backend` and write down every answer                                                                                                                                                                                    |
| `--fixtures replay`     | serve the recorded set; no outbound request is made                                                                                                                                                                              |
| `--fixtures-dir <path>` | where the set lives (default `packages/mobile/screenshot-fixtures`, relative to the repo root)                                                                                                                                   |
| `--fresh`               | record only; discard the existing set first (consumed once per PROCESS — a `--platform all` run starts a backend per platform, and only the first one gets `--fresh`, so the second platform doesn't wipe the first's recording) |
| `--frozen-now <iso>`    | record only; override the minted instant instead of using now-to-the-second. Validated as a parseable ISO instant. Optional even for a multi-shard recording — the merge takes the max regardless (see "Recording a set" above). |

`--backend` keeps its old meaning throughout: it names the UPSTREAM. A recording
proxies it, a replay ignores it.

With `--fixtures` on, Metro is started with

```
EXPO_PUBLIC_BACKEND_URL=http://localhost:8090
EXPO_PUBLIC_WS_URL=ws://localhost:8090/graphql
EXPO_PUBLIC_SCREENSHOT_NOW=<the set's frozenNow>
```

overriding whatever `--backend` would have set (`BOARDSESH_SCREENSHOT_BACKEND_PORT`
moves the port). `EXPO_PUBLIC_WEB_URL` is deliberately left alone: the app's
`/static/*` reads go through `EXPO_PUBLIC_BACKEND_URL`, not the web URL, which
instead serves dev-only thumbnail routes and share links — redirecting it would
make a `--backend local` fixtures capture fail on `MISS route` for every one of
those, and would bake `localhost` share URLs into the bundle. On Android the
backend port is reversed onto the emulator alongside Metro's, and `--fixtures`
requires `--dev-client` — a standalone APK bakes its backend URL in at build
time and cannot be redirected.

### The frozen clock

`frozenNow` is read from the manifest on a replay and minted (now, to the second,
or overridden with `--frozen-now`) on a recording, and it reaches the app as
`EXPO_PUBLIC_SCREENSHOT_NOW`. The app logs which clock it ended up on at boot:

```
[screenshot] clock: frozen at 2026-09-08T12:00:00.000Z
[screenshot] clock: live
```

A capture fails, in EITHER mode, if that line says `live`, names an instant
other than this run's frozen instant, or never appears — a bundle on the wall
clock reading frozen bodies produces a complete, plausible store set whose
relative timestamps drift a little further from the fixtures every day. Record
mode carries a `frozenNow` too (minted, or overridden with `--frozen-now`), so
there is always something for the app's boot line to be checked against.

**The minted/overridden instant is a FLOOR, not the value the set ships with.**
A recording is a long unattended run — one shard alone can take 20+ minutes —
so an instant fixed at the START can end up earlier than a response recorded
near the end; replaying that response would then render its own wall-clock
content (a tick's `firstTickAt`, a session's timestamp) as being in the future.
The app keeps running on the start instant for the whole recording (that run's
own screenshots are not the product, so this never matters to what's on
screen), but every time the backend writes the manifest it bumps the PERSISTED
`frozenNow` past the newest response recorded so far — so nothing recorded ever
renders in the future. `vp run mobile:screenshot-fixtures-merge` re-derives this
per shard too before taking the max across every input (see "Recording a set"
below), so a pre-fix or hand-edited input set can't slip through either.

Timezone is pinned to UTC on both platforms, so a local capture and a CI capture
derive the same calendar day from the same instant: iOS launches the app with
`SIMCTL_CHILD_TZ=UTC`, and the emulator boots with `-timezone UTC` (in
`mobile-screenshots-android.yml` for CI, `scripts/lib/android-emulator.ts`
locally).

### The miss gate

After Maestro, the run reads the backend log from a per-capture baseline (one
backend serves every device and locale, so the slice keeps device 2 from failing
on device 1's misses) and prints each problem `findScreenshotBackendProblems`
returns as

```
[mobile:screenshots] FAILED: no recorded response for GetClimb (variables 3f2a1b9c0d11 = {"boardName":"kilter","uuid":"…"}) — re-record with `…`
```

The variables of the FIRST occurrence of each problem are printed with it;
repeats still collapse into `×N`.

On a failed capture the orchestrator copies the backend log into
`SCREENSHOT_DEBUG_DIR` as `screenshot-backend.log` (both platforms — see
`preserveFailedRunArtifacts` in `scripts/mobile-screenshots.ts`), so the CI
debug artifact carries the one file that says what the app actually asked for.
The log itself lives in the OS temp dir, which no artifact upload sees.

Any problem fails the run. A record run instead prints what it captured — new
responses, the set's totals, hits and misses — and fails if any fixture was
refused for carrying a live auth token, since that leaves a hole the NEXT
capture would only discover as a replay miss.

## Recording a set

Visual captures now mount isolated view stories with injected data. They do not
execute list queries, cap application pagination, seed application shuffle, or
prefetch stats through production components. See [mobile stories](../mobile/mobile-stories.md).

Recorded responses remain the evidence for the live integration smoke and native
recording workflows. Those routes use ordinary application pagination and random
selection. Record every query the exercised flow needs; missing replay coverage
fails the run. Extra pages and old stats batches in a snapshot are harmless, but
no first-page cap or seeded shuffle prevents new requests.

The workflow procedure below describes the historical live-route capture pipeline.
Running an isolated visual story does not produce backend recording traffic. For
current smoke coverage, use `vp run mobile:screenshots -- --flow smoke --fixtures record`
with the appropriate platform and private recording credentials, then merge its
recorded responses using the same validation and publication steps below.

Record through the capture workflows, or a local Android emulator, then merge the shards.

1. Dispatch **Mobile Screenshots (iOS)** with `fixtures = record` and
   `locales = en-US`. Each shard records only its own traffic and uploads it as
   `screenshot-fixtures-<job>-<locale>-<device-slug>` (7-day retention). Both capture
   workflows expose an optional `frozen_now` dispatch input (an ISO instant;
   empty mints one) that threads through to the backend's `--frozen-now` — this
   is the START instant each shard runs on, not the final manifest value (see
   "The frozen clock" above); set it the same on both dispatches if you want
   every shard to start from the same instant, though it is optional: the merge
   below takes the max of each shard's own FINALIZED `frozenNow` regardless.
2. Dispatch **Mobile Screenshots (Android)** with `fixtures = record`. It uploads
   `screenshot-fixtures-android`.
   Recording never posts Android screenshots to Discord. For later private replay
   validation, dispatch Android with `share_preview = false`, and leave
   `commit_to_main`, iOS `upload`, and `publish_baseline` disabled.
3. Download every `screenshot-fixtures-*` artifact and unpack each into its own
   directory.
4. Fold them into one set:

   ```
   vp run mobile:screenshot-fixtures-merge -- --out packages/mobile/screenshot-fixtures ./artifacts/screenshot-fixtures-*
   ```

   The merge clears `graphql/`, `static/` and `manifest.json` under `--out`
   first (bounded exactly like the backend's `--fresh`), so a key a re-record
   stopped producing cannot linger as an orphan nothing replays.

   The merge is a union. When two shards recorded the same key, their CONTENT
   must be identical — a conflict is a CONTENT difference, never a
   `recordedAt` difference. Every `graphql/<Op>/<hash>.json` fixture carries
   its own top-level `recordedAt`, and shards recorded minutes apart from
   live data will always disagree on that even when the response underneath
   is identical, so it never counts. A genuine content difference IS real —
   shards recorded minutes apart will legitimately disagree on a live feed
   someone wrote to between recordings, or a counter that moved — and by
   default (`--on-conflict fail`) the merge fails naming the key rather than
   silently picking a winner, so that difference is always seen once.
   `--on-conflict newest` is the documented resolution: it keeps whichever
   shard recorded the key LATER (the newest data sits closest to the merged
   set's frozen instant, itself the maximum `frozenNow` across every shard —
   see below) and logs each resolution as a `CONFLICT` line naming the key,
   which shard won, and both `recordedAt` instants. It also refuses sets
   recorded as different accounts (`accountEmail` or `accountUserId`), against
   different upstreams, or from different flows, and refuses any shard whose
   `accountUserId` is empty (it never signed in, so nothing in it is trustworthy).
   `upstream`, `accountEmail`, `accountUserId` and `flow` come from the first
   input — the checks above already required every shard to agree on them.
   `frozenNow` and `recordedAt`, instead, take the MAXIMUM across every input —
   and before that max, each input's `frozenNow` is independently re-derived
   against its own recorded responses (belt and braces on top of what the
   backend already did while recording), so an input whose manifest carries a
   `frozenNow` earlier than one of its own entries still can't win the max.
   Recording several shards on the same instant (via `--frozen-now` /
   `frozen_now`, above) is optional, since the merge takes care of this
   regardless — this is what keeps a shard's own recorded data from rendering
   as being from the future relative to the merged set's frozen "now".

5. Publish the sanitized set and commit only its reference:

   ```
   vp run mobile:screenshot-fixtures-publish
   ```

   The command updates `app-stores/screenshot-fixtures.json` after verifying the
   public upload. `packages/mobile/screenshot-fixtures/` stays ignored.

Both workflows' `fixtures` input now defaults to `replay`, so an ordinary
dispatch captures against the published set — CI never talks to PROD unless a
dispatch explicitly asks it to. To refresh the set, dispatch again with
`fixtures = record`, re-run steps 3-5 above, and commit the updated reference. `fixtures =
live` is the old direct-to-PROD path (no fixtures at all), kept as an escape
hatch for debugging against real data.

### When to re-record

**Re-record only when something forces it.** Three things do:

- the drift test fails on a recorded fixture (a document moved, or a recorded
  response no longer covers the current selection);
- a captured screen gained a query whose answer the screenshot shows, so it can
  be neither a replay default nor an unsent query (see "The drift test");
- a screen in the store flow changed enough that its screenshots are wrong.

Nothing else — not a stale-looking date, not a feed that has moved on in PROD. A
replay capture is deterministic precisely because the set does not drift
underneath it, and a re-record for its own sake costs a CI recording run and a
fresh round of determinism checking.

**Check the other two fixes first.** A miss on an operation whose variables hold
a runtime id list wants a `BATCHED_OPERATIONS` row, not a recording: a new
recording would hold today's exact lists and miss again on the next timing
change. A miss on a query with one honest answer for the screenshots account
wants a replay default. Both land in the PR that caused the miss and need no
PROD access.

**The pinned set is not a plain recording, and the loop above cannot rebuild
it.** The snapshot pinned on 2026-09-19 is the Android campaign bundle: it holds
a shared session, its `QueueUpdates` and `SessionUpdates` snapshots, and demo
sends that exist in no production account (see "Routes" above). A `--fresh`
recording against PROD holds none of that, and publishing one would drop the
Android capture back to the legacy eight-shot flow. Until the campaign bundle
has its own build step, a refresh means: record, then carry the campaign
fixtures and the manifest's `capture` and `approvedTestUserIds` fields across
by hand before publishing, and replay both platforms against the result before
committing the reference.

**That bundle was built and checked on Android only.** The one iPhone-only
request it lacked was an unfiltered `GetAllUserPlaylists` page
(`{"input":{"page":0,"pageSize":20}}`). A capture boots a fresh install with no
stored board and binds one a moment later (`ScreenshotBoardAutoActivator`). On
iPhone, Discover is already mounted by then, so it saw "no board" and asked for
every board's playlists, which is the right request for a climber with no wall
and one the set does not hold. That cost every iPhone shard its first attempt,
and run 37271848549 failed when one shard's only remaining attempt hit a launch
flake.

Two changes in Discover, neither in the set. In screenshot mode it holds the
owned-playlists query until the capture has bound its board (an inlined
`EXPO_PUBLIC_SCREENSHOT_MODE` branch, dead-stripped from normal builds). And in
every build it waits for the stored active board to be read before asking, so a
cold start no longer sends an unfiltered page that is thrown away when the
filter arrives.

**A refresh publishes another immutable snapshot.** The local merge replaces its
working files; publishing creates a content-hashed object and updates the small
reference. Older checkouts retain their own reference and replay their own bytes.
No recorded mock responses or binary assets are added to Git history.

## The drift test

`packages/mobile/src/lib/graphql/__tests__/screenshot-fixture-drift.test.ts` runs
on every PR and keeps the published set honest. Its registry is every document
the app can send: `packages/mobile/src/lib/graphql/operations.ts`, the operations
mobile imports from `@boardsesh/graphql/operations*` (read out of source, so a
padded namespace import can't weaken the check), and `listSyncPullDocuments()`.
The source scan covers `packages/mobile/src` and `packages/mobile/app`, plus
the `src` directory of every `@boardsesh/*-react` package mobile depends on
(`packages/mobile/package.json`, resolved to `packages/shared/<name>/src`) —
a shared hook package sends documents too (`@boardsesh/board-react`'s
`use-logbook.ts` sends `GetTicks`, `@boardsesh/playlists-react` sends the
playlist queries), so scanning only the two mobile roots would miss them.

It asserts:

- every one of those documents parses and validates against the shared schema —
  a check nothing else did for mobile's own operations;
- every manifest entry names an operation the app still sends, at the document
  hash it was recorded with;
- every fixture's `documentHash` / `variablesHash` recompute from its own `query`
  and `variables`, so a hand-edited file is caught;
- every field the current document selects is present in the recorded response
  (`checkSelectionCoverage` beside the test walks the selection set — aliases are
  response keys, lists recurse per element, a null parent is a complete answer,
  `@skip`/`@include` are read off the fixture's variables, and an inline fragment
  applies only when `__typename` says it does);
- the store flow's spine — `GetProfile`, `GetMyBoards`, `SearchClimbs`,
  `GetClimb`, `GetSessionGroupedFeed` — has a fixture;
- every document the app can send under a recorded operation name is itself
  recorded. Two documents can share a name (mobile's `GetBoard` and the shared
  package's used to select different fields), and the entry check above passes
  when either matches. #6076 moved `fetchBoardByUuid` to the shared one and
  every board read replayed as `document-changed` with the PR checks green.
  `no-duplicate-operations.test.ts`, beside the drift test, now stops the cause:
  a mobile file may not define an operation a shared package already defines.
  The recorded text of `GetBoard`, `GetMyBoards`, `SearchClimbs`, `GetClimb` and
  `GetSessionSummary` lives in `@boardsesh/graphql`, so a field added to one of
  them there changes what the app sends and misses its fixture. A client that
  needs an extra field on a recorded operation gets its own named operation
  (`GetEmbedBoard`). `QueueUpdates` and `SessionUpdates` are the two names still
  defined on both sides; that test's `KNOWN_DUPLICATES` says why;
- every query the app can send is placed (see "A new query has to be placed"
  below);
- every replay default answers the current document and is not shadowed by a
  recorded fixture;
- no operation outside `BATCHED_OPERATIONS` was recorded with more than one
  distinct list of strings in the same variable — the shape of a runtime id
  list, which an exact-variables key cannot replay;
- no fixture holds a real person's name, handle, avatar or email for anyone but
  the recording account (see "What is pseudonymised"). Of every failure in that
  list this is the only one a re-record cannot undo — by the time it is noticed
  the name is already in the public snapshot.

Everything past the first bullet skips itself while there is no `manifest.json`.

### A new query has to be placed

A replay capture fails on any query the set cannot answer, but a capture runs on
a simulator after a native deploy, days after the PR that added the query.
`ProfileAdminFlag` landed on 2026-09-26 and nothing said so until a capture failed
on it on 2026-10-03. The drift test
moves the decision to the PR. Every **query** in the registry must be in exactly
one of three places:

| Place     | Where                                                                       | Meaning                                |
| --------- | --------------------------------------------------------------------------- | -------------------------------------- |
| recorded  | the pinned set                                                              | replay answers it from a fixture       |
| defaulted | `REPLAY_DEFAULT_RESPONSES` (`scripts/lib/screenshot-replay-defaults.ts`)     | replay answers it with a declared body |
| unsent    | `QUERIES_NO_CAPTURE_SENDS` (`screenshot-unsent-queries.ts` beside the test) | no captured screen sends it            |

Add a query to the app and the test fails until you pick one. It runs in the
ordinary mobile test project: Linux, no secrets, no simulator.

**What it cannot do.** Nothing static knows which screen sends which query. A
hook three imports from a visited route fires as surely as one inside it, and an
import-graph walk from the routes the flows visit reaches nearly every query
through the providers. So the test does not decide whether a screen is visited.
It forces the author to, at the moment they know the answer. A wrong "unsent"
still passes here and fails the next capture, the same as before this check
existed; the check removes the case where nobody was asked.

Also out of scope:

- **Mutations and subscriptions.** A capture taps almost nothing, and passive
  subscriptions have their own rule in the replay backend.
- **A recorded query sent with new variables** (a filter added, a page size
  changed). The fixture key moves and replay misses with `no-fixture`. The one
  variables shape the test does catch is the runtime id list, above.

The starting `QUERIES_NO_CAPTURE_SENDS` is every query that was neither recorded
nor missed by the last full replay captures before the check landed (Android run
37258958437, iOS run 37200023911). The test also fails on a stale entry: a query
the app stopped sending, or one that has since been recorded or defaulted.

**No capture opens Discover live.** Since #7552 (2026-11-15) every capture flow
but the native smoke renders view stories from fixture data, with no replay
backend. The smoke visits Home, Profile, Climbs and one climb, never Discover, and
Discover's reads wait for its first focus anyway. So a query only the Discover
hub sends is unsent, not recorded. On 2026-12-09 the four cover documents from
#8476 (`DiscoverPlaylistsWithCover`, `DiscoverMixesWithCovers`,
`GetOwnPlaylistsWithCover`, `GetLibraryPlaylistsWithCover`) joined
`GetLibraryPlaylists` and `GetPlaylistScopeCounts` in `QUERIES_NO_CAPTURE_SENDS`.
Record a Discover query only once a live flow opens Discover. The iPhone Discover
notes under "When to re-record" predate #7552.

### When it fails

- **"was recorded from a … document the app no longer sends"** — the query text
  moved. Re-record.
- **"is missing …, which the current … document selects"** — either the backend
  stopped returning that field (fix the backend, then re-record) or the document
  grew one after the set was recorded (re-record).
- **"the file was edited by hand"** — a fixture's bytes and its hashes disagree.
  Revert the edit or re-record; never patch a fixture by hand, the replay lookup
  is keyed on those hashes.
- **"still holds a real person's data at …"** — a fixture carries a real
  climber's name, handle, avatar or email. Run
  `vp run mobile:screenshot-fixtures-pseudonymise` and publish the sanitized snapshot; if the
  set was recorded with `--no-pseudonymise`, do not publish it at all.
- **"which the app no longer sends"** — a stale fixture for a deleted operation.
  Delete it, or re-record with `--fresh`. If neither can go in the same PR, add
  the operation to `RETIRED_OPERATIONS`; the test fails there once the
  pinned set no longer holds it.
- **"is recorded, but the app can also send a different … document"** — a
  call site imports a second document with the same operation name. Import the
  recorded one there, or delete the unused one. Re-record only if the new
  selection is what the screen needs.
- **"These queries are new to the screenshot capture"** — a query was added and
  not placed. Follow "A new query has to be placed" above.
- **"Remove these from QUERIES_NO_CAPTURE_SENDS"** — an entry went stale. Delete
  it.
- **"was recorded with N different lists but is keyed by its exact
  variables"** — add the operation to `BATCHED_OPERATIONS`, or, when the list is
  a deliberate filter, to `EXACT_KEYED_LIST_VARIABLES` in the test.
- **"is recorded; delete its replay default"** — a refresh recorded a defaulted
  query. The default is now dead; remove it.
- **"Mobile imports from …, which this test does not read"** — someone imported
  from a new `@boardsesh/graphql/operations/*` module. Add it to
  `SHARED_OPERATION_MODULES` in the test.
- **"imports a namespace import / a default import / a re-export"** — someone
  imported `@boardsesh/graphql/operations*` in a form the registry can't scan
  (`import * as …`, a bare default import, or `export { … } from`). Rewrite it
  as a named `import { … } from '@boardsesh/graphql/operations...'`.

Re-recording always means the whole loop above, not a partial run: merging a
freshly re-recorded shard against shards left over from an earlier session
folds each shared key by CONTENT, not by when it was recorded — but a key
behind a live feed or a counter genuinely can move between two recording
sessions, and that surfaces as a real conflict (the merge's default fails
naming it; `--on-conflict newest` would keep the fresher copy, but the other
un-re-recorded shards' overlapping keys are still frozen at a stale instant).

### Campaign native session transport

Regular iPad captures first select the exact primary board from the verified
GetMyBoards roster through the local screenshot command bridge. Its separate
`EXPO_PUBLIC_SCREENSHOT_PRIMARY_BOARD_URL` and `COMMANDS` keys leave CPP's six-board
mapping disabled, preserving the regular campaign's seven named boards. The
orchestrator resets the command sequence before each device, and the native flow
requires the exact route acknowledgement before sidebar navigation.

Climbs must show the real recorded primary row inside the current climb list.
The Wall kiosk must show that climb's title and the exact painted marker bound
to its published owned-board UUID, climb UUID and actual panel geometry. The
board renderer exposes that marker only after its current background and lit
overlay have displayed. A selected sidebar destination alone cannot pass these
gates: an empty picker or idle wall now fails before its screenshot is taken.
Legacy live iPad App Store capture fails before building or launching; use the
verified campaign replay. The normal workflow's App Store replay already resolves
to that campaign automatically. Legacy phone flows retain their existing path.
Primary seed validation matches the production default SearchClimbs input,
document and fixture index hashes; it never manufactures a missing climb.

The iOS campaign replay adapts only the pinned native JoinSession and QueueUpdates
selection sets. It projects fields already present in the recorded crew snapshot;
missing fields, changed arguments, unknown documents and different board scopes
remain capture failures. Queue selection ordering is compared as a GraphQL AST.
The native APNs registration request receives an explicit local refusal: replay
never registers a push token or sends notifications. The exact physical-wall
confirmation mutation also receives a local refusal, restricted to a recorded
crew climb on the recorded board. It neither acknowledges hardware success nor
changes the recorded wall or queue. Unknown climbs and scopes remain misses.
Native board thumbnails use
recorded bytes at the exact `/api/internal/board-render` path and query.

A prepared named-board JoinSession variant may use
`campaignNamedBoardJoinResponse` only when a unique recorded board proves the
same slug, board tuple and angle, and the document and every other variable match.
Only the resolver's echoed `boardPath` changes; queue, members and identities keep
their recorded values. Preserve the source fixture and include the source and
variant hashes in the capture provenance. This is a preparation step, not a
runtime wildcard for unrecorded session requests.

## Additive smoke recordings

### Record and import missing native smoke reads

The Android screenshot workflow supports `flow=smoke-fixtures`. Its dedicated
read-only job authenticates the pinned screenshot account and records exactly two
queries through the existing recording backend. It does not boot an emulator,
run navigation checks, generate screenshots, post a Discord preview or push changes.
Store captures use view stories and do not produce these backend reads. The
required native navigation smoke remains a separate replay check.

For the required-QA additions introduced with Quantum:

1. Dispatch `mobile-screenshots-android.yml` on the reviewed source branch with
   `flow=smoke-fixtures`, `fixtures=record`, `share_preview=false`, and
   `commit_to_main=false`. Keep the default board selection and drawing mode.
2. Wait for a successful fixed recording, then run
   `vp exec tsx scripts/import-mobile-smoke-qa-fixtures.ts <run-id> <output-directory>`
   from a checkout containing the recording commit.
3. Inspect `proof.json`, copy its hash-named archive into
   `app-stores/screenshot-fixture-overlays/`, and install `shared.reference.json`
   as `app-stores/screenshot-fixtures.json` in the same change.
4. Run fixture drift checks and both native replay smokes against the new pin.

The importer reads the successful dispatched Android workflow and its fixed
recording step,
downloads its fixed artifact itself, and verifies that its source is an ancestor
of the checkout. It checks that the run has not changed before exporting. Only
`BoardLayers` for the recorded Kilter wall (numeric ID 4 and its existing UUID)
and `GetUserTicks` for the pinned account with `boardType: quantum` are imported.
The baseline must prove the same Kilter wall. Source account, upstream, fixed-recording flow,
request documents, variables, hashes, HTTP status and recording timestamps must
match. The genuinely recorded responses must be null layers and no Quantum ticks;
new history or another layer state requires separate preparation and review.

Every previous recording and static asset stays byte-identical. The candidate
clock advances using the new responses' actual timestamps. Missing coverage,
changed request keys, unsafe additions and collisions stop the import; unrelated
requests in the recording never expand its scope. The command exports only a
candidate archive, proposed shared pin and hash proof. It does not publish or
install them and does not replace the required native replay checks.

The 2026-11-28 additions came from [recording run 46122012429](https://github.com/boardsesh/boardsesh/actions/runs/46122012429)
at source `3ca65ab9a6c16209f2d8b2731736b92a47af877c`. The shared pin selects overlay
`7c9f3b035e7d9051cd862953a8b9c455cff2c3cd0911ca79e7310e5775912d53`;
its adjacent `.proof.json` preserves the source and request hashes. It adds two
GraphQL files while preserving all 370 previous response and image files.

### Record the Home projects attempts page

The manual **Record mobile smoke projects fixture** workflow records only the
current `GetUserAscentsFeed` query for the pinned screenshot account, with
`statusMode: attempt`, `limit: 50`, and `offset: 0`. It authenticates through the
existing recorder and makes no application mutation. Protected `main`, its exact
checkout, the archived shared snapshot, any existing overlay, and the authenticated
account must all match before it can export a candidate.

After the workflow lands on `main`:

1. Dispatch `gh workflow run mobile-smoke-projects-fixtures.yml --ref main`.
2. Download `mobile-smoke-projects-candidate` from the successful run.
3. Inspect `proof.json`; copy its hash-named archive into
   `app-stores/screenshot-fixture-overlays/`, and install `shared.reference.json`
   as `app-stores/screenshot-fixtures.json` in the same change.
4. Remove `GetUserAscentsFeed` from `QUERIES_NO_CAPTURE_SENDS` and add the exact
   attempts request to the native smoke coverage table.
5. Run the drift tests and both native smokes against the new pin.

The exported archive retains every previous recorded response and static asset
verbatim. Its manifest advances `frozenNow` using the real response timestamp.
The helper rejects existing request keys, malformed pages, undeclared response
fields, unsafe data, and a replay miss. The artifact contains only the sanitized
overlay, its proposed shared reference, and a hash-based proof; no pin or hosted
asset is published automatically. Original response and pin hashes stay unchanged
until that candidate is explicitly installed.

`app-stores/screenshot-fixtures.json` can pin a small committed `overlay` in
`app-stores/screenshot-fixture-overlays`. This is an append-only set of genuine,
pseudonymized recordings bound to the archived baseline SHA and its own SHA/byte
count. The loader verifies the same recording account, upstream and flow, keeps
every archived response unchanged, checks the complete resulting manifest and
uses a separate cache directory containing both hashes. A missing or altered
overlay fails closed. It is never fetched from an unpinned URL.

The November 15, 2026 overlay records the default Home crew feed through the
official recording backend, plus its session/tick vote summaries and workout
headlines. The four first-page requests cover omitted timezone, UTC,
America/Los_Angeles and America/New_York. Each genuine response contains 20 feed
items; this does not provide arbitrary timezone, pagination or mutation coverage.
The November 22 extension adds the exact Home projects attempts page from
[recording run 45075291456](https://github.com/boardsesh/boardsesh/actions/runs/45075291456).
It preserves all 369 previous response and asset files and adds one genuine
`GetUserAscentsFeed` response for attempts, limit 50, offset 0. Other filters and
pages still require their own recordings.
View-story captures use no replay backend; actual native ActivityKit capture is
a separate dev setup that uses replay only for native thumbnail assets.

The November 16, 2026 smoke overlay also records the exact default board's
`ResolveBoardForUuid` and `RecordBoardOpened`, layout 62's `GetSprayWallByLayout`,
and the first Kilter climb's `GetFollowingClimbAscents`. These are authenticated
responses from the existing recorder, with other climbers pseudonymized. They
add only the requests exercised by the native smoke; other variables still miss.

The follow-up smoke overlay includes the same named board's four presence reads
and layout 62's archive, stored look, render geometry and version 3 artwork.
The existing Home feed's spray ticks identify layout 62; the genuine lookup and
render responses agree on its public wall UUID, version 3 and 300 holds. Its stored
`wall-crop` appearance requires the exact versioned artwork query. The real public
photo and explicitly approved crop/cutout images and thumbnails are bundled;
photo transport URLs are replaced with local asset references, and signed
credentials are excluded. The base photo also serves its thumbnail transport,
using the same original pixels. Archived baseline responses remain unchanged.
