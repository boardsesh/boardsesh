# External platform and board account integrations

Boardsesh exports finished climbing sessions to external fitness platforms.
The mobile Connected apps screen also manages board account links used for
Aurora-family data sync/import. These integration kinds have different trust
models:

- **Platform integrations** (Strava today): server-side OAuth. The backend
  holds encrypted tokens and uploads activities; mobile only drives connect /
  disconnect / toggle UI over GraphQL.
- **Device integrations** (Apple Health today): device-local. The phone writes
  workouts through a native module; the server never holds credentials and
  only stores a workout id for dedupe (`board_sessions.health_kit_workout_id`).
- **Board account integrations** (Aurora-family boards): server-side credential
  storage plus manual JSON import. Web and mobile talk to the same backend
  REST endpoints.

v1 exports explicit (party/recorded) sessions only. `integration_exports.
session_type` already accommodates inferred solo sessions for later.

## Code map

| Piece                              | Location                                                                                                             |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Provider abstraction + Strava impl | `packages/backend/src/integrations/{types,strava,registry}.ts`                                                       |
| Credential store + token refresh   | `packages/backend/src/integrations/credentials.ts`                                                                   |
| Export/claim/dedupe service        | `packages/backend/src/integrations/export-service.ts`                                                                |
| Signed handoff/state tokens        | `packages/backend/src/integrations/state.ts`                                                                         |
| Browser OAuth HTTP handlers        | `packages/backend/src/handlers/integrations-oauth.ts`                                                                |
| GraphQL resolvers                  | `packages/backend/src/graphql/resolvers/integrations/`                                                               |
| DB tables                          | `packages/db/src/schema/auth/integration-credentials.ts`, `packages/db/src/schema/app/integration-exports.ts`        |
| Mobile registry + orchestration    | `packages/mobile/src/lib/integrations/`                                                                              |
| HealthKit native module            | `packages/mobile/modules/health-workouts/` (+ `plugins/with-healthkit.js`)                                           |
| Mobile UI                          | `packages/mobile/src/components/integrations/`, `app/settings/integrations.tsx`                                |
| Board account REST handlers        | `packages/backend/src/handlers/aurora-{credentials,import}.ts`, `moonboard-import.ts`, `kilter-credentials-oauth.ts` |
| Board account services             | `packages/backend/src/services/aurora-credentials.ts`, `moonboard-import.ts`, `board-credential-state.ts`            |
| Shared import parsers              | `packages/aurora-sync/src/sync/json-import.ts`, `packages/shared-schema/src/{aurora,moonboard}-import.ts`            |
| Mobile board account UI/client     | `packages/mobile/src/components/integrations/BoardAccountsSection.tsx`, `src/lib/aurora-credentials.ts`              |

## Mobile availability and flags

The mobile Connected apps route always shows board account cards for signed-in
users. The Strava card shows for everyone in the native app; the backend's
`STRAVA_INTEGRATION_ENABLED` switch and the athlete slot cap decide whether
connecting works. When the backend says no, the card reads "not available yet"
or "every spot is taken" instead of offering Connect. Connected apps is a root
row in Settings with no subtitle. Strava connect is native-only until browser
OAuth return handling exists. Builds from before the in-app flag was removed
still read the PostHog `strava-integration` flag, so keep it at 100% until those
binaries age out. Apple Health remains device-gated by
native availability checks.

## OAuth connect flow (mobile, cookie-less)

The session JWT never enters a URL — query strings persist in access logs,
proxies, and browser history. Instead:

1. Mobile calls the authenticated GraphQL mutation
   `createIntegrationOAuthHandoff(provider)` (JWT stays in headers). The
   backend returns a **handoff code**: an HMAC-signed payload
   `{purpose: 'oauth-handoff', userId, provider, nonce, iat, exp}` with a
   60-second lifetime.
2. Mobile opens `GET <backend>/integrations/:provider/start?handoff=<code>`
   in `openAuthSessionAsync`. The handler verifies the handoff (purpose-bound:
   a handoff can never replay as an OAuth state, or vice versa) and consumes
   its nonce in Redis (`SET NX`) for single use — failing **closed** if a
   connected Redis errors, degrading to expiry-only when Redis isn't
   configured (local dev).
3. The handler signs an OAuth **state** (10-minute lifetime, same envelope,
   `purpose: 'oauth-state'`, carries the userId) and 302s to the provider's
   authorize URL.
4. The provider redirects to `GET <backend>/integrations/:provider/callback`.
   The handler verifies the state (identity comes from it — no cookies),
   checks the granted scope (`activity:write`, entries trimmed), exchanges
   the code server-side, encrypts tokens with `STRAVA_CREDENTIALS_SECRET`
   (`encryptStravaCredential` in `@boardsesh/crypto`), and upserts
   `integration_credentials`.
5. Every callback exit 302s to the deep link
   `com.boardsesh.app://integrations/<provider>?status=connected` or
   `?status=error&reason=<allowlisted enum>` — nothing attacker-controlled is
   reflected. The in-app browser closes on this redirect.

Signing keys are HKDF-derived from `NEXTAUTH_SECRET` with a purpose-specific
info string (`state.ts`), domain-separating these tokens from NextAuth
session tokens without a second deployed secret.

## Personal session exports

Both manual sharing and automatic sharing use `syncPartySessionForUser`.
They export an ended, explicitly recorded session with at least one exportable
personal tick. Creator/participant membership and current session visibility are
checked at request time and again before the worker uploads. The activity and
card contain only the authenticated climber's visible ticks. Other participants'
names, notes and totals never enter that snapshot. Private/draft climb details
follow the same visibility rules as personal Health exports.

`personal-session-export.ts` builds one immutable snapshot containing the activity
text and card facts: board, actual start/end duration, sends, flashes, logged
tries, hardest climb, grade distribution, and an available personal workout
summary. Since the v2 card it also stores the board's config line and public
identity, the one featured climb with its frames and render config, the workout
blocks with a mark per rep, and up to 30 send dots. These fields are optional, so
a snapshot stored earlier still parses and draws the earlier card; nothing is
backfilled from the live session. The activity description has no "Logged with
Boardsesh" line until Strava answers the attribution question in the
[review packet](./strava-launch.md). The activity uses `RockClimbing`; no GPS, distance, heart rate or calories
are invented. `start_date_local` uses the recorded IANA timezone, with UTC fallback
for older sessions. Image/text copy is currently English with dual grade labels.

Automatic sharing starts **on** for a new link, stamped with the connect time (see
Admission below). Legacy rows with `auto_sync_enabled` true but no consent timestamp
stay off. The consent time must precede session end; enabling it later never
backfills old sessions. Reconnection after token expiry preserves an explicit
preference but resets that cutoff. Disconnect clears the preference; the next link
starts on again. The worker
rechecks connection generation, athlete identity, and consent immediately before
dispatch, so an old queued job cannot use a replacement connection.

Mobile persists finalization intents for observed session ends, including other
crew members ending the session and a resumed session found to have ended. A
provider-level worker processes these independently of the recap screen. It waits
for local tick/workout writes, including failed outbox entries, before calling
`finalizeIntegrationSession`. A successful response acknowledges the intent even
when no connection or opt-in makes it a no-op; transport/server failures retain it
for retry. This is not a scan or backfill of historical sessions. Manual sharing
and card preview use the same local-write readiness check.

When the last queued tick or workout lands, mobile rechecks readiness immediately.
Only local waits can be interrupted this way. Remote failures keep their persisted
retry deadlines. The visible recap checks Boardsesh for an export every second
for five seconds, then every three seconds for up to 30 seconds total. It pauses
when offline, backgrounded or off screen. A saved activity opens through
**View on Strava**. Checking status never sends a request to Strava.

## Durable uploads and recovery

`integration_exports` has a unique key on
`(provider, user_id, session_type, session_id)`. The export snapshot, destination
connection generation, and pg-boss `integration-export` job are committed in one
transaction. Queue payloads contain only the export ID. The `maintenance-delivery`
worker uses the job framework's attempt fence for every database write. Provider
HTTP calls run outside database transactions.

| API state | Meaning | Available action |
| --- | --- | --- |
| `QUEUED` / `UPLOADING` | Accepted / provider request dispatched | Wait; reopening shows persisted state |
| `SUCCEEDED` | Strava returned an activity ID and it was saved | View on Strava; permanent session dedupe |
| `FAILED` / `CANCELLED` | Known failure or authorization changed | Explicit retry after fixing the cause |
| `UNCERTAIN` | Strava may have created the activity | Check Strava; operator reconciliation before retry |

There is no public idempotency key for Strava activity creation. A timeout, network
error, 5xx, or a lost database commit after dispatch must never trigger a blind
second create. Recovery keeps the dispatched marker and exposes `UNCERTAIN`.
Legacy abandoned exports without a safe snapshot also remain uncertain.

A definite 429 rejection can retry through a delayed durable job, honoring
`Retry-After` (15-minute fallback), with at most five create attempts. Token/access
read failures before dispatch use the job family's bounded retries. Automatic
finalization does not reopen an existing failed/cancelled export; retry is an
explicit user action. The UI polls persisted progress with a bounded timeout.

For an uncertain export, first inspect the **recorded destination athlete's**
activities and wait until both the durable run and queue attempt are terminal.
The operator script defaults to a dry run:

```sh
vp exec tsx packages/backend/src/scripts/integration-export-admin.ts --export-id 42 --activity-id 123
vp exec tsx packages/backend/src/scripts/integration-export-admin.ts --export-id 42 --absent
```

Choose exactly one verified outcome. To apply it, append
`--athlete-id <recorded-athlete-id> --apply`. Linking a confirmed activity makes the
export succeeded; confirmed absence makes it failed and clears the dispatched
marker, enabling an explicit retry. The script never calls Strava or enqueues an
upload. It refuses legacy rows without enough recorded destination/snapshot/run
information. Do not infer absence from a timeout or a different athlete's feed.

## Summary card

`integrationSessionPreview(sessionId, format)` rechecks the signed-in climber's
session access, then renders the accepted snapshot if one exists, otherwise a
fresh personal preview. `format` is `SQUARE` (1080×1080, the default) or `STORY`
(1080×1920). The response is an authenticated data URL, not a publicly hosted
session image.

What goes on the card is decided when the snapshot is built
(`session-card-model.ts` holds the rules, `session-card-facts.ts` the reads):

- **One featured climb** (`selectNotableAscent`): new personal best on that board
  type, then a project sent at the same climb and angle, then the hardest send
  (flash, then most tries, then latest wins a tie), then for a session with no
  sends the most-tried climb. Climbs are matched by canonical uuid through
  `board_climb_aliases`, and a project's try count includes the earlier
  sessions. Only ticks whose climb is published, listed, not hidden and visible
  to a signed-out reader count. When every send is private, nothing is
  featured. Never more than one climb on the board.
- **Hardest climb in the activity text** (`publicHardestClimb`): the same
  featurable rule, because the description is as public as the card. A private
  climb still counts in the totals and grade list, never by name.
- **Board identity** (`publicBoardIdentity`): the board's name only when it is
  public, not unlisted and not deleted, or the climber's own and not deleted. The
  gym under the same rule, plus the board not hiding its location and the gym
  public, listed and not deleted. A spray wall an admin hid (`spray_walls.hidden_at`)
  or deleted says nothing, even to its owner. A board's free-text location is
  never used. The config line names the board the climber climbed; the art may
  sit on a bigger size of the same layout.
- **Workout blocks** (`buildCardWorkoutBlocks`): one mark per rep (send, flash,
  attempt, unlogged), 4x4 sets padded to their rep count, capped at 30 blocks,
  60 climbs a block and 24 reps a climb (a plan may ask for 100 a set; the
  words keep the planned count). A featured climb over 4000 frame characters
  draws no board rather than part of one. `buildPersonalSessionExport` checks
  the snapshot against the stored schema before returning it, so a bad one
  fails while the export can still retry, never on every later read. A failed
  card read surfaces a fixed message; the database's text stays in `cause`.

`session-card.ts` draws it. The board art comes from the board-render WASM
pipeline (`renderSessionCardArt` in `services/board-render.ts`), the same aura on
a dark field as the OG family, inside the shared render semaphore. The card's
budget is about 5 s: 3 s for the renderer to start, a render slot and the WASM
pass, then at most 1 s each for the text raster and the PNG encode (85 to 250 ms
locally). A render that fails, or misses the 3 s, draws the plain panel and
keeps the card; a job still waiting for its slot at the deadline is cancelled
before it starts. Only a full render queue fails the card, as
`extensions.code = SESSION_CARD_BUSY`, which the app shows as "try again in a
moment". Spray walls and Quantum get a plain panel for now: a spray
photo fetch can take 8 s and needs the wall's frame correction. Text is SVG drawn
by librsvg with Noto Sans (installed in the backend image), escaped and fitted by
measuring it; a long climb name gets an ellipsis, a V-grade never does. Rendering
fetches no URLs. A snapshot without the v2 fields draws the earlier text-only
card (centred on a Story canvas).

Mobile previews the actual card and activity text, with a Square / Story picker
(each shape is its own cached preview). Its system share sheet can
save/share the PNG; the UI explains how to add it through Strava's Edit Activity
screen. Temporary image files are cleaned up, including on account changes.
Closing the share sheet never claims that a photo was attached. Automatic media
attachment is deliberately absent until Strava grants the applicable partner
capability. See [the review packet](./strava-launch.md) for the pitch and evidence.

## Token refresh and revocation

`getFreshAccessToken` rereads the current credential before use. Refresh occurs
within five minutes of expiry, and rotation uses a comparison against the exact
connection generation and encrypted refresh token. A concurrent refresher's newer
tokens cannot be overwritten, and a deleted/revoked/replaced credential is never
replaced with a stale caller copy. Worker refresh writes also use the job fence.

Disconnect disables local token use before bounded, best-effort remote revocation.
The provider uses `POST /oauth/revoke` with Basic client authentication and a form
`token`; an empty 200 response is success. Reconnection during an active disconnect
is blocked to avoid revoking the replacement authorization. Disconnect and confirmed
provider revocation atomically remove tokens, identity, scopes, activity IDs and
export snapshot copies. Independently recorded Boardsesh sessions/ticks remain;
minimal internal export outcomes prevent a reconnect from silently creating a
second activity. Late worker/admin writes cannot restore purged provider details.
An already successful export without a retained activity link remains shared.

`GET /integrations/strava/webhook` answers subscription verification only when the
configured verify token matches. POST bodies are bounded and schema-validated;
only matching subscription IDs and athlete deauthorization events are queued.
These notifications are **unsigned**, so an event alone never deletes credentials.
The `strava-revocation` worker verifies authorization with Strava, first refreshing
even an expired/error connection. Only confirmed rejection invalidates that same
connection generation. Queue failure returns 503 rather than acknowledging work
that was not durably accepted.

## Apple Health (device-local)

`runSessionEndExports` fires after `endSession` resolves on the phone. The
auto-save orchestration (`apple-health.ts`) mirrors the legacy web
`healthkit-auto-save.ts` semantics: a module-level per-session state map
(`saving`/`saved`/`savedWithoutEnergy`/`failed`) doubles as the dedupe guard
and powers the summary button UI. Authorization is probed with the read-only
`getAuthorizationStatus` native call; the consent sheet only ever appears for
a never-decided user (first session end, or an explicit toggle/button tap).
Before it writes, mobile loads `sessionHealthExport(sessionId)`, which is
filtered to the authenticated viewer's own ticks and includes any existing
per-user workout id. That keeps party sessions from exporting another
climber's sends into a personal Apple Health workout and lets manual saves
after app restart keep lap data. The native module also checks HealthKit for
an existing workout with `HKMetadataKeyExternalUUID = sessionId` before
creating one. The workout itself (`HealthWorkoutsModule.swift`) writes an
`HKWorkout` (.climbing) with indoor + Boardsesh brand metadata, MET-estimated
active energy (latest HealthKit body mass, 70 kg fallback), and per-climb
`.lap` events carrying climb name, grade, status, attempt count, board type,
and angle. Workout ids persist via `setSessionHealthKitWorkoutId` for dedupe.

## Board account links and imports

Mobile board account linking uses backend REST endpoints because it cannot call
Next internal routes:

- `GET/POST/DELETE /api/aurora-credentials` reads, saves, and deletes
  per-board credentials. Non-Kilter boards use Aurora username/password login.
- `GET /api/aurora-credentials/unsynced` returns pending local ticks/climbs
  that have not synced back to the upstream board account.
- `POST /api/board-credentials/kilter/password` links a Kilter account from a
  username + password via Keycloak's Resource-Owner-Password-Credentials (ROPC)
  grant. This is the primary Kilter path: it rides the public `kilter` client and
  needs no Kilter-registered redirect URI. The backend exchanges the credentials
  for a refresh token, verifies the returned JWT (`sub` = Keycloak user id), and
  hands it to the same `saveKilterCredential` the OAuth callback uses — the
  password itself is never stored. Auth-gated, allowlist-gated, and per-user
  rate-limited (5/min) so it can't be used as a credential-testing oracle.
- `POST /api/board-credentials/kilter/handoff` creates a short-lived signed
  OAuth handoff, then `/board-credentials/kilter/start` and
  `/board-credentials/kilter/callback` return a completion token to the app.
  This authorization-code flow is **dormant** — it needs Kilter to register a
  redirect URI for us, which they have not. Kept for when they do.
- `POST /api/board-credentials/kilter/finalize` verifies that completion token
  against the signed-in user and saves the Kilter account link.

Both Kilter link paths are gated client-side by the `kilter-oauth-linking`
PostHog flag: the app's Connected apps screen only surfaces the Kilter sign-in
card when the flag is on (or an account is already linked). Web dropped its
board-accounts section in W-21 (#4440), so the flag has no web consumer left. Toggling the flag in
PostHog rolls the importer in or out without a redeploy. The backend link
endpoints stay authenticated and rate-limited but no longer enforce a user
allowlist.

- `POST /api/aurora-import` streams newline-delimited progress events while
  importing Aurora JSON export chunks through the shared importer.
- `POST /api/moonboard-import` streams newline-delimited progress events while
  importing a stripped MoonBoard CSV export. Project/Fail rows become attempts,
  and Session Flash rows become sends with one attempt.

  **Columns.** Moon builds these exports by hand, so the parser
  (`packages/shared-schema/src/moonboard-import.ts`) finds the log header by
  name, not position. It needs Grade, Tries and Date plus either ProblemId or
  Name. Header matching ignores case, spaces and punctuation, and accepts a few
  aliases (`Date Climbed`, `Problem Name`, `Layout` for Setup, `Angle` for
  Configuration). Optional columns: Setup, Configuration, Setter, Benchmark,
  Comments, Attempts, Rating. Each tick is saved at the angle read from
  Configuration (`40° MoonBoard` → 40), or at 40° when that column is missing.
  Only 25° and 40° are accepted. Older exports ship as Windows-1252, so
  the app decodes the raw bytes with `decodeMoonBoardExportBytes`, which tries
  UTF-8 first; a plain UTF-8 read would garble names like `Björk`.

  **Matching a row to a climb.** The service tries these methods in order and
  stops at the first one that narrows the row to exactly one climb:

  | Method            | Needs                       | Accepts                                              |
  | ----------------- | --------------------------- | ---------------------------------------------------- |
  | `id`              | ProblemId                   | Deterministic catalog UUID or alias, grade must match |
  | `nameSetterGrade` | Name + Setter               | Same name, setter and grade                          |
  | `nameGrade`       | Name                        | Same name and grade                                  |
  | `name`            | Name                        | The only climb with that name                        |

  Name candidates are always limited to the row's angle, and to its layout
  when Setup names one we know (`MoonBoard 2016`, `MoonBoard 2024`, …). A Setup
  we don't know fails the row rather than searching every layout. Names
  are compared without case, extra spaces or curly apostrophes. Moon's export
  writes characters it can't encode as `?` (`??? -KAMI HITOE-` for
  `紙一重 -KAMI HITOE-`), so a name with `?` matches as a one-character-per-`?`
  pattern. Each `?` stands for exactly one character Windows-1252 can't encode
  (or a literal `?`), so `????` can match `鏡花水月` but never `WU 2`. A name
  with `?` never takes the name-only fallback, even when a catalogue climb is
  literally named `????`. A row that stays ambiguous is reported as
  unresolved, never guessed. The `matchedBy` field of the result counts rows
  per method.

The JSON and CSV import parsers are shared with web/mobile so previews and
server-side validation agree on missing users, board mismatches, and item counts.

**When an import fails.** Both endpoints answer with one sentence for the climber
in `error` and a `code` (`LogbookImportErrorCode` in
`packages/shared-schema/src/aurora-import.ts`). A refused request is a JSON body
with a status; an import that breaks halfway ends its stream with
`{ "type": "error", "error": ..., "code": ... }`.

| `code`                  | Status    | When                                                       |
| ----------------------- | --------- | ---------------------------------------------------------- |
| `UNAUTHENTICATED`       | 401       | No session, or an expired one                              |
| `RATE_LIMITED`          | 429       | Over the limit below; `Retry-After` says how long          |
| `PAYLOAD_TOO_LARGE`     | 413       | Over 200 MB (Aurora JSON) or 25 MB (MoonBoard CSV)         |
| `BAD_USER_INPUT`        | 400       | The file has the wrong shape, or it was cut off on the way |
| `BAD_USER_INPUT`        | in stream | The file holds a value we can't save                       |
| `INTERNAL_SERVER_ERROR` | in stream | Something broke on our side                                |
| `SERVICE_UNAVAILABLE`   | in stream | The database was out of reach                              |
| none                    | 503       | The sign-in check every REST route shares was out of reach |

- For a problem with the file, `error` names the climb, circuit or CSV line and the
  field that is off: `We couldn't read the ascent of "Proj" in this file: "angle"
  should be a number.` It gives no position in the list, because clients send a long
  logbook in batches.
- Some values have the right type and still can't be saved, such as the date
  `unknown` or the angle `40.5`. `logbook-import-refused-value.ts` looks for them
  only after an import has failed on one. A bad value in a row the import leaves out
  (a climb we don't know, an ascent already in the logbook) stops nothing, so a check
  up front would refuse files that import today. The search doesn't know which rows
  the import leaves out, so it can name one of those first. That value is off all the
  same, and with it fixed the next try names the next one.
- The full failure is in the backend log only, with the database's own code as
  `errorCode`. Never put `error.message` in an answer: it is written for us.
- Limits are per climber and minute: 120 requests for Aurora (one file is many
  requests of 500 ascents or attempts), 10 for MoonBoard (one file is one). A request
  over the limit logs `[rate-limit] rejected`, with the client that sent it.
- A climb name in an Aurora export may be up to 2,000 characters, with an emoji
  counted as one. The longest in the Kilter catalogue is 1,321 emoji. The database
  index on climb names has a limit of its own, 2,704 bytes after compression, so a
  long name in Chinese, Japanese, Korean or Cyrillic can be refused below 2,000
  characters. The answer then says that a climb name is too long.
- www prints `error` as it is. When the first request ends with an answer above
  that has a code, it stands alone under "Import Failed". A stream that broke halfway can have
  saved rows by then; its sentence says to import the same file again, and that skips
  them. In every other case the dialog shows what came in, under its own translated
  "Import was interrupted", with `error` in it. It adds that importing the same file
  again fills in the gaps, except after a `BAD_USER_INPUT`, where the sentence says
  what to do instead.
- The app prints neither field. Its own translated texts are in `settings.json`:
  `importFailed`, `importPartial` and `importInterrupted` under `aurora.mobile` for
  Aurora, and `aurora.moonboard.csvImport` for MoonBoard.

## Adding a provider

1. Implement `IntegrationProviderImpl` (`integrations/types.ts`):
   `buildAuthorizeUrl`, `exchangeCode`, `refreshTokens` (persist rotation!),
   `uploadSessionActivity`, `activityUrl`, `revoke` (must not throw).
2. Register it in `integrations/registry.ts` (`SUPPORTED_PROVIDERS`, provider
   map, enum↔db mapping) and add the value to the GraphQL
   `IntegrationProvider` enum + zod schema (`validation/schemas/
integrations.ts`), then `vp run codegen`.
3. The OAuth handlers, durable queue/dedupe, credential refresh, personal finalization,
   GraphQL surface, and the mobile hooks/registry/UI are provider-generic —
   the mobile side needs a card component, an `INTEGRATIONS` registry entry,
   and i18n strings (every locale in `SUPPORTED_LOCALES`).
4. Env: client id/secret read lazily inside the provider impl; the redirect
   URI is `${BACKEND_PUBLIC_URL}/integrations/<provider>/callback` and the
   domain must be registered with the provider.

Device-kind integrations (Health Connect) skip all of the server pieces:
they're an `INTEGRATIONS` entry with `kind: 'device'`, an
`autoExportOnSessionEnd`, and a native module.

## Admission: open until the slots run out

Anyone signed in may connect Strava while athlete slots are left. A slot is any
`integration_credentials` row for the provider whose status is not `revoked`, so a
disconnect hands its slot back. `getIntegrationAdmission` in
`integrations/availability.ts` reports, per climber:

- `available: true` and `remainingSlots` while slots are open, and always for a
  climber who already holds one;
- `available: false`, `unavailableReason: 'full'`, `remainingSlots: 0` for anyone
  else once they fill. The app hides its connect prompts and says the spots are
  taken.

The check runs three times: in the `integrations` query (what the app shows), in
`createIntegrationOAuthHandoff` (refused with `extensions.code = INTEGRATION_FULL`
before the climber leaves for Strava) and in the OAuth start handler (redirects
`reason=capacity_full`). `upsertCredential` counts again under the
`strava-integration-admission` advisory lock, so two callbacks cannot both take the
last slot. The loser gets `reason=capacity_full`, and its unused Strava grant is
revoked because Strava counts every authorised athlete against the app.

**Changing the slot count:** set `STRAVA_ATHLETE_CAPACITY` on the Railway backend
service (only the backend admits). Use the allowance shown on Strava's API
dashboard, never the size you have asked for. Slots in use, on the read-only replica:

```sql
SELECT count(*) FROM integration_credentials WHERE provider = 'strava' AND status <> 'revoked';
```

**Automatic uploads are the default.** A new coupling (no row yet, a row left by a
disconnect, or a stuck disconnect whose tokens are gone) starts with
`autoSyncEnabled = true` when the client passed `autoSyncOnConnect: true` to
`createIntegrationOAuthHandoff`. Only clients that tell the climber before they
authorise send it; the flag rides the signed handoff and OAuth state to
`upsertCredential`. Older app builds, whose copy still says uploads start off, get
off. Reconnecting an expired or failed connection keeps the climber's choice. The
consent cutoff still applies: a session that ended before the connect is never uploaded on its own,
so the summary screen offers to share the session on screen by hand.

## Environment and launch order

| Variable | Purpose / default |
| --- | --- |
| `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET` | Registered application's credentials; backend and worker |
| `STRAVA_CREDENTIALS_SECRET` | AES-GCM key for stored Strava tokens; backend and worker, same value on both. Must differ from `AURORA_CREDENTIALS_SECRET` and `MOONBOARD_CREDENTIALS_SECRET`, have no leading or trailing whitespace, and never be the public development value outside `NODE_ENV=development`; any of those closes the integration (`not_configured`). [`GYM_WIFI_SECRET`](../product/gym-guest-wifi.md#the-key) must not reuse it |
| `BACKEND_PUBLIC_URL` | Public backend origin; callback domain must match Strava registration; backend only |
| `NEXTAUTH_SECRET` | Existing OAuth handoff/state signing key source; backend only |
| `STRAVA_INTEGRATION_ENABLED` | Exactly `true` to allow new connections and exports; default closed |
| `STRAVA_ATHLETE_CAPACITY` | Athlete slots Strava gives the app; defaults to 10 (the dashboard self-upgrade). Backend only. Raise it after Strava approves more |
| `STRAVA_EXPORTS_ENABLED` | Exactly `true` to create activities; independent stop switch |
| `STRAVA_WEBHOOK_VERIFY_TOKEN` | Secret used when creating/verifying the webhook subscription |
| `STRAVA_WEBHOOK_SUBSCRIPTION_ID` | Registered subscription's numeric ID |
| `BATCH_FAMILIES_DISABLED` | Existing worker switch; neither new family may be disabled for launch |

The backend needs every variable above. The `maintenance-delivery` worker needs
only `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`, `STRAVA_CREDENTIALS_SECRET`,
`STRAVA_INTEGRATION_ENABLED` and `STRAVA_EXPORTS_ENABLED`
(`getIntegrationWorkerAvailability` in `integrations/availability.ts`). It does not
need `AURORA_CREDENTIALS_SECRET`, `NEXTAUTH_SECRET` or `BACKEND_PUBLIC_URL`: those
belong to Aurora sync and the OAuth handshake, which run elsewhere.
`STRAVA_CREDENTIALS_SECRET` must match on backend and worker, or the worker cannot
read tokens the backend stored. The switches should match too. The
webhook verification fields are HTTP-backend-only. Do not copy production
credentials into clients or this document.

1. Apply the additive database migration and worker grants using the normal
   migration role. Keep both Strava enable switches false.
2. Deploy consumers with `integration-export` and `strava-revocation`, then backend
   producers. Confirm restricted maintenance-role permissions and queue health.
3. Verify the dashboard's actual capacity and set `STRAVA_ATHLETE_CAPACITY` to it,
   register callback/webhook, then enable connection and activity creation.
4. Roll the mobile flag out. Exercise real OAuth, an ended session, local offline
   writes, card saving, and disconnect/revocation.
5. For a stop, disable `STRAVA_EXPORTS_ENABLED` on backend and worker; in-flight
   requests may already have reached Strava. Keep disconnect/webhook handling alive.

No live capacity, OAuth registration, webhook subscription or production secrets
were verified as part of the implementation. These remain release gates.

The current Strava API base stays `https://www.strava.com/api/v3`. Strava says the
replacement base becomes available January 4, 2027, and the old base retires
June 1, 2027. Validate and migrate during that window; changing it now would break
requests. The supported revoke endpoint and bearer request headers are already
used. [Strava's dated announcement](https://communityhub.strava.com/insider-journal-9/an-update-to-our-developer-program-13428)
and [availability FAQ](https://communityhub.strava.com/developers-knowledge-base-14/strava-api-faq-12906).
