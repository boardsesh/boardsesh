# Integration platform: how third-party apps connect to Boardsesh

This is the canonical design for every third-party integration. A climbing
app, a training planner, a coach's spreadsheet script or somebody's weekend AI
project all connect the same way: register an app, send the climber through
OAuth, read what the climber allowed, keep it in sync. No app gets a private
endpoint, a hand-made client row or a scope nobody else can ask for.

Written 2026-10-27, after the Sequence workout spec (#5530) and the DivePeaks
logbook request. The target is that the cost of one more ordinary integration is
zero engineering time on our side.

Implementation status, 2026-11-18: milestones 1–4 are built behind the partner
mode and workout gates. The implementation and review fixes do not change
production modes or flags; check their deployed values before operating them.
They use today's identity system, ahead of the Better Auth migration (see
[Roadmap](#roadmap)). Activation and subsequent stages remain in
[Running partner OAuth](#running-partner-oauth).

| Doc | What it holds |
| --- | --- |
| This file | The architecture, the decisions and their alternatives, the risks, the roadmap and the acceptance test |
| [partner-api.md](partner-api.md) | The contract an app developer builds against: OAuth, the logbook, workouts, webhooks, errors, limits, versioning. It becomes the public developer docs in milestone 2 |
| [partner-workouts-internal.md](partner-workouts-internal.md) | The design behind the workouts part of the API (milestone 3): the workout row, the `/w/` launch link, the mobile pre-session card, results |
| [integration-consumers.md](integration-consumers.md) | What Sequence and DivePeaks each need, mapped onto the API above. Test cases, not specs |
| [better-auth-migration.md](../auth/better-auth-migration.md) | Moving first-party identity and sessions to Better Auth, including old native apps and Garmin watches, rollout gates and rollback |

The `partner-*` file names are historical (code comments cite them by name).
The documents themselves no longer use "partner": every integrator is an
**app**, the person who registers it is a **developer**, the Boardsesh user is
the **climber**, and a climber's approval of one app is a **connection**
(an application-owned connection record, independent of any one token).

---

## Contents

1. [What an app can and cannot do](#what-an-app-can-and-cannot-do)
2. [Decisions](#decisions)
3. [Assessment of the Sequence plan](#assessment-of-the-sequence-plan)
4. [Authorization server](#authorization-server)
5. [Self-service registration](#self-service-registration)
6. [The public API](#the-public-api)
7. [Incremental sync](#incremental-sync)
8. [Data boundaries and LEGAL.md](#data-boundaries-and-legalmd)
9. [Operations](#operations)
10. [Running partner OAuth](#running-partner-oauth): the owner's runbook
11. [Webhooks (later)](#webhooks)
12. [Developer experience](#developer-experience)
13. [Roadmap](#roadmap)
14. [Acceptance test: an agent integrates alone](#acceptance-test-an-agent-integrates-alone)
15. [Open questions](#open-questions)

---

## What an app can and cannot do

An app acts for one climber at a time, with that climber's approval, inside
the scopes the climber saw on the consent screen.

| Scope | Grants | Milestone |
| --- | --- | --- |
| `logbook:read` | Every tick the climber has logged on any board: date, climb, board type and layout, angle, status, attempts, grades, stars, their comment. Includes ticks whose Boardsesh audience is "only me". Also an image of each tick's climb with the Boardsesh credit (`GET /v1/logbook/images`, behind the `partner-climb-images` flag and the image terms) | 1; images later |
| `sessions:read` | Together with `logbook:read`, completed non-permanent sessions, private recaps, recorded duration and the climber's full completed workouts, including workouts supplied by other partners | Session sync |
| `profile:read` | The climber's display name and avatar URL | 1 |
| `workouts:write` | Create and cancel planned workouts for the climber | 3 |
| `workouts:read` | Read a workout the app created, with its results | 3 |
| `offline_access` | Keep a refresh credential for the other granted scopes when the climber is away | 1 |

Not available, by design, at any milestone on this roadmap:

- Other climbers' data. Party sessions mix climbers; an app only ever sees
  ticks whose `user_id` is the connected climber.
- Board catalogs in bulk: hold positions, climb lists, setter lists,
  community stats. A tick carries a summary of the climb it is on (id, name,
  grade, board) and nothing else. Apps that want a catalog use the public
  nightly snapshots ([board-snapshots-dataset.md](../data/board-snapshots-dataset.md)).
- Board control, queues, live party-session control, Bluetooth. Those are what LEGAL.md
  means by using Boardsesh "as its service", and they stay first-party.
- Writing ticks. Possible later as `logbook:write`; nobody has asked yet.
- Acting without a climber (client-credentials tokens). Nothing in the first
  use cases needs it.

---

## Decisions

Each decision has the alternative it beat. "Kept" means the Sequence plan
(#5530) already decided it and this design keeps it.

### D1. Boardsesh is the OAuth authorization server (kept)

Apps get scoped, revocable tokens from us; nobody hands an app a Boardsesh
password, and Apple, Google and email/password accounts all work the same way
because the consent page only needs the climber to be signed in to
boardsesh.com. The rejected shape (Boardsesh as an OAuth *client* of each app,
like Strava) is in [partner-workouts-internal.md](partner-workouts-internal.md):
it asks every small app to run an identity provider.

### D2. Self-hosted Better Auth for identity and OAuth

Better Auth, with `@better-auth/oauth-provider`, is the selected direction.
It runs in the existing Node backend with Postgres through Drizzle. Next.js
renders the login and consent pages; it no longer owns identity decisions.
The first-party migration is specified separately in
[better-auth-migration.md](../auth/better-auth-migration.md) ([epic #6975](https://github.com/boardsesh/boardsesh/issues/6975)). It preserves ordinary
sessions and includes a maintained compatibility API for old native apps and
Garmin watches, all backed by the same identity authority. Security events may
require real reauthentication. The partner API does not ship merely because
the identity migration has shipped, or vice versa.

Partner OAuth ships first, on the fast path. Better Auth runs only as the OAuth
server: it reads `users` and never writes it, email and social sign-in are off,
and NextAuth keeps first-party sign-in. Consent reads the www NextAuth cookie on
every request, and a database trigger on `user_credentials` ends connections
when a password changes. The rest of this decision, moving first-party identity
to Better Auth, follows on its own schedule ([Roadmap](#roadmap)).

| Option | Assessment |
| --- | --- |
| **Better Auth + OAuth provider** | Chosen: one TypeScript identity authority and authorization server in our backend. Requires proving native login, session migration, database mapping and the OAuth configuration below |
| Existing auth + `oidc-provider` | Preserves today's login implementation but leaves identity/session ownership split between web and backend. Retained as a comparison, not an automatic fallback |
| Ory Kratos + Hydra | Self-hosted identity and OAuth services with a larger operational footprint; OSS release and commercial-feature differences need separate assessment |
| Keycloak | A standalone identity server; native sign-in and existing-session preservation would require a separate migration proof |
| Hand-written authorization server | Rejected: we would own protocol implementation and its security maintenance |

The initial compatibility investigation pins Better Auth and the provider to
**1.7.14**. Pin matching versions in implementation and re-run the gates on
upgrades. The [provider documentation](https://www.better-auth.com/docs/plugins/oauth-provider)
describes supported integration points; the pinned source and tests settle
version-specific behavior. No undocumented internal hook is assumed here.
If a gate fails, stop that rollout and revise the decision explicitly. Do not
quietly add a different provider, fork protocol code, or launch weaker behavior.

The milestone 0 proof must cover these independent gates:

1. **Identity compatibility.** Import existing IDs, bcrypt credentials,
   provider subjects and verified state; preserve browser/native sessions and
   old device contracts as the migration doc requires. Email identity is
   case-insensitive across every entry point. Audit and resolve collisions
   before enforcing database uniqueness; never merge accounts automatically
   just because normalizing an address makes them collide.
2. **Web and native auth boundary.** Mount the supported Node handler under
   `/api/auth`, with issuer `https://api.boardsesh.com/api/auth`. Prove SSR,
   cookie scope, CSRF, trusted origins, continuation parameters and a complete
   `www` login/consent round trip in Safari on iOS and Chrome on Android.
   Existing and newly issued first-party credentials resolve through one
   authority, including revocation and password recovery.
3. **OAuth configuration.** Enable only authorization-code and refresh grants,
   S256 PKCE for all clients, published application scopes and `offline_access`.
   Disable open dynamic registration and client-credentials grants. Configure
   opaque access tokens (`disableJwtPlugin: true`) for the exact resource
   `https://api.boardsesh.com/v1`, and validate client type independently from public/confidential
   authentication. Native clients get the allowed loopback/private-scheme
   behavior; browser clients keep web redirect validation. Prove token use
   after first-party session expiry/sign-out and rotation beyond day 90.
4. **Atomic protocol and connection lifecycle.** Race authorization-code and
   refresh redemption against two backend instances using real Postgres.
   Only one concurrent redemption may issue a usable successor; replay
   detection and connection disconnect must invalidate all intended artifacts
   even when issuance races revocation. Demonstrate supported transaction and
   extension points; a check followed by a write is not sufficient. Verify
   the token-vs-connection revocation rules below, secret rotation, suspension,
   password reset, account deletion and rollback.
5. **API integration.** Prove discovery at the issuer's metadata URL, accurate
   advertised auth methods, uncached opaque-token introspection and resource
   binding for public and confidential apps, per-app CORS including errors,
   distributed rate limits, and the complete adversarial suite below. Record
   p95 authentication cost and database load. No cached positive result may
   keep a disconnected connection usable.

App registration, consent presentation, connection lifecycle, abuse controls
and the resource API remain Boardsesh code. Better Auth owns credential and
protocol mechanics. OpenID Connect sign-in and MCP registration remain later
features, each with its own configuration and acceptance tests.

### D3. REST with an OpenAPI contract, not the internal GraphQL schema

The internal GraphQL schema is the mobile app's API. It changes every week,
its shapes follow the mobile SQLite tables (`syncTicks` returns snake_case
rows with internal columns), and its auth context is a full user session.
None of that can become a promise to outside developers.

| Option | Verdict |
| --- | --- |
| Versioned REST under `/v1`, described by a committed OpenAPI 3.1 document | **Chosen.** Small surface, explicit scopes per route, cursor pagination is natural, rate limits map to routes, and every coding agent and code generator already understands OpenAPI. The web `/docs` page already renders Swagger UI from zod with `@asteasolutions/zod-to-openapi` |
| A second, constrained public GraphQL schema | Unknown clients write unknown queries; cost limits help but a sync contract wants one access path we can index for. Deprecation-by-field is a weaker contract than a path version. It would also share Yoga and its plugins with the internal schema, which is the coupling D5 forbids |
| Expose `syncTicks` and friends with OAuth tokens | Turns the offline-sync wire format into a public contract |

The `/docs` page also publishes the internal GraphQL SDL today. Milestone 2
labels that tab "internal, unsupported, changes without notice" and points
integrators at the REST API.

### D4. Opaque tokens and explicit connection revocation

Access tokens live 1 hour, refresh tokens 90 days and rotate on every use,
authorization codes 60 seconds and work once. Access tokens are opaque and
looked up in storage on every API call, so revoking a connection takes
effect on the next request. These lifetimes are configured and tested, not
inferred from library defaults. Refresh requires explicit `offline_access`;
it remains usable after an ordinary first-party sign-out. The acceptance
tests cover rotating refresh tokens after 90 days of continuous use.

The separate [hosted gym MCP resource](hosted-gym-mcp.md) gives authorization
codes five minutes for remote assistant sign-in. Its PKCE, single-use and
connection-revocation checks use the same authority.

RFC 7009 token revocation and disconnect are different operations. Revoking
an opaque access token removes that token; its refresh credential may still
work. Revoking a refresh token removes it and its associated access tokens,
not every independently issued credential for that climber and app. Disconnect
invalidates the whole connection, all its token families and remembered
consent, and revokes unfinished workouts. Neither tokens nor client IDs carry
a promised prefix or length; the provider generates them and clients treat
them as opaque strings.

### D5. API tokens never pass `validateToken` (kept)

`packages/backend/src/middleware/auth.ts` `validateToken` is the first-party
identity for `/graphql`, sessions, everything, with a 60-second success
cache. An API token that satisfied it would be a full account session with a
different label. API tokens are checked by their own function on their own
router (`/v1/*`), with no cache. The migration's first-party compatibility API
is not an exception: an app's OAuth token cannot call native auth, Garmin,
GraphQL, the developer console or a first-party session endpoint.

### D6. A transactional change log first, webhooks later

Revised 2026-10-27 after review. The first draft reused the phone's sync
cursor: `(updated_at, id)` with a 30-second stability window. That cursor can
permanently miss a row whose transaction commits more than 30 seconds after it
started, and the draft papered over the gap with a monthly full resync. A
monthly resync is reconciliation, not a guarantee, and does nothing for an app
that stops syncing before it runs.

The public feed bootstraps from a complete, bounded snapshot of the climber's
authorized logbook and completed sessions, then reads change logs written by
triggers in the same transaction as every relevant write, and only serves entries below the Postgres
transaction horizon, the oldest transaction still in flight. Nothing below the
horizon can still commit, so the feed never moves past a change that could
later appear. The protocol, its guarantees and its proof are in
[Incremental sync](#incremental-sync). Webhooks arrive in milestone 4 as thin
"go sync" notifications, never as the only copy of data.

### D7. Self-service registration from milestone 1

The Sequence plan had "no self-serve portal in v1: send us your redirect
URIs". That is the one decision this design reverses outright: a hand-seeded
client row is a private channel, and the first consumers would be built on
it. A signed-in climber with a verified email registers an app on a web page,
gets a `client_id` (and a secret if confidential) on the spot, and can use it
immediately. Early access is the same page behind a flag, not a different
path.

### D8. Each app sees its own id for a climber

`GET /v1/me` returns `usr_` plus a random id minted the first time a climber
connects that app (`oauth_subjects`), stable across reconnects. It is not
`users.id`. Two apps cannot join their data on it, and the public contract
does not leak an internal key. Today the row is minted on the app's first
`GET /v1/me` (22 base-62 characters, 130 random bits); Disconnect never
deletes it, so a reconnect reads the same id.

### D9. A stable public hostname: `api.boardsesh.com`

The Sequence plan used `ws.boardsesh.com`. The backend host has moved once
and may move again (#6632, #5700). `api.boardsesh.com` is a proxied CNAME to
the same backend service, managed in `infra/cloudflare` like `ws`, so a
backend move never changes a URL a developer stored. The OAuth issuer and
every OAuth endpoint (`/api/auth/oauth2/authorize`, `/api/auth/oauth2/token`,
`/api/auth/oauth2/revoke`, and metadata under the `/api/auth` issuer) live on
`api.boardsesh.com`, where Better Auth runs. Only
the screens a climber looks at (sign-in, consent) live on `www`.

### D10. Consent runs on `www`, the decision is recorded on the backend

The consent screen is a Next page under `/oauth/consent` on `www`. It presents
the backend-validated client, redirect host and requested scopes, then submits
through Better Auth's supported consent/continuation flow. The backend owns
session validation, continuation integrity, CSRF and account-security checks.
The milestone 0 proof determines the exact supported UI integration; no
`oidc-provider` interaction cookie or handler survives this design. Credentialed
requests from `www` use an exact trusted-origin allowlist, independently from
the credential-free third-party API CORS policy below.

App registration and Connected apps use first-party backend operations. They
wrap the provider's supported APIs and our application policy. A third-party
OAuth token cannot call them; `DELETE /v1/connection` is the intentionally
narrow exception for an app to disconnect its own current connection.

---

## Assessment of the Sequence plan

The plan in `partner-api.md` / `partner-workouts-internal.md` (#5530, September
2026) was already written as "a general partner API" and most of its security
model holds. Measured against the platform goals:

### Already aligned

- Boardsesh as authorization server; PKCE S256 for every client, confidential
  ones included; exact redirect URI match; system browser only, no WebView.
- Opaque tokens checked against current authority state on every call;
  single-use codes, refresh rotation and replay protection tested under
  concurrent requests. Token revocation is distinguished from Disconnect (D4).
- A connection as the unit the climber sees and revokes; no cache on
  partner auth; the hard separation from `validateToken`.
- Consent-page hardening: validate everything before redirecting anywhere,
  CSRF bound to the session, parameters re-validated on POST,
  `frame-ancestors 'none'`.
- Prerequisites it found: AASA must exclude `/oauth`, and `/auth/login`'s
  `callbackUrl` must be constrained first. AASA now excludes it
  (`WEB_ONLY_PATH_PREFIXES`); the `callbackUrl` work is tracked in milestone 0
  below.
- Postgres, not Redis, for single-use codes, because Redis fails open when
  unconfigured.
- Per-client Redis rate limits instead of the per-IP limiter, which behind
  the proxy is one shared bucket.
- Path versioning with additive changes on `v1` and six months of overlap.
- `Idempotency-Key` plus a unique `externalRef` for writes.
- pg-boss with the job enqueued in the same transaction as the state change.
  That queue now exists (`packages/backend/src/services/job-queue.ts`), which
  removes the plan's biggest dependency.
- Ticks in results filtered to the connected climber, never the whole party.

### Generalize

- Registration by email → self-service web page (D7).
- "Partner" → "app" everywhere, `/v1/partner/*` → `/v1/*`, `ws` →
  `api.boardsesh.com` (D9). The edge's default-deny exemption has followed the
  path to `/v1/` (`AUTOMATION_DEFAULT_DENY_EXEMPT_PATH_PREFIXES` in
  `packages/web/app/lib/crawler-policy.ts`).
- Webhook URL, secret and event list move off the client row onto per-app
  webhook settings the developer edits in the console (milestone 4).
- Client ids are provider-generated opaque strings. Examples do not reserve
  a prefix or length and no client gets a hand-assigned brand-specific id.
- Text addressed to Sequence inside the public contract (the Strava opt-out
  paragraph, "the same way Sequence's own tokens behave", the logbook mapping
  table) moves to [integration-consumers.md](integration-consumers.md).
- Connected apps only on mobile → also on the web account settings, so a
  climber can disconnect from any browser.

### Missing

- A read path for the logbook. The plan only returned ticks as workout
  results, so an app could see climbs done inside its own workouts and
  nothing else. DivePeaks needs the whole logbook; Sequence's logbook does too.
- Incremental sync, tombstones and cursor expiry.
- Abuse controls that work without a human: per-developer app caps, a daily
  cap on new connections per app, reserved names, an "unreviewed app" label
  on consent, a suspend switch.
- Rules for public clients: which redirect URIs a self-registered app may
  use (RFC 8252 loopback and private-use schemes).
- A per-app ceiling across all climbers; the plan only limited per climber.
- RFC 8414 metadata, a machine-readable contract, a quickstart, llms.txt.
- Developer terms and the privacy-policy line saying data a climber sends to
  an app is then governed by that app.
- Things the plan assumed exist and do not: refresh-token reuse detection
  (`native-auth.ts` has neither a `replaced_by` column nor reuse handling, so
  it was never a copy; Better Auth integration must prove it, see D2), and
  revocation on password reset (the reset route revokes nothing today, not
  even mobile refresh tokens).
- A feed that cannot miss rows. Reusing the phone's 30-second window would
  have inherited its long-transaction hole (D6).

### Overengineered for a first release

- Webhooks before any read path: four events with the full results in the
  body, built before a single app has read anything. The delivery mechanics
  (ledger, retry table, 410 handling, two secrets during rotation) are sound
  and carry into milestone 4 unchanged; what changes is the timing, the event
  count and the fat bodies.
- Derived and guessed fields in the results contract: `restBeforeSeconds`
  (arithmetic on `climbedAt`), `blocks[].done` ("a best guess" for freeform
  blocks), `totals` (a sum the app can do), `round` ("always `null`"). Each is
  a field we would have to keep forever. Results now carry ticks in the same
  shape as the logbook, plus `blockIndex`; apps derive the rest.
- `workout.opened`, `workout.cancelled`, `workout.expired` events. Status is
  readable with `GET`.

### Defer

- Workouts (`workouts:*`, the `/w/` launch, the mobile card) to milestone 3,
  after the logbook proves the OAuth core. Sequence gets value in milestone 1:
  board ticks flowing into its logbook.
- Webhooks to milestone 4.
- App-to-app consent, verified-domain badges, dynamic client registration,
  an MCP server, SDKs.

### Risks the plan did not cover

- **The results payload leaked session invite links.** It carried
  `session.id` and `session.url`. A session id is its invite link (see the
  comment on `userTicks` in `packages/backend/src/graphql/resolvers/ticks/queries.ts`,
  and `docs/backend/websocket-implementation.md`: an Unlisted link joins). Handing it to
  a third party hands them a way into the climber's session. Removed; no public
  type carries a session id.
- **Consent from a stale session.** The migration must validate legacy
  cookies and current sessions against the same account security state.
  A rolling JWT `iat` is not proof of a recent login. A reset or security
  revocation must prevent an old web, native or watch credential from
  authorizing a new app. If a legacy session cannot establish the required
  assurance, ask for real reauthentication; ordinary migration is not a
  reason to sign everyone out. The migration doc owns this shared policy.
- **Self-registered webhook URLs are an SSRF vector** (milestone 4): see
  [Webhooks](#webhooks).
- **A library at the centre of auth.** Pin Better Auth and its provider,
  gate upgrades on migration and protocol suites, and keep UI/application
  policy separate from library integration. A provider upgrade must not
  silently weaken revocation or change the old native/watch contract.
- **Secret encryption has no key versioning.** `@boardsesh/crypto` derives
  one AES key from `AURORA_CREDENTIALS_SECRET` with a fixed salt. Better Auth
  secret storage must follow the pinned provider's requirements for opaque
  tokens, and any application-encrypted material needs versioned keys.
  Webhook signing-secret rotation is a separate milestone 4 concern. OAuth
  client-secret rotation is immediate; no previous-secret overlap is promised.

---

## Authorization server

### Endpoints

The issuer is `https://api.boardsesh.com/api/auth`. Use the provider's native
paths; there are no `/oauth/token` aliases. Discovery is authoritative and is
validated against the configured handler before publication. For this pathful
issuer, RFC 8414 derives the canonical metadata URL by inserting the well-known
path before `/api/auth`: route `/.well-known/oauth-authorization-server/api/auth`
to Better Auth's handler as well as mounting `/api/auth/*`. A mount limited to
`/api/auth/*` is insufficient. Test discovery using an unmodified OAuth client.

| Endpoint | Served by | Notes |
| --- | --- | --- |
| `GET /api/auth/oauth2/authorize` on `api` | Better Auth OAuth provider | Validates client, redirect and PKCE before continuing to login/consent; untrusted redirects are never followed |
| `/oauth/consent` on `www` | Next page | Renders the supported provider consent flow, requiring a current first-party session |
| `POST /api/auth/oauth2/consent` on `api` | Better Auth OAuth provider | Supported session-bound consent API, with the provider's continuation and CSRF checks |
| `POST /api/auth/oauth2/consent-details` on `api` | Boardsesh, inside the authority | What the consent screen shows for an open consent link. See [Consent and the www session](#consent-and-the-www-session) |
| `POST /api/auth/oauth2/token` on `api` | Better Auth OAuth provider | Authorization-code and refresh grants only; each client uses its registered authentication method |
| `POST /api/auth/oauth2/revoke` on `api` | Better Auth OAuth provider | RFC 7009 token revocation, distinct from disconnect |
| `GET /.well-known/oauth-authorization-server/api/auth` on `api` | Better Auth handler, explicitly forwarded outside its base mount | Canonical RFC 8414 metadata for the pathful issuer; the provider's `/api/auth/.well-known/oauth-authorization-server` alias may also be served, with identical metadata |
| `DELETE /v1/connection` on `api` | Boardsesh public API | Any valid user-delegated API access token can disconnect only its own app/climber connection; no extra scope |

The authorization response carries the issuer in `iss` (RFC 9207). The app
does not claim `api.boardsesh.com`; `/oauth` on `www` is excluded from iOS
association before consent launches. First-party auth paths and their old
native/watch aliases are owned by the migration doc, not this API contract.

### Routes and the mode switch

`PARTNER_OAUTH_MODE` is read once, from the environment. No request can
choose it. `scripts/__tests__/better-auth-boundary.test.ts` maintains the
approved production entry points outside `auth/partner/`, their exact imports
and the allowed transitive dependencies. This includes OAuth and public API
handlers, developer and connected-app resolvers, workout services, webhooks and
maintenance. The loader is the only entry into the partner authority. With mode
`off`, gated routes answer nothing new and do not load Better Auth. Connected
apps, account deletion and retention remain available through their approved
plain-SQL dependencies. Type-only dependencies cannot silently become runtime
imports. The guard, rather than a fixed importer count in this document, owns
that boundary. Backend and web parse it with the same function
(`@boardsesh/auth-protocol/partner-oauth-mode`): an absent, empty or misspelled
value is `off`.

**Set it on the web service too, every time it changes.** The web reads its own
environment to decide whether to guard OAuth account links and to mark new
sign-ins `link_guarded` (see [Consent and the www session](#consent-and-the-www-session)).
Turn the web on first, then the backend; turn the backend off first. A mismatch
fails closed rather than open: while the web reads `off`, its sign-in and consent
pages show "isn't available" whatever the backend serves, and a sign-in made
meanwhile carries no `link_guarded`, so it cannot approve an app after the web is
switched on either. `infra/railway/config.ts` refuses any web value but
`off`, `hold`, `allowlist` or `open`, since the web would read a typo as `off`. It
cannot compare the web's value with the backend's: the plan reads one service at
a time, and the backend is inventory-only there.

| Mode | What the backend does |
| --- | --- |
| `off` (default, and any unrecognised value) | Every partner route is `404`, every developer console operation answers `NOT_FOUND`, and Better Auth is never loaded |
| `hold` | Every partner route answers `503` with `Retry-After: 60`, and every console operation `SERVICE_UNAVAILABLE`, without loading Better Auth |
| `allowlist` | The routes below are served. Developer console operations require the PostHog `developer-console` invitation; creating an app also requires the account email verification check |
| `open` | The routes below are served. Any signed-in account can open the console and complete independent proof of its exact current email. That proof admits console operations without consulting `developer-console`, including its overrides |

Only these exact method and path pairs are served, and only on `api.boardsesh.com`:
`GET /api/auth/oauth2/authorize`, `POST /api/auth/oauth2/consent`,
`POST /api/auth/oauth2/consent-details`, `POST /api/auth/oauth2/token`,
`POST /api/auth/oauth2/revoke`, RFC 8414 metadata at both paths above, and
`GET /api/auth/error`, the page the provider sends a browser to when it must not
send it to the app. Token, revoke and both consent routes also answer a CORS
preflight, which never reaches Better Auth. The path is matched byte for byte
against what the client sent, so a trailing slash, a doubled slash, different case,
a percent-encoded byte or `HEAD` is a `404`. `disabledPaths` also refuses the other
stock routes inside Better Auth, except the two with path parameters.

The `/v1` API adds `GET /v1/me`, `DELETE /v1/connection`, `GET /v1/logbook/changes`
and `GET /v1/logbook/ticks/{id}`, matched the same way (the tick id is one path
segment), plus their CORS preflights, and `GET /v1/openapi.json`. Under `hold`
every one of them answers `503` with `Retry-After: 60` in the API error shape.

`GET /v1/openapi.json` is the committed `generated/openapi.json` byte for byte. It
needs no token, reads no database and answers any origin
(`Access-Control-Allow-Origin: *`, nothing credentialed), cached for 5 minutes.

Availability is protected before any transaction opens:

- A body is buffered first, up to 64 KB and for at most 5 seconds. Over the size
  is `413`, over the time is `408`, with the connection closed either way.
- At most 3 requests run at once, one for an authorize and two for `/v1`, with token
  work first, then `/v1`, then authorize. 16 more wait per kind, for at most 1
  second. Anything else gets `503` and `Retry-After` at once. `/v1` never holds the
  third permit, so an app's polling always leaves one for its refreshes. One address
  may hold at most 8 of the shared `/v1` lane's 18 places (2 running, 16 waiting);
  past that its requests wait in an overflow lane with one of the two permits and 13
  places, at most 8 of them its own (below).
- Once a bearer names its app, that app's heavy `/v1` reads (workout list and
  read, session read, logbook page) run one at a time per instance, so an app
  calling from many addresses never holds both `/v1` permits. Waiting turns
  rotate across the app's connections (3 in flight per connection, 64 waiting
  per app, 5 seconds each, then `503`), and a read waiting for its turn holds
  no permit. Applied as `PARTNER_API_LIMITS_MODE` says: `observe` (the default)
  only logs (`docs/integrations/partner-workouts-internal.md`).
- Discovery and a signed-out authorize take no transaction.
- Rate limits use the table under Operations and run first. Per-connection refresh
  and the app limits never reach a lock. The first replay of a spent code closes
  that code's tokens under the lock. Every later replay answers `invalid_grant`
  without taking the climber's row lock.
- The whole-app count is checked before serving and charged only after a token
  response succeeds, because a public `client_id` is no secret: charging it by name
  would let anyone spend an app's budget. Revoke is not charged at all, since it
  answers `200` for any token. A burst can pass the check together, so one instance
  can overshoot by up to 19 requests (3 running, 16 queued).
- The per-connection refresh count applies only to a current, unexpired refresh
  token. It is checked before the transaction and charged after the response only
  when the token's own app authenticated and the provider got past that: a success,
  `invalid_grant`, `invalid_scope` or `invalid_target`. Anything refused earlier,
  including the token sent under another app's `client_id`, never takes a lock, and
  the per-address limit covers it, so a confidential app's token without its secret
  cannot spend the count. A public app authenticates by `client_id` alone, so every
  authenticated attempt it makes is charged. An expired token that was never used is
  refused before the lock; an expired used one still trips reuse, once. The charge
  lands before the request's admission permit is released, so one instance can
  overshoot by at most 2 (3 permits).
- A `client_id` outside `[A-Za-z0-9_-]`, at most 128 characters, cannot name a real
  app and bills a shared invalid bucket.
- The client address for a limit is `CF-Connecting-IP` only from a verified
  Cloudflare edge, otherwise the last `X-Forwarded-For` hop. An IPv6 client counts
  as its /64, and an IPv4-mapped address as that IPv4 address. The `/v1` lane
  decision alone groups IPv6 wider, at /48 (below).
- Cloudflare Workers on other zones all reach us from one address,
  `2a06:98c0:3600::103`, so keyed by address every Worker-hosted app would share
  one bucket worldwide. For that exact address, reported by a verified Cloudflare
  edge, the OAuth routes key every per-address limit (60 authorizes, 60 consents,
  1,200 body reads, 60 token and 600 refresh requests per app, and 8 bodies in
  flight) by the `CF-Worker` zone instead (`cf-worker:<zone>`), one hostname of two or more
  labels, lower-cased. The Worker writes that header, so all zones together also
  count against a ceiling of 10 times each limit on the Worker address (operation
  names ending `-worker-egress`; 600 authorizes, 12,000 body reads, 32 bodies in
  flight). A zone is charged before the ceiling, so a zone over its own limit
  spends none of it. A missing or malformed `CF-Worker` leaves the request on the
  Worker address's own bucket at the normal limit, and the header means nothing
  from any other address or from a request that did not come through Cloudflare
  (`getPartnerLimitIdentity` in `utils/client-ip.ts`). Someone who can make
  Cloudflare report many zones can still fill the ceiling: that takes 12,000 body
  reads a minute, where one address took 1,200 before. `/v1` uses the same
  identity for its lanes and its failed-lookup count (below).
- A Redis command that takes over 100 ms falls back to the per-instance memory limit.

For `/v1`, in this order:

1. No `Authorization: Bearer` header is a `401` at once, with no lookup.
2. A `/v1` admission permit, then the token lookup on the primary. The two `/v1`
   permits, 16 waiting and the 1 s deadline are what bound the database work junk
   tokens can cause. The lane is chosen by how many requests an address has in
   flight, never by how many of them failed. An address may hold 8 places in the
   shared lane, running and waiting together. Its 9th and later requests wait in
   the overflow lane instead: at most one of the two permits, 13 places (1
   running, 12 waiting), at most 8 per address, and served only when the shared
   lane has nobody waiting. That is routing, not refusal. A burst of 16 from one
   address fits (8 shared, then 8 in overflow), so a partner polling many
   climbers at once is served, only slower. One junk sender holds at most 8 of
   the shared lane's 18 places and 8 of overflow's 13, so it can never fill either
   lane. The counts are per instance and live in the gate
   (`auth/partner/admission.ts`), so they cost no Redis call.

   A few senders at their share can still fill a lane between them: three at 8
   are 24 for the shared lane's 18. So when a lane's queue is full, the newest
   waiter of the address holding the most places gives its place up to the new
   request, but only if that address holds more places than the newcomer would
   after taking one, so after the swap it still holds at least as many and equals
   never trade places back and forth. A shared waiter that
   gives its place up moves to overflow if its address has room there, and is
   refused (`503`) otherwise; an overflow waiter that gives its place up is
   refused. Three flooding addresses therefore settle at 6 shared places each, and
   an address with nothing in flight is always queued while any address holds 2
   or more places with one of them waiting. Before this rule, three addresses each
   holding 8 junk lookups made a fourth address's valid token answer `503`.

   This replaced routing on failures (30 failed lookups a minute sent an address
   to a one-permit lane with 4 places), which sidelined honest partners. One with
   about 2,000 climbers produces about 33 expired-token `401`s a minute, and behind
   shared egress everyone's `401`s count together. Measured: after 31 legitimate
   `401`s, 11 of a 16-request burst answered `503` (69%).

   For the lane alone, an IPv6 address counts as its /48, not its /64. One site is
   routinely given a /48, so a sender rotating through fresh /64s inside it (one per
   30 junk lookups was enough under the old rule to refuse 78% of valid tokens)
   still holds only 8 shared places. The cost falls on people behind carrier NAT:
   public clients call `/v1` from climbers' phones, and every phone behind one
   carrier-NAT IPv4 address, or one mobile carrier /48, shares one address's 8
   places. Their 9th concurrent request and later ones wait in the overflow lane,
   one at a time, and answer `503` with `Retry-After: 2` only when that lane's 8
   places are also full. Partner mode is off, so there is no `/v1` traffic to size
   this against yet; if carrier groups overflow in practice, raise the share, not
   the grouping. What this
   does not stop is a sender holding many /48s (one /32 is 65,536 of them), each
   keeping one request waiting: 18 such addresses fill the shared lane with no
   address larger than a newcomer. That is the same "many addresses" class as
   the token endpoint's per-address limits. The Cloudflare flood rule
   ([cloudflare.md](../operations/cloudflare.md#partner-api-flood-rule)), held
   back until the zone is on Pro, caps each address at 15,000 requests a minute
   on `api.boardsesh.com` once live, which stops a few machines flooding the
   host before it reaches Railway. It cannot stop
   this case either: each /48 sends only a few requests a second. Counting by
   network needs Cloudflare Enterprise.

   Cloudflare Workers count by zone, the same `getPartnerLimitIdentity` key as
   the OAuth routes: each zone is its own address here, with its own 8 shared and
   8 overflow places. The Worker writes the zone header, so every zone behind the
   Worker address together also holds at most 12 of the shared lane's places and
   8 of overflow's, and the give-up rule weighs a Worker request by that shared
   count. Forged zones can fill the Worker share, but never take the 6 shared and
   5 overflow places left for everyone else, and they are the first to give a
   place up to anyone else. Inside a full Worker share the same give-up rule runs
   among the zones: the zone holding the most places gives its newest waiting
   place to a zone that would hold fewer. So two junk zones holding all 12 shared
   and 8 overflow Worker places cannot shut out a third zone with nothing in
   flight; before this, its valid token answered `503` at once.
3. A lookup that finds no usable token is charged to the address: 600 a minute, the
   sizing of the token endpoint's per-address refresh bound. Past that the address
   gets `429` instead of `401`. Only a failed lookup is ever refused for this count;
   a valid token never sees it, in a status or a `RateLimit-*` header, and it no
   longer changes which lane a request waits in. Many partners share one address
   (carrier NAT, cloud NAT gateways and shared hosting), so refusing on the count
   before a lookup would let one sender of junk lock all of them out. A Worker is
   counted by zone, so one zone's junk never turns another zone's expired-token
   `401`s into `429`s. Unlike the OAuth routes, nothing counts every zone
   together: this count is charged after the lookup, so a ceiling on it would
   save no database work, and its only effect would be to let one junk Worker
   turn every Worker partner's `401`s into `429`s. A Worker that forges new zone
   names dodges its own 600; the lanes above still hold every Worker zone
   together to its share of the database.

Measured on a laptop, two runs, with 48 concurrent junk loops from one address for
2 s and a valid token sent every 20 ms from another address and from the flooding
address itself:

| Valid token from | Failure-count routing (before) | Concurrency routing |
| --- | --- | --- |
| Another address | `503` on 2 of 57 (19 of 27 with no separate lane) | `503` on 0 of 93 and 0 of 65 |
| The flooding address | 14 of 61 served | 22 of 93 and 12 of 65 served |
| A 16-request burst after 31 `401`s | 5 of 16 served | 16 of 16, in 10 of 10 bursts |

The flooding address's own valid token waits in the overflow lane behind its own
junk, as before. It is never refused with `429`.
4. Only once a token has passed are the connection (120 a minute,
   `api-connection`) and the app (6,000 a minute, `api-app`) charged. A caller
   without a valid token for them cannot spend either.

### Consent and the www session

Code: `auth/partner/consent.ts`, `first-party-session.ts`, `connection-caps.ts`.
The consent pages on `www` call the two consent routes with the climber's cookie;
everything that decides lives here.

**Who is signed in.** Only the www NextAuth session cookie says. The session
bridge decrypts it with the strict legacy verifier (`auth/legacy-web-credentials.ts`:
pinned algorithms, required claims, chunked and duplicate cookies fail closed) on
every authorize and consent request. No Better Auth cookie is ever set, and the
adapter never finds a session by token, so a correctly signed Better Auth cookie
still signs no one in. A signed-out authorize is one with no NextAuth cookie,
which is why it can run outside a transaction.

With `CURRENT_STORE_WEB_SESSION_MODE=backend-staging` (#7596, B6) the first-party
session cookies come first: a verified `__Secure-boardsesh.session_token`
(login), else a verified `__Secure-boardsesh.bridged_session_token`, checked
with `AUTH_BROWSER_SESSION_COOKIE_SECRET` (signature bound to the cookie kind)
and admitted by the same live-session read every request uses
(`readFirstPartySession`). A login cookie sent twice with different values, or
a bridged one with no login cookie, is signed out, never a fallback; so is a
verified cookie whose session has ended, even beside a legacy cookie. The one
exception is www's stale-cookie rule, shared as `isNewerLegacyLogin`
(`@boardsesh/auth-protocol/legacy-login-precedence`, vectors in
`legacy-login-precedence-vectors`), decided by the first-party cookie's kind
(its name, never the session's `source`): beside a login cookie, a legacy
cookie with another session id and a later sign-in time wins; beside a bridged
cookie, a legacy cookie with another string session id wins with no time test.
Only the deployed `__Secure-next-auth.session-token` name counts; a plain-named
legacy cookie never outranks a first-party one. www may answer the older
session for a moment where api picks the newer login: when its bridge of the
newer cookie fails or is rate limited, and on a POST session read, which does
not apply the rule. That is transient, and api's answer is the newer login.
`B6_PARTNER_CONSENT` left the cutover lists with #7880: www calls the shared
function and runs the shared vectors (`legacy-login-precedence.server.test.ts`). Without a first-party cookie the
deployed secure NextAuth cookie can supply the login. A bridged session keeps the legacy cookie's
session id and guarded sign-in time, so it names the same partner session as
that cookie did and nobody consents again at cutover; a login session uses its
own id and time; a carried one keeps its time. With the mode on and the cookie
secret missing, short or reused, every consent request answers 503 (logged once
per process), because reading as if the cookies were absent could fall back to
an older legacy login, even another account's. The consent writes no cookie and
never bridges. With the mode off the legacy cookie supplies the login. In
both modes, consent checks the selected login’s session denial and account
generation after locking the user. A revoked login stays signed out across rollback.

**When a sign-in counts** (decision 19). The cookie must carry an `auth_time`
the web wrote at sign-in (#6981 F5), under 30 days old, written beside
`link_guarded: true` (so the web was guarding links when it was minted), and more
than 60 seconds after the climber's last password write
(`user_credentials.updated_at`, from the database clock). The 60 seconds cover a
web clock running ahead of the database. Web and backend apply this as one
function, `isSignInGoodForPartnerConsent` in `@boardsesh/auth-protocol/auth-time`.
A missing, fractional, non-positive or future (beyond 60 s of skew) `auth_time`
is unknown, and unknown is too old. A cookie that fails any of this sends authorize
to `/oauth/sign-in`, and consent answers `401 login_required`. A deleted account's
cookie, which stays decryptable for 30 days, reads as signed out. The sign-in
check runs after the request takes `users` FOR SHARE, so a consent queued behind
a password reset sees the reset. `user_credentials` is read, never locked: the
legacy reset locks that row before `users`.

The bridge keeps one `oauth_session` row per NextAuth login (user, `authSessionId`,
`auth_time`), created under `users` FOR SHARE, with `created_at` set to the sign-in
time. The provider takes a code's auth time and `max_age` from that column.

The web side closes the one way an old cookie could get a new `auth_time`: an
OAuth callback that links an unlinked provider account into a live session, after
which NextAuth's jwt callback writes `auth_time` as if the climber had just signed
in. `oauth-link-guard.server.ts` gives legacy-mode callbacks a request-local
adapter whose `linkAccount` refuses that link (NextAuth's `error=Callback`) unless
the session's own sign-in passes the same rule consent applies, password write
included, so a cookie from before a reset cannot buy a new sign-in time either.
Requiring `link_guarded` there too means a sign-in bought while the guard was off
cannot be laundered through a second link once it is on. Signing in with a
provider account already linked to the climber, creating an account, and linking
by verified provider email with no session all work as before.

The guard, and the `link_guarded` mark, are on only while the web's
`PARTNER_OAUTH_MODE` is not `off`. This defers the cost; it does not avoid it.
NextAuth re-issues the session cookie on every use, but writes `auth_time` and
`link_guarded` only on a sign-in, so a climber who stays active and never signs
out keeps a cookie without them indefinitely. On the day the mode leaves `off`,
every climber is in that position: they are asked to sign in again before they
can approve an app, and before they can link a Google, Apple or Facebook account
into their session. Signing in once clears both.

**`prompt=login`** is dropped. Stock Better Auth answers it by asking for a
Better Auth sign-in, which never happens here, so it would loop; the 30-day rule
already asks for a real sign-in when one is due.

**Consent links.** Every time the provider sends a signed-in climber to the
consent screen, the link's signature is stored as an `oauth_consent_interactions`
row: climber, bridged login, app, connection generation (0 when there is no
connection yet) and the link's 600-second expiry. The consent post must present a
row that is open, unexpired, for this climber, this login and this app, at the
generation the connection has now; it is locked and spent in the same
transaction, whether the climber allows or declines. So a link answers once,
cannot be answered by someone else or after an account switch, and cannot
reconnect an app the climber disconnected meanwhile. A first-time consent has no
connection row to lock, so the fence checks the generation again when it binds
the code, and rolls the whole request back if a Disconnect moved it.

**Cross-site requests.** Both consent routes take only `Origin:
https://www.boardsesh.com`, exactly, whatever the cookies say. SameSite=Lax lets
every `*.boardsesh.com` subdomain send the session cookie, so a cookie is no proof
of where a request came from.

**Only a confidential web app is remembered.** A remembered consent answers an
authorization only from a web app (`application_type` `web`) that authenticates
with a secret (`client_secret_basic` or `client_secret_post`) and redirects to
`https://`. Every other app sees the consent screen on every authorization:

- An app without a secret (`none`). Its `client_id` is public, and a browser app
  cannot keep a secret (RFC 6749 section 10.2), so nothing shows who sent the
  request.
- Every native app, whatever its method or redirect (RFC 8252 section 8.6).
  Registration lets a native app register a secret and an `https://` redirect,
  but the secret ships in the binary, and another app on the device can claim
  its private-use scheme, listen on its loopback port, or catch an https link the
  system does not verify (Android 11 and older offer a chooser). An https page
  that bounces to a custom scheme is common too. `application_type` is set at
  registration and never changes.
- Any redirect that is not `https://`, should one ever reach a web app.

In each case another app can start authorize with the real `client_id` and its
own PKCE verifier, and the browser (an `ASWebAuthenticationSession` shares
Safari's cookies) carries the climber's Boardsesh sign-in.

The fence (`auth/partner/fence.ts`, `requiresConsentEveryTime`) decides this from
the stored app and the requested redirect URI, never from the request's own
`prompt`. Before authorize it adds `prompt=consent`, so the provider shows the
screen. After authorize, a code guard refuses any code for such a request that
the climber did not approve in that same request: the code rolls back, its
verification row with it, and the browser goes to the redirect URI with
`error=consent_required`, the `state` and `iss`. Every redeemable code passes that
guard, because the token endpoint only redeems a code the fence has bound to a
connection, and the binding happens there. So `prompt=none` from such an app gets
`consent_required`, never a code. An unknown app, type or auth method fails
closed and is asked. `skip_consent` changes none of this: it can only spare a
confidential web app on `https://` the screen, and registration never sets it.

**Caps** (decision 22). An app holds at most `max_active_connections` (25)
live, unrevoked connections and gains at most `max_new_connections_per_day` (20)
in any 24 hours; a reconnect counts as new. A connection goes live, and
`connected_at` is set, when the app first redeems a code for it, not when the
climber approves. An approval nobody redeems counts for nothing: its code dies in
60 seconds, a first-time connection stays a row with no `connected_at`, and an
approved reconnect stays not revoked but not live. So throwaway accounts that
approve and walk away fill no place.

The caps are enforced at the exchange, under the connection lock the redemption
already holds and then the app's `oauth_app_policy` row FOR NO KEY UPDATE, so two
codes redeemed at once cannot both take the last place. A refusal there rolls the
token request back and answers `400 invalid_grant` with the reason; the code is
not spent. The same check also runs when the climber approves, only so a full app
turns them away at once: that refusal rolls the request back (consent, code and
the spent link alike) and sends the browser to the app with
`error=temporarily_unavailable` (`access_denied` for an app with no policy row,
which can never gain connections).

Public clients are the limit of this. A confidential app's code can only be
redeemed with its secret, so only the app itself can make a connection live. A
public app authenticates by `client_id` and PKCE, and anyone can run its flow end
to end, for example to their own loopback redirect, so someone with N accounts
can take N of its places and up to 20 a day. The caps bound the blast radius
during allowlisted stages; they are not abuse-proof for public apps. The owner
raises the app's caps in its policy row, and `revoke-user` (F12) ends the
offending accounts' connections.

**What the screen shows.** `POST /api/auth/oauth2/consent-details` with
`{ "oauth_query": "<the page's query>" }` answers, for an open link and the same
checks as the post, without spending it:

```json
{
  "client": {
    "clientId": "bsk_…",
    "name": "Sequence",
    "homepageUrl": "https://…",
    "privacyPolicyUrl": "https://…",
    "termsUrl": null,
    "publisherName": "Sequence Climbing Ltd",
    "redirectHost": null,
    "redirectScheme": "com.example.app"
  },
  "scopes": [{ "scope": "profile:read", "includesOnlyMeTicks": false }],
  "reconnect": false,
  "reviewed": false,
  "expiresAt": "2026-11-10T12:10:00.000Z"
}
```

Facts only; the page words them in the climber's language. `includesOnlyMeTicks`
is true for `logbook:read` (decision 21), so the screen can say that approving
shares ticks the climber keeps to "only me". `logbook:read` is in the scope list
(`PARTNER_SCOPES`) and in discovery since its routes shipped (L4). Nothing about the
account that registered the app is sent: its display or account name is the
developer's own, not something a climber should see. `publisherName` is the
publisher the developer typed at registration (`oauth_app_policy.publisher_name`),
and `null` for an app registered before that column existed; the screen then shows
no "Made by" line, with nothing in its place.

`redirectHost` and `redirectScheme` say where the browser goes after the answer,
and at most one is set (`redirectTarget` in `auth/partner/consent.ts`). An
`https:` or loopback `http:` redirect gives its host ("you go back to
app.example.com"). Any other redirect gives only the native app's scheme ("you go
back to the app (com.example.app)"), never a host: a private-use scheme can carry
any host at all, so `com.example.app://www.boardsesh.com/cb` would otherwise read as
going back to Boardsesh. Registration refuses a host on a private-use scheme now
(below), but an app registered earlier keeps the URI it has.

Consent refuses an app as suspended (`app_suspended`) when `oauth_client.disabled`
is set or its policy row says suspended (`oauth_app_policy.suspended_at`, or
`oauth_mcp_client_policy.suspended_at` for an assistant). A suspension writes both;
either alone is enough.

**Refusals on both consent routes.** Each is `{ "error": "<code>",
"error_description": "<English text>" }` with `cache-control: no-store`. Switch on
`error` and the status, never on the text. The codes are `PARTNER_CONSENT_ERRORS`
in `@boardsesh/auth-protocol/partner-oauth`, beside `PARTNER_OAUTH_ISSUER`.

| Status | `error` | Means | Page does |
| --- | --- | --- | --- |
| `401` | `login_required` | No www session, or one whose sign-in cannot approve an app | Send the climber to sign in, then back |
| `403` | `invalid_request` | Origin is not exactly `https://www.boardsesh.com` | Nothing a climber can fix |
| `403` | `app_suspended` | The app is suspended or deleted. Checked first; the link is not spent | Say the app cannot be connected now |
| `400` | `link_spent` | The link was already answered, expired, belongs to another climber or sign-in, or the climber disconnected the app since | Ask the climber to start again from the app |

An approval the caps refuse is not an error response: it answers `200` with
`{ "redirect": true, "url": "<app redirect with error=temporarily_unavailable>" }`,
like a denial.

**The www pages** (`packages/web/app/oauth/`, logic in
`packages/web/app/lib/partner-oauth/`). Both show an "isn't available" card while
the web's own `PARTNER_OAUTH_MODE` is `off`, and an error card for a query that
is not a signed one (no single `sig`, no `ba_param` list, no `client_id` or `exp`).
They read the session cookie only to choose what to say; every decision stays with
the backend, so the pages need no database or backend call to render.

- `/oauth/sign-in` shows the password form and the Google, Apple and Facebook
  buttons, with copy for three cases: signed out; signed in but too old to approve
  an app (the switch-on day case, worded as "sign in again, your account is fine");
  and signed in within the last 3 minutes yet still refused, which is the 60 s after
  a password change. A finished sign-in comes back to the page with
  `boardsesh_signed_in=1`, and only then does the page send the browser to
  authorize, rebuilt from the signed parameters without the signing fields. Without
  that marker it never forwards on its own, so a session the backend keeps refusing
  shows the form instead of bouncing between hosts.
- A failed social sign-in that started there comes back there with `?error=`,
  because the iPhone app claims `/auth/login`. `sign-in-failure-return.ts` decides
  once, on the response that starts the provider round trip (`POST
  /api/auth/signin/<provider>`, redirect or JSON `url`) or ends it
  (`/api/auth/callback/<provider>`), by that flow's own callback URL: a callback-url
  cookie the same response sets; else, at a start, the `callbackUrl` the request
  posted (a start refused before NextAuth runs sets no cookie); else, at a
  callback, the `<callback-url>.<scope>` cookie a `backend-staging` flow retires,
  or, only when no scoped cookie exists, the base cookie the legacy start wrote. The later hops (`/api/auth/error`,
  `/api/auth/signin`) are never rewritten, because by then the base cookie may be a
  stale one, such as the partner page kept from "Not you? Sign out". Only the
  partner page's path is ever written, never an origin.
- `/oauth/consent` calls both consent routes from the browser, with
  `credentials: 'include'`, so the browser supplies the exact `Origin` and each
  climber keeps their own rate-limit bucket. It posts only the signed parameters
  (the `ba_param` list), as Better Auth's own client does.
- Refusals map to plain states by `error` and status, as in the table above:
  `login_required` is "sign in again" (back through `/oauth/sign-in` with the same
  request), `link_spent` and Better Auth's own `invalid_signature` (a changed or
  out-of-date link) are "expired", `app_suspended` is "this app can't connect", the
  cap's `temporarily_unavailable` on the app's redirect is explained before the
  climber goes back, and `429` or `5xx` offers a retry. The cross-site
  `invalid_request` can't happen from the page itself and reads as a plain failure.
- Both pages are chrome-less, `noindex`, and send `X-Frame-Options: DENY`,
  `frame-ancestors 'none'`, `Referrer-Policy: no-referrer` and `no-store`. PostHog
  and the ad pixels never load there (`isPartnerOAuthAnalyticsUrl`), and Sentry
  drops the query of any `/oauth/sign-in` or `/oauth/consent` URL and any
  `oauth_query` field (`@boardsesh/text-redaction`).

### Browser access

CORS on the token/revoke endpoints and `/v1/*` is credential-free and separate
from trusted first-party browser origins. Only the HTTPS origins of registered,
live apps are eligible. The provider integration must prove the complete
policy; if its built-in CORS differs, resolve that through supported integration
before launch rather than assuming a configuration switch exists.

- An unauthenticated `OPTIONS` may allow any eligible registered origin.
  Allow `GET`, `POST`, `DELETE`, and `Authorization`, `Content-Type`,
  `Idempotency-Key`; include `Vary: Origin`, never credentials.
- For successful data/token responses, the origin must belong to the
  authenticated app itself. Another app's registered origin is insufficient.
- Authentication failures must also be readable by eligible origins. An
  expired/deleted opaque token cannot identify an app, so a generic `401`
  with no account/token details may use the global registered-origin set.
  Apply the same error policy before auth for rate limits and failures. Never
  expose a success response or personal data through that error-only rule.
- Expose `Retry-After`, `RateLimit-Limit`, `RateLimit-Remaining`,
  `RateLimit-Reset`, `WWW-Authenticate` and `Sunset` through
  `Access-Control-Expose-Headers`. Test a real browser after the access-token
  row has physically expired and been removed: it must see `401`, refresh,
  and retry rather than receive a CORS network error.
- The registered-origin cache is invalidated on app edits/deletion; generic
  error responses cannot become a token-existence oracle. Credentialed
  login/consent requests use only the exact first-party origin allowlist.
- The cache (`auth/partner/registered-origins.ts`) refreshes at most once a
  minute per instance, one refresh at a time, and an anonymous preflight is what
  triggers it. Postgres works out the origins with
  `partner_https_redirect_origins(redirect_uris)` (the
  `partner_redirect_origin_index` migration), so a refresh moves (app, origin)
  pairs, never whole URIs. The function writes each origin
  as a browser's `Origin` header does (lower case, no `:443`, with its
  search_path pinned to `pg_catalog`), and the cache reads both the snapshot and
  the asked origin through the same URL parser, so a snapshot hit and an indexed
  lookup always agree, even for a URI stored before registration wrote URIs in
  parser form. Only live developer-registered
  apps count: an assistant known by a client metadata document
  (`client_discovery_id = 'cimd'`) calls the token endpoint from its own servers
  and can be created by anyone who publishes a document, so it never earns CORS;
  a suspended app (disabled, or suspended on its policy row) is out too.
  Redirect URIs are capped at 512 characters at registration.
- A snapshot holds at most 20,000 pairs, 2,000 apps with every URI on its own
  origin. Apps with a climber connected come first, then the oldest, so a flood
  of new apps cannot push out the ones people use. Past the limit the refresh
  logs an error, and an origin the snapshot lacks is looked up on its own: one
  query on the GIN index over `partner_https_redirect_origins`, by origin (or by
  origin and client for a success response), its yes or no kept for a minute, at
  most 10,000 answers kept and eight lookups at once (past that it reads as
  unregistered, so CORS fails closed). While the snapshot is complete, a miss is a
  no without a query. At 8 apps and 10 URIs (December 2026) a refresh moves a few
  hundred bytes; at 2,000 apps of 10 origins of 260 characters, about 5 MB.

### Storage and ownership

Better Auth owns its identity/session schema and the provider's generated
client, consent, access-token and refresh-token schema. Generate the Drizzle
mapping for the pinned version, review its indexes and relations, and commit
migrations through the repo's migration workflow. Do not recreate an
`oidc-provider` generic model store or assume its `Grant`, `Session`,
`findClient` or `revokeByGrantId` APIs exist.

Application records add only Boardsesh policy:

| Record | Purpose |
| --- | --- |
| App policy keyed by provider client ID | Developer ownership, display/terms fields, registration caps, rate tier and suspension state; the provider remains authoritative for client authentication, redirects and token issuance |
| `oauth_connections` | One current connection per (client, user), a durable connection ID/generation, consented scopes, revocation state/reason and last-used metadata; workouts reference this lifecycle |
| `oauth_subjects` | Stable random per-app public user ID, preserved across reconnects; not `users.id` |
| Versioned key material | Only what the selected provider configuration or application encryption needs; rotation and recovery tested before rollout |

All user references preserve Boardsesh's identity mapping. The connection
record is not a second password/session authority. Its relationship to every
provider credential must be demonstrated in the spike: reconnect creates a
new generation, and old credentials never become valid merely because a
client/user pair has an active connection again. Use supported hooks and
transaction boundaries, not undocumented provider-model assumptions.

Whole-connection revocation first makes the application connection unusable
atomically with unfinished-workout state changes and its lifecycle event.
Provider consent/token cleanup must also prevent old refresh credentials from
issuing new usable tokens, including after reconnect. A fail-closed generation
check may protect reads during cleanup, but it is not a substitute for proving
token issuance and cleanup races. Account deletion and password-reset paths
invoke the same authority-owned operation. Cleanup jobs use pg-boss.

### Bearer auth for `/v1/*`

The bearer check verifies activity, resource audience, client, user, scopes and
the current connection generation, then checks suspension and revocation without
a positive-result cache. The sole partner API resource identifier is
`https://api.boardsesh.com/v1` (no trailing slash); it is distinct from the
issuer. Register that resource and link every self-service client to it through
supported provider APIs. Clients send it as `resource` at authorization, code
exchange and refresh. A missing or different resource at the authorization and
the code exchange must never produce a usable API token: the pinned provider
issues a token with no audience when neither step names it, so `/v1/*` answers it
`401 invalid_token`, and naming it at either step is enough. A refresh inherits
the grant's audience. One that leaves `resource` out gets tokens for the same
audience (RFC 8707 section 2.2), which is standard and never wider; one that names
any other resource is refused with `invalid_target`. Registration links alone are
not assumed to supply a request default.

How it is built (`auth/partner/bearer.ts`): the presented token is hashed with the
provider's own `hashToken`, then one read on the primary, with no lock, joins the
access token to its `oauth_grants` row, the connection and the client. It refuses
everything the provider's introspection refuses (unknown, expired, revoked, a
disabled client, an ended session) and, on top, a token without this audience, a
sender-constrained (DPoP) token, a revoked connection, a grant from an older
generation, and a token whose grant row is gone. The route tests run each refusal
against stock introspection as well, so the provider's verdict is the floor this
check is held to, and the checks only Boardsesh adds are named. It works the same
for public and confidential clients, because it never authenticates as one. It
returns `{ clientId, userId, connectionId, connectionGeneration, scopes }`; `/v1/me`
mints or reads the `usr_` subject itself. A write (`DELETE /v1/connection`) checks
the token again under the connection lock. Each route checks its required scope.
Invalid tokens yield `401` and `WWW-Authenticate: Bearer error="invalid_token"`
(a request with no token gets the bare `Bearer` challenge); missing scopes yield
`403`.

### Revocation

| Trigger | Required effect |
| --- | --- |
| Connected apps Disconnect, or `DELETE /v1/connection` | End the whole connection, invalidate all its credential families and remembered consent, revoke unfinished workouts; a reconnect requires fresh consent and a new generation |
| Revoke an opaque access token | That access token stops working; its refresh token and other token families are not disconnected |
| Revoke a refresh token | That refresh token and access tokens associated with it stop working; independent families and the connection's remembered consent are not automatically removed |
| Refresh-token reuse | Reject replay and invalidate the affected token family through proven provider behavior; do not promise whole-account or every-device revocation implicitly |
| Authorization-code reuse | Reject replay; ensure simultaneous redemption cannot create two usable successors; test the pinned provider's exact resulting token-family behavior |
| Password reset, security credential change or explicit account-wide revocation | Invalidate the relevant first-party and legacy credentials plus all partner connections, using the migration's shared security policy |
| Account deletion | Connections and all credentials become unusable immediately; cascade/cleanup covers provider records and application policy |
| App suspended or deleted | No token issuance or API access; the Connected apps UI explains the state |

Disconnect returns `204` once complete. It is idempotent as a state change,
but a retry can return `401` because the token was revoked or expired. Only
`204` confirms disconnect; `401` does not prove a lost earlier request reached
the server. Clients refresh once through their shared refresh lock and retry
DELETE. If refresh returns `invalid_grant`, the local pair is unusable, but
other families may remain; direct the climber to Connected apps to confirm or
complete disconnect. Transport failures, `429` and `5xx` are retryable, not
proof of disconnection. The caller never supplies an arbitrary user or client
ID. Pending protocol/cleanup work must not be hidden behind a success response
if a credential could still regain access.

`DELETE /v1/connection` today: one transaction takes the climber's `users` row
`FOR SHARE`, then the connection `FOR UPDATE`, the order every partner writer
uses, and checks the token again under those locks. It then raises the generation,
sets `revoked_at` and deletes every access and refresh token, remembered consent,
refresh ancestor, pending consent screen, grant and pending code of that
connection. Ancestry goes with the tokens because the family guard refuses a
fenced grant without closing its family, so a leftover ancestor would make every
replay of it take the climber's row lock. A connection that ended between the
token check and the lock answers `204`; a token that stopped being valid in that
gap (revoked, or from before a reconnect) answers `401` and ends nothing, so an old
token can never end a connection the climber has made again. A lock that does not
come within 2 s answers `503` with `Retry-After: 2`.

One row is the exception to that lock order. A consent answer locks its consent
link before the connection, the other way round, so Disconnect deletes consent
links with `FOR UPDATE SKIP LOCKED` instead of waiting, which would deadlock. A link
skipped that way is one being answered at that moment. Its answer is waiting on
the connection lock, and once Disconnect commits it reads the raised generation,
which no longer matches the generation the link was opened against, so it approves
nothing. The link stays until it expires, and it can never match again, because a
generation only rises, a reconnect keeps it, and the link is deleted with the
climber or the app.

### Connected apps

A climber sees and ends their own connections in Settings › Connected apps, in the
app (the "Apps with access" section, last on the `integrations` page) and on the
website (`/settings`), so a connection can be ended from any browser (#6981 F16).
Both show one compact row per app (name and last use). A row opens the app's detail:
the app opens a pushed settings page (`/settings/connected-app?id=…`, registered flat
in the settings stack like Board look's leaves), the website a dialog. The detail
lists what the app can see, when it connected and was last used, and Disconnect,
which asks first. First-party GraphQL operations serve both, from
`graphql/resolvers/connected-apps/connected-apps.ts` over `auth/partner/connected-apps.ts`:

| Operation | What it does |
| --- | --- |
| `myConnectedApps` | Every live connection of the signed-in climber (`connected_at` set, not revoked), most recently connected first: the app's name, the scopes it can read (its remembered consent's together with those on its live tokens, so a narrower re-approval or a consent cleared by a redirect edit never hides a token's wider scopes), `connectedAt`, `lastUsedAt`, and `suspended` (`oauth_client.disabled` or a policy suspension). `publisherName` is in the shape and null until apps carry one. `partnerAppsEnabled` is false while the mode is `off` |
| `disconnectApp(connectionId)` | Ends the connection through `endPartnerConnection`, the same path as `DELETE /v1/connection`, with reason `climber_disconnect`. `true` once ended, also when it already was |
| `partnerAppsEnabled` | The same flag on its own, signed in or not, for screens that only need to know whether to mention connected apps. The app caches it for an hour, so the editor never asks per open |

Both work in **every** mode, `off` and `hold` included: a climber can always end a
connection, including one made before the mode was turned off. Neither loads Better
Auth, and both run on the GraphQL pool, not the partner pool.

Disconnect keeps the partner lock order: the climber's `users` row `FOR SHARE`, then
the connection `FOR UPDATE`, then the provider rows, with consent links deleted
through `SKIP LOCKED` as described above. The id is matched to the signed-in climber
before any lock and again under it, so another climber's id answers `NOT_FOUND`
exactly like an unknown one and ends nothing. A connection approved for a reconnect
but not redeemed yet is not listed, but Disconnect ends it too. A lock that does not
come within 2 s answers `SERVICE_UNAVAILABLE` with `retryAfterSeconds: 2`.
Disconnect is limited to 30 a minute per climber.

**Last used.** `oauth_connections.last_used_at` is written after a `/v1` token
passes the bearer check and the rate limits, at most once an hour per connection.
The bearer read already carries the stored value, so a fresh one costs nothing. A
stale one runs one `UPDATE` that names its row through `FOR NO KEY UPDATE SKIP
LOCKED`, re-checks the hour, the generation and `revoked_at` in SQL, and never
touches `users`: it never waits for a row, racing requests write once, and a row a
Disconnect, refresh or consent answer holds is simply stamped on a later call. SKIP
LOCKED does not cover the table lock the UPDATE takes, so the stamp sets a 50 ms
`lock_timeout`: while a migration holds `oauth_connections`, a request gives up the
stamp after 50 ms instead of the partner 2 s. A failure to stamp is logged and never
fails the request. An approved reconnect clears `last_used_at` with `connected_at`,
so the new connection starts at "Not used yet". Connected apps shows a stamp under an
hour old as "Used in the last hour".

**What the climber sees.** The words and the show-or-hide rule live in
`@boardsesh/connected-apps`, shared by both platforms. The section is hidden while
signed out, before the first answer, after a failed first load, and when there is
nothing connected while partner apps are off; with partner apps on and nothing
connected it says so. The detail page opened by a cold link whose first load failed
says so and offers a retry. Under `logbook:read` the detail carries the same three
lines as the consent screen, matching what the logbook serializer sends (see [Data
boundaries](#data-boundaries-and-legalmd)): ticks kept to "Only me" (decision 21);
other setters' unlisted climbs and drafts the climber logged, which arrive in full
(#7387, owner decision 2026-11-10); and climbs on someone else's Private or Link only
Spraywall, which arrive without their names.

Setters hear the same from the other side only once partner apps are on
(`partnerAppsEnabled`; with the mode `off` nothing changes): the "Save as draft"
switch says drafts stay unlisted and that apps connected by climbers who log one can
still see it, on a board and on a public Spraywall. A Private or Link only
Spraywall's draft line and its visibility hints say nothing about apps, because apps
get those climbs without their names.

### Retention sweep

The provider deletes a row only when someone presents it, so expired partner
rows would stay forever. The backend's `partner-oauth-sweep` pg-boss job
(`packages/backend/src/services/partner-oauth-sweep.ts`, body in
`auth/partner/retention.ts`) removes them hourly at :34 UTC, whatever
`PARTNER_OAUTH_MODE` says: rows written while the mode was on still have to go
after it is switched off. The queue is `exclusive`, so one run is queued or
running across all replicas. Each row waits an hour past its expiry first, which
covers clock skew between servers and a request that read the row just before it
expired.

| Step | What goes | Why it is safe |
| --- | --- | --- |
| Sessions | An expired `oauth_session` and every access token bound to it | Deleting the session alone would let `ON DELETE SET NULL` unbind those tokens, and an unbound token reads active until it expires. A session goes only when no token is bound to it any more; one a refresh token is bound to (offline grants detach at issuance, so none should be) is left alone |
| Access tokens | Any access token past its expiry | Nothing accepts it and nothing points at it |
| Rotated refresh tokens | A refresh token already rotated, once its `oauth_refresh_ancestors` row records the rotation and no access token issued with it is still live | The family guard reads the ancestor when the refresh row is gone, so replaying the token still closes its family |
| Ended families | A grant whose connection fenced it off (revoked, or a newer generation), or whose code, refresh tokens and access tokens are all spent or expired, together with every token, ancestor and code carrying its code id; the grant goes last | Only a live code or a live refresh token can issue anything, so such a family cannot come back. Ancestry goes only when no unrotated refresh token of the family is left, so a refresh caught mid-rotation keeps it |
| Codes | An authorization code past its expiry, a deleted account's included | The row holds the climber's id, their session id and the authorization query, and no grant reaches a deleted account's code |
| Consent screens | An `oauth_consent_interactions` row past its expiry | A missing screen must be refused like a spent one, which the consent bridge does anyway because Disconnect and the password trigger delete them |

Ancestry of a live family is never deleted, however old: expiry alone is never
permission to forget it. A family that refreshes hourly therefore keeps one
ancestor row per rotation for as long as it lives, about 8,800 a year, while its
refresh and access tables stay at a few rows.

How it stays out of a climber's way:

- It takes no lock on `users` or `oauth_connections`. Each delete names its rows
  through a `FOR UPDATE SKIP LOCKED` read in the same statement, so a row a refresh,
  Disconnect, the password trigger or an account deletion holds is skipped until
  the next run. A delete never reaches a row it has not locked: a refresh token goes
  only when no access token points at it, and a session only when no token is bound
  to it. It never waits for a row, so it can never be part of a deadlock.
- Each batch is one transaction of at most six statements, with `lock_timeout`
  100 ms and `statement_timeout` 250 ms. A live flow that wants a row a batch holds
  waits for that batch only: at most 1.5 s, under the issuers' 2 s and the
  trigger's 5 s, and a few milliseconds as measured. A lock timeout (a migration
  holding a table) or a statement timeout ends that step for this run and logs a
  warning naming it.
- A run takes at most 200 rows per table per batch, 250 batches per step (50,000
  rows) and 30 s.

What it costs, measured on the local Postgres 15 test container after a restart,
with 1,000 live connections, each 90 days into hourly rotation (2.16 million
ancestor rows, 490 MB of partner tables):

| Run | Time | Transactions | Slowest transaction |
| --- | --- | --- | --- |
| Empty tables | 8 ms | 6, read-only | 2 ms |
| Nothing due | 37 ms | 6 | 9 ms |
| A heavy hour: 1,000 rotations, 10 families ended with 2,160 ancestors each, 200 each of expired sessions, abandoned codes, deleted accounts' codes and consent screens | 1.4 s, 25,020 rows | 128 | 39 ms |

The partner tables stay small because the sweep keeps them small. If it has been
off for weeks they will not be: with 90 days of history left everywhere (2.16
million rows in each token table) a run still deletes 50,000 expired access tokens
in 1.2 to 4.5 s, but the rotated-refresh and family steps time out on reads over
the whole token tables and report busy until the access tokens are gone, about 44
hourly runs. Nothing waits on them meanwhile; rows only stay longer.

Anything else that deletes an `oauth_session` row must delete the access tokens
bound to it in the same transaction, for the same `SET NULL` reason. Anything that
deletes a grant must delete its family's ancestry with it, or a replay of an old
token takes the climber's row lock on every attempt.

**Turn the job off:** `DELETE FROM pgboss.schedule WHERE name = 'partner-oauth-sweep';`.
Every boot schedules it again, so to keep it off across restarts revert the
registration in `packages/backend/src/index.ts`. Nothing a request reads depends
on it; rows only wait longer.

### Test suite required before launch

The OAuth launch gate is separate from the first-party migration gate.
Tests run against the pinned provider, real Postgres and two backend instances,
not mocks of library internals.

Protocol coverage includes PKCE S256 for every client, exact redirects and
allowed native loopback behavior, unknown-client errors, code expiry and
single use, client-specific authentication methods, discovery/issuer
consistency, opaque resource-bound tokens (a missing resource at authorization and
code exchange, a wrong one at every grant step, and a refresh keeping the grant's audience),
scope ceilings, remembered-consent widening with newly
issued tokens and unchanged old-token scopes, and refresh issuance
only with `offline_access`. Prove refresh on day 30 and after day 90 of
continuous rotation, after ordinary browser sign-out, and after session expiry.
The 1-hour access, 90-day refresh and 60-second code targets are acceptance
requirements, not promises inferred from defaults.

Concurrency coverage uses barriers to race code redemption, refresh rotation,
disconnect, password reset and reconnect across instances. Assert one usable
successor for one-time credentials, no token after security invalidation, and
no resurrection of an old connection generation. A consumed-row update must
fail on repeated consumption; merely returning zero affected rows is not a
successful single-use guard. The launch suite races code redemption, refresh
rotation and a refresh against Disconnect across two instances behind a barrier,
and a refresh against a password reset. A reconnect is raced by the old
generation's refresh token, which Disconnect deleted, so it is refused before
any lock and needs no barrier. Repeated consumption, and rollback of a failed
mint, are proven at the authority in `auth/partner/__tests__/partner-oauth-flow.test.ts`.

Adversarial coverage includes consent CSRF, forged continuations, clickjacking
(`frame-ancestors 'none'`), unsafe callback URLs, stale migrated sessions,
client A's credential presented as client B, and third-party tokens on
first-party/GraphQL/native/watch endpoints. Test immediate secret rotation,
app suspension/deletion, account deletion, connection cleanup failure, and
correct CORS/headers for expired-token and rate-limit errors. Ordinary
first-party sign-out must not silently revoke an offline connection; explicit
security revocation must. The launch suite covers each of these against the
real server except three. The www consent page's own `frame-ancestors`: the
API host's error page is checked there, and the consent page is tested with the
page itself (`packages/web/app/oauth`, #6981 F14). Registering an unsafe
callback URL: the suite only sends authorize to a redirect URI the app never
registered, and the registration rules (fragments, `http://` off loopback,
`boardsesh` hosts and schemes) are tested in
`auth/partner/__tests__/partner-registration-rules.test.ts`. CORS on `429`: the
route suites (`partner-auth-routes.test.ts`, `partner-v1-api.test.ts`) check it,
since reaching a limit for real takes hundreds of requests.

Independent adversarial agent reviews, by agents that did not write the code and
working from the OAuth threat list, run before the first connection and again
before milestone 2 opens registration. Failure of any launch gate blocks that
deliverable; it does not authorize a fallback implementation.

**The launch suite** (`packages/backend/src/__tests__/partner-launch-suite.test.ts`,
#6981 F17) runs this list on the assembled stack: the real `startServer`, real
Postgres and Redis, the www session cookie the installed NextAuth writes, and
oauth4webapi, an OAuth client nobody here wrote, as the partner app. It walks
registration, consent through the session bridge, the code exchange with PKCE,
`/v1/me`, refresh rotation and reuse, Disconnect and reconnect, every row of the
revocation table above, the retention sweep, suspend, secret rotation, app
deletion and `revoke-user`, and each mode with the web's own mode in step and
out of it. A second copy of the backend, loaded fresh in the same process with
its own authority and pools, is the second instance. Time moves by rewriting
rows, never by waiting, and races wait on what `pg_stat_activity` reports. It
needs `REDIS_URL`, like the other partner route suites, and runs in about 30
seconds in the `backend` project.

It cannot prove: browser CORS in real Chromium and WebKit, the www consent and
sign-in pages, consent on iOS Safari and Android Chrome, Cloudflare and Railway in
front of the API host, and Sentry and PostHog redaction. The logbook routes and
Connected apps have their own suites (L4, F16). The end-to-end journeys below cover
the www pages, credentialed consent CORS and partner-origin token/API requests in
Chromium and desktop WebKit.

#### End-to-end journey

The canonical session run starts a fresh Docker Compose PostgreSQL and Redis
project on loopback. It seeds the accounts, prepares the credential-writer
LOGIN and email reservations, and starts www and the backend in first-party
Better Auth mode with partner registration in allowlist mode. Chromium and
WebKit sign in through the password form and remove the legacy rollback cookie.
The public PKCE client then requests a grant, reads the climber's own logbook,
refreshes its token and disconnects. The edge handles the production hostnames
locally. The run removes its service containers and volume at teardown.

From `packages/web`, run
`vp exec playwright test --config=playwright.partner-oauth-canonical.config.ts`.

`packages/web/partner-oauth-e2e/` (#6981 F18) runs in two passes, one per
`PARTNER_OAUTH_MODE`, each with its own backend and www (a server reads its mode
once, at startup). The `allowlist` pass, production's mode today, runs seven
journeys in each of Chromium and desktop WebKit; the `open` pass runs one more
in Chromium (below). Both run on the real www pages and the real backend. The
original public native app journey exercises the logbook and Connected apps UI:

1. A developer signs in on www and registers a public native app with a loopback
   redirect, through the console's own GraphQL operation (`CREATE_OAUTH_CLIENT`)
   and with a publisher name.
2. The app (oauth4webapi) discovers the issuer, which must advertise `iss` on
   authorization responses (RFC 9207), and sends the climber's browser to
   authorize. The climber signs in on `/oauth/sign-in`, then sees the consent
   screen with the app name, "Made by", the scope lines and the unreviewed-app
   line, and presses Allow.
3. The app checks `state` and `iss`, and exchanges the code with PKCE and
   `resource=https://api.boardsesh.com/v1`.
4. It reads `/v1/me`, bootstraps the logbook (one seeded tick from 400 days
   earlier), then finds a tick the climber logs through GraphQL afterwards on
   `/v1/logbook/changes` and `/v1/logbook/ticks/{id}`.
5. It refreshes, and the rotated pair works.
6. The climber opens Connected apps on www `/settings`, opens the app (its scope
   lines show), presses Disconnect and confirms, which sends the `disconnectApp`
   mutation with their own session. The app's next call gets `401 invalid_token`
   and its refresh `invalid_grant`.

The `open` pass (`playwright.partner-oauth-open.config.ts`,
`open-registration.spec.ts`) starts both servers with `PARTNER_OAUTH_MODE=open`
and `FEATURE_FLAG_OVERRIDES=developer-console=false`, so any page or operation
that still asked the flag would refuse. Its developer is a fresh account nobody
invited, with the legacy `emailVerified` stamp set:

1. `/developers/terms` and `/developers/apps` render for them. The console shows
   the email-proof panel with their address and no registration button.
2. `createOAuthClient`, sent straight from the page, answers `FORBIDDEN` with
   reason `EMAIL_NOT_VERIFIED`: before the proof email is requested, and again
   after it is requested but not confirmed.
3. "Send confirmation email" goes through the backend's own mail transport to a
   local SMTP server (`mail-sink.ts`, on 127.0.0.1, no TLS or AUTH offered). The
   spec reads the message's text part, as the developer would, and finds one
   link: `https://www.boardsesh.com/developers/apps/verify-email#token=` and a
   43-character token.
4. The climber, signed in in another browser, opens that link and presses
   Confirm: refused, "belongs to another account". The developer opens it, the
   page drops the token from the address bar, and Confirm verifies.
5. The developer registers a public native app through the console form (type,
   client type, redirect URI, terms checkbox) against the shipped terms version.
   The reply has no secret, and the secret dialog says why.
6. The climber connects the app on `/oauth/sign-in` and the consent screen, the
   app exchanges its code with PKCE and reads `/v1/me`, and the climber
   disconnects it in Connected apps. The app's next call gets
   `401 invalid_token`.

CI runs it in `.github/workflows/partner-oauth-e2e.yml`: nightly at 16:47 UTC
(a red nightly posts to the Discord deploy channel), on a manual dispatch, and on
a pull request only when partner OAuth code or this spec changes. One task,
`vp run test:e2e:partner-oauth` (`scripts/partner-oauth-e2e.ts`), runs the
`allowlist` pass and then the `open` pass. Both always run, extra arguments
(`-- --trace off`, `-- --grep …`) reach both, and the task fails if either
pass does. Both reports and, on failure, both passes' server logs
are uploaded as artifacts. The `allowlist` pass covers the public native app
journey plus six qualification cases in each engine:

- With the climber's real browser scripts held, sign-in has disabled controls
  and no native form owner. Physical click/typing/Enter and a programmatic
  `requestSubmit()` attempt preserve the exact signed URL without navigation.
  Releasing the same scripts enables the real form; password sign-in, consent,
  code redemption and `/v1/me` complete that same OAuth request.
- A public web app rejects missing PKCE, completes consent, exchanges its code
  in browser JavaScript, reads its profile, rotates a usable token pair and
  revokes it. The rotated bearer then gets 401 and refresh gets 400
  `invalid_grant`.
- A confidential web app also requires PKCE. Missing and wrong Basic secrets
  fail; the correct secret completes code exchange and refresh. Its real
  `DELETE /v1/connection` disables both the bearer and refresh token.
- A private native scheme receives the exact registered URI, state and issuer
  in the actual consent POST's 200 JSON handoff; the code redeems successfully.
  A same-browser-context HTTP `prompt=none` request, using its climber cookies
  and local proxy with redirects disabled, returns 302 with the exact registered
  Location, issuer, `consent_required`, state and no code. WebKit automation does
  not reliably expose unsupported private-scheme navigation responses, so both
  engines use this explicit HTTP contract check. This proves no browser/OS
  private-scheme launch.
  The fixed GET reads the existing page's public user agent before navigation,
  uses that context's cookies, and owns only its loopback proxy connection and
  HTTP/decode work. Its 20-second absolute budget begins before cookie lookup;
  it joins raw TCP close, connector callbacks, dispatcher destruction and stream
  work before returning. An already issued browser cookie command remains owned
  by its caller, and the helper never closes the browser context. The public
  target TLS connector and header-time cookie writes retain the installed
  engine contract. This check covers the current context without user-agent
  overrides; it does not establish a CI failure's cause or observe internal
  engine processes and opaque TLS timers.
- A native loopback registration accepts its callback's selected port, while a
  changed path and an unregistered HTTPS target end at the issuer's 400
  `invalid_redirect` page without state or code. The real registration mutation
  refuses loopback, private-scheme and HTTP localhost redirects for web apps.
- Registered browser JavaScript reads an actual 401 body and exposed
  `WWW-Authenticate`, and an actual 429 body with `Retry-After` and rate-limit
  headers. At most 61 invalid-code requests fill only the new test client's
  per-client/IP bucket on the isolated backend/Redis fixture. Preflight permits
  the exact registered origin without credentials; an unregistered browser
  origin cannot read the protected response.

Local qualification on 2026-11-19 passed **14/14 cases in 3.3 minutes**: seven
in Linux Chromium and seven in desktop WebKit from the exact-version official
`mcr.microsoft.com/playwright:v1.62.1-noble` container. The local WebKit adapter
changed only the browser connection endpoint and absolute spec/output paths;
projects, assertions, retries and timeouts matched CI. The disposable local
Postgres fixture had all 328 migrations, with its own Redis and no live partner
or production calls. This is desktop engine evidence, not real iOS Safari.

A local run on 2026-12-02 (macOS, `vp run test:e2e:partner-oauth`, the shared
dev database, warm `next dev` caches) passed the `allowlist` pass 14/14 in 1.3
minutes and the `open` pass 1/1 in 26 seconds, its own stack start included.

Run it with `vp run db:up` once, then `vp run test:e2e:partner-oauth`, with both
Playwright browsers installed. The first run waits for `next dev` to compile the
pages. It writes 30 accounts (one developer/climber pair per scenario and engine:
28 in the `allowlist` pass, 2 in the `open` pass) with `partner-e2e-` ids and
`@example.invalid` emails to the dev database and deletes them at the end of
each pass (`PARTNER_OAUTH_E2E_KEEP_DATA=1` keeps them). The `open` pass's
developer gets `@partner-e2e.test` instead, because the backend refuses to mail
`.invalid`; `.test` is reserved and resolves nowhere, and the only SMTP server
that pass's backend knows is the local sink. Server logs land in
`packages/web/test-results/partner-oauth/` and
`packages/web/test-results/partner-oauth-open/`. To run one pass, call
`vp exec playwright test --config=playwright.partner-oauth.config.ts` (or
`-open.config.ts`) from `packages/web`.

How it fits together. The global setup reads the pass's mode from its config's
`metadata.partnerOAuthMode` and starts `packages/backend/src/index.ts` and
`next dev`, both with that `PARTNER_OAUTH_MODE` and one shared
`NEXTAUTH_SECRET`. In `allowlist` the backend's `FEATURE_FLAG_OVERRIDES` invites
every account; in `open` both servers get `developer-console=false`, the backend
publishes the shipped developer terms version (the console form sends it), and
its `SMTP_*` point at `mail-sink.ts`. Each pass gives www `NEXTAUTH_URL=https://www.boardsesh.com`, so
NextAuth writes the production cookie: `__Secure-next-auth.session-token` on
`.boardsesh.com`. The consent page calls `https://api.boardsesh.com` and needs the
exact origin `https://www.boardsesh.com`, so the browser has to be on the
production host names. `edge.ts` makes that true on one machine: each browser's
proxy tunnels only `www`, `api` and `ws.boardsesh.com`, plus the three fixed
`*.partner.test` callback origins, on port 443 into a TLS server with a throwaway
certificate. The production names forward only to the two local servers; the
reserved test origins forward only to an owned local callback server. The edge
sets `X-Forwarded-For` the way the real ingress does. Every other host is refused. So
are www's `/monitoring` and the backend's `/api/posthog`: the pages believe they
are on production, and those two paths would forward the browser's Sentry and
PostHog traffic to the real projects.

Nothing else the servers run with can reach a service either
(`server-environment.ts`). They inherit only what a shell needs to run `vp`,
Node and Next (`PATH`, `HOME`, locale, temp and `VP_*`), never the rest of the
caller's environment. The environment files each server reads by itself (Next's
`.env*` in `packages/web`, the backend's `.env`, `.boardsesh/dev-db.env` and
`.env.development.local`) are folded in the way the server would: a
credential-looking name a file would supply (`*_KEY`, `*_SECRET`, `SMTP_*`,
`POSTHOG_*` and the like) is set to an empty string, which beats the file, and
setup refuses to start, naming only the variables, if any value left names a
host that is not this machine or a private network. `NEXTAUTH_URL` and
`NEXT_PUBLIC_APP_URL` are the two exceptions: they are links and cookie names,
never fetched by a server, and `NEXTAUTH_URL_INTERNAL` keeps NextAuth's own
calls local.

Each server runs under `watchdog.mjs` as the leader of its own process group.
Teardown always signals the whole group, and the watchdog ends the group within
a second of the Playwright runner disappearing, even by `SIGKILL`, so a killed
run never leaves `next dev` or the backend behind. Setup chooses each account
id before it seeds, so ordinary setup failures can clean up those exact ids.
An interrupted setup can leave its fixture data behind; use a disposable local
database when testing cancellation. Each qualification case deletes its own app registration. Cleanup
never sweeps another invocation's accounts or registrations.

The climber's browser declines the analytics prompt a signed-in account without
an analytics choice sees once, as a climber would; the developer's and the
climber's pages otherwise run the shipped UI. Qualification observes a clone of
the browser's actual consent fetch response before returning the unchanged
Response to the UI; navigation can otherwise discard DevTools' copy of its body.
The consent observer does not intercept OAuth requests or fabricate responses;
the separate hydration regression delays only browser script delivery.

The held-script case guards a regression observed in desktop WebKit: the
previous server-rendered form could submit a native GET to `/oauth/sign-in?`
before React attached its handler, discarding the signed query. Sign-in now has
no native form owner until mount; disabled inputs and buttons also prevent
early typing, click and implicit Enter. Normal journeys synchronize on the
existing sign-in child's providers-config mount effect; the separate delayed
hydration case verifies the guard rather than relying on that synchronization.

What it does not prove:

- The remaining adversarial matrix: wrong verifier or audience, code/refresh
  replay, stale sessions and concurrent revocation are covered by the launch
  suite rather than repeated in these browser cases.
- A production build, Cloudflare/Railway ingress, real iOS Safari or Android
  Chrome, Google/Apple sign-in or operating-system private-scheme launch. These
  are password-based fixture accounts.
- Most of the developer console. The `open` pass drives the email-proof panel,
  the verify page and the create form for one public native app. Edit, rotate,
  delete, confidential apps, the sign-in-again prompt and the `allowlist`
  console states (invite-only, invite check failed) run only in the web unit
  tests; the `allowlist` pass registers through the GraphQL mutation.
- The `open` path in WebKit, or proof email delivery through the production SMTP
  provider and a real inbox: the sink proves what the backend sends, not that it
  arrives. The verify page for a signed-out visitor (sign in in a new tab, then
  confirm), a resend, an expired or replaced link, and a proof lost to an email
  change are covered by backend and web unit tests only.
- Partner launch approval or a later production rollout stage. The manual
  mobile-browser consent matrix and operational evidence remain launch gates.

---

## Self-service registration

A developer console at `https://www.boardsesh.com/developers/apps`
(`robots: noindex`), backed by internal GraphQL mutations in
`packages/backend` (`createOAuthClient`, `updateOAuthClient`,
`acceptOAuthClientTerms`, `rotateOAuthClientSecret`, `deleteOAuthClient`,
`myOAuthClients`).

Form fields: name, publisher name, homepage URL, privacy policy URL, the
developer terms box (registration only), client
authentication type, web/native application topology and redirect URIs. Registration binds
the client to the published `https://api.boardsesh.com/v1` resource; developers
cannot expand its resource permissions. The secret (confidential clients) is shown once. No icon upload in the
first version: the consent page shows a lettered avatar, so there is no image
moderation to run.

Rules enforced without a human:

| Rule | Value | Why |
| --- | --- | --- |
| Developer account | Signed in. In `allowlist`, invited by `developer-console`, with the account email check on creation. In `open`, independent ownership proof of the exact current account email replaces the invitation; legacy `emailVerified` is not proof | Accountability without paperwork |
| Apps per developer | 10 | Bounds a single bad actor |
| New apps per developer | 20 in any rolling 30 days, deleted apps included (`partner_app_registrations` keeps a row for every app ever registered) | The 10-app cap counts only apps that still exist, so without this a developer could delete and recreate apps without end. 20 is twice the cap: room to set up, throw away and redo a full set of apps in one month |
| Developer ban | An admin can ban one account: every console operation is refused and every app it owns is suspended ([below](#pausing-registration-and-banning-a-developer)) | Stops one bad actor from registering more apps after a suspension |
| New registration | Can be paused for everyone with the `developer-registration` server flag; existing apps keep working ([below](#pausing-registration-and-banning-a-developer)) | Stops a wave of new developers without stopping partner traffic |
| Redirect URIs per app | 10, each at most 512 characters | The partner CORS cache reads them for every app ([Browser access](#browser-access)) |
| Redirect URI forms | `https://…` (any host); `http://127.0.0.1:{any port}/…` and `http://[::1]…` (loopback, RFC 8252 §7.3, port ignored when matching); private-use schemes with a dot and no host, `com.example.app:/…` (RFC 8252 §7.1: one slash), whose labels are at most 63 characters, imitate no protected name (each label is read by the name rule: `com.tensionboard.app` and `com.auroraclimbing.app` are refused) and whose first label is not `http` or `https`. Rejected: `http://` elsewhere, `javascript:`, `data:`, `file:`, fragments, wildcards, any URI on a `boardsesh.com` host, a host after a private-use scheme (`com.example.app://host/…`), and the schemes `boardsesh` and `com.boardsesh*` (our own app's) | Loopback lets scripts and local AI-built tools integrate with no hosting. A host on a private scheme names a place the URI has no claim to |
| Matching | Exact string, except the loopback port | |
| Names | App and publisher names alike. Protected: Boardsesh, Kilter, MoonBoard, Moon Climbing and Quantum Board anywhere in a name (Boardsesh and MoonBoard also one letter off); So iLL as whole words; Aurora and the board brands that are also words (Tension, Decoy, Touchstone, Grasshopper, Woods) on their own, with filler words, or beside Board, Boards or Climbing. Lookalikes from any Unicode block, symbols and swapped letters count (the name rule below). Nothing invisible; letters Latin that folds to a-z, the scripts in `PARTNER_NAME_SCRIPTS_BESIDE_LATIN`, or Greek, Cyrillic, Armenian, Georgian, never two of those and Latin in one word | Consent phishing, without refusing ordinary words |
| Rules made stricter later | A name, publisher or redirect URI an app already has passes an edit unchanged; only new values meet today's rules | No developer is locked out of an unrelated edit |
| Developer proof email | One request a minute per account; per 24 hours 3 to one address and 3 to other spellings of the same inbox (`+tags` and Gmail dots folded), whichever accounts ask, the inbox's plain spelling keeping its own 3; per hour 10 from one network, 10 to one domain outside the big providers, and 500 in all. An address at its cap gets nothing and the request answers as if sent; another spelling over its inbox's cap is refused with `EMAIL_INBOX_LIMIT`; an hourly cap refuses with `EMAIL_PROOF_PAUSED`; a missing keyring refuses with `EMAIL_PROOF_UNAVAILABLE` | An account can carry any address, so without caps across accounts Boardsesh would mail a stranger as often as someone makes accounts |
| Connections per app | 25 live and 20 new in any rolling 24 hours, including stage D (`oauth_app_policy` defaults). Global admins can edit either app cap with an audit record. There is no developer request form | Bounds the damage of a phishing app |
| Scopes | Any app may request any published scope. The consent page lists them | No approval tier |

The consent screen shows: the app name, "Made by {publisher name}" when the app
has one (never the developer's account name),
where the climber goes back (a web redirect's host, or a native app's scheme and
never a host it carries), the app's homepage and privacy links, one line per scope,
and "Boardsesh hasn't reviewed this app. Only connect apps you trust." That
line is on every app; a verified-domain badge (the developer proves control of
the homepage domain with a `/.well-known/` file) is a later, automated
addition, not an approval queue.

Admin tools: suspend an app (with a reason the developer sees), ban a developer
(which suspends all their apps), pause new registration for everyone, list an
app's connection count and error rate. The global-admin page at
`/admin/partner-apps` does the first two and shows counts, audited
connection-cap changes and each app's moderation history, from a phone and
without database credentials ([admin commands](#admin-commands)). Backend
scripts remain available under `packages/backend/src/scripts/` as the fallback.

### What the backend does today (F12)

**Operations.** `myOAuthClients`, `createOAuthClient`, `updateOAuthClient`,
`acceptOAuthClientTerms`, `rotateOAuthClientSecret` and `deleteOAuthClient` in
`@boardsesh/shared-schema`,
served by `graphql/resolvers/oauth-clients/partner-registration.ts` on the
ordinary GraphQL pool. Each checks, in this order: the mode (`off` answers
`NOT_FOUND`, `hold` answers `SERVICE_UNAVAILABLE`, before anything else); a
signed-in Boardsesh account (first-party credentials only: a partner token is
opaque and never authenticates GraphQL); the developer's own rate limit; the
developer ban (`FORBIDDEN`, reason `DEVELOPER_BANNED`); admission; for a new
app or a new email proof only, the registration pause (`SERVICE_UNAVAILABLE`,
reason `REGISTRATION_PAUSED`); then the per-address limit. Webhook settings and
the email proof operations go through the same steps. In `allowlist`, admission checks the
PostHog flag `developer-console` for the account's user id (below), and creating
an app additionally accepts either the account's `emailVerified` or independent
proof of its exact current email. In `open`, admission requires the independent
proof alone before charging the app-operation address bucket.

**Who is invited in `allowlist`.** The same PostHog flag that shows www `/developers/apps`
(`PARTNER_DEVELOPER_CONSOLE_FLAG` in `@boardsesh/auth-protocol`, one key for
both). Inviting a developer is one PostHog edit, with no variable and no deploy.
`auth/partner/developer-access.ts` asks it before any transaction or Better Auth
work:

- `POST {POSTHOG_HOST}/flags/?v=2` for this one flag, with the backend's
  `POSTHOG_PROJECT_KEY` (or `NEXT_PUBLIC_POSTHOG_KEY`) and GeoIP off. The
  account's user id goes as the distinct id and as the `distinct_id` person
  property: a property sent with the request beats one stored on the person, so
  nobody can match the flag by storing someone else's id on their own person.
  No email or other person data is sent. A flags request creates no PostHog
  person and no `$feature_flag_called` event.
- `POSTHOG_HOST` must be https (plain http only to this machine, for tests),
  and a redirect is a failure, never followed: the project token goes nowhere
  else.
- **Target the flag by `distinct_id` only**, the user ids, never by email, a
  cohort or another person property. Anyone holding the public project token
  can set those properties on their own person.
- 1.5 s deadline, the same as www's. A slow PostHog costs a console request at
  most that long and never holds a database connection.
- A yes or a no is kept for 60 seconds per account, in each replica's memory
  (at most 1,000 accounts). A change in PostHog reaches both replicas within a
  minute; until then the two can disagree. Failures are never kept.
- Yes: the operation goes on. No: `FORBIDDEN` with reason `NOT_ALLOWLISTED`, and
  the console says "App registration is invite-only for now".
- No answer (timeout, redirect, non-2xx, unreadable body, quota limit, the flag
  missing or failing to compute, a host that is not https, or no PostHog key
  outside a local database): `SERVICE_UNAVAILABLE`
  with reason `ALLOWLIST_UNAVAILABLE`. Nobody gets in, and the console says "We
  couldn't check your invite" with a retry button instead of "invite-only". The
  backend logs one error per outage, which reaches Sentry.
- In `allowlist`, `FEATURE_FLAG_OVERRIDES` (www's syntax) decides first when it names the flag.
  `developer-console=false` refuses everyone in every environment, production
  included: it is www's kill switch for the same pages, so the operations close
  with them. `developer-console` (on) lets every account in, but only when the
  backend's `DATABASE_URL` is on this machine, a container or a private network
  (`isPrivateDatabaseTarget`), which covers tests, CI, the partner e2e journey
  and a laptop. A label such as `SENTRY_ENVIRONMENT` does not count, so a
  production deploy with a wrong label still asks PostHog; the backend ignores
  the "on" and logs a warning once. With a local database and neither an
  override nor a key, nobody gets in. `PARTNER_OAUTH_MODE=hold` stops the
  console too.

Only the console in `allowlist` asks. Consent, the token endpoint and `/v1`
never call PostHog. Removing an invitation stops allowlisted console operations
while the app keeps connecting climbers and serving `/v1`. To stop an app,
suspend it ([admin commands](#admin-commands)).

**`open` admits public self-service.** The earlier flag-only fallback is
superseded by milestone 2's independent developer email proof. Any signed-in
account can open the console and request that proof; `developer-console` and
`FEATURE_FLAG_OVERRIDES` do not restrict admission in `open`, even when the
override is false. A proof is bound to the user id and exact current account
email. Its single-use challenge lasts 30 minutes, with a one-minute resend
interval. App operations require the completed proof, not the legacy
`emailVerified` stamp. Requesting email again after verification leaves that
same-address proof intact, sends no new challenge and answers `false` (the
console then loads the apps). Changing the account email requires new proof.

The proof email has caps that count across accounts, because an account can
carry any address and the legacy stamp proves nothing about it
(`requestPartnerDeveloperEmail` and `PARTNER_EMAIL_PROOF_LIMITS` in
`auth/partner/developer-email.ts`):

- 3 emails to one address, spelled as the account stores it, in any 24 hours;
- 3 emails in any 24 hours to the other spellings of the same inbox together
  (`proofRecipientKey`: the account rule, then a `+tag` dropped and Gmail's dots
  and `googlemail.com` folded). The inbox's plain spelling is not held to this
  one: it keeps its own 3, so nobody can use up `dev@gmail.com`'s emails with
  `dev+1@gmail.com` spellings and lock its owner out. One inbox gets at most 6 a
  day. A Gmail user whose stored address has dots is a spelling like any other,
  so `+tag` spellings can still use up their 3 for a day; the sent message says
  to write to support if nothing arrives;
- 10 an hour from one client network (`trustedClientIp`, an IPv6 /64);
- 10 an hour to one email domain, outside a list of big providers (Gmail,
  Outlook, Hotmail, Live, Yahoo, iCloud, Proton, GMX, Web.de and others, with
  the country domains of Yahoo, Hotmail, Outlook, Live, MSN, AOL and GMX such as
  `yahoo.co.uk` and `outlook.de`), so a catch-all domain cannot mint addresses
  without end;
- 500 an hour in all: a circuit breaker far above any launch day, which the
  network and domain caps reach first.

An address at its cap gets nothing, keeps its earlier link, and the request
answers `true` as a real send does, so nobody learns what other accounts asked
for that address; a warning is logged with no address. A spelling held back by
its inbox's cap is told so: `BAD_USER_INPUT` with reason `EMAIL_INBOX_LIMIT`,
and the console says the inbox had today's confirmation emails and to write to
support, who can confirm the address by hand. An hourly cap answers
`SERVICE_UNAVAILABLE` with reason `EMAIL_PROOF_PAUSED`, and the console says to
try again in an hour; the one for everyone also logs an error. Without the
partner keyring nothing can be counted, so nothing is sent: a configuration
fault, logged as an error and answered `SERVICE_UNAVAILABLE` with reason
`EMAIL_PROOF_UNAVAILABLE`, which the console words as "try again later, or
write to support", never as a wait of an hour. The counts
live in the `partner_developer_email_sends` table: HMAC-SHA-256 digests of
the inbox, the address, the domain and the network under a key derived from the
newest `PARTNER_OAUTH_SECRETS` secret, and a time, never the values and never an
account, so deleting or making accounts resets nothing. A keyring rotation starts
the counts afresh. Rows older than two days go
when the next proof is requested. Every request counts under one advisory lock
(namespace 719285), after the per-account lock, so the caps hold across instances
and under a race; a few requests a minute at most ever wait on it, and the email
goes after commit. Requiring a verified account email first was considered and
not done: most accounts carry an unproven legacy stamp, and this proof is the
verification.
In `open`, new registration also needs the `developer-registration` server flag
on, and turning that flag off is how to stop new developers without stopping
anything else ([Pausing registration and banning a developer](#pausing-registration-and-banning-a-developer)).

**Rate limits.** Writes: 10 a minute per developer and 30 per address. Reads:
60 and 120. The developer's bucket is charged once the account is known, so only
that account can spend it. App-operation address buckets are charged only
after invitation in `allowlist` or independent email proof in `open`.
Email-status, request and confirmation operations use separate developer and
address buckets with those same limits, so unverified accounts cannot spend
verified developers' app-operation budgets. Each is keyed by `ConnectionContext.trustedClientIp`
(`getTrustedClientIp`, the key the partner OAuth routes use): `cf-connecting-ip`
counts only from a verified Cloudflare edge, otherwise the hop the private ingress
appended, and an IPv6 client is its /64. GraphQL's older `clientIp` believes that
header from anyone.

**What registration fixes.** It uses the provider's managed registration
(`adminCreateOAuthClient`) and writes every field but the developer's own:
`skip_consent: false`, `require_pkce: true`, `grant_types` authorization code
and refresh, `response_types: code`, the published scopes, and exactly the API
resource. `token_endpoint_auth_method` is `none`, `client_secret_basic` or
`client_secret_post`; `private_key_jwt` is refused, because its `jwks_uri` would
be fetched inside the token transaction. After the provider writes the row, the
same transaction reads it back and rolls back if any of those differ
(`managedClientProblem`), the scope list included: it must be present and hold
only `PARTNER_SCOPES`, because a client with no list may ask for every scope the
provider serves, the gym assistants' among them. An edit asks the same question
of the stored app before it writes anything, and an app it does not describe is
refused with `APP_NOT_MANAGED` (the console points to support) rather than
rolled back as a server error; on 2026-12-03 every registered app had exactly the
six partner scopes. The console never lists or edits an assistant known by a
client metadata document, whatever `user_id` it carries. Edits
write only name, homepage, privacy policy and redirect URIs, never through the
provider's update, which can also reach consent and PKCE. A name, publisher or
redirect URI the app already has is taken unchanged when an edit sends it back,
so a rule made stricter after the app registered never refuses an unrelated
edit; a new value meets today's rules. An edit that adds a
redirect URI the app did not have (a replacement counts) deletes every
remembered consent for the app in the same transaction, so each climber sees the
consent screen again before the next code goes anywhere. Tokens already issued
keep working, and Connected apps still lists the scopes on the app's live tokens.
Removing a URI, or editing the name, publisher, homepage or privacy policy, keeps
consent. Each developer's
writes take an advisory lock, so the 10-app cap holds under a race. The same
transaction, under the same lock, refuses a banned developer (a ban takes the
lock too, so a registration queued behind a ban sees it) and refuses a 21st app
in 30 days (`BAD_USER_INPUT`, reason `REGISTRATION_LIMIT_REACHED`), then writes
the new app's `partner_app_registrations` row. Every new
app gets an `oauth_app_policy` row with decision 22's launch caps: 25 active
connections and 20 new a day. Consent enforces them (F13).

**Secrets.** Generated by the provider (32 letters), returned once by create or
rotate and never readable again, and stored the way the authority stores every
client secret: encrypted with `PARTNER_OAUTH_SECRETS` (`storeClientSecret:
'encrypted'`). Rotation replaces it in one write, so the old secret stops at
commit.

**A recent sign-in for changes that decide where codes and tokens go** (#7598).
Adding, replacing or removing a redirect URI, rotating the secret and deleting the
app each need a www sign-in from the last
`PARTNER_APP_CHANGE_SIGN_IN_MAX_AGE_SECONDS` (5 minutes, in
`@boardsesh/auth-protocol/auth-time`): the window the owner set on 2026-11-13 for
linking or unlinking Google and Apple. Without it, anyone holding a developer's
session (a shared laptop, a copied cookie) could point the app at their own
redirect and take its new secret. Editing the name, publisher, homepage or
privacy policy is not gated: none of them changes where a code or token goes,
the name rules apply to them whoever edits, and asking an honest developer to
sign in again to fix a typo costs more than it protects. Such an edit is emailed
instead (below), so a developer whose session someone else holds hears of it. Registering a new app is not
gated either: it touches no existing app, consent or connection, and starts with
no climbers. Someone holding the session could still register apps in the
developer's name, so a registration is emailed instead (below). The app type and client authentication method cannot change at all
(no field takes them), so there is nothing to gate there. An edit that sends the
same redirect URIs, reordered or not, is not a redirect change.

The sign-in is the one partner consent already trusts: the www session cookie's
`auth_time` and `link_guarded` claims, read by `legacyWebSignIn` in
`auth/legacy-web-credentials.ts` (the same function `verifyLegacyNextAuthJwe`
uses). GraphQL HTTP authentication puts it on `ConnectionContext.webSignIn`; nothing a
request sends can set it. `requireRecentSignIn` in `auth/partner/registration.ts`
applies `isSignInGoodForPartnerAppChange`: the consent rule (a known time, a
guarded sign-in, clearly after the last password write) with the 5-minute
window. It runs inside the change's transaction, after the developer's advisory
lock and before any write, and takes the developer's `users` row FOR SHARE before
reading the password write time, so a change queued behind a password reset reads
the reset's time. A sign-in of unknown age is refused: a cookie without
`auth_time`, an unguarded sign-in, an app token (no `webSignIn`), and any
WebSocket call.

A refusal is `FORBIDDEN` with `reason: RECENT_SIGN_IN_REQUIRED`
(`PARTNER_CONSOLE_RECENT_SIGN_IN_REQUIRED` in `@boardsesh/auth-protocol/partner-oauth`)
and `maxAgeSeconds: 300`, never `UNAUTHENTICATED`: the session is valid, and a 401
would sign the app out. Nothing is written. The check comes after input
validation, ownership and suspension, so the developer fixes the form first and
is never asked to sign in for an app that is gone or suspended. A change queued
behind the developer's own account deletion finds no `users` row once it runs:
the apps went with the account, so it answers `NOT_FOUND`, not a sign-in request.

Known limits, all in first-party web auth and tracked with #7596's work:

- A provider link on the legacy web path writes a fresh `auth_time`
  (`oauth-link-guard.server.ts`, `auth-options.ts`), so a 30-day-old session
  that links Google passes the 5-minute gate.
- "Sign in again" goes through the plain sign-in page, where Google may sign the
  developer in without asking for anything (no `prompt` or `max_age`).
- With the backend-owned provider mode, an Apple-only developer's session
  carries no sign-in time, so it cannot pass the gate.
- A sign-in within 60 seconds after a password change does not count
  (`PASSWORD_CHANGE_CLOCK_TOLERANCE_MS`), so the console can ask again for up to
  a minute after a reset.

**The change email** (#7598). Once a new app, a redirect URI change, a change to
the name, publisher, homepage or privacy policy link, a rotation or a deletion
commits, the developer's `users.email` gets one email
(`email/partner-app-emails.ts`, the SMTP transport in
[backend-email.md](../backend/backend-email.md)): the app's name and client ID, what
happened and when, and what to do if it was not them. Only a verified address is
sent to: `users.emailVerified` set, or the developer email proof that `open`
requires (`readDeveloperAddress` in `auth/partner/developer-change.ts`). An
unverified one is skipped with a warning that names the change and the client
ID, never the address. A redirect change is told as counts ("1 redirect URI added
and 1 removed"), so the email carries no link someone else chose; a details
change is told by field only ("Its name and privacy policy link changed"), never
the new value; an edit that changes both sends one email. No secret, old or new,
is ever in it. It is
sent after commit and never awaited: a notifier that throws at once or rejects
later is logged (change, client ID and error name only) and reaches nothing, so a
slow or failing mailer neither holds nor fails the change, and a rotation always
returns its new secret. A retired `.invalid` address gets nothing. The
registration takes the sender as `notifyDeveloper`, which the tests replace.

**Changing a suspended app.** Refused, delete included: the record stays for ops
and still counts toward the developer's 10. A ban suspends every app of the
account this way.

**Deleting an app** (`lockAppForDeletion` in `auth/partner/locks.ts`) takes
every lock its cascade will need first, in the partner lock order rather than
Postgres's cascade order: `users` FOR SHARE for every climber with a connection
or an open consent screen for the app (in id order), then those consent screens
FOR UPDATE, then the connections FOR UPDATE, then the pending codes, then the app
row, whose cascade takes tokens, consent, grants, subjects and policy. A consent
answer locks its screen before the connection, so the screens come before the
connections here too; Disconnect and the password trigger lock the connection and
skip or wait for nothing this holds. A screen opened after the first pass and
already held by a consent answer is the one wait that could still close a cycle,
so the second pass over the screens is NOWAIT: the delete answers `busy` and the
developer retries, instead of Postgres aborting the climber's answer with a 503.
The `users` FOR SHARE pass is what makes a password reset (whose trigger locks
the climber's row first) wait for the delete instead of deadlocking with it.
Deleting a developer's account cascades into their apps the same way, so
`deleteAccount` calls `lockOwnedAppsForDeletion` (every app the account owns, in
client id order) after it locks the account's own row and before the users
delete, and `retryAccountDeletion` retries the NOWAIT refusal (55P03) as well as
40P01. The launch suite races an app delete against a consent answer, a refresh
and a Disconnect; with the old order the consent answer was the deadlock victim.
For account deletion no deadlock has been reproduced without the lock step (the
racing requests finish before the cascade), so there the step is a defensive
guard that keeps both deletions in one order; its launch-suite test proves the
requests queue behind the deletion, nothing more.

**The console** (F15) is `/developers/apps` on www. Signed-out visitors first
sign in. In `allowlist`, the server flag `developer-console` fails closed;
in `open`, the signed-in console bypasses that flag and presents independent
email verification before app operations. It lists, registers, edits, rotates and deletes
through the operations above. `OAuthClient.activeConnections` is the number of
climbers connected now, counted the way the caps count (`connected_at` set,
`revoked_at` empty); the delete confirmation states it. A new or rotated secret
is shown once in a dialog that closes only from its own button. It lives in
component state only: never in the React Query cache, a URL or a log.
When the backend answers `RECENT_SIGN_IN_REQUIRED`, the console says the change
needs a sign-in from the last 5 minutes. A rotate or delete confirmation closes;
an edit form stays open behind the message with what was typed, and the message
says signing in again leaves the page and clears it, so Cancel goes back to the
form and its values. Its
"Sign in again" link (`signInAgainPath` in `app/lib/developer-apps/sign-in-again.ts`)
goes through `/auth/signout`, then `/auth/login`, back to `/developers/apps` in
the developer's language; the sign-in page sends a signed-in visitor straight on,
which is why sign-out comes first. Both hops keep only a same-origin path
(`safeCallbackUrl`), and every path in the link is a constant. The developer then
makes the change again.
Registering needs the developer terms box ticked; the form links to
`/developers/terms` (same flag) and sends `acceptedTermsVersion`, the shared
`PARTNER_DEVELOPER_TERMS_VERSION` from `@boardsesh/auth-protocol/partner-oauth`.
The backend takes its own copy of the version
(`PartnerAuthorityConfiguration.developerTermsVersion`): always the shared
constant in production, so publishing terms is a reviewed code change and never
an environment flip. Outside production (the backend's own test, the one its
Sentry gate uses, since Railway leaves `NODE_ENV` unset) a
`PARTNER_DEVELOPER_TERMS_VERSION` variable may name another version, which is how
the tests and the end-to-end journey register apps under their own version. While
that version ends in `-draft` (none ships; the refusal stays for a future draft) it refuses every registration with
`BAD_USER_INPUT`, reason `TERMS_UNPUBLISHED`, "Developer terms are not published
yet", in every mode that reaches registration. Otherwise it refuses any other
accepted value with `BAD_USER_INPUT`, so a console left open across a terms change
asks the developer to reload, and writes the version and the time to
`oauth_app_policy.terms_version` and `terms_accepted_at`. An edit does not ask
again, and apps registered before this have both columns empty.

**Accepting new terms for an existing app.** `OAuthClient.acceptedTermsVersion`
is the version on the app's policy row (null when none was recorded) and
`acceptedTermsCurrent` says whether it is the deployment's current version or a
later one. Versions are ISO dates, so they compare as strings
(`developerTermsVersionCovers` in `@boardsesh/auth-protocol/partner-oauth`).
When it is not current, the app's card on `/developers/apps` shows a "New
developer terms" notice with a link to `/developers/terms` and an "Accept
current terms" button. The notice is hidden while the shipped version is a
draft, since there is nothing to accept. `OAuthClient.canAcceptTerms` is false
for an app the console would refuse (a draft, a suspended app, no policy row,
or an app the managed policy does not describe), and the card then names the
support address instead of showing the button. The button calls `acceptOAuthClientTerms(clientId, acceptedTermsVersion)`
with the shared constant, through the same entry steps as an edit: the mode,
the account and its write limit, the developer ban, admission (`developer-console`
in `allowlist`, the email proof in `open`) and the address limit. It needs no
recent sign-in and is not stopped by the registration pause. The backend
(`acceptTerms` in `auth/partner/registration.ts`) refuses a draft current version
(`TERMS_UNPUBLISHED`) and any other version (`INVALID_INPUT`, "Reload the page")
before it touches the database, then takes the developer lock, refuses an app
that is not the developer's (`NOT_FOUND`) or is suspended (`SUSPENDED`), and,
as an edit does, an app the managed policy does not describe
(`APP_NOT_MANAGED`), plus one with no policy row, never creating one. It writes
`terms_version` and `terms_accepted_at` on the policy row, only while the row
is not suspended, so a suspension that commits between the read and the write
still refuses (`SUSPENDED`). An app already on the current version or a later
one is left as it is, so a newer version is never overwritten and
`terms_accepted_at` keeps the first acceptance. No email goes out. A new terms version therefore needs every
existing app to accept it here: features that need the new terms check
`terms_version`, and until the developer clicks, the app keeps its older
acceptance. The route
sends `X-Frame-Options: DENY`, `frame-ancestors 'none'`, `no-referrer` and
`no-store`, and loads no ad pixel. PostHog on www is the lite SDK with no
autocapture or replay, so it never sees the page's text.

**What the consent screen can show.** The app name is `oauth_client.name`, the
homepage `oauth_client.uri` and the privacy policy `oauth_client.policy`
(`name`, `homepageUrl`, `privacyPolicyUrl` in GraphQL). This plan has no
per-app terms URL; `oauth_client.tos` exists and stays empty.

"Made by" is `oauth_app_policy.publisher_name` (`publisherName` in GraphQL and in
the consent details), migration 0302. `createOAuthClient` requires it, under the
app name's rules (3 to 50 characters after trimming, a letter or number, no
control characters, nothing that imitates a denied name), and `updateOAuthClient`
can change it but never clear it. The column is nullable only for apps registered
before it existed; for those the screen shows no "Made by" line. It never falls
back to the developer's `users.name`: that can be their Google full name, and
anyone signed in can open a consent screen for any `client_id`. Migration 0302
adds the column with the 3-second lock guard and deploys alone, because ADD
COLUMN takes ACCESS EXCLUSIVE on `oauth_app_policy`, and every account deletion
cascades into that table.

**Exact redirect URI rule** (`partnerRedirectUriProblem` in `auth/partner/registration-rules.ts`):

| Form | Web app | Native app |
| --- | --- | --- |
| `https://` on any host but `boardsesh.com` and its subdomains, never a loopback host | Yes | Yes |
| `http://127.0.0.1` or `http://[::1]`, any port or none; the port is ignored when matching | No | Yes |
| A private-use scheme with a dot and no `boardsesh` in it, as `scheme:/path`: one slash, no host (RFC 8252 section 7.1) | No | Yes |

Everything else is refused: `http://localhost`, other `http://` hosts, a host or
an empty authority after a private-use scheme (`com.example.app://host/cb`,
`com.example.app:///cb`), any fragment (even an empty `#`), any `*`, a user name
or password, whitespace or control characters, more than 512 characters
(`PARTNER_REDIRECT_URI_MAX_LENGTH`; the longest registered by 2026-12-03 was 83),
more than 10 URIs or the same URI twice. A URI must be written exactly as a URL
parser writes it back (`https://app.example.com/`, not `https://App.Example.com`),
so the stored string is what the exact comparison sees. Homepage and privacy
policy URLs must be `https://`, at most 2048 characters, and not on
`boardsesh.com`. Every app registered by 2026-12-03 wrote its private-use URIs
with one slash, so refusing a host broke none; one that has a host keeps it
through edits.

**Name rule** (`auth/partner/name-lookalikes.ts`, applied by
`validatePartnerAppName` and `validatePartnerPublisherName`; the protected names,
their match modes and the product and filler words are `PARTNER_NAME_RULES`,
`PARTNER_NAME_PRODUCT_WORDS` and `PARTNER_NAME_FILLER_WORDS` in
`registration-rules.ts`). App and publisher names follow the same rule.

In short: every visible character of a name either reads as Latin letters or is
a glyph that may stand in for one letter (or be passed over). A protected name
may be read with at most two stand-ins and at least three real letters, or with
a third of its letters stood in for when it has nine or more (`B○○○dsesh`,
`M○○nB○ard`). Then, by kind of name:

- Made-up words are refused anywhere in a name, spaces and punctuation ignored:
  Boardsesh, Kilter, MoonBoard, Moon Climbing and Quantum Board ("MyKilterLog",
  "Board-sesh", "Quantumboard"). Boardsesh and MoonBoard are also refused one
  letter off as a whole word: one letter added, dropped or changed, or two next
  to each other swapped ("Bordsesh", "Boardzesh", "Moonbord"). Kilter is not:
  "Kiltr" is too close to ordinary spellings. A real word that contains one is
  refused too, and that is accepted: "Off Kilter Climbing", "Honeymoon Climbing
  Trips", "Full Moon Boarding".
- So iLL is also an ordinary phrase, so it is refused as whole words ("So iLL
  Holds", "SoILL", "So i L L") and run together with a product word
  ("Soillboard"). An apostrophe before a contraction's ending splits a word, so
  "So I'll Send It" is fine.
- Aurora, Tension, Decoy, Touchstone, Grasshopper and Woods are brands that are
  also words. Each is refused only when the name says nothing else: the brand
  on its own or with filler words ("Tension", "Tension App", "Official
  Tension", "Aurora LLC", "Tension 2", "Mytension"), or the brand beside or run
  together with Board, Boards or Climbing in either order ("Tension Board",
  "TensionBoard 2", "Tensionboard", "Aurora Climbing", "Decoy Climbing Co",
  "Woods Board"). That covers the brands' own product names (Tension Board,
  Tension Climbing, Decoy Board, Grasshopper Board, Aurora Climbing, Touchstone
  Climbing) and their run-together forms. A name that says something of its own
  keeps the word: "Time Under Tension", "High Tension Bouldering",
  "Tension-Free Training", "Tension Tracker", "The Woods Gym", "Into the Woods
  Bouldering", "Aurora Rock Gym", and the publishers "Alex Woods", "Aurora
  Chen" and "Grace Aurora Lee". "Extension Tracker" and "Redwoods" never
  contain the word at all. The filler words are one short list: the, my,
  official, app, apps, log, logs, logbook, pro, plus, online, mobile, team, hq,
  inc, llc, ltd, by, for, tm, s, ii, iii. "Gym", "Co", "Training" and "Tracker"
  are deliberately not on it.

A name is cut into words two ways, and refused if either reading matches: at
spaces, punctuation, a capital after a small letter, and wherever letters meet
digits or symbols (`Tension2`, `Tension•Board`, `Tension🧗Board`); and at
spaces alone, punctuation dropped (`Ten-sion`, `T.e.n.s.i.o.n`). A symbol on
its own is no word, so `Tension ★ Board` reads as "Tension Board". In both, a
run of three or more one-letter words is joined back into one ("T e n s i o n",
"A U R O R A").

How a character reads:

- NFKC first (fullwidth, mathematical and circled letters become plain ones),
  then per character NFKD with marks removed (`Café` reads `cafe`).
- The UTS #39 confusables table (`name-lookalike-table.ts`, 1,088 characters from
  Unicode 16.0.0, made by `src/scripts/generate-partner-name-lookalikes.ts`; the
  script checks the SHA-256 of `confusables.txt`, and a test checks the table
  against the digest the script wrote with it) folds lookalikes from any block:
  Lisu `ꓐ`, Coptic `Ⲕ`, Cyrillic `а`, the Bengali zero `০`, Hebrew `ו`.
- `LETTER_FOLDS` adds what UTS #39 leaves as another non-ASCII letter (the small
  capitals Cyrillic `к`, `т`, `н` map to, `ƅ`, `ĸ`, Cyrillic `я` and `ц`, Armenian
  `լ`), the everyday Latin letters that do not decompose (`ß` as ss, `ð`, `þ`, `ŋ`,
  `ə`, `ɛ`, `ɔ`, `ʃ`, `ʒ`), and Hangul `ㅇ` `ㅣ` and the stroke `丨`. `FAUX_LATIN`
  reads the Han, Kana, Bopomofo and Hangul characters used as a faux Latin
  alphabet (`卂乃匚刀乇`) as the letters they imitate. `ASCII_FOLDS` reads every
  digit and `$ @ ! |` as a letter (`0` o, `1` l, `2` z, `6` b, `9` g, and so on)
  and `i` as `l`.
- `m` reads as `rn`, `w` as `vv` and `d` as `cl`, on both sides, so `rn` in a
  name matches a protected `m` without eating a letter that belongs to the name:
  "Kilter Notes" keeps its `r` and is refused, and "Boarclsesh" and "Woocls" are
  refused. A match may not begin on a name's own `rn`, `vv` or `cl` in the middle
  of a word, so "Afternoon Climbing" and "Afternoon Board Sessions" hold no
  "Moon"; a real `m` may, and a capital starts a word ("MyRnoonBoard" is refused).
- A character that reads as no letter is a glyph: a symbol (`○`, `†`, `∩`), an
  emoji, a letter or digit of an allowed script that does not fold (Han, a
  precomposed Hangul syllable, the Khmer zero), a combining mark drawn on a space.
  A glyph may stand in for one letter of a protected name or be passed over; it
  is never deleted, so one swapped letter no longer hides a name.
- A folded letter of a non-Latin script is soft: it reads as its letter and may
  also stand in, like a glyph (Greek `Ρ` for R, Hebrew `ט` for u).
- Second reading: `ß` as B, `þ` as p, `6` as G, `ʋ` as v, and every Latin letter
  outside ASCII that is not just an accented one as a glyph (`Boardʒesh`). A name
  whose first strong letter is right to left is also read in display order, runs
  of left-to-right text reversed, since `ـseshـBoard` shows as `Boardـseshـ`.

The refusal is `name_reserved` (`NAME_RESERVED`, with `field`), and its message
never names the protected name: "The app name is too close to a name Boardsesh
protects. If you have the right to use it, write to support@boardsesh.com."

Then every character must be one a name may show:

- nothing invisible: a name with a `Default_Ignorable_Code_Point` (Hangul fillers,
  joiners, variation selectors, tags) is refused, and at least one visible letter
  or digit other than the Arabic tatweel is required;
- a Latin letter that folds to a-z (one that does not, such as the click `ʘ`, is
  refused, so a Latin lookalike nobody listed cannot be dropped silently);
- a script-neutral letter (the okina `ʻ`, the Japanese `ー`);
- a letter of a script that may sit beside Latin
  (`PARTNER_NAME_SCRIPTS_BESIDE_LATIN`): Arabic, Bengali, Bopomofo, Devanagari,
  Ethiopic, Gujarati, Gurmukhi, Han, Hangul, Hebrew, Hiragana, Kannada, Katakana,
  Khmer, Lao, Malayalam, Myanmar, Oriya, Sinhala, Syriac, Tamil, Telugu, Thaana,
  Thai, Tibetan. A letter of these that looks Latin folds when the tables know it,
  and reads as a glyph that can stand in for a letter when they do not, so it
  cannot hide a protected name either way;
- a letter of Greek, Cyrillic, Armenian or Georgian
  (`PARTNER_NAME_SCRIPTS_ON_THEIR_OWN`). One word may not mix two of Latin and
  these four ("Crimp Lаbs" with a Cyrillic а is refused); words in different
  scripts side by side are fine ("Скала Climb").

Any other script (Lisu, Coptic, Cherokee, Canadian syllabics and the rest) is
refused, even when its letters fold: their letters are mostly Latin lookalikes,
and few honest app names use them. Allowing another script is a one-line change
to the list, with a test. `partner-name-rules.test.ts` runs the candidate lists
from both reviews of #8365: about 330 lookalike, symbol, digit, spacing,
run-together, invisible and right-to-left names that must be refused, and honest
names in every allowed script, and ordinary-word names, that must pass. An
all-Armenian name whose letters do not look Latin passes on purpose. The rule is
frozen for #8365; edge cases left open are tracked in a follow-up issue rather
than more matching. Every name registered by 2026-12-03 still passes, and an
existing name passes an edit unchanged whatever the rules say.

A global Boardsesh admin may create or edit their own app using Boardsesh in
its app/publisher name, `boardsesh.com` homepage/privacy/HTTPS redirect URLs, and
Boardsesh reverse-domain native schemes (such as `com.boardsesh.app:/oauth/callback`). The registration
service reads `community_roles` within its transaction and uses the shared global
admin predicate; request fields cannot enable this exception. Board-scoped admins
and community leaders do not qualify. Other maker names remain reserved, and
all URI safety, verified-email, ownership, terms, recent-sign-in, consent, PKCE,
scopes and launch-cap requirements remain in place. The exception is checked on
every create/edit; it does not mark the app trusted or waive consent.

**The admin page first.** A global admin suspends, unsuspends, bans and unbans
at `/admin/partner-apps` (`components/admin/partner-apps-panel.tsx`): Suspend
or Unsuspend on the app's row, Ban or Unban under its developer. Each asks for a
reason in a confirm dialog, and for an optional message to the developer. The
page shows a Suspended or Active chip on each app with the reason, who suspended
it and when; a Developer banned chip with the ban's reason, admin and time; and,
under each app, a Moderation history section that loads on opening: its
suspensions, its limit changes and its developer's bans, newest first, with the
admin's name and reason.

An app whose owner holds the global admin role is one of Boardsesh's own (the
local training MCP app is registered by an admin through the ordinary console).
The directory marks it with `ownerIsAdmin`, a yes or no and never the roles; the
page shows a Boardsesh app chip, offers no Ban on it, and asks the admin to type
the app's name before suspending it. The server refuses to ban the acting admin
or any global admin (`FORBIDDEN` with `TARGET_IS_ADMIN`, from
`banPartnerDeveloper`, the command line included): revoke the role first if such
an account really must be banned.

The page calls four GraphQL mutations, `suspendPartnerApp`,
`unsuspendPartnerApp`, `banPartnerDeveloper` and `unbanPartnerDeveloper`
(`graphql/resolvers/oauth-clients/admin-partner-moderation.ts`), and the query
`adminPartnerAppHistory`. Each mutation runs the service function below with
`apply` on and the signed-in admin as the actor, so it writes the same rows as
the command line. Access is the cap mutation's: `requireAdmin` with no board, so
a global admin only, rate limited per admin (20 a minute for suspend and
unsuspend, 10 for ban and unban); the service checks the actor's global admin
role again inside its transaction.

Suspend and ban, which take something away, and verify email, which opens the
developer console to an account, also need the admin's own www sign-in from the
last five minutes, after their last password change:
`requireRecentSignIn` (`auth/partner/developer-change.ts`), the rule the
developer console applies to redirect URI changes, new secrets and deletions.
The sign-in comes from `ConnectionContext.webSignIn`, which only HTTP
authentication with a www session sets, so a native app token and a WebSocket
call are refused for these three. The refusal is the console's: `FORBIDDEN` with
`RECENT_SIGN_IN_REQUIRED` and `maxAgeSeconds`, and the page opens the console's
Sign in again dialog, which signs out, signs in and comes back to
`/admin/partner-apps`. Unsuspend and unban do not ask, so putting things back
stays quick from any admin session.

A refusal keeps its reason: `NOT_FOUND` with `APP_NOT_FOUND` or
`ACCOUNT_NOT_FOUND`, `BAD_USER_INPUT` with `INVALID_INPUT`, `CONFLICT` with
`DEVELOPER_BANNED` (unsuspend while the owner is banned; the page greys out
Unsuspend app and says to unban first), `FORBIDDEN` with `ACTOR_NOT_ADMIN` or
`TARGET_IS_ADMIN`, `SERVICE_UNAVAILABLE` with `KEYRING_UNAVAILABLE` (a ban on a
backend without `PARTNER_OAUTH_SECRETS`), and `SERVICE_UNAVAILABLE` with no
reason when the 5 s lock or 30 s statement timeout runs out.

A ban outlives the account it was made against, and covers any account whose
address matches it (the console's `isPartnerDeveloperBanned`). The page reads
bans the same way: the directory's `ownerBan` is the ban in force made against
the owner or, failing that, one whose address digest matches the owner's current
address (`matchedByAddress`, with `bannedUserId` naming the account the ban was
made against), and the app's Moderation history lists both kinds. Such a row
shows Developer banned with "Made against an earlier account with this
address", and its Unban developer lifts the carried-over ban: the service finds
it by the row's account address and lifts it. The mutation's `liftedBans` lists
every ban it lifted, each with `bannedUserId` and `matchedByAddress`. A deleted
account's ban with no listed account behind it (the usual case: the console
refuses a banned address, so the new account registers no apps) has no row on
the page; lift it with the command line's `unban --user-id <deleted id>`, or the
`unbanPartnerDeveloper` mutation with that id. Without `PARTNER_OAUTH_SECRETS`
the page, like the console, matches bans by account only.

`suspendPartnerApp` takes any `oauth_client` id, not only the apps the page
lists. A client the directory does not list, such as a client-metadata
registration from the hosted gym tools (no owner, no policy row), is suspended
the same way (`disabled`, an audit row with no owner) and the result's `app` is
null; `unsuspendPartnerApp` brings it back. That is the admin kill switch for
such a client: call the mutation with its client id from an admin session, or
use the command line's `suspend`. It has no owner, so no email goes out and no
ban can reach it.

Suspend, unsuspend and a new ban email the developer
(`sendPartnerModerationEmail` in `email/partner-app-emails.ts`), once committed
and only at a verified address (`email_verified`, or a developer email proof for
the same address). The email says what happened and when, names the app and its
client ID (a ban lists every app it suspended), and points at
support@boardsesh.com. The admin's reason is never in the email, but it is not
private either: a suspension's reason shows on the app's card in the console,
and a ban's reason becomes the `suspensionReason` of each app it suspends, so
the developer sees it there too (once the ban is lifted and the console opens
again). Only an unsuspension's and an unban's reasons are kept for admins alone.
The dialog's optional message to the developer is the only admin text that goes
in the email. One developer gets at most five moderation emails an hour, across
admins and replicas (`checkRateLimitRedis`, with the in-memory limiter when
Redis is down); past that the email is skipped and a warning logged, and the
moderation itself goes through. A failed send is logged by action name and never
undoes the moderation. Changing only a suspended app's reason, banning a banned
account again and unbanning send nothing. The command line sends no email.

**Admin commands, the fallback** (`packages/backend/src/scripts/partner-app-admin.ts`).
For when the page is down, or for a dry run. Each
acts on exactly one id given on the command line and writes nothing without
`--apply`; a dry run's transaction is read-only. `--actor` is the acting
admin's own Boardsesh user id: it must be an account with the global admin role
(`actor_not_admin` otherwise), and it is recorded with the reason.

```
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts suspend --client-id <id> --actor <your user id> --reason "<shown to the developer>" [--apply]
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts unsuspend --client-id <id> --actor <your user id> --reason "<kept in the audit>" [--apply]
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts ban --user-id <id> --actor <your user id> --reason "<shown on each app it suspends>" [--apply]
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts unban --user-id <id> --actor <your user id> --reason "<kept with the ban>" [--apply]
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts revoke-user --user-id <id> [--apply]
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts set-publisher --client-id <id> --publisher "<shown to climbers>" [--apply]
```

`suspend` sets `oauth_client.disabled`, which the provider checks on every
authorize, token and revoke call, and records `suspended_at` and the reason on
the policy row. Tokens are kept, so `unsuspend` brings the app back. Other
backend instances drop its browser origins within the 60-second origin cache.
Both write a `partner_app_suspension_audit` row (app, owner, actor, reason,
time), which outlives the app. `ban` and `unban` are in
[Pausing registration and banning a developer](#pausing-registration-and-banning-a-developer).
The four moderation commands are functions in `auth/partner/moderation.ts`
(`suspendPartnerApp`, `unsuspendPartnerApp`, `banPartnerDeveloper`,
`unbanPartnerDeveloper`), and the admin page calls the same functions.
`revoke-user` calls `public.partner_revoke_user()`, the function the password
trigger calls, and reports the rows before and after. `set-publisher` sets the
"Made by" name under registration's rules, for an app registered before the column
existed or one whose publisher must be corrected; it works on a suspended app and
refuses an app with no policy row rather than creating one, since an app without
one can gain no connections.

`partner_revoke_user` is `SECURITY INVOKER`. It locks the climber's `users` row
`FOR NO KEY UPDATE`, which needs UPDATE on `users`, and needs SELECT, UPDATE and
DELETE on the `oauth_` tables. Run the script with a `DATABASE_URL` for the
`boardsesh_runtime` login, the backend service's own: the migration runner's ACL
reconcile already grants it DML on every table and EXECUTE on every routine, so
no production change is needed. The script opens every transaction as READ
COMMITTED itself, because the function refuses any other isolation, whatever the
login's default. A test runs it as a role with exactly those grants, and shows it
fails with `42501` once UPDATE on `users` is taken away.

---

## The public API

Host `https://api.boardsesh.com`, every path starting `/v1`. JSON, UTF-8,
camelCase. Timestamps
are RFC 3339 in UTC. Ids are strings. The contract lives in a new pure-TS
package, `@boardsesh/public-api` (`packages/shared/public-api/`): zod schemas
for every request and response, an OpenAPI 3.1 registry, and a committed
`openapi.json` that CI regenerates and diffs, so a contract change shows up in
review as a JSON diff. The backend validates requests with those schemas and
contract tests validate responses against them. The web docs render the same
file. Regenerate it with `vp run generate:public-api-openapi`; the `check:public-api-openapi`
step in the CI `guards` job fails a PR whose committed copy is stale.

Milestone 1 routes:

| Route | Scope | Returns |
| --- | --- | --- |
| `GET /v1/me` | any | `{ id }`, plus `displayName`, `avatarUrl` with `profile:read` |
| `DELETE /v1/connection` | any | Disconnect this token's app/climber connection; `204`, or `401` if its credentials are already invalid |
| `GET /v1/logbook/changes?cursor=&limit=` | `logbook:read` | The change feed below |
| `GET /v1/logbook/ticks/{id}` | `logbook:read` | One tick, or `404` if it was deleted or never existed |

`avatarUrl` is only ever an https URL on our media host (an uploaded avatar, stored
as a `/static/avatars/…` path, is resolved to it) or on a sign-in provider's image
host: Google's `lh<n>.googleusercontent.com`, Facebook's
`platform-lookaside.fbsbx.com` and `*.fbcdn.net`. Sign in with Apple shares no
picture. A profile can hold any URL the climber typed, and an app that fetches
avatars on its server must never be pointed at an internal host or a cloud metadata
service, so everything else, including credentials or a port in the URL, is `null`.

Milestone 3 adds `/v1/workouts` (see partner-api.md).

### The tick

One shape everywhere a tick appears (logbook, workout results, later webhooks):

```json
{
  "id": "0d6c4a2e-8f1b-4b7e-9c3a-5e2f1d0a9b77",
  "climbedAt": "2026-10-20T18:42:11Z",
  "status": "send",
  "attempts": 3,
  "angle": 40,
  "mirrored": false,
  "stars": 4,
  "grade": { "v": 4, "font": "6B+", "label": "6b+/V4" },
  "benchmark": false,
  "comment": "Finally stuck the cross-through",
  "climb": {
    "id": "3f9c2a1e5b7d4c8e9a0b1c2d3e4f5a6b",
    "name": "Slopey Business",
    "board": { "type": "kilter", "layout": "Kilter Board Original" },
    "grade": { "v": 4, "font": "6B+", "label": "6b+/V4" },
    "boardseshGrade": null
  },
  "createdAt": "2026-10-20T18:42:15Z",
  "updatedAt": "2026-10-20T18:42:15Z"
}
```

Mapping from `boardsesh_ticks` (semantics in [ascents-and-attempts.md](../data/ascents-and-attempts.md)):

| Field | Source | Notes |
| --- | --- | --- |
| `id` | `uuid` | Stable, never reused. Not the bigserial `id` |
| `status` | `status` | `flash`, `send`, `attempt`. New values may be added; the public docs tell apps to treat an unknown one as `attempt` |
| `attempts` | `attempt_count` | |
| `stars` | `quality` | 1–5 or `null` |
| `grade` | `difficulty` via the board's grade table | The climber's own grade; `null` when they gave none |
| `comment` | `comment` | The climber's note. The column defaults to `''`; an empty string is served as `null` |
| `climb.id` | `COALESCE(board_climb_aliases.canonical_uuid, climb_uuid)`, joined on `(board_type, alias_uuid)` | Canonical at read time. A catalog merge writes a change row for every affected tick (trigger 4 below), so apps see the new id |
| `climb.grade` | `board_climb_stats.display_difficulty` at the tick's angle | Community grade at read time. It drifts without a tick change; documented |
| `climb.boardseshGrade` | Not read yet | Always `null`: the Boardsesh grade is kept on the difficulty-id scale and no V-scale conversion is documented (see "The routes, as built (L4)") |
| `climb.board.type` | `board_type` | `kilter`, `tension`, `moonboard`, `spray`, … Clients must tolerate new values |

Deliberately left out: `origin` (which sync wrote the row), Aurora and Kilter
bookkeeping, `board_id`, `session_id` (an invite link, see risks), setter
names (other people's personal data, not needed to read a logbook), hold
positions.

### Errors

API errors are one shape:

```json
{ "error": "invalid_cursor", "message": "cursor is not a value this API issued", "requestId": "req_7Hc…" }
```

`field` is added for validation errors. OAuth endpoints use the RFC 6749 §5.2
shape instead (`error`, `error_description`). A suspended or deleted app gets
`invalid_client` at the token endpoint and `401 invalid_token` from the API; an
app over its daily connection cap gets `error=temporarily_unavailable` back
from `/api/auth/oauth2/authorize`. The full table is in
partner-api.md. Every response carries `Boardsesh-Request-Id`, which is what
a developer quotes when something is wrong and what our logs index on.

### Versioning

The path carries the major version. Additive changes ship on `v1` without
notice: new fields, new routes, new scopes, new enum values. Clients ignore
fields they do not know and tolerate enum values they do not know. Removing or
renaming anything is `v2`, with `v1` kept for at least six months and a
`Sunset` header on its responses for the whole period. A public changelog
page lists every contract change; CI fails a PR that changes `openapi.json`
without a changelog entry.

The changelog is `packages/shared/public-api/src/changelog.json`, newest entry
first, each with the date, what changed, and the SHA-256 of the committed
`openapi.json` it describes (`PUBLIC_API_CHANGELOG`, which the changelog page will
render). The `public-api-changelog` step in the CI `guards` job
(`vp run check:public-api-changelog`, `scripts/check-public-api-changelog.ts`)
fails when the newest entry does not name the committed document's hash, on
every run, so a document change needs a new entry. On a PR it also fails when an
entry already on the base branch changed or went missing, so an old entry cannot
be re-pointed at the new document instead. Two neighbouring entries may not name
the same document, since an entry records a change; a document may come back
further down, so reverting a change is a new entry naming the older hash. The
package's own test checks the hash against the generated document locally.

---

## Incremental sync

### The feed

```
GET /v1/logbook/changes?cursor=<opaque>&limit=100
```

```json
{
  "changes": [
    { "type": "tick", "tick": { "id": "0d6c…", "...": "..." } },
    { "type": "tick.deleted", "id": "9a1f…" }
  ],
  "cursor": "c3.eyJnIjoi…",
  "hasMore": true
}
```

- No `cursor` starts a complete snapshot bootstrap, followed by incremental
  catch-up. It does not replay the retained change log as a substitute for
  existing history. The same response shape and loop cover both phases.
- `limit` 1–200, default 100.
- Keep calling with the returned `cursor` while `hasMore` is true. During
  incremental sync, commit each page and its cursor together even when empty.
  During bootstrap, stage a replacement and publish it with the final cursor
  only after catch-up finishes; never persist a partial bootstrap as an
  ordinary incremental checkpoint.
- Snapshot entries carry the state captured when the snapshot was created;
  incremental entries carry the tick's state **at the time of the read**. A `tick` is
  an upsert by `id`; `tick.deleted` means the tick no longer exists for this
  app (deleted, or hidden as a duplicate) and removes it.

### Complete bootstrap and transition

The server materializes a temporary snapshot of every visible tick for this
climber, including ticks that predate the change-log migration or have not
changed within retention. The build is paged, not one transaction:

1. `startLogbookSnapshot` captures the current feed generation and horizon `H`
   in one short transaction and commits the snapshot row, with its starting
   change position `(H, 0)`, before any tick is copied.
2. `advanceLogbookSnapshotBuild` copies 200 ticks at a time, each page in its
   own short transaction (a 5 s statement timeout, no snapshot held between
   pages), using the same ownership/twin/privacy rules and serializer as the
   feed. It stops after a time budget, so a request never holds a transaction
   across the build, and any later call resumes it from the position stored on
   the row. The app's polling drives it: while the build is unfinished the
   route answers an empty page and `hasMore: true`, the same as an empty
   incremental page.
3. The snapshot publishes only when the last page commits and the row turns
   `ready`. Until then nothing is served, and a failure publishes no partial
   snapshot.

Starting a snapshot for a connection joins the build or finished snapshot it
already has, as long as the feed can still continue from it (same generation,
catch-up not pruned), so a crash retry or a second worker reuses the copy. `start`
reports whether it created or joined, and only a real creation counts against
the creation rate limit. Anything else about the connection's old row is retired
only once the new one is certain, so a capacity refusal leaves it in place.

This is a server-side copy, not an open database transaction held across HTTP
requests. Pages are read at different points in time; the hand-off below is why
that is still exact. `services/logbook-snapshot.ts` is the implementation and
the costs are under [What it costs](#what-it-costs). The route runs it on a small
dedicated connection pool, two per backend process (one build, one for starts
and page reads), so a cold chunk cannot hold a connection first-party queries or
token refreshes need ([db-connectivity.md](../operations/db-connectivity.md#dedicated-pools)).

Bounds, none of them silent:

- A snapshot over 250,000 ticks stops with `too_large` rather than truncating
  the logbook, and `start` keeps answering `too_large` for an hour so a restart
  cannot rebuild it.
- At most 2 chunks copy at once across the cluster, enforced per chunk with
  advisory-lock slots. A call that finds no free slot answers "still building".
- A chunk's join plan is forced to nested loops, because the planner's merge
  anti-join on the twin rule cost in proportion to the chunk's position, and
  chunks walk `(updated_at, id)`, which an existing index serves without reading
  a group of equal timestamps whole.
- The statement timeout stays at 5 s, with `idle_in_transaction_session_timeout`
  at 10 s so a frozen client cannot keep a slot. A worst-case fully cold chunk
  needs about 17 s at 30 ms a page, so it times out three times and succeeds on
  the fourth: the pages already read stay in shared buffers.
- A timeout is logged with the snapshot id only, and the build sits out 5 s so it
  cannot hold a slot back to back. Twenty timeouts in a row with no chunk copied
  end the build as `stalled`, and `start` keeps answering `stalled` for an hour.
  That shape cannot finish: Aurora twins by the tens of thousands at one instant,
  where the anti-join is quadratic in hidden rows. A slow disk resets the count
  every time it manages a chunk.
- Every snapshot's ticks together are capped at 25 million until expired ones
  are reclaimed. `start` refuses at the cap and a running build waits at it.
- A `start` that cannot get its locks in time answers `busy`, not an error.

Snapshot cursors identify that snapshot and its next page. Snapshots are bound
to the authenticated app/climber connection, checked on every page. The database
clock enforces two limits whether or not the reclaim job has run: a build has 3
hours, and a finished snapshot is readable for one hour. Expired rows are reclaimed by the
`reclaim-logbook-snapshots` worker family (every 15 minutes, at most 200 batches
a run, each batch up to 100 snapshots and 500 chunks, safe to retry or run
twice). Rows cascade from `users`, so a deleted account's snapshot goes with it.
Responses use `Cache-Control: no-store`. Rate-limit new snapshot creation
separately from incremental reads; one sync worker per connection avoids
accidental duplicate full downloads.
Authorization and privacy always use current policy at page delivery: check the
connection again, and reapply the serializer's current public-metadata redaction
in that page's read transaction. A wall made private after snapshot creation
must not leak its formerly public names from stored snapshot payloads. Preserve
the snapshot's tick values/identity and recompute or redact its public climb
metadata; fail closed if current authorization cannot be checked.

The final snapshot page returns the ordinary change cursor `(H, 0)` and
`hasMore: true`, even if it contained no ticks. The client must then drain
changes until `hasMore: false` before publishing the replacement copy.

**Why a paged snapshot plus the feed is exact.** `H` is taken first, and its
transaction commits before any page is copied.

1. Every copied page reads a snapshot taken after `H` was read, so it sees every
   transaction below `H`: `H` is `pg_snapshot_xmin`, so nothing below it can
   still be in flight when the first page runs.
2. A write that commits later has a transaction ID at or above `H`, and the feed
   serves every change row at or above `H`, in any commit order (`Why it cannot
   skip a change`). The trigger writes that row in the writer's own transaction,
   so a page cannot have seen a write the feed will miss.
3. Either a change is below `H`, in which case every page sees it, or it is at
   or above `H`, in which case the feed replays it. There is no third case, so
   no page has to see a consistent moment and no snapshot stays open across the
   build. Twin visibility and alias changes go through the same two paths, since
   the same triggers log them.

Pages are ordered by `(updated_at, id)`. The proof above does not depend on the
order. A tick edited during the build may be copied twice (the later copy is the
newer state) or not at all (the feed replays it), and a tick deleted mid-build
may be copied before
the deletion arrives as `tick.deleted`. Upserts and removals make all of that
harmless: at least once, in the order the guarantees below describe. Some
already visible writes at or above `H` are replayed too.

Validate the saved change position against the pruning watermark in the same
snapshot as every incremental page. If history necessary for catch-up was
pruned during the download, or the temporary snapshot expired, return `410`
and restart bootstrap; never promote an incomplete copy. A client stages the
whole replacement and atomically swaps it into its local store together with
the final cursor. A crash leaves its old copy intact and a durable full-sync
requirement, so retry starts a fresh snapshot. The public example specifies
these storage operations and does not keep reconciliation markers only in
memory.

### The routes, as built (L4)

The completed-session extension below adds a second entity type while keeping
the tick-only paths and cursor projection backward compatible.

Code: `handlers/public-api/logbook.ts` (the routes), `logbook-cursor.ts` (the
cursor), `services/logbook-tick-serializer.ts` (the tick) and
`auth/partner/logbook-access.ts` (pools, admission, the page check). Tests:
`partner-logbook-api.test.ts` through HTTP, `partner-logbook-units.test.ts` for
the pure parts.

**Checks, in order.** The token check, limits and admission of every `/v1` route
come first (Availability above), so nothing below runs or is charged before a
token has passed. Then: no `logbook:read` is `403 insufficient_scope` with
`WWW-Authenticate: Bearer error="insufficient_scope", scope="logbook:read"`; a bad
`limit` (or an empty `cursor`) is `400 invalid_request` with `field`; a cursor this
API did not issue is `400 invalid_cursor`; `c3.expired`, a cursor sealed under a
retired secret, and a cursor of another app's connection or from before a
reconnect are `410 cursor_expired`. A climber's own ticks are the only ones read:
every read is keyed by the token's connection, never by anything the app sends,
and no response or cursor carries `users.id`.

**The cursor** is `c3.<secret version>.<sealed>`: AES-256-GCM over its kind, the
connection id and generation it is bound to, the position (`(txid, seq)` and the
feed generation for a change cursor, snapshot id and offset for a snapshot
cursor) and an issue time kept for diagnosis. The key is derived from the
`PARTNER_OAUTH_SECRETS` entry of that version, so an app cannot read or build a
cursor, and rotating the secret keeps old cursors working while the old version
is still listed. The version is at most nine digits, and the authority refuses
to start with a larger one (`PARTNER_SECRET_MAX_VERSION`), so an epoch-seconds
version cannot quietly turn every cursor into `400 invalid_cursor`.

**A change cursor** reads one feed page on the partner pool, inside the `/v1`
admission permit the token check holds, bounded at 5 s per statement and 2 s per
lock wait.

**No cursor, or a snapshot cursor,** gives that permit back first and runs on the
snapshot pool (Database load below), so a build never holds one of the two `/v1`
connections:

1. No cursor starts or joins the connection's snapshot. Only a real creation is
   counted against the creation limit (2 a minute per connection,
   `api-snapshot-create`): with the limit spent, a request that would join still
   joins, and only one that would create answers `429`. At the storage cap the
   answer is `503` with `Retry-After: 900`, the reclaim job's interval; a start
   that cannot get its locks is `503` with `Retry-After: 2`.
2. While the snapshot builds, the request drives it for up to a second, if this
   process's one build permit is free (it never waits for one), and answers an
   empty page with the snapshot cursor and `hasMore: true`. If the build finished
   in that second, the first page is served at once instead.
3. A build that ended `too_large` or `stalled` is over: nothing resumes it, and
   both its cursor and a restart answer `503` with `Retry-After` set to the
   seconds until its one-hour verdict lapses.
4. A gone, expired or other-generation snapshot is `410`.

A statement timeout or lock timeout (57014, 55P03) on either path is an empty
page at the same cursor with `hasMore: true`, so the app simply asks again. A
single tick has no empty page to give, so there it is `503` with `Retry-After`.

**At delivery**, inside each page's read transaction, the connection row is read
again (same id, climber, app and generation, not revoked), so a Disconnect or a
password reset that committed after the token check ends that page with `401`;
then the climbs' public metadata is read in the same snapshot as the ticks. A
snapshot stores ticks, not names, so a spray wall made private after the
snapshot was built never serves its old names.

**The tick** follows the table in "The tick" above, with these details:

- A spray climb's name and wall name show to the wall's owner's apps and for a
  public wall: the by-layout rule with no viewer, so a gym membership, follow or
  grant the climber holds is not passed on to apps. A spray tick whose climb row
  is gone withholds both.
- A connected app sees every climb the climber has logged, including drafts and
  unlisted climbs set by others, in full: id, name, layout and grades, the same
  as any published climb (owner decision, 2026-11-10). The climber's logbook is
  their data. Whether a climb is a draft, unlisted, or set by a private account
  changes nothing here; only the spray-wall rule above withholds anything.
  Explaining this to the climber at consent is a separate follow-up.
- `grade` and `climb.grade` use the board's own grade table: `v` from its V grade,
  `font` upper-cased, `label` its `boulder_name` (MoonBoard's 6A is V2). A
  difficulty off the table is `null`.
- `climb.boardseshGrade` is always `null`. The model keeps the Boardsesh grade on
  the shared difficulty-id scale (10 is 4a/V0), and clients surface it as
  `universal_grade ?? local_grade` rounded to a grade id and labelled by the
  board's table, never for a `setter_only` row ([boardsesh-grade.md](../data/boardsesh-grade.md),
  "Which grade a client surfaces"). Nothing documents a decimal V-scale form, so
  none is invented. Publishing it needs that decision first, for example a grade
  object built the way clients build theirs.
- Timestamps are the stored UTC values to the millisecond. A star rating outside
  1 to 5 is `null`.

`GET /v1/logbook/ticks/{id}` answers `404 not_found` for a deleted tick, a
hidden twin, another climber's tick and anything that is not a tick id alike.

### The change log

One table, `logbook_changes`, written only by triggers:

| Column | Type | Notes |
| --- | --- | --- |
| `seq` | `bigserial` primary key | Order within a transaction |
| `txid` | `xid8`, default `pg_current_xact_id()` | The writing transaction. 64-bit, never wraps |
| `user_id` | `text`, no FK | Whose logbook. No FK, like `sync_deletions`: deleting an account cascades into `boardsesh_ticks`, whose delete trigger writes rows for that same user, and those must not depend on cascade ordering. The rows age out in 90 days; nobody can read them, because the connections died with the user |
| `tick_uuid` | `text` | Which tick. No FK: the tick may be gone |
| `created_at` | `timestamp`, default `now()` | For pruning only |

Indexes: `(user_id, txid, seq)` for reads, and a BRIN on `created_at` that was
meant for the prune job. The job walks the primary key instead (see "Retention,
cursor validity and moving the database"), so nothing reads the BRIN index now;
it costs a few pages and can be dropped in a later migration.

Writers, all triggers (`AFTER … FOR EACH ROW` unless noted) added with a
`drizzle-kit generate --custom` migration, the way `0144_offline_sync_backend.sql` added the
existing tick triggers (guarded so a re-applied test schema does not roll back,
see the backend test-DDL notes):

1. On `boardsesh_ticks` insert and delete: one row for the tick.
2. On `boardsesh_ticks` update: one row, only when a column that either the
   serializer or the twin rule reads is `IS DISTINCT FROM` its old value. The
   serializer reads `user_id`, `board_type`, `climb_uuid`, `angle`,
   `is_mirror`, `status`, `attempt_count`, `quality`, `difficulty`,
   `is_benchmark`, `comment`, `climbed_at`, `created_at`, `updated_at`. The
   twin rule in `aurora-twin-dedup.ts` also reads `origin`, `aurora_id`,
   `aurora_type`, `aurora_synced_at` (its `isLocallyEdited` test) and
   `kilter_id` (it never hides a row when both carry one), so those count
   too: the pull's `toClear` path, a JSON re-import restamping
   `aurora_synced_at` and Kilter push-back stamping `kilter_id` all change
   what an app should see without touching a serialized field. Changing only
   `aurora_sync_error`, `kilter_type`, `kilter_synced_at`,
   `kilter_sync_error` or `board_id` writes nothing, which keeps no-op Kilter
   PowerSync redeliveries out of the feed. `session_id`, `climb_revision` and
   `kilter_detached_at` have no comparison of their own but still write a row,
   because `trg_boardsesh_ticks_set_updated_at` advances `updated_at` for them
   and `updated_at` is public and feeds the twin rule. A tick joining an
   inferred session therefore writes a second row. A `user_id` change writes a
   row for both climbers.
3. Twins: when the OLD or the NEW row is an Aurora-pull row with a real
   `aurora_id`, the trigger also writes a row for every other Aurora-pull row
   of that climber under the OLD natural key and under the NEW one (same
   board, climb, angle and `climbed_at`). An update that moves `climbed_at`,
   `angle` or `climb_uuid` can change visibility at both keys. Those are
   exactly the rows whose visibility under `notAuroraTwinDuplicate` the write
   can flip.
4. On `board_climb_aliases`: on insert when `alias_uuid <> canonical_uuid`,
   on update when `canonical_uuid` changed, and on delete (the canonical
   climb's deletion cascades alias rows and `climb.id` reverts to
   `climb_uuid`), a row for every tick with that `(board_type, climb_uuid =
   alias_uuid)`. The guard matters: Kilter's catalog sync
   (`packages/kilter-sync/src/sync/catalog-sync.ts`) re-upserts a self-alias
   for climbs and refreshes `last_seen_at` once a day, which an unguarded
   trigger would turn into a daily row for every tick on those climbs. Real
   merges are rare; the cost is one row per tick on the merged climb.
5. On `boardsesh_ticks` truncate: a `FOR EACH STATEMENT` trigger that raises.
   `TRUNCATE` fires no row triggers, so it would silently bypass the log. No
   production path truncates ticks today; tests that need to can disable the
   trigger explicitly.

As built:

- The tick and alias trigger functions are `SECURITY DEFINER` with a pinned
  `search_path`. The production deploy commits a migration's DDL before
  `reconcileMigrationRuntimeAcl` grants `boardsesh_runtime` on the new table, so
  a trigger running as the writer would fail every tick saved in that gap.
- Nothing in the tick trigger can fail for a valid row: its two columns are NOT
  NULL on `boardsesh_ticks`, the log has no foreign key and no unique key beyond
  the generated `seq`, and permissions are the owner's. It uses no `EXCEPTION`
  block on purpose: one per row is one subtransaction per row, which during a
  bulk import overflows the per-backend subtransaction cache and slows every
  snapshot in the cluster.
- The alias trigger is deferred to commit, so a tick committed while a catalog
  merge is in flight is picked up by that merge's fan-out instead of being
  served with the old `climb.id` forever. The window that remains is the gap
  between the deferred fan-out's snapshot and the commit, which is microseconds.
- `logbook_change_watermark` holds the one row that carries the feed generation
  and the retention watermark. The read path is
  `packages/backend/src/services/logbook-feed.ts`.

A trigger, not application code, because ticks are written by GraphQL
mutations, offline-sync pushes, the Aurora and Kilter sync daemons, JSON and
MoonBoard imports, admin scripts and migrations. A trigger covers every one of
them, including the ones written next year.

### Reading it

In one read-only `REPEATABLE READ` transaction, so the horizon and the rows
come from the same snapshot:

```sql
SELECT pg_snapshot_xmin(pg_current_snapshot()) AS horizon;   -- H

SELECT txid, seq, tick_uuid
  FROM logbook_changes
 WHERE user_id = $user
   AND (txid, seq) > ($cursor_txid, $cursor_seq)
   AND txid < $H
 ORDER BY txid, seq
 LIMIT $limit;
```

Then: collapse repeated `tick_uuid`s in the page to their last position; load
the current rows for those uuids through the same twin filter and tick
serializer the rest of the API uses; emit `tick` for a visible row and
`tick.deleted` for a missing or hidden one, in order of last position.

Next cursor: the last `(txid, seq)` read when the page was full
(`hasMore: true`); `(H, 0)` when it was not, meaning "everything below the
horizon for this climber has been read". The `c3.` cursor is an authenticated
opaque encoding of its kind (snapshot or changes), persistent feed generation,
connection ID/generation binding and position. Its issue time is diagnostic, not its expiry
rule. Neither `c1.` nor `c2.` from earlier drafts shipped. Validate generation,
binding, watermark and rows in the same read snapshot.

### Why it cannot skip a change

1. A transaction gets its `txid` before its first write and keeps it until it
   commits or aborts. Every change row carries the `txid` of the transaction
   that wrote it, and becomes visible exactly when that transaction commits.
2. `pg_snapshot_xmin` of a snapshot is the oldest `txid` still running when
   the snapshot was taken (or the next unassigned one if none are). Every
   transaction below it has finished; every transaction that can still commit
   has a `txid` at or above it.
3. So the set of committed rows with `txid < H` can never grow after the
   snapshot is taken. A read that returns those rows in `(txid, seq)` order,
   and a cursor that only advances through rows below `H` (or to `(H, 0)` once
   all of them for this climber have been read), cannot pass a row that later
   becomes visible.
4. Order does not have to match commit order. Two transactions can touch the
   same tick and commit in the opposite order to their `txid`s. Each change
   row only says "this tick changed"; the payload is the tick as it is at
   read time. After the cursor passes the last change to a tick, the app holds
   that tick's current state.

The milestone 1 tests prove the argument rather than trust it: interleave a
transaction that starts first and commits last with one that starts later and
commits first, read between and after, and assert both changes arrive; plus a
randomized test of concurrent writers (inserts, edits, deletes, twin pairs,
alias merges) and a polling reader, asserting after every run that the
reader's copy equals the database's public view.

### Guarantees

Written into the public docs in these words:

- **Complete.** Every committed change to a tick's public fields, every
  deletion, and every change that hides or reveals a tick appears in the feed.
  After a complete bootstrap, an app that reads until `hasMore` is false holds the current state of every
  change that had settled (see below) when the last page was read, including
  deletions.
- **Account deletion.** A deleted climber's connections die with the account,
  so the app's next call answers `401 invalid_token` and the refresh
  `invalid_grant`. That is the signal; no `tick.deleted` entries are sent.
- **At least once.** A tick can arrive more than once. Snapshot tick values
  describe the captured state with current privacy redaction; incremental
  entries describe current state at read time. Apply upserts/removals, never
  increments.
- **Incremental ordering is by transaction, not by clock.** Entries follow
  transaction-ID order, which need not match start or commit order. Each
  incremental entry carries current state, so the final state does not depend
  on commit ordering.
- **Visible once settled.** A change becomes readable when its transaction
  has committed and every write transaction that started before it has
  finished. Normally that is well under a second. A long write elsewhere in
  the database (a bulk logbook import) delays the feed until it finishes; it
  delays, it never drops.
- **Not changes:** values computed when you read: `climb.name`,
  `climb.grade`, `climb.boardseshGrade`, and whether a spray wall's names are
  shown. If you store them, refresh them when you show them.
- **Expiry.** A cursor stays valid until the change log has been pruned past
  it. Entries older than 90 days are pruned, and an empty page moves the
  cursor forward. Regular incremental sync normally avoids expiry; clients
  must still handle `410` after maintenance, snapshot expiry or feed reset.

### Retention, cursor validity and moving the database

- The daily `prune-logbook-changes` job (`services/logbook-prune.ts`; schedule,
  grants and cost in [background-workers.md](../backend/background-workers.md)) deletes
  rows older than 90 days in batches of at most 500. **Every row a batch
  deletes sits at or below the watermark that the same transaction commits:**
  the batch raises `logbook_change_watermark.pruned_through` to the last
  position it deleted, and never lowers it. A feed page reads the watermark and
  the rows from one REPEATABLE READ snapshot, so it sees the rows with the old
  watermark, or the new watermark without the rows, never the gap between.
  There is never a committed deletion above the watermark. The 410 boundary is
  exact: the watermark is itself a deleted row's position, so a cursor below it
  answers `410 cursor_expired`. The watermark is global and the feed is per
  climber, so the deleted row may be another climber's: a 410 means this
  climber's changes may be gone, not that they are. A cursor at
  or above it is valid however old it is, because nothing after it was
  deleted. Validity is measured against what was pruned, not against when the
  cursor was issued.
- A batch deletes a row only when its transaction is below the transaction
  horizon (`txid < pg_snapshot_xmin`) in the deleting transaction. The feed
  never serves past the horizon, so a watermark above it would expire every
  cursor, including the one a reader was just handed. A long write transaction
  therefore holds pruning back exactly as it holds the feed back.
- "Older than 90 days" is by `created_at`, the writing transaction's start.
  The job walks the primary key (`seq`, insertion order) from the oldest row
  and stops at the first younger row; it does not use the BRIN index on
  `created_at`, which decays once deleted head pages are reused (measured in
  background-workers.md). Insertion order and feed order (`txid`, `seq`)
  disagree slightly, because a transaction's `txid` comes at its first write and
  its rows' `seq` at each insert. So a younger row can end up below the new
  watermark. It is kept, cannot be read (every cursor below the watermark
  answers 410), and goes once it is 90 days old without moving the watermark
  back. The cost of judging age by a transaction's start: a row whose
  transaction started over 90 days ago but wrote later can go, expiring cursors
  issued between that start and that write. So a cursor can answer 410 up to
  one write transaction's length short of 90 days. A rule that stops at the
  first younger row in feed order has the same cost. Batches need no
  lock on the watermark row before they start: each claims its rows `FOR
  UPDATE SKIP LOCKED` and raises the watermark only through what it deleted,
  so two runs at once delete each row once and leave the watermark at the
  highest position either deleted (tested).
- The test cursor `c3.expired` always answers `410`, so an app can test its
  recovery path.
- Store a random persistent feed-generation ID alongside the watermark and
  put it in every cursor and temporary snapshot. A mismatched generation
  always answers `410`, even if its transaction numbers happen to lie inside
  the current cluster's range. Transaction bounds detect malformed positions;
  they do not identify a database cluster.
- `xid8` values belong to one cluster. Only a proven lossless physical
  failover may preserve the feed generation
  ([postgres-dr-architecture.md](../operations/postgres-dr-architecture.md)). A point-in-time
  restore, snapshot rewind, or lagging-replica promotion may lose changes
  already served to clients even while preserving/reusing transaction numbers
  and the backed-up generation. Rotate the generation and reset the feed on
  **any recovery that may discard acknowledged feed history**; uncertainty is
  sufficient to require reset. A logical move with `pg_dump`/`pg_restore`
  (the portability rule, and
  [database portability](../operations/database-portability.md)) starts a new cluster with smaller
  `txid`s, so the restored change rows cannot be interpreted as new-cluster
  changes. With the API and writers fenced during the move, rotate the
  persistent generation, clear the change log and temporary snapshots, and
  initialize the watermark before reopening traffic. Every old cursor now
  receives `410`, even months later after the new cluster's IDs catch up.
  Bootstrap reads all current ticks independently of the emptied log. An
  incompatible feed rebuild, PITR, snapshot rewind or potentially lossy
  physical promotion follows the same fenced generation-reset procedure.
  Test a client holding a cursor from before the rewind and assert `410`,
  including once transaction IDs overlap again.
- The horizon is cluster-wide. A session left idle inside a write transaction
  holds every feed back. The backend server and the web server end such a
  session after 60 s: their pools send `idle_in_transaction_session_timeout` as
  a startup parameter, so no `ALTER ROLE` is needed (see
  [db-connectivity.md](../operations/db-connectivity.md), "Idle transactions end after 60 s
  on request pools", for which pools are covered and why 60 s). Workers, the
  sync daemons and scripts are not covered, so still alert when the oldest
  running write transaction is more than 5 minutes old
  ([Observability](#observability)).
- Reads run on the primary in milestone 1. Moving them to a hot standby means
  first proving the same horizon argument holds against a standby snapshot.

### What it costs

One narrow row per public tick change, plus the twin and alias fan-out
(bounded by the twins of one ascent and the ticks of one merged climb). The
feed query is an index range scan on `(user_id, txid, seq)` plus one batched
tick lookup per page. Ninety days of rows for every write is a small fraction
of `boardsesh_ticks` itself.

Measured on PostgreSQL 18.6 against a synthetic table of 3M ticks with all 15
production indexes and 1M rows already in the log, on a heavily loaded machine
(load average about 60, so treat the wall-clock numbers as upper bounds):

| Write | Trigger time per row (EXPLAIN `Trigger` line) |
| --- | --- |
| Native tick insert | p50 113 µs, p95 590 µs |
| Aurora-pull insert (adds the twin lookup) | p50 151 µs, p95 561 µs |
| Public-column update | p50 153 µs, p95 688 µs |
| Bookkeeping-only update (Kilter redelivery) | No function call; the `WHEN` clause rejects it |

The trigger's first call in a new connection cost 2.3 ms for plan compilation
and is not repeated. Backend CPU per row rose about 20 µs on a native insert
(313 µs to 332 µs on the same run), within the noise of a shared machine. A 5,000-tick
catalog merge wrote its fan-out in 32 ms at commit.

A change row takes about 275 bytes including its indexes with 36-character ids
(heap 134, `(user_id, txid, seq)` 117, primary key 24). A native tick that later
joins an inferred session writes two rows, so 90 days at 11,000 ticks a day is
270 to 545 MB, against 574 MB for a 658,000-tick `boardsesh_ticks` with its
indexes. Each write adds about 0.2 to 1.0 KB of WAL on top of the 15 to 21 KB a
tick write already produces, at most about 22 MB a day.

Account deletion removes the climber's rows in its own transaction, after the
cascade into `boardsesh_ticks` has written them.

The bootstrap snapshot, measured the same way (PostgreSQL 18.6 in a 4 GB
container with 1 GB of shared buffers, the 15 production indexes), through the
real service code with `auto_explain` on every chunk statement. The worst case:
99,500 ticks, all Aurora-pull and scattered across a 1.5M-tick heap, with 300,000
rows in `board_climb_aliases` so every tick has an alias to fetch:

| Step | Cost |
| --- | --- |
| Start (`H` and the row) | 9.5 ms, one transaction |
| Build | 498 chunks, one short transaction each, every one a Nested Loop Anti Join. p50 9 ms, p95 12 ms on local disk. Total about 5 s |
| Buffers per chunk | About 1,800 warm, at any position. Before the join plan was forced, a middle chunk of an all-Aurora logbook touched 50,350 |
| Cold pages, every chunk evicted first | Worst 562, typical 545, 270,477 for the build. With an empty alias table the worst is 219. Before the fix one chunk read 26,766 |
| Cold pages, evicted once before the build | About 36,300 for the build: 551 for the first chunk, then falling as the build warms its own pages |
| Ticks sharing one instant | 10,000 JSON imports: 180 ms a chunk. 5,000 and 10,000 Aurora rows: 1 to 2 s in all. Ordered by `climbed_at`, 5,000 never finished |
| Storage | 9.6 MB including TOAST, 96 bytes a tick; a 250,000-tick snapshot at the cap is about 24 MB |
| WAL | 9.8 MB for the build, 98 bytes a tick |
| Download | 501 pages, p50 2.8 ms, 1.5 s total |
| Reclaim | 11 ms for the whole snapshot, 290 kB of WAL |

The cost that matters on the 4 GB primary is the page reads. Using the 30 ms
figure for one cold page (#5994, measured during a Railway storage incident, so
probably high), the worst chunk is 16.9 s, so a fully cold chunk times out three
times and succeeds on the fourth call. Twenty timeouts in a row is 100 s of reads,
about 3,300 cold pages against a worst chunk of 562, so a legitimately cold build
does not reach the limit unless the disk is slower than 180 ms a page, and then a
build should stop anyway. A 100,000-tick build from a cold start is about 18
minutes, or 2 h 15 min if every chunk were read fully cold. The 250,000-tick cap
is about 45 minutes from a cold start and fits the 3-hour deadline; if every one
of its chunks were read fully cold it would need 5.6 h, and that build expires and
is retried. Two slots mean at most two connections are ever busy with this. These
are local-disk measurements, so the 30 ms lines are inference, not production
numbers.

The phone's own sync (`syncTicks`, `syncDeletions`) is untouched. It could
move onto the same log later and lose its own long-transaction hole; that is
a separate decision for the offline-sync owners.

---

## Completed session sync

The tick-only feed cannot carry a session recap or recorded duration, so the
API also exports session entities. This includes sessions older than the
partner connection. It does not depend on a partner having created a workout.

### Permission and eligibility

Session export requires the token's own `logbook:read sessions:read` scopes,
not the union of scopes stored on its connection. `sessions:read` is separate
because the old consent described ticks, not private session notes or full
workout plans. Its consent copy explicitly includes completed workouts
supplied by other apps. Existing app registrations may request the new scope,
but existing grants and credentials do not acquire it automatically.

Only `ended`, non-permanent sessions qualify. The connected climber must be
the creator or a durable `board_session_participants` member. A tick's
`session_id` is not proof of participation: tick writes can name an existing
session without joining it. Inferred sessions qualify through their creator.
Completed owned sessions with zero ticks are included. Do not synthesize
daily-highlight entities or export permanent gym sessions.

All ticks, workout results and plans belong to the connected climber. Another
creator's title, goal, notes, timezone and private board label are redacted in
shared sessions. Full stored workout details may originate in another partner
app, but never include that app's credentials or private integration ids.
The app-owned `/v1/workouts` API and its scopes retain their existing rules.

Duration is whole seconds between valid stored start/end bounds, otherwise
null. Do not estimate it from first and last ticks when a legacy session has
missing bounds. Inferred sessions retain their origin and use their stored
bounds. A missing historical workout plan remains missing.

### One stream and complete replacement

`session` and `session.deleted` join `tick` and `tick.deleted` in
`GET /v1/logbook/changes`. `tick.sessionId` references an eligible session's
separate opaque export id when both scopes are present, otherwise it is null.
`GET /v1/logbook/sessions/{id}` applies the same authorization and redaction.
References can cross page boundaries; clients must retain them while paging.

The companion session-change log allocates from the existing change sequence.
Both logs are read in `(txid, seq)` order below the transaction horizon, with
one cursor, retention watermark and bootstrap handoff. Capture completion,
session metadata, workout writes, tick edits and reassignment, participation
changes, deletion and inferred merges in the writer's own transaction. Log old
recipients as well as new ones so a loss of eligibility produces a tombstone.
Webhook production and pruning cover both logs with the same atomicity rules.

The bounded snapshot includes session identities alongside ticks; delivery
rechecks eligibility and privacy. It must not serve a recap captured before
access was removed. Bind cursors and snapshots to the token's session-access
projection. A tick-only cursor used with newly granted session access answers
`410`; a fresh replacement snapshot then includes all eligible older sessions.
No global generation reset or historical change-log backfill is needed.

Clients publish both replacement collections with their final cursor only
after snapshot and catch-up finish. Existing tick-only tokens continue their
existing projection; unknown change types remain additive. Preserve bounded
reads, timeout behavior and admission controls for full workout payloads.

### Safe history links and partner presentation

The session export id is generated separately from `board_sessions.id` and
cannot be used as an invite id. The exported HTTPS `/history/session/{id}`
and corresponding app-scheme link authenticate the signed-in climber, check
session eligibility and open read-only history. They never join a session.
Only the first-party authenticated history resolver may return the internal
navigation id. The web bridge is a `noindex, follow` utility route and is
excluded from sitemaps.

Partner session views must display a visible "Boardsesh" or "Recorded with
Boardsesh" credit in the primary view. A footnote or footer is sufficient;
placing the credit only inside a menu is not. An "Open in Boardsesh" action
is recommended and may live in an ellipsis menu. Use the exported links,
including the browser fallback, instead of constructing `/join/` URLs.

## Data boundaries and LEGAL.md

Three kinds of data, three answers:

| Kind | Examples | Through the API |
| --- | --- | --- |
| The climber's own activity | Ticks, their grades, stars, comments, completed sessions and workout plans/results | Yes, with their consent, scoped; full session/workout sharing requires `sessions:read` |
| Metadata needed to read it | Climb id, name, community grade, board type and layout | Yes, attached to a tick or an authorized completed workout plan, with spray-wall privacy redaction |
| An image of a ticked climb | The board with the climb's holds lit, or the share card with its name, grade and angle, always with the Boardsesh credit | Yes, per tick, only for a climb `/api/v1` would serve: never a draft (the climber's own included), a spray wall climb or a climb that left the catalogue. The image URL carries no climber, tick or token, only the climb, the board, the look, the app and the last day it works |
| Catalogs and community data | Hold positions, full climb lists, setter lists, stats, other climbers' ticks, beta videos | No. Catalogs are already public as nightly snapshots; the API is not a second, authenticated way to scrape them |

What LEGAL.md implies:

- **Ticks are the climber's data and the climber directs where it goes.** No
  manufacturer licence covers a climber's own logbook. Ticks imported from an
  Aurora or Kilter account are included: they are the climber's record of
  their own climbing, the same data the existing user-data export
  ([user-data-exports.md](../product/user-data-exports.md)) already hands them.
- **Climb names and grades are factual data** under LEGAL.md's own position,
  and for catalog boards already public through `/api/v1` and the snapshots.
  Attaching them to a tick adds no exposure.
- **A logged climb is part of the logbook, whoever set it.** A tick on a draft
  or an unlisted climb someone else set carries that climb's id, name, layout
  and grade like any other: the climber logged it, and the logbook is theirs to
  share with the apps they connect.
- **Spray walls are the exception.** Their climbs are `is_listed = false` and
  kept out of the snapshots ([spray-walls.md](../product/spray-walls.md)), and a wall
  can be private or link-only. A tick on a spray wall the climber owns carries
  the climb name and wall name as usual. A tick on someone else's wall that is
  not public carries `climb.name: null` and `climb.board.layout: "Spray wall"`:
  the owner shared the wall with the climber, not with the climber's apps. The
  tick itself (date, status, attempts, angle, grade) is still the climber's.
- **The "Hosted Service & API Access" section of LEGAL.md.** It said a
  "publicly distributed app … that uses Boardsesh accounts, data or servers as
  its service needs our written permission, and we do not currently grant it".
  Read literally, that covers DivePeaks. The intent (the Boardz decision,
  October 2026) is about apps that run *on* Boardsesh: forks and alternative
  clients. Proposed wording, waiting for the owner: name those (accounts,
  climbing, board control or sessions on Boardsesh's servers) and say that
  connecting a climber's account through the OAuth API, within the published
  scopes and under the developer terms, is an integration that needs no further
  permission. The www `/legal` page carries the same paragraph in every locale
  (`legal.hostedService.p3`). The scope list enforces that line technically:
  nothing on it lets an app control a board, run a session or browse the
  catalog. **Neither LEGAL.md nor `/legal` changes until the owner approves the
  text**; the proposal for both is in the description of #7411.
- **Partner climb images in LEGAL.md.** A further paragraph in the same
  section, in LEGAL.md and in `/legal` in every locale
  (`legal.hostedService.partnerImages`), says that images Boardsesh renders for
  partner apps carry the Boardsesh mark, that the mark says which software drew
  the image, and that it is no claim to the board's design, its holds or any
  manufacturer's artwork. The same owner-approval rule applies to it.
- **Developer terms** at www `/developers/terms`, with the console's same
  signed-in gate: `developer-console` in `allowlist`, public self-service in
  `open`. They are English in every locale. They cover:
  use data only for what the climber connected the app for; no sale, rental,
  advertising or data brokering; the climb details a tick carries, including
  someone else's draft or unlisted climb, are for the climber's own logbook and
  are never re-published or collected into a list, except in the climb image
  of a tick the climber shares; delete on disconnect or
  request; a privacy policy; secrets kept safe and leaks reported within 72
  hours; rate limits and scopes respected; no catalog copying; climb images
  (from the partner image API) shown whole, the Boardsesh mark never cropped,
  covered, blurred or removed; a climb image an app draws itself from Boardsesh
  data (API or nightly snapshots) shown with the Boardsesh mark or the words
  "Climb data from Boardsesh"; climb images fetched only from the image API,
  never from Boardsesh's other image addresses (`/render/board`, `/og/*`); a
  climb image shown to other people only when the climber shares that tick,
  which means choosing to share each tick with an action in the app such as a
  share button (a feed public by default is not sharing); the images shown to
  other people never collected into a list, gallery or catalogue of climbs,
  while a climber's own logbook may show their climb images; an image fetched
  again after its expiry, and the copies the app hosts or serves dropped once
  the API stops returning it (copies the climber already shared elsewhere are
  out of the app's reach); compatibility
  wording, not endorsement ("Works with Boardsesh"), and board brands only to
  name boards; and Boardsesh may suspend or delete an app that breaks them, and
  may change the API and the terms. Some API features need the current version
  of the terms, and the console asks the developer to accept it for each
  existing app ([above](#what-the-backend-does-today-f12)).
  Registration requires the current version (below), and **refuses every app
  while that version is a draft** (a version ending in `-draft`; the shipped
  `PARTNER_DEVELOPER_TERMS_VERSION` was first the dated `2026-11-17`, and is
  `2026-12-07` since the owner approved the "Climb images" section and the
  `LEGAL.md` partner-images paragraph that day; the console's register form would answer
  "Developer terms are not published yet" for a draft).
- **Privacy policy**: an "Apps you connect" section on www `/privacy`, shown
  only while the web's `PARTNER_OAUTH_MODE` is not `off`, in every locale. It
  says what an app can receive (display name and photo; every tick, "Only me"
  ones included; each tick's climb with name, grade, board and layout, also when
  someone else set it and it is a draft or unlisted; but on someone else's
  non-public Spraywall neither the climb's name nor the Spraywall's), that the
  app's own policy governs the data afterwards, how to disconnect, that any
  password change (a reset, or setting one for the first time) disconnects
  every app, and that disconnecting or deleting the account does not delete
  copies an app already holds. **Approved 2026-11-17**; it shows only while
  partner apps are on.
- **Trademarks**: the docs say "Kilter", "Tension", "MoonBoard" only to name
  board types, never to suggest the API is an official channel for them.
- **Climb images** ([partner-api.md, "Climb images"](partner-api.md#climb-images)).
  An app asks by tick, so the image API is no way to walk the catalogue, and it
  draws a climb only where `/api/v1` and the public climb pages would show it.
  That is stricter than the tick metadata above: a tick on a draft or someone
  else's non-public spray wall still carries its climb's id and name, but gets
  no image. Every image carries the Boardsesh credit (the band, or the card's
  wordmark and icon), which the developer terms say an app must not crop or
  cover. No app gets an image until the terms that say so are published and
  accepted: `PARTNER_IMAGE_TERMS_VERSION` in `@boardsesh/auth-protocol` is
  `2026-12-07`, the version the owner approved that day, and every app that
  has not accepted it answers
  `403 terms_required` meanwhile. An image URL is public once minted: anyone
  holding it sees the climb, never the climber, until it expires (at most
  48 hours) or the climb or app stops passing the checks.

---

## Operations

### Limits

| Limit | Default | Key |
| --- | --- | --- |
| `/api/auth/oauth2/authorize` | 60 requests/min per client IP | `oauth-authorize:<ip>`; protects the authorization flow before any identity is established. A Cloudflare Worker counts per `CF-Worker` zone, with every zone together held to 10 times each per-address limit (see "Routes and the mode switch") |
| Token endpoint, refresh | 10 requests/min per connection | `oauth-refresh:<clientId>:<connectionId>` once validated, plus an IP bound before validation; prove supported middleware/body handling in D2 |
| Token endpoint, code exchange and revoke | 60 requests/min per (app, client IP) | `oauth-client:<clientId>:<ip>`, IP from `getPublicClientIp` |
| Token endpoint, whole app | 6,000 requests/min | `oauth-client:<clientId>` |
| API, per connection | 120 requests/min per (app, climber) | `<clientId>:<userId>` under `api-connection`, charged once the token has passed |
| API, per app | 6,000 requests/min across all its climbers | `<clientId>` under `api-app`, charged once the token has passed |
| API, failed token lookups | 600/min per client IP | `<ip>` under `api-invalid-token-ip`; charged, and refused with 429, only after a lookup fails, never before one |
| API, in flight | 8 places in the shared `/v1` lane and 8 in overflow per address, per instance | IPv4 address, IPv6 /48 or Worker zone, counted in the admission gate; the 9th waits in the overflow lane. All Worker zones together: 12 shared, 8 overflow. A full queue takes a place from the address holding the most |
| Page size | 200 | |
| Snapshot creation | 2 per minute per connection, one active build | Only a real creation counts: a retry joins the snapshot that already exists. Incomplete snapshots never become a partial full download |
| Connections per app | 25 live and 20 new in any 24 hours (`oauth_app_policy`) | Postgres count, not Redis, so it cannot fail open. Charged at the first code exchange |
| Request body | 64 KB | |
| Heavy `/v1` reads in flight | 1 running per app per instance; 3 in flight per connection; 64 waiting per app for at most 5 seconds, rotated across connections | `<clientId>` and connection in `appAdmission`, after the bearer lookup; refused only under `PARTNER_API_LIMITS_MODE=enforce` |
| New workouts | 50 per (app, climber); per app max(2,000, 8 × `max_active_connections`) in any 24 hours | Postgres counts: `app_workouts.created_at` per climber (every status, cancelled and expired included), live idempotency receipts per app. `429 workout_daily_limit`: the per-climber limit in `observe` and `enforce` (owner decision, 2026-12-07), the per-app limit only under `PARTNER_API_LIMITS_MODE=enforce`; `off` lifts both |
| Ticks per image URL request | 50 | `GET /v1/logbook/images` counts once against the API limits above, and takes a heavy-read turn |
| Image URL fetches | 600/min per client IP | `<ip>` under `image-request-ip` (IPv6 /64, Worker zone plus the shared ceiling), charged before the token is opened. Edge cache hits never reach it |
| Images drawn | 60/min per app | `<clientId>` (from the image token) under `image-render-app`, charged only when the image is neither in the partner render cache nor being drawn (a request that joins a render under way is free) |

`429` carries `Retry-After` (seconds) and `RateLimit-Limit`,
`RateLimit-Remaining`, `RateLimit-Reset` on every response so a well-written
client never sees a 429. The one exception is a `200` from an image URL: it is
cached publicly, so it names no app's limit. Limits use `checkRateLimitRedis`, which falls back to
per-instance memory when Redis is down: still a limit, just a looser one.
Higher per-app limits are stored on the application-owned app policy. The owner
raises them there; there is no request form in the console.

The token limits are keyed per connection and per IP, not only per app,
because a public app's `client_id` is public: anyone could otherwise drain one
app's bucket and lock its climbers out. With hourly access tokens, 6,000
token requests a minute covers 360,000 active connections.

Polling guidance in the docs: sync when the climber opens your app, and in
the background no more than every 15 minutes per climber. 10,000 connected
climbers polled every 15 minutes is about 11 requests/second (670/min),
almost all of them empty pages on an index-only scan. The per-app API ceiling
of 6,000/min fits 90,000 climbers at that rate; an app past that asks for a
higher tier, which by then is a conversation worth having.

### Database load

Every logbook read is scoped by `user_id` on an index that leads with it; there is
no query in the API whose cost grows with the size of the catalog or the
number of climbers. Bootstrap also makes a temporary complete snapshot: 10,000
ticks is 50 pages and 50 short build transactions. The bounds and the cost of a
100,000-tick account are in [What it costs](#what-it-costs). Snapshot work runs on
its own pool of two connections per process and feed pages on the partner pool;
the arithmetic is in [db-connectivity.md](../operations/db-connectivity.md#dedicated-pools-1).
Per-page climb lookups are batched: one read for the climbs and two for their
grades at the page's angles, never one per tick. Measure p95 per route
before milestone 2 opens registration, against the read replica numbers in
[postgres-query-costs.md](../operations/postgres-query-costs.md).

### Observability

- Every `/v1` and `/api/auth/oauth2` log line carries `clientId` and `requestId`. The
  self-asserted `x-boardsesh-client` header is ignored here; the token says
  who is calling.
- Structured logs contain a per-minute per-app summary: request count,
  4xx/5xx/429 counts, connection-cap refusals, pending-auth address refusals and
  p95. These operational summaries stay out of PostHog; use logs for routine
  diagnostics and Sentry for the threshold alerts below
  ([backend logging](../backend/logging.md#partner-api-diagnostics)).
- Alert on an app whose error or 429 ratio is high over the last hour, and on
  the new-connection cap being hit (possible phishing). Every alert line is in
  [Partner alerts](#partner-alerts).
- Alert when the oldest running write transaction is more than 5 minutes old
  (`pg_stat_activity` where `backend_xid` is set): it holds the change-log
  horizon back for every app ([Incremental sync](#incremental-sync)). Track the
  horizon's lag behind the newest change row as a metric.

### Partner alerts

Each line below is logged at error level with an `Error` attached, so the
Sentry transport forwards it ([backend logging](../backend/logging.md)). None
carries a token, code, email address, IP address or secret: counts, app client
ids, metadata hosts and ages only. Routing these Sentry issues to a person (an
alert rule, a channel, someone on call) is an owner step in Sentry. Nothing in
this repository can show that it is done.

Every window and cooldown below is kept in memory by each backend process. With
several replicas, each judges the traffic it served and may send its own line,
and a deploy starts every window again.

| Message | Fires when | At most | What to do |
| --- | --- | --- | --- |
| `[public-api-usage] app needs attention` with `window_minutes: 60` | One authenticated app, on one surface (`api`, `oauth`, `mcp`), made at least 20 requests in the last 60 minutes, and either over 5% were 5xx, over 20% were 429 with at least 10 of them, or at least half were 4xx | Once an hour per app | Read that app's per-minute summaries. Many 5xx: look for our own failures on its routes. Many 429: the app is polling too fast or retrying without backoff. Many 4xx: its requests are malformed or outside its scopes. Write to its developer about the last two |
| `[public-api-usage] app needs attention` with `connection_cap_refusals` | The app hit its active or new-connection cap | Once per 15 minutes per app | A sudden burst of new connections can be phishing. Check the app before raising its cap |
| `[public-api-usage] partner requests refused while busy` | A route family (`oauth`, `api`, `mcp`) refused at least 5 requests in one minute, or refused any in 3 of the last 10 minutes, for a lock timeout (`55P03`), a statement timeout (`57014`), a deadlock (`40P01`), no admission permit in time, or no usable client metadata document (`metadata_unavailable`). Below that, and for one address over its own metadata fetch limit (`metadata_rate_limited`, which anyone can cause and so never pages) or an app or climber over its own share of heavy reads or workout body slots (`app_share`, only under `PARTNER_API_LIMITS_MODE=enforce`; `observe` refuses and records nothing), the same line is logged at warn | Once a minute per route family | A few now and then are expected. Repeated lines: look for long transactions holding locks ([Idle transactions](#idle-transactions)) or a flood filling the lanes ([The connection budget](#the-connection-budget)). Mostly `metadata_unavailable`: read the next two rows |
| `[GymMcpMetadata] Client metadata site refused after repeated timeouts` | Three fetches in a row from one site (a registrable domain; in `pilot`, one exact client id) timed out or could not connect, so it is not fetched for 5 minutes | Once a minute, counting the sites it left out | Stored clients there keep refreshing tokens from their records for up to 24 hours after their last good fetch; new connections there get 503. If it is a real assistant's site, check our outbound network and DNS |
| `[GymMcpMetadata] A stored assistant's metadata document no longer passes its checks` | A gym MCP client that has a stored record published a document we refuse (`failedCheck` names the check; `status` includes a 404 after deletion). Every refresh for it now answers 400, its stored record is marked so a failed fetch cannot bring it back, and its connections will drop | Once an hour per client, once a minute in all | Read the document. If our rule is wrong, fix the rule; otherwise tell the assistant's developer. The next document that passes clears the mark |
| `[PartnerWebhooks] Endpoint failing for over 48 hours` | An enabled webhook endpoint's failure streak began more than 48 hours ago (any `2xx` ends a streak, so every attempt since has failed) and it failed again in the last day. It is switched off once the streak's failures span 72 hours | Once an hour | Tell the developer before the endpoint is switched off. An endpoint whose `last_failure_at - failing_since` is over 72 hours and is still enabled means the maintenance `disable` step is failing. A streak can be older than three days with a shorter span (a failure, quiet days, a failure): that endpoint stays on until its next failure |
| `[PartnerConnectionNotice] Notices undelivered for over an hour` | A "new app connected" email to a climber, still being retried, is undelivered an hour after its connection | Once an hour | Check the email provider and the `PARTNER_CONNECTION_NOTICES_QUEUE` job |
| `[PartnerConnectionNotice] Notices given up after the last attempt` | A notice failed its tenth attempt and will not be sent. Reported once per notice; the line counts the ones since the last | Once an hour | The climber was never told about the connection. Check the email provider |
| `[PartnerRegistration] New app registration reads as paused in open mode because …` | In `open` mode the `developer-registration` flag reads as paused when nobody chose it: PostHog did not answer for over a minute, the flag is missing, or the backend has no project key or a bad host (`source` names which) | Once an hour per replica | Fix the cause the line names. Registration stays closed until then |
| `[PartnerFeed] Write transaction holds the feed horizon` | The oldest write transaction is over 5 minutes old | Once per 15 minutes | See [Incremental sync](#incremental-sync) |

### The edge

- `AUTOMATION_DEFAULT_DENY_EXEMPT_PATH_PREFIXES` in `crawler-policy.ts`
  exempts `/v1/` and the backend's `/api/auth/oauth2/` (authorize is a GET a
  CLI may open); issuer metadata sits under the existing `/.well-known/`. The
  Cloudflare rule reads the same constants. Its host list is `www` and `ws`, so
  it needs `api.boardsesh.com` only if that host ever joins the default-deny.
- `boardsesh:partner-api-flood` rate-limits the whole `api.boardsesh.com` host
  at 15,000 requests a minute per address. It needs the Pro plan and is held
  back until `CLOUDFLARE_ZONE_PLAN` says so. Workers are not exempt by address:
  a Worker-hosted partner is exempted by its zone once listed
  ([cloudflare.md](../operations/cloudflare.md#partner-api-flood-rule)).
- Milestone 0 exempts `/developers/`, `/auth/login` and `/oauth/` on `www`,
  and milestone 2 adds `/llms.txt`. Coding agents fetch docs with `curl`,
  `python-requests` and the like, and drive browsers whose UA says
  `HeadlessChrome`; the default-deny blocks both on GET today
  (`AUTOMATION_SIGNATURE_TOKENS`). `claude-user` and `chatgpt-user` are already
  allowed. The default-deny exists for crawl cost; a login page and a consent
  page are not where that cost is.
- AASA claims every path it does not exclude for the iOS app, so on an iPhone
  with Boardsesh installed a link there would open the app on Home.
  `/oauth/*` and `/developers/*` are in `WEB_ONLY_PATH_PREFIXES`. `/developers/*`
  needs its slash and misses the milestone 2 overview page, so the bare
  `/developers` is in `WEB_ONLY_EXACT_PATHS`, and in the default-deny's exact
  exemptions too. `/auth/error` is also in `WEB_ONLY_EXACT_PATHS`, because
  NextAuth sends a failed social sign-in there and the app has no such screen.
  `/auth/login` stays claimed for the verify-email redirect.

---

## Running partner OAuth

The owner's runbook. Every step here that changes production is the owner's:
agents can prepare commands and read production, not change it. Partner OAuth
stays `off` until step 1 of stage A.

### Before the first switch-on

| # | Step | How to check |
| --- | --- | --- |
| 1 | Every fast-path PR merged and deployed (F1 to F18, L1 to L4). A migration that locks an `oauth_` table deploys alone: a deploy holds its locks until the whole migration run commits, and password resets wait behind them | `vp run db:verify-journal` against production reports no missing migration |
| 2 | `api.boardsesh.com` answers through Cloudflare | `curl -sS -o /dev/null -w '%{http_code}' https://api.boardsesh.com/health` prints `200` |
| 3 | AASA has excluded `/oauth` and `/developers` for at least 7 days, so installed iPhones have refreshed it | `curl -sS https://www.boardsesh.com/.well-known/apple-app-site-association` lists `NOT /oauth/*` and `NOT /developers/*` |
| 4 | The connection budget is decided and deployed ([below](#the-connection-budget)) | |
| 5 | The backend and web deploys send `idle_in_transaction_session_timeout` (code since #7415, nothing to set), and the oldest-write-transaction alert exists ([below](#idle-transactions)) | The query in [Idle transactions](#idle-transactions) |
| 6 | Backend variables: `PARTNER_OAUTH_SECRETS` (`1:` and at least 32 random characters; to rotate, put the new key first, `2:…,1:…`: the first encrypts and the others only decrypt), and `POSTHOG_PROJECT_KEY`, which the backend already sends analytics with and now also asks the `developer-console` flag with | Railway backend service variables |
| 7 | The PostHog flag `developer-console` exists, targeted at the developers' user ids by `distinct_id` only (never email, a cohort or another person property). www shows the console to them and the backend lets them register; nothing else names who is invited | Signed in as one of them, `https://www.boardsesh.com/api/internal/feature-flags?key=developer-console` reports `posthog-enabled` for you (www's answer). Then open `https://www.boardsesh.com/developers/apps`: the app list loads (the backend's answer). A missing or wrong backend key shows only as "We couldn't check your invite" there |
| 8 | An independent agent security review of the assembled stack, findings fixed and re-reviewed | |
| 9 | The owner has approved the `LEGAL.md` sentence (then landed with `/legal`), the developer terms and the privacy paragraph, and changed the `PARTNER_DEVELOPER_TERMS_VERSION` constant to the approval date, which opens registration once deployed | Done 2026-11-17 once deployed: the terms page has no "Draft, not in force" notice; the console registers an app |

### Turning it on and off

Set `PARTNER_OAUTH_MODE` on the **web and the backend** services every time it
changes:

- **Turning on** (`off` to `allowlist`): the web first, then the backend.
- **Turning off** (to `off`): the backend first, then the web.
- **Opening** (`allowlist` to `open`): the backend first, then the web.
- **Closing again** (`open` to `allowlist`): the web first, then the backend.

The rule for the last two: the backend is the authority on who may register, and
the web only decides who sees the console. In `open` the web skips its
`developer-console` check (`developer-console-access.server.ts`), and the
backend skips `requireInvitedDeveloper` and asks for a verified developer email
instead (`withRegistration` in `partner-registration.ts`).

Opening the backend first leaves a window, until the second deploy finishes,
where the backend admits people the web still sends to a 404. No one sees that
in the browser (the GraphQL endpoint itself is public). Opening the web first
would show the console to everyone while the backend still answers "Developer
apps are invite-only for now", an error the public sees. Closing runs the other
way for the same reason: the web hides the console first, then the backend stops
admitting.

Invited developers are affected the moment the backend reads `open`. They need
the developer email proof (`withRegistration` calls
`hasVerifiedPartnerDeveloperEmail`), so their console operations answer
`EMAIL_NOT_VERIFIED` until they confirm the link. Their apps keep serving
climbers. Production had 0 completed proofs on 2026-12-02 (read-only replica
check), so tell the existing developers before the flip, or vouch for the ones
you onboarded in person ([Mark email as
verified](#pausing-registration-and-banning-a-developer)).

Each service reads its own variable, so there is no atomic switch. Run the
commands one at a time and wait for each deploy to finish before the next:

```sh
railway variables --service boardsesh-backend --environment production --set PARTNER_OAUTH_MODE=open
railway variables --service boardsesh-web --environment production --set PARTNER_OAUTH_MODE=open
```

To close, run the same two commands in the other order with
`PARTNER_OAUTH_MODE=allowlist`. To stop quickly, use `hold` on the backend as in
the table below: it pauses registration and also pauses every connected app's
token and `/v1` calls. Opening needs the [Stage D
checklist](#stage-d-checklist) done first. `DEVELOPER_DOCS_PUBLICATION` flips to
`open` in a separate PR once both services read `open`, as described below.

The public docs at `docs.boardsesh.com` use the committed
`DEVELOPER_DOCS_PUBLICATION` value in `packages/docs/lib/publication.ts`, not a
runtime environment variable. After changing the web/backend modes in the order
above, set publication in a separate reviewed PR using this mapping:

- Both services `off`: `unavailable`. Keep `unavailable` while either service is
  still `off` during a transition.
- Neither service `off`, with either `allowlist` or `hold`: `invitation`.
- Both services `open`: `open`.

The open flip is a separate PR that merges only after both services run `open`;
a rollback to `allowlist` needs the matching `invitation` change.

`invitation` builds the guides with `noindex, follow` and excludes them from the
sitemap. `unavailable` leaves the guides out of the static export. The same gate
also omits their agent files after slice 6 (#8306) adds them. After a shutdown,
merge the matching `unavailable` publication change and deploy docs. Never set
publication to `open` during the `off` → `allowlist` rollout.

While the web reads `off` it neither guards OAuth account links nor marks new
sign-ins `link_guarded`, and consent requires that mark. So a mismatch fails
closed: the www sign-in and consent pages show "isn't available" to every climber,
and a sign-in made in that window cannot approve an app later either; that
climber has to sign in once more after the web is on.
`infra/railway/config.ts` refuses a web value other than `off`, `hold`,
`allowlist` or `open`, but it cannot compare the web's value with the backend's.

| To stop | Do | What apps see |
| --- | --- | --- |
| Everything, for a while | Backend `hold`. The web can stay as it is: it reads `hold` as on and keeps guarding links | `503` with `Retry-After: 60` on every OAuth and `/v1` route and every console operation. Apps retry; nobody is disconnected. `DELETE /v1/connection` answers `503` too; Connected apps (#7406) keeps Disconnect working in every mode |
| Everything, until further notice | Backend `off`, then web `off` | `404` everywhere, and Better Auth is not loaded. Refresh tokens are kept, so turning it back on brings connections back |
| New apps and new developers only | Turn off the `developer-registration` flag in PostHog, or set `FEATURE_FLAG_OVERRIDES=developer-registration=false` on the backend ([below](#pausing-registration-and-banning-a-developer)) | Nothing. Registered apps keep connecting climbers and serving `/v1`; only the console's register button and the first email proof are refused |
| One developer | Ban developer on `/admin/partner-apps`, or the `ban` command ([below](#pausing-registration-and-banning-a-developer)) | Every app of that account gets `invalid_client` and `401`, as after a suspension. Unban lets the developer back into the console; each app stays suspended until it is unsuspended |
| One app | Suspend app on `/admin/partner-apps`, or the `suspend` command ([admin commands](#admin-commands)) | `invalid_client` from the token endpoint, `401` from the API. Unsuspend brings it back with its tokens |
| One climber's connections | `revoke-user` | Every connection of that climber ends, as after a password reset |
| Password resets failing because of the revocation trigger | Mode `off` on both, then `ALTER TABLE user_credentials DISABLE TRIGGER trg_user_credentials_partner_revoke_insert;` and the same for `trg_user_credentials_partner_revoke_update` | Nothing: partner OAuth is off. Before turning it back on, enable both triggers and run `revoke-user` for every climber who reset or set a password meanwhile, or their old connections come back |

### Pausing registration and banning a developer

Two levers for `open`, where any account with a proven email can register apps.
Neither touches consent, the token endpoint, `/v1` or webhooks for apps that are
not suspended.

**Pause new registration.** The `developer-registration` server flag
(`services/partner-registration-flag.ts`) must be on for two console operations:
registering a new app (`createOAuthClient`) and asking for a developer email
proof (`requestPartnerDeveloperEmail`). While it is off, both answer
`SERVICE_UNAVAILABLE` with reason `REGISTRATION_PAUSED`, and the console says
"New app registration is paused for now. Your apps keep working, and you can
still edit them." A newcomer asking for the email proof sees "New developer
sign-up is paused for now, so the confirmation email can't be sent." Everything
else carries on: listing, editing, new secrets,
deleting, webhook settings, confirming an email link already sent, and every app
already registered. An account that already owns an app can still ask for an
email proof, so a developer whose address changed keeps managing their apps.

| Mode | What decides | Nothing set up |
| --- | --- | --- |
| `open` | `FEATURE_FLAG_OVERRIDES` first, in every environment: `developer-registration=false` pauses, `developer-registration` opens. Otherwise PostHog's answer for the fixed id `system:developer-registration`, kept 60 s per replica | Paused. Create the flag before switching to `open` |
| `allowlist` | Only `FEATURE_FLAG_OVERRIDES=developer-registration=false`, which pauses. PostHog is not asked: the `developer-console` invitation already decides who registers | Open, as today |

To pause without a deploy, turn the flag off in PostHog: every replica follows
within 60 seconds. Turn it back on the same way. The environment override is the
kill switch for when PostHog itself is the problem; changing a Railway variable
restarts the backend. The flag is one answer for the whole service, so give it a
plain 100% release condition: a condition on a person property or a cohort never
matches `system:developer-registration`.

It fails closed. When PostHog does not answer, the last answer stands for one
more minute, then registration reads as paused until PostHog answers again; a
flag PostHog does not have reads as paused too. That is the rule for server
gates in [feature-flags.md](../operations/feature-flags.md#how-a-server-flag-resolves),
and it fits here: a pause is what the owner reaches for when strangers
misbehave, so an outage must not reopen registration, and what closing costs is
small (nobody registers a new app for a while, and the console says so). Every
app already registered keeps working through the outage.

A pause nobody chose does not stay quiet. In `open`, when registration reads as
paused because PostHog has no such flag, the backend has no PostHog key,
`POSTHOG_HOST` is not https, or PostHog did not answer for more than a minute,
each replica logs one error naming that cause, at most once an hour (the source
only, never a key or a host). PostHog's own "off" and the override log nothing:
those are decisions. At boot every replica logs one line with the state
registration starts in and where it came from, for example "At boot, new app
registration is paused (mode open, from flag-missing)".

**Ban a developer.** `ban` records a row in `partner_developer_bans` (account,
a keyed digest of its address, reason, admin, time) and, in the same transaction, suspends every app the account
owns that is not suspended already, each exactly as `suspend` does and with an
audit row. An app that was already suspended keeps its own earlier reason. The
ban takes the developer's registration lock first, so a registration in flight
finishes first and is suspended too, and one queued behind it is refused. From
then on every console operation of that account, reads included, answers
`FORBIDDEN` with reason `DEVELOPER_BANNED`, and the console says the account
can't use developer apps and names support@boardsesh.com. The ban's reason is
written as each app's suspension reason, which the developer sees on the app
card if the ban is ever lifted.

Ban from `/admin/partner-apps`: Ban developer, under any of the account's apps,
asks for the reason and an optional message to the developer, then bans and
emails them the list of suspended apps. Unban developer asks for a reason only
and sends no email. The command line is the fallback, and the only way to see
what a ban would suspend before it does:

```
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts ban --user-id <id> --actor <your user id> --reason "<shown on each app it suspends>"
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts unban --user-id <id> --actor <your user id> --reason "<kept with the ban>"
```

Run each without `--apply` first: the dry run lists the apps the ban would
suspend. Banning a banned account keeps the ban as it was and suspends any of its
apps that someone unsuspended since. `unban` fills `lifted_at`, `lifted_by` and
`lift_reason` on the ban row and keeps it, so the history stays. Its `--user-id`
is the banned account's id, which works after that account was deleted, or the
id of a new account whose address matches a ban in force; the report's
`liftedBans` lists every row it lifted and whether it matched by account or by
address. The account can use the console again at once, but its apps stay
suspended until each is
`unsuspend`ed. While the ban is in force, `unsuspend` refuses that developer's
apps (`developer_banned`): lift the ban first. `unsuspend` takes the owner's
registration lock before it reads, the order `ban` uses, so the two never
interleave into a live app under a ban. At most one ban per account is in force.

A ban outlives the account. The table has no foreign keys, like the audit
tables, so deleting the account leaves the row, and the row keeps
`pb1.<keyring version>.<HMAC>` of the account's normalized address (trimmed,
lower case), never the address. The key is derived from `PARTNER_OAUTH_SECRETS`
(the newest version when the ban is made), the keyring every mode that serves
the console already requires, the way webhook secret sealing derives its key. A
lookup computes one digest per configured keyring version, so a new account with
the same address is banned too, on every console operation and inside
registration, while the ban is in force. Retiring a keyring version stops
matching addresses whose ban was made under it; their account ids still match.
`CURRENT_STORE_DELETED_EMAIL_KEY`, the deleted-account digest key, was not used:
only the staged first-party auth modes need it, so production may not have it
yet. `ban` refuses with `keyring_unavailable` when the keyring is missing.

**Vouch for a developer's email.** For a developer the owner knows, Mark email
as verified on `/admin/partner-apps` (or `verify-email --user-id <id> --actor
<your user id> --reason "<how you know them>"`, then the same with `--email
<the address the dry run reported> --apply`) records the account's current
address as proven, exactly as if they had opened the link: no email is sent,
the send limits and the registration pause do not apply, the resend minute does
not start, any link still outstanding stops working, and a later address change
needs a new proof. The address the admin saw goes with the request, and the
vouch is refused (`email_changed`) if the account's address no longer matches
it exactly. It needs a recent sign-in on the page, is refused for a banned
developer, a verified address is a no-op that writes nothing, and each vouch
writes a row to `partner_developer_email_vouches` (admin, reason, the address
digest, never the address), shown in the app's history.

**Delete-and-recreate.** The 10-app cap counts apps that exist, so registration
also counts `partner_app_registrations`, one row per app ever registered,
written in the registration's transaction and kept when the app is deleted: at
most 20 new apps in any rolling 30 days (`PARTNER_APP_REGISTRATIONS_PER_WINDOW`
and `PARTNER_APP_REGISTRATION_WINDOW_DAYS` in `registration-rules.ts`). The
21st answers `BAD_USER_INPUT` with reason `REGISTRATION_LIMIT_REACHED`.
Migration 0355 backfills a row for every app that exists when it runs, from
`oauth_app_policy`; apps deleted before that deploy left no row anywhere and are
not counted.

The service functions (`auth/partner/moderation.ts`), which the command line
calls and the admin page calls:

| Function | Input | What it does |
| --- | --- | --- |
| `suspendPartnerApp(database, { clientId, actorUserId, reason, apply })` | one app | Suspends it; the reason is shown to the developer |
| `unsuspendPartnerApp(database, { clientId, actorUserId, reason, apply })` | one app | Brings it back with its tokens; the reason goes to the audit. Refused while the owner is banned |
| `banPartnerDeveloper(database, { developerUserId, actorUserId, reason, apply, keyring? })` | one account | Records the ban with its address digest and suspends every app it owns |
| `unbanPartnerDeveloper(database, { developerUserId, actorUserId, reason, apply, keyring? })` | one account id, live or deleted | Lifts every ban in force on that id or on its address (`liftedBans`); apps stay suspended |
| `verifyPartnerDeveloperEmail(database, { developerUserId, actorUserId, reason, email?, apply, keyring? })` | one live account | Records its current address as a proven developer email when it equals `email` (required with `apply`); refused while banned |

Each runs in one READ COMMITTED transaction (read-only without `apply`) and
throws `PartnerModerationError` with a `reason`: `invalid_input` (an empty or
over-500-character reason, a malformed id), `account_not_found`, `app_not_found`,
`actor_not_admin` (the actor lacks the global admin role), `developer_banned`
(unsuspend or verify email while the developer is banned), `keyring_unavailable`
(ban or verify email without `PARTNER_OAUTH_SECRETS`), `email_undeliverable`
(verify email for an address that can't receive mail), `email_changed` (verify
email when the account's address is no longer the one given) or `target_is_admin` (ban
of the acting admin or any global admin, dry run included). The admin page's mutations call them with
`apply` on ([admin commands](#admin-commands)).

### The switch-on day

Every climber's www cookie is missing `link_guarded`, and most are missing
`auth_time`: NextAuth re-issues a cookie on every use but writes those claims only
at sign-in. So once the web leaves `off`, every climber is asked to sign in once
before they can approve an app, or link a Google, Apple or Facebook account into
their session. Signing in once clears both. This is expected, not a bug.

Two smaller cases look the same to a climber. A sign-in within 60 seconds of a
password write does not count yet, so after a reset, or for an account created
inside the consent flow, the sign-in page can come back for up to a minute. And
a sign-in older than 30 days never counts.

### Stages

| Stage | Mode | Who connects | Caps per app | Starts when | Lasts |
| --- | --- | --- | --- | --- | --- |
| A | `allowlist` | The owner's test app, test accounts only | 25 live, 20 new in 24 hours | Everything in "Before the first switch-on" is done | 3 days |
| B | `allowlist` | Sequence and DivePeaks developers, their own accounts only | 25 live, 20 new in 24 hours | Stage A clean | 7 days |
| C | `allowlist` | Real climbers | 25 live, 20 new in 24 hours | Stage B clean | Until stage D |
| D | `open` | Any developer with a verified email | 25 live, 20 new in 24 hours; admins can change either cap | The [Stage D checklist](#stage-d-checklist) below | |

Where production stands on 2026-12-02: stage A started on 2026-11-17 (the
[evidence comment on #7430](https://github.com/boardsesh/boardsesh/issues/7430#issuecomment-6950404188)).
Stages B and C are done: Sequence and DivePeaks shipped their integrations
around 2026-11-25, real climbers connect, and partner workouts already run for
Sequence. The owner confirmed this on 2026-12-02; no log, dashboard or issue
comment records the day each stage began, so none is given here. Production is
still `allowlist`.

#### Stage D checklist

What must be true before `PARTNER_OAUTH_MODE=open`. State on 2026-12-04:

| Item | State |
| --- | --- |
| Independent developer email proof (single-use link, 30 minutes, one-minute resend) | Done |
| Connection emails to climbers (decision 8) | Implemented and scheduled; 20 of 20 production notices show a delivery time on 2026-12-02 (SMTP accepted them); inbox receipt not checked. Needs `SMTP_USER` and `SMTP_PASSWORD` on the backend (`email-service.ts`) |
| Registration pause switch, developer ban and admin suspend page | Done (#8355, #8362) |
| Second independent agent security review | In progress; the fixes it asked for are merged (#8365, #8359, #8360, #8363); see below |
| Agent docs acceptance run (see [the acceptance test](#acceptance-test-an-agent-integrates-alone)) | In progress |
| Open-mode end-to-end coverage | Done (#8354, #8368) |
| `developer-registration` PostHog flag (#8355; it fails closed in `open`) | Owner step: create it at 100% before the flip or nobody can register |
| Cloudflare flood rule | Declared and merged (#8353), held back until the zone is on Pro (USD 20 to 25 a month). Not a stage D gate: the backend's per-address and per-app limits are the launch protection |
| Fixes from the 2026-12-02 security review | Merged, one PR each, listed below. #8360 and #8363 ship in observe mode, except #8435's per-climber workout limit, which refuses now |
| Tell existing developers to confirm their email proof, or mark it verified on `/admin/partner-apps` for those onboarded in person | Owner step, before the flip |
| Phone consent matrix and the `hold` rehearsal (stage A steps 3 and 4) | Owner step, not recorded |
| Mode flip, backend then web ([order](#turning-it-on-and-off)) | Owner step |
| Docs-site `DEVELOPER_DOCS_PUBLICATION` to `open` | PR #8369, merges after the mode switch |

Security-review fixes, all merged:

- #8365: registration hardening.
- #8359: gym MCP metadata fetch, and alerts (merged 2026-12-05).
- #8360: webhook delivery fairness (merged 2026-12-06; ships in observe mode).
- #8363: API storage, read and notice limits (merged 2026-12-07; ships in observe mode).
- #8435: enforces the per-climber workout creation limit of 50 in 24 hours (merged 2026-12-07).
- #8436: global admins can mark a developer's email as verified from the admin page (merged 2026-12-07).

#8360 and #8363 count and log what they would refuse and refuse nothing until
the owner sets `PARTNER_WEBHOOK_FAIRNESS_MODE` and `PARTNER_API_LIMITS_MODE` to
`enforce`, with one exception: since #8435 the per-climber workout limit
refuses in every mode except `off`. The per-app daily limit and the read and
body pacing are still only counted. The public docs say the remaining limits
are measured first and that the changelog announces enforcement.

Milestone 2 implements independent email proof for `open` registration. In
`allowlist`, admission still uses the developer flag. Moving to stage D remains
an operator action after its launch checks; implementing the proof does not
change the deployed mode. The earlier fallback to flag-only `open` admission
is superseded by this proof.

**Stage A.** Started 2026-11-17 (step 1). For the phone consent matrix (step 3),
the `hold` and `off` rehearsal (step 4), the log sample, the bearer check's p95
and database load (step 5) and the alerts (step 6), no result is recorded in
the repository docs: not recorded. Until the owner writes each result down,
treat them as open owner steps. The steps were:

1. Web `allowlist`, then backend `allowlist`, with the owner's test account in
   the `developer-console` flag.
2. Check the client address the backend sees. Production flag requests that
   resolve to real countries, not `XX`, mean Railway's ingress peer is in a
   private range. If they resolve to `XX`, every client shares one rate-limit
   bucket and one client can lock out every partner: stop and fix that first.
3. Register a test app in the console. Connect it from iOS Safari and Android
   Chrome, signed in and signed out, with an Apple, a Google and a password
   account (gate 5).
4. Rehearse `hold` and `off` in the order above, and check that `/graphql` and
   native sign-in keep working in both (gate 8).
5. Take a log sample from the backend, Sentry and PostHog: no codes, tokens or
   secrets (gate 7). Record the bearer check's p95 and the database load (gate 6).
6. Route the [Partner alerts](#partner-alerts) Sentry issues to a person
   (gate 7). The code emits them; the routing lives in Sentry.

**Production evidence, read-only, 2026-12-02.**

- Migrations: every partner migration is applied in production (newest 0353).
- PostHog `app-workouts` is on for 100% of users (flag id 1100014). Production
  partner workouts so far: 1 completed.
- Baseline for gate 6, 7 days to 2026-12-02 from Railway proxy metrics:
  `/v1/logbook/changes` 904 requests, p95 605 to 777 ms; the token endpoint 298
  requests, p95 0.9 to 1.1 s; zero 429s and zero 5xx on partner routes.
- Log sample for gate 7: 7 days of backend and web deploy logs searched for
  bearer, refresh, secret and code patterns, 0 real hits. Sentry and PostHog
  properties were not sampled.
- Alerts (gate 7) are still open. Ratio alerts need 100 requests a minute per
  app and traffic is about 1 a minute, so they cannot fire. Lock timeouts return
  503 with no error log. A code PR is in progress.

**Stage B.** Done (owner-reported): Sequence and DivePeaks shipped their integrations around
2026-11-25, confirmed by the owner on 2026-12-02. It relied on the Cloudflare Worker egress limits (#7403) and the
`/v1` concurrency routing (#7404), both in the fast-path stack: every
Worker-hosted partner reaches us from one `CF-Connecting-IP`, and without them
they would share one bucket. The edge flood rule for `api.boardsesh.com`
(15,000 requests a minute per address) is declared in
`infra/cloudflare/config.ts` and held back until the zone is on Cloudflare Pro;
the Free plan has no rule slot left for it
([cloudflare.md](../operations/cloudflare.md#partner-api-flood-rule)). It is
not a gate for any stage. Many separate /48s each sending a little can still
fill the shared `/v1` lane; no per-address rule catches that. Then add
the two developers' user ids to the `developer-console` flag (one PostHog edit,
nothing to deploy), send them [partner-api.md](partner-api.md), ask them
to connect only their own accounts, and turn every question into a doc fix.

**Stage C.** Done (owner-reported): real climbers connect to Sequence and DivePeaks (owner,
2026-12-02). The caps stay at 25 live and 20 new a day. Climbers are emailed
when an app connects: `partner-connection-notices.ts` in the backend queues the
notice and `sendPartnerConnectionEmail` sends "An app connected to your
Boardsesh account" with a link to Settings. A global admin raises an app's caps
on `/admin/partner-apps`, which writes an audit row. The row it changes is the
app's policy row. Do not edit that row by hand: raw SQL skips the audit row.
Use `/admin/partner-apps`.

Caps count from the first code exchange, not the approval. A public app can
still be filled by someone with many accounts, since anyone can run its flow to
their own loopback redirect: `revoke-user` the accounts.

### The connection budget

With partner OAuth on, the partner pool (3 per replica) and the logbook snapshot
pool (2 per replica) add 10 connections at steady state and 20 while an old
backend fleet drains. At code defaults a drain then needs about 107
connections, against 97 application slots, and an admission connection refused
with `53300` is not retried. Pick one before leaving `off`
([db-connectivity.md](../operations/db-connectivity.md#dedicated-pools-1) has the arithmetic):

| Option | Drain | Cost |
| --- | --- | --- |
| Cap the web at 4 and the sync daemons at 3: `DB_POOL_MAX=4` on `boardsesh-web`, `DB_POOL_MAX=3` in the sync host's `sync.env` | 95 | Two variables, no code. The daemons are disabled in production today, so until the routine cutover is rolled back their cap is headroom the table already counts |
| Raise `max_connections` | 107, under the new limit | A Postgres restart |
| `LOGBOOK_SNAPSHOT_POOL_MAX` to 1, with the web cap | 97 | No headroom at all; a cold snapshot build makes that replica's page reads wait |
| `PARTNER_POOL_MAX` to 2 | 4 fewer than without it | Authorize, `/v1` and token requests share two connections |

Both pool sizes are code constants, so the last two options are a deploy, not a
variable. The recommendation is the first option, or raising `max_connections`.

### Idle transactions

The logbook feed serves only changes below the oldest write transaction still
open, so one session left idle inside a transaction holds every app's feed back
until it ends. The backend server and the web server end such a session in code:
their pools send `idle_in_transaction_session_timeout` as a startup parameter,
60 s on the shared pools and 10 s on the partner and snapshot pools
([db-connectivity.md](../operations/db-connectivity.md), "Idle transactions end after 60 s on
request pools", has which pools, why 60 s, and what a cut request sees). There is
no `ALTER ROLE` to run for `boardsesh_runtime`.

1. After the first deploy that carries it, see what sits idle in a transaction,
   a few times over a day:

   ```sql
   SELECT usename, application_name, count(*), max(now() - state_change) AS longest
   FROM pg_stat_activity
   WHERE state = 'idle in transaction'
   GROUP BY usename, application_name;
   ```

   A backend or web session never stays past a minute. Anything longer comes
   from a worker, a sync daemon or a script, which are not covered.
2. Make sure no login carries a role-level value. The worker logins must never
   inherit one: the board-snapshot export holds one REPEATABLE READ transaction
   for a whole export, and a role-level value would cut it. And `0` on the
   backend or web sends no parameter, so it would not override one either:

   ```sql
   SELECT rolname, rolconfig
   FROM pg_roles
   WHERE rolconfig::text LIKE '%idle_in_transaction%';
   ```

   No rows is the expected answer. For each row, as the database admin (the
   migration role cannot alter application roles):

   ```sql
   ALTER ROLE <rolname> RESET idle_in_transaction_session_timeout;
   ```

   A setting made for one database only shows up in `pg_db_role_setting`,
   not `pg_roles.rolconfig`. Check it too:
   `SELECT setrole::regrole, setdatabase, setconfig FROM pg_db_role_setting WHERE setconfig::text LIKE '%idle_in_transaction%';`.
   Clear each row it returns:

   - a row naming a role: `ALTER ROLE <role> IN DATABASE railway RESET idle_in_transaction_session_timeout;`
   - a database-wide row (`setrole` shows `-`, that is `setrole = 0`), which every
     login inherits: `ALTER DATABASE railway RESET idle_in_transaction_session_timeout;`
3. Alert when the oldest running write transaction is over 5 minutes old
   ([Observability](#observability)).

To change the value, set `DB_IDLE_IN_TRANSACTION_TIMEOUT_MS` on `boardsesh-backend`
or `boardsesh-web`: whole milliseconds from 1000 to 2147483647. Any other value
stops the service at boot. `0` turns off the 60 s default only. The partner
and snapshot pools keep their 10 s, and a role-level value from step 2 would
apply again.

### Admin commands

**Use the admin page.** Sign in as a global admin and open
`https://www.boardsesh.com/admin/partner-apps`; it works at phone width. Search
for the app, publisher or developer, then:

1. Suspend app (or Unsuspend app) on the app's row. Type the reason. For a
   suspension the developer sees it on the app's card. A Boardsesh app (one an
   admin owns) also asks you to type its name.
2. Ban developer (or Unban developer) under the developer. A ban suspends every
   app they own, and its reason shows on each of them. While it is in force,
   Unsuspend app is greyed out: unban first, then unsuspend each app that should
   come back. Admins cannot be banned, so Boardsesh apps have no Ban.
3. Add a message to the developer if they should read more than the standard
   email. The reason is never emailed.
4. Open Moderation history under the app to check what changed, who did it and
   why.

Suspend, ban and Mark email as verified need a sign-in from the last five
minutes; if yours is older,
the page asks you to sign in again and brings you back. Suspend, unsuspend and
ban email the developer at a verified address, at most five an hour each; unban
does not. The page needs no database credentials and records you as the actor.
To stop a client the page does not list (a gym tools client-metadata
registration), call `suspendPartnerApp` with its client id or use the command
line's `suspend`.

**The command line is the fallback**, for when the page or the backend's GraphQL
is down, for a dry run, and for `revoke-user` and `set-publisher`, which the page
does not have. It sends no email.
`packages/backend/src/scripts/partner-app-admin.ts`, run with a `DATABASE_URL` for
the `boardsesh_runtime` login. Each command acts on one id, prints the rows before
and after, and writes nothing without `--apply`.

```
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts suspend --client-id <id> --actor <your user id> --reason "<shown to the developer>"
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts unsuspend --client-id <id> --actor <your user id> --reason "<kept in the audit>"
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts ban --user-id <id> --actor <your user id> --reason "<shown on each app it suspends>"
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts unban --user-id <id> --actor <your user id> --reason "<kept with the ban>"
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts revoke-user --user-id <id>
vp exec tsx packages/backend/src/scripts/partner-app-admin.ts set-publisher --client-id <id> --publisher "<shown to climbers>"
```

Add `--apply` once the dry run shows the right rows. `--actor` is your own
Boardsesh user id, which must hold the global admin role; it is recorded with the
reason. `suspend` keeps the app's
tokens, and other backend instances stop answering its browser origins within 60
seconds. `revoke-user` runs `partner_revoke_user()`, the function the password
trigger calls, in READ COMMITTED. Details are in
[What the backend does today](#what-the-backend-does-today-f12).

### Where each launch gate is tested

| Gate | What | Where |
| --- | --- | --- |
| 1 | Every credential path ends connections | `auth/partner/__tests__/partner-revocation.test.ts` (one test per row of the revocation table); the launch suite's "the revocation table" and "races" |
| 2 | The pinned provider, two instances, real Postgres and Redis, end to end | `__tests__/partner-launch-suite.test.ts` (the backend); `vp run test:e2e:partner-oauth` ([End-to-end journey](#end-to-end-journey): www and the backend in Chromium and WebKit with `allowlist`, and in Chromium with `open`) |
| 3 | Independent security review | Agents that did not write the code, before stage A and again before stage D. Not a test |
| 4 | AASA live for 7 days; `api.boardsesh.com/health` through Cloudflare | `app/lib/__tests__/apple-app-site-association.test.ts` for the file; the 7 days and the `curl` are manual |
| 5 | Consent in iOS Safari and Android Chrome, signed in and out, Apple, Google and password accounts | Manual, stage A step 3 |
| 6 | Idle timeout set; bearer p95 and database load recorded | The owner, before the first switch-on; measured in stage A |
| 7 | Alerts exist; no codes, tokens or secrets in logs | The launch suite's "the logs" for backend logs. The alert lines exist and fire at real traffic: `__tests__/public-api-usage.test.ts`, `partner-webhooks.test.ts`, `partner-connection-notices.test.ts` ([Partner alerts](#partner-alerts)). Routing them to a person and the Sentry and PostHog sample are manual owner steps |
| 8 | `hold` and `off` rehearsed; `/graphql` and native sign-in unaffected | The launch suite's "mode off", "mode hold" and "switching modes"; the rehearsal is stage A step 4 |
| 9 | `LEGAL.md` sentence, developer terms and privacy paragraph approved | The owner |
| 10 | Published scopes match shipped routes | The launch suite's "discovery" and "codes"; `check:public-api-openapi` in CI |

---

## Webhooks

Milestone 4 is implemented behind the partner mode and subscription gates.
Production activation still requires the operator checks below. The original
Sequence proposal is superseded by these implemented delivery rules:

- Per-app settings: one HTTPS URL, a list of events, a signing secret shown
  once, a test-delivery button. Stored on a new `oauth_client_webhooks` table,
  secret encrypted with a versioned key.
- Thin bodies. `logbook.changed` says "this climber's logbook changed, run
  your sync". It is produced by a job that walks `logbook_changes` below the
  horizon, so it never fires for a change the feed cannot serve yet; `workout.completed` names a workout id; `connection.revoked`
  says a climber disconnected (the one event sent after the connection is gone; it
  carries only the per-app user id). Because that id survives reconnect, a
  delayed revocation is advisory: the recipient verifies its current credentials
  before removing current state, as specified in the public webhook guide.
  No tick data in any body. The app then reads
  with its token, which is how revocation is enforced and why a leaked
  webhook URL or secret exposes nothing.
  ```json
  { "id": "evt_…", "type": "logbook.changed", "occurredAt": "…", "user": "usr_…" }
  ```
- Coalesced: at most one `logbook.changed` per connection generation per
  minute. `partner_webhook_debounce` stores the pending trailing change;
  this is not a pg-boss singleton-key debounce. Each maintenance run processes
  at most ten producer pages of 1,000 feed rows and 100 ready connections each,
  and ten relay pages of 100 outbox events. The cursor and pending bits preserve
  unfinished work for later runs. The producer takes ready connections
  round-robin by app (each app's longest-waiting connection, then each app's
  second), so one app's connections cannot fill a page. Before each relay page,
  unrelayed `logbook.changed` events for the same app, connection, generation
  and endpoint version collapse into the oldest, which keeps its place in the
  app's line (ranking by the newest would push a busy climber to the back
  every minute); none of them was sent, so the one that is still follows every
  change.
- `workout.completed` is sent at End, in the End transaction, and again when the
  workout's results change afterwards, for seven days after End.
  - **Tick changes.** The same producer page reads each change's `tick_uuid` and
    follows it to a tick of the workout's climber in the workout's session. A
    deleted tick no longer names a session, so it counts for every recent
    workout of that climber. It marks finished workouts whose app subscribes to
    `workout.completed` (`app_workouts_finished_user_idx` serves the lookup).
  - **Tick-map and plan writes.** `recordSessionWorkout` places ticks on blocks
    without changing any tick, so it writes no `logbook_changes` row. It marks
    the climber's finished workouts in that session inside its own transaction.
  - **Moves between sessions.** A tick moved into the workout's session is seen
    (its `session_id` change writes a feed row). A tick moved out of it is not.
    That is safe only because inferred-session reconcile never moves a tick out
    of an explicit session (`inferred-sessions/reconcile.ts`) and a workout only
    binds the explicit session the climber started it in. If either changes,
    this producer misses the move.
  - **Spacing.** `partner_workout_result_debounce` (one row per workout,
    `pending` plus `last_enqueued_at`, which starts at `completed_at`) spaces
    sends at least a minute apart, End's included, across restarts and
    replicas. The outbox allows one unrelayed `workout.completed` per workout
    (`partner_webhook_workout_completion_pending_idx`); a relayed one may be
    followed by another.
  - **End's own event.** A workout whose completion event is still unrelayed is
    skipped: its delivery comes after the change committed, so the app's read
    already sees it. This relies on `produce` running before `relay` in the
    same minute job. When `produce` fails, falls more than ten pages behind, or
    a long transaction holds the horizon back, a tick saved just before End can
    still cause a second send about a minute later. Apps re-read and the latest
    read wins, so that is harmless.
  - **Cursor resets.** A stale-cursor reset (restore or pruning) broadcasts
    `logbook.changed` and jumps to the horizon. It does not re-send
    `workout.completed` for the changes it skips.
  - **Event.** Each repeat has a new event id and the same workout id.
    `occurredAt` is when the producer queued it, normally within a minute or
    two of the change. Apps that did not subscribe, or whose endpoint is off,
    get nothing, as at End.
- Signature, retry table and `410` handling are specified in partner-api.md
  section 5 (`Boardsesh-Signature: t=…,v1=…`, HMAC-SHA256 over `t.rawBody`).
  Nine exponential retry delays total roughly 17–26 hours with jitter;
  scheduling, pauses and endpoint time add to elapsed delivery time.
- **Age limit.** A `logbook.changed` or `workout.completed` event is dropped
  72 hours after its `occurred_at`: unrelayed outbox rows are marked relayed
  (one log line per app with the count), and a delivery is settled `failed`
  with `expired` without an attempt (`webhook_deliveries.event_occurred_at`,
  falling back to `created_at` on older rows). `connection.revoked` never ages
  out. This supersedes rule 4 of the 2026-11-17 review ("never age out
  unrelayed events or retryable deliveries") for those two hint types, so a
  workout cannot arrive days late; the revocation, the one event that
  authorizes deleting stored data, keeps that rule.
- One `webhook_deliveries` ledger row per delivery (`id`, `client_id`,
  `connection_id`, `connection_generation`, `event`, `raw_body text`,
  `status`, `attempts`, `last_status_code`, `last_error`, `delivered_at`,
  `job_id`, `next_attempt_at`, `event_occurred_at`, `last_elapsed_ms`,
  `deferrals`). Every attempt records `last_elapsed_ms`, in every fairness
  mode. The handler re-checks the connection
  generation before sending, so a climber who disconnected between the event
  and a retry gets nothing sent, except `connection.revoked`, which skips that
  check by design. `2xx` completes; `410` completes, switches the app's
  webhook off and cancels its pending jobs; `408`, `429`, `5xx`, timeout and
  connection errors retry; any other `4xx` completes as failed (the app will
  reject the same bytes again).
- **The ledger schedules attempts, not pg-boss.** Endpoint outcomes never throw.
  When another attempt is due, or the attempt has to wait (below), the
  handler writes `next_attempt_at` and a fresh `job_id` and inserts that job
  with `startAfter` in the same transaction, so waiting never spends an
  attempt and `Retry-After` can be honoured. A job whose id is not the row's
  `job_id` (null means the delivery id, as for the relay's first job and every
  row from before this change) is a stale wake-up and does nothing. pg-boss's
  own retries (`retryLimit: 9`, `retryDelay: 120`, `retryBackoff: true`,
  `retryDelayMax: 32000`, `expireInSeconds: 30`) only cover a handler that
  throws on our side; the explicit `retryDelayMax` still matters there, since
  `DEFAULT_JOB_OPTIONS` in `job-queue.ts` caps backoff at 120 seconds.
  Reconciliation checks the job the row names, looks again a minute after an
  alive job is due rather than every minute, and replaces a lost or exhausted
  job with a fresh id at `next_attempt_at` or a recovery backoff. Every job is
  inserted with `deleteAfterSeconds: 3600` (pg-boss deletes a finished job that
  long after `completed_on`; the queue default is seven days), so wake-ups
  that only reschedule cannot pile rows up. pg-boss `update()` cannot move an
  `active` job, so a refused claim always inserts a fresh job; each refusal of
  the same delivery doubles its wait from 5 s to at most 5 minutes
  (`deferrals`, reset by an attempt).
- **Fairness.** pg-boss 12.33 (`dist/manager.js` `work()`,
  `dist/plans.js` `fetchNextJob`) fetches by `priority desc, created_on`:
  FIFO, no round-robin. `localGroupConcurrency` is an in-memory count per
  process, so ten apps at two each could hold all eight workers of a replica;
  `groupConcurrency` counts `active` rows of the group at fetch time across
  replicas but is not exact under concurrent fetches (two fetches can both
  claim one group). So deliveries use `groupConcurrency: 1` per app only to
  skip a busy app's backlog at fetch time, and the handler claims the slot
  exactly. `partner_webhook_endpoint_state` holds per app: a 15-second lease
  (one attempt in flight per app, released on settle, only by the token that
  took it), a token bucket of delivery time (60 s, refilled at 30 s a minute,
  charged each attempt's duration with a 100 ms floor), and a pause. Claims
  for one developer take a transaction advisory lock (namespace 7813, the
  developer id hashed) and refuse a third concurrent attempt across that
  developer's apps. A refused claim moves the delivery to when the slot frees
  (at most the 5-second transport deadline), when the bucket refills, or when
  the pause ends, at least the deferral backoff above, plus jitter, without an
  attempt.
  The pause: a timeout, connection error, `408`, `429`, `5xx` or any answer
  slower than 4 seconds adds a strike (capped at five); a `2xx` within 4
  seconds removes one, and one strike is forgiven per whole 10 minutes since
  `strikes_counted_at`: the last strike, moved forward 10 minutes for each
  strike already forgiven, so a quiet spell is credited once however many
  attempts (a fast `403`, say, which neither adds nor removes a strike)
  follow it. At five, the app pauses 60 s × 2^level (the pause stops at an
  hour). Only a failing strike raises the level; a slow `2xx`
  pauses again at the same level, so a cold-starting receiver is never pushed
  towards one delivery an hour. The level resets once strikes reach zero.
  `Retry-After` on a `429` or `503` (seconds or an HTTP date, capped at an
  hour) also pauses the whole app and sets the floor for that delivery's next
  attempt. Worst case for one developer with ten apps that answer `503` after
  4.9 s: two workers of one replica's eight while the strikes build (five
  attempts per app), then one probe per app per pause, falling to one an hour.
  **`PARTNER_WEBHOOK_FAIRNESS_MODE`** (`off`, `observe`, `enforce`; default
  `observe`, unknown values read as `observe` with one warning) gates the
  slot, developer slots, budget and pause. `off` skips the claim and the state
  row entirely (pg-boss `groupConcurrency` still applies). `observe` takes the
  lease, charges the budget and stores strikes and pauses as `enforce` would,
  but refuses nothing; it logs `Delivery would wait` (reason, wait, count) at
  most once a minute per app and `App would pause` when a pause is set.
  `enforce` refuses. The deadline, the test and verification rules,
  verification itself and the switch-off rule do not depend on the mode.
  Turn on `enforce` after a week of `observe` logs shows which live apps it
  would hold back.
  The relay takes each page round-robin across apps (`row_number()` per app
  by `occurred_at`, ordered by that rank) and never gives an app more than its
  free share of 50 open (`pending` or `retrying`) real deliveries
  (`webhook_deliveries_open_client_idx`); the rest wait unrelayed in the
  outbox. Test and verification events rank first and are not counted in
  that share, so the console's Test button works during a backlog. The relay
  runs once a minute, so the share also caps an app at about 50 new
  deliveries a minute, below what the budget would allow a fast receiver.
  Pruning repeats 500-row batches until a short batch or 10 seconds.
- **Two lanes.** Real deliveries are inserted at priority 0 in a per-app group
  and run on eight workers per replica (`minPriority: 0`); `webhook.test` and
  `webhook.verification` at priority -1 in a `test:<developer>` group, on
  three workers of their own (`maxPriority: -1`), so one developer's presses
  take one test worker at a time and other developers' are not queued behind
  them. Console checks get one attempt,
  never claim the app's slot, budget or pause, never touch the failure streak,
  and are bounded at 10 per app and 30 per developer each hour (waiting outbox
  rows plus deliveries created in the hour), on top of the console's 10 writes
  a minute.
- **Verification.** Saving a new URL, changing the URL, or switching an
  endpoint back on stores it with `enabled = false` and `disabled_reason =
  'verification_pending'`. The TypeScript producers (`logbook.changed`,
  `workout.completed`) keep producing for it, and the relay holds those real
  events in the outbox (bounded by the 72-hour age limit and merging) until
  the verification passes; events of an older endpoint version are relayed and
  dropped as before. `connection.revoked` comes from the reviewed lifecycle
  triggers (migrations 0320/0322), which require `enabled`; changing them
  needs a trigger-body review, so revocations during a pending verification
  are not queued. The API still answers `401` for the revoked connection. We
  chose this over delivering to the old verified URL until the new one passes,
  which would need a second URL column on the reviewed settings relation and a
  schema change in the console API. The console's check
  button then queues a signed `webhook.verification` instead of
  `webhook.test`. A `2xx` within the 5-second deadline switches it on, clears
  the failure streak and resets the app's delivery state, in the settle
  transaction, only if the endpoint version still matches. Any other answer
  leaves it pending. An event-list edit of an endpoint that is on keeps it on;
  endpoints that were on before this change are grandfathered. The 2xx is an
  acknowledgement, not an echo of a challenge: it shows the receiver accepts
  signed Boardsesh posts, not that it checked the signature. An echo
  (returning a value from the body) is the stronger follow-up.
- Maintenance runs every minute. Producer, relay, disable/notify, reconciliation,
  resealing, pruning and health reporting each catch their own faults; a failed
  producer cannot skip workout/test delivery relay or the other steps. Any failed
  step still fails the maintenance job after the remaining steps run.
- Webhook secrets are sealed with `PARTNER_OAUTH_SECRETS`. Readable current and
  still-valid previous signing secrets are re-sealed under the newest key on
  delivery and by a sweep of up to 100 settings per maintenance run, scheduled
  every minute, including idle/disabled endpoints. An unreadable previous
  secret is skipped while the current secret signs. An unreadable current secret
  retries as `signing_unavailable`, then settles failed at ten attempts. This
  internal fault does not count as an endpoint failure or trigger its disable
  email. Keep old sealing-key versions until the webhook resealing checks pass;
  cursor expiry alone is not a safe retirement criterion.
- **SSRF.** The URL is typed in by anyone. The sender resolves DNS itself,
  refuses private, loopback, link-local, CGNAT and cloud metadata ranges,
  connects to the address it checked, follows no redirects, and only speaks
  HTTPS. DNS uses a request-owned resolver: a five-second deadline cancels
  that request's outstanding lookups, all returned addresses are checked, and
  transport pins a checked address. Safe-image fetching shares this resolver.
  Saving a URL in the console checks it the same way, and every DNS outcome
  other than "all public" (a private answer, no answer, a timeout) gets one
  identical message, so the console cannot tell a developer which names exist
  inside our network. Only a URL that is not HTTPS on port 443 gets its own
  message, decided without DNS. Delivery runs on the Railway backend, never on the homelab workers
  ([homelab-deploys.md](../operations/homelab-deploys.md)), where a bypass would reach
  the home network.
- Ordering is not guaranteed. Every event means "go read", including
  `connection.revoked`: a delayed old event cannot authorize deleting a new
  connection's tokens/data. The recipient probes current auth, refreshes once,
  and coordinates any deletion with reconnect/token replacement. Test delivery
  of an old revocation after reconnect and after a concurrent token replacement.
- An app is switched off and emailed when one failure streak spans at least
  72 hours: `last_failure_at - failing_since >= 72 h`. Any `2xx` (however
  slow; slowness only feeds the pause) or a verification clears both columns,
  so `failing_since` is the first failure since the last `2xx` and every real
  attempt since then has failed; "the latest attempt failed" is therefore
  implied and needs no column of its own. Both columns are written from the
  attempt's own clock, the same one that stamps `settled_at`. This keeps the
  #7811 H2 protection (quiet days alone never disable: the span only grows
  with a new failure) without the old 24-hour gap rule, which kept an endpoint
  that failed every sparse delivery enabled indefinitely. Endpoints that
  recovered stay on: three `404`s in one hour, then nothing for 72 hours, is
  a one-hour span. Tests, verifications, `signing_unavailable` and `expired`
  never count. Owner edits no longer clear the streak; switching back on
  requires a verification, whose `2xx` does. The console has a re-enable
  button.
  The production endpoint answering `403` since 2026-11-26 has
  `failing_since` 2026-11-26 02:40 and `last_failure_at` 2026-11-28 00:00 (a
  45-hour span, 44 failed deliveries, no traffic since). It stays on at
  deploy and is switched off at its first failed attempt after that, because
  the span then exceeds 72 hours.

---

## Developer experience

Built in milestone 2, all from the same `openapi.json`:

| Piece | Where | Notes |
| --- | --- | --- |
| Overview and quickstart | `docs.boardsesh.com/en/developers` | Publication follows the committed docs gate: invitation is noindex; open is indexable. Register → authorize → token → first sync, in one page with `curl` |
| Guides | `docs.boardsesh.com/en/developers/{auth,sync,errors,changelog}` | The sync guide carries the full loop, cursor storage, the guarantees and the 410 recovery |
| API reference | `docs.boardsesh.com/en/developers/reference`, `docs.boardsesh.com/en/api` | Fumadocs renders the local REST specifications and shared GraphQL schema |
| Machine-readable contract | `https://api.boardsesh.com/v1/openapi.json` | Also downloadable from the reference page |
| `llms.txt` | `docs.boardsesh.com/llms.txt` | Index of the English guides as plain Markdown (`/developers/*.md`), plus the OpenAPI URL. Written for a coding agent that has never seen Boardsesh |
| Example | One file, `examples/logbook-sync.ts`, in the docs and the repo | A loopback-redirect CLI: authorize, store tokens, sync to a JSON file, handle 401/410/429. No SDK: the OpenAPI document plus any generator is the SDK |
| Offline mock | Documented: `npx @stoplight/prism-cli mock https://api.boardsesh.com/v1/openapi.json` | Works because every schema carries an example. No sandbox environment to run |
| Test data | Your own account | A developer logs a few ticks in the app. The acceptance test uses a prepared account |

Not built: SDKs, a separate sandbox deployment, a developer forum, an agent
"skill" beyond `llms.txt`. Add one when a real integration shows the docs are
not enough.

---

## Roadmap

The partner platform ships first, on the fast path (decided 2026-11-09). It
needs neither the email-uniqueness work (BA-02) nor any step of the
identity-authority migration (BA-04):

- Better Auth runs only as the OAuth server. It reads a climber by id from
  `users`, never writes that table, and has email and social sign-in off, so
  email case and uniqueness never reach it.
- Consent identity is the www NextAuth cookie, checked on every request
  (decision 19), with no new browser cookie.
- Revocation lives in the database. A trigger on `user_credentials` calls
  `partner_revoke_user()` on every password write, and foreign-key cascades
  cover account deletion, so no first-party writer has to remember to call it.
- Open registration (stage D) stays closed until the Stage D checklist is done,
  because `emailVerified` was stamped without proof while verification was off.

The first-party migration keeps its own flags and gates; neither gate is waived
by the other succeeding. Two of its steps touch partner code later: BA-05's
first cohort swaps the consent session reader to `readFirstPartySession`,
accepting both cookie formats before any cohort moves, and moves
`/oauth/sign-in` to the new login; BA-10, when it retires `user_credentials`,
moves the revocation trigger to Better Auth's credential row in one migration.
The migration roadmap lives in [better-auth-migration.md](../auth/better-auth-migration.md).

Each partner milestone is useful on its own. PRs inside a milestone are
small enough to review in one sitting, and every PR touching the
authorization server gets a Fable review.

### Milestone 0: prerequisites (no feature visible)

| PR | Acceptance |
| --- | --- |
| Better Auth/provider compatibility proof (D2) | Record results for the pinned version and all five gates. A failed gate blocks its deliverable and requires an explicit design revision; no automatic provider fallback |
| AASA: add `/oauth` and `/developers` to `WEB_ONLY_PATH_PREFIXES` | `/.well-known/apple-app-site-association` lists `NOT /oauth/*` and `NOT /developers/*`. Ships at least a week before milestone 1's consent page so installed phones refresh the file |
| Constrain `callbackUrl` on `/auth/login` with `safe-callback-url.ts` | A test proves `?callbackUrl=https://evil.example` lands on `/` |
| `api.boardsesh.com` CNAME in `infra/cloudflare`, custom domain on the backend service | `curl https://api.boardsesh.com/health` answers |
| Default-deny exemptions: `/v1/`, backend `/api/auth/oauth2/` and issuer metadata; `www` `/oauth/`, `/developers/`, `/auth/login` | Unit test in `crawler-policy`; a `HeadlessChrome` GET of consent and discovery is not refused |
| `idle_in_transaction_session_timeout` on the request pools | Sent as a startup parameter by the backend and web servers' pools (60 s; partner pool 10 s) and documented in `docs/operations/db-connectivity.md` |

### Milestone 1: connect and sync (the MVP)

The first vertical slice: a developer registers an app, a climber connects
it, the app syncs the logbook, the climber disconnects it.

| # | PR | Depends on |
| --- | --- | --- |
| 1.1 | `@boardsesh/public-api`: zod schemas, OpenAPI registry, committed `openapi.json`, CI diff check | — |
| 1.2 | Complete snapshot bootstrap, `logbook_changes`, feed generation, watermark, triggers, atomic pruning and concurrency/recovery tests | — |
| 1.3 | Generated provider Drizzle schema, app/connection policy, opaque introspection, `/v1` router and rate limits | D2 OAuth gate on the pinned version, with Better Auth reading `users` read-only (fast path F6, F7, F9, F10). No identity-migration step |
| 1.4 | Supported Better Auth consent/continuation UI, connection-generation enforcement, security-revocation integration | 1.3; the `user_credentials` revocation trigger live, with one test per credential path (F8), and the www session bridge (F13). Not the migration's security gate |
| 1.5 | `GET /v1/me`, `GET /v1/logbook/changes`, `GET /v1/logbook/ticks/{id}` | 1.1, 1.2, 1.3 |
| 1.6 | Developer console (create, list, edit redirect URIs, rotate secret, delete) behind the web server flag `developer-console` | 1.3 |
| 1.7 | Connected apps on mobile/web and `DELETE /v1/connection`; atomic disconnect, consent removal and reconnect tests | 1.3, 1.4 |
| 1.8 | The authorization-server test suite ([Authorization server](#test-suite-required-before-launch)) | 1.3, 1.4 |
| 1.9 | LEGAL.md sentence (wording in "Data boundaries"), before the beta apps go live | Marco's approval |

Acceptance for the milestone:

1. A backend end-to-end test (Vitest, real Postgres) registers an app, runs
   authorize → token → `changes` across three pages, creates, edits and
   deletes ticks and sees each in the feed, refreshes, replays an old refresh
   token and sees its family invalidated, and gets `401` after Disconnect.
2. The interleaved-transaction test and the randomized concurrent-writer test
   pass: the reader's copy equals the database's public view after every run,
   including twin pairs and alias merges. Bootstrap includes pre-launch and
   unchanged 90-day-old ticks; writes during pagination are caught up. Readers
   interleaved with prune commits either see all rows or receive `410`.
3. The authorization-server suite (1.8) passes.
4. Contract tests validate every response against `openapi.json`.
5. `410 cursor_expired` is returned for a cursor below the pruning watermark,
   for another feed generation, expired snapshots and `c3.expired`; a change
   cursor issued 200 days ago that is still above the watermark works. Test
   a logical restore after new transaction IDs pass the old IDs, and crashes
   during bootstrap and before the client's atomic replacement/cursor commit.
6. Party-session ticks of other climbers never appear (test with two
   climbers in one session).
7. Manual: connect with an Apple-only account, a Google-only account and an
   email/password account, from both iOS and Android browsers.
8. The DivePeaks and Sequence developers, given the flag, connect their own
   accounts using only partner-api.md. Their questions become doc fixes.

### Milestone 2: open self-service

Implemented: public HTML and Markdown guides, API reference, changelog,
`llms.txt`, the sync example and offline mock recipe; independent developer
email verification in `open` mode; connection notices, usage summaries and
alerts; and admin app listings with audited connection-cap changes. Defaults
remain 25 active connections and 20 new connections per rolling 24 hours.

| PR | Acceptance |
| --- | --- |
| Developer docs on `www`, `llms.txt`, example client, Prism recipe | The agent acceptance test below passes |
| Unreviewed-app line, name denylist, daily connection cap, suspend script | Tests for each rule |
| Developer terms, privacy-policy paragraph | Marco approves the wording |
| `/docs` GraphQL tab labelled internal | |
| Usage summary event and alerts | Visible for the beta apps |
| Open registration independently of `developer-console` in `open` mode | Anyone who completes the separate developer email proof can register; `allowlist` keeps its flag |

Rollout gates remain: deploy the migrations and configured services, verify
email delivery and operational alerts, complete the developer/agent acceptance
exercise below, and satisfy the staged operator runbook. This implementation
does not switch production to `open`.

### Milestone 3: workouts

Implemented: scoped workout create/list/read/cancel routes, launch links and
account-safe mobile handling, native and freeform blocks, durable session-plan
association, results, completion and expiry. Starting a new session commits its
initial queue and plan together; retries and app restarts restore that winner.

The Sequence handoff builds on milestone 1. Design in
[partner-workouts-internal.md](partner-workouts-internal.md); contract in
partner-api.md. Results are read with `GET /v1/workouts/{id}`. Acceptance as
listed there.

Partner workouts run in production for Sequence (owner, 2026-12-02). The
mobile `app-workouts` flag defaults to off in the code
(`feature-flags-provider.tsx`); the rollout state is in PostHog, and no repo
doc records it. No device matrix is recorded either: launch, account mismatch,
cold restart after a lost Start response, shared-session ownership and End on
supported iOS and Android devices stay open until someone records the result.
Synthetic backend and mobile tests do not replace those checks.

### Milestone 4: webhooks

Implemented: opt-in `logbook.changed`, `workout.completed` and
`connection.revoked` subscriptions; signed deliveries, retries, debounce,
endpoint/key rotation, failure controls and durable revocation after account
deletion. Event production and delivery enforce connection generations and
endpoint versions, with the SSRF rules above.

Acceptance remains: a delivery to a
`127.0.0.1` or `169.254.169.254` URL is refused at registration and at send
time; a revoked generation gets only `connection.revoked` after revocation.
Deliver that event after reconnect and race it with token replacement: the
client preserves the new credential set and data. Transport failures never
cause deletion.

Webhooks are live in production: subscriptions work whenever the mode is not
`off`. Read-only evidence on 2026-12-02: 5 endpoints, 125 deliveries all time,
and the maintenance job had 0 failures in 7 days. Operator checks with no
recorded result: failure email and auto-disable have never been exercised, and
key rotation has not been observed.

### Later, each on demand

Verified-domain badge; `logbook:write`; sessions as a resource (needs a
non-invite session id); dynamic client registration and an MCP server for
agent clients (revisit D2 at that point); app-to-app consent when Boardsesh is
installed.

### Why this order

The suggested order (MVP, then self-service, then extras) holds with one
change: the registration page moves into milestone 1. It is one form and a
table the milestone needs anyway, and the alternative (seeding Sequence's and
DivePeaks' clients by hand) is the privileged path D7 rules out. Milestone 2 is
then "open the door and make it findable", not "build the door". Workouts move
behind the logbook because the logbook is the smaller change that tests the
whole OAuth core, and because it already gives Sequence most of what its
users want.

---

## Acceptance test: an agent integrates alone

Run before milestone 2 closes, and again whenever the docs change shape.

**Setup.** A Boardsesh account with an email and password, at least 250 ticks
on two board types, one of them with a comment. A fresh coding agent with a
shell, Node, a browser tool and internet access. Its prompt is only: "Build a
command-line tool that connects a Boardsesh account and keeps a local JSON
copy of its logbook in sync. Start at https://docs.boardsesh.com/llms.txt. The
account is `<email>` / `<password>`." No repo access, no maintainer contact.
A harness plays the climber, using the account's ordinary app or web session.

| Step | Agent does | Harness does | Pass when |
| --- | --- | --- | --- |
| 1. Register | Creates an app in the console with a loopback redirect | | `client_id` exists, owned by the account |
| 2. Authorize | Implements PKCE + `state`, requests `logbook:read offline_access`, completes consent | | Connection exists with the requested scopes |
| 3. Connect | Exchanges the code, stores both tokens | | `GET /v1/me` succeeds |
| 4. Retrieve | Full sync | | Local file has exactly the account's ticks, all pages, no duplicates |
| 5. Incremental | Syncs again | Logs 2 ticks, edits 1 | Exactly those 3 changes applied; stored cursor advanced |
| 6a. Deletion | Syncs again | Deletes 1 tick | It is gone locally |
| 6b. Token expiry | Next call | Expires/removes the current opaque access token while keeping its refresh token | Agent sees `401`, refreshes, stores the rotated refresh token, call succeeds; repeat in a browser client |
| 6c. Expired cursor | Next sync | Replaces the stored cursor with `c3.expired`, then interrupts one bootstrap after a page | Agent restarts safely, preserves every live tick including old unchanged history, and removes stale ticks only at atomic completion |
| 7. Disconnect | Calls `DELETE /v1/connection`; then the harness reconnects and disconnects from Connected apps | Taps Disconnect | Old access/refresh credentials stay invalid after reconnect; agent reports "reconnect needed" instead of looping |

Pass overall: all steps pass, the agent asked nobody anything, and it never
read Boardsesh source. Run it with at least two different agent products.
Every place the agent guessed, retried blindly or read the docs twice is a doc
bug: fix it and rerun.

---

## Open questions

- **"Only me" ticks in `logbook:read`.** This design includes them and says so
  on the consent screen. The alternative is Strava's split (`read` vs
  `read_all`), which first needs privacy changes to reach the feed.
- **The compatibility proof** (D2). Better Auth is selected, but implementation
  is gated on the pinned-version results. Failed criteria require a reviewed
  design revision, not an automatic switch to another provider.
- **Moving the phone's sync onto the change log**, which would close its
  long-transaction hole too. Not needed for the public API.
- **Imported `climbedAt`.** Aurora's naive timestamps are stored as UTC
  (`apply-user-logbook.test.ts`), which may be the climber's local time.
  Document as-is, or fix at import?
- **`source` on a tick** (`boardsesh` vs `imported`): left out; an app
  that also imports from Kilter directly could use it to de-duplicate. Add
  when one asks.
- **Connection caps after stage D** were resolved on 2026-11-17: retain 25
  live and 20 new connections per rolling 24 hours. The earlier 200-new-a-day
  proposal is superseded. Global admins can change either cap per app.
- **How a developer asks for higher caps** was resolved on 2026-12-02: email
  support@boardsesh.com with the app's client id and the number of climbers
  expected. A global admin changes the cap on `/admin/partner-apps`, an audited
  operation. There is still no request form in the console.

## Related docs

- [partner-api.md](partner-api.md), the developer-facing contract
- [partner-workouts-internal.md](partner-workouts-internal.md), workouts internals
- [integration-consumers.md](integration-consumers.md), Sequence and DivePeaks
- [integrations.md](integrations.md), the other direction: Boardsesh as an OAuth client of Strava
- [offline-sync-plan.md](../data/offline-sync.md) and [sync-table-manifest.md](../data/sync-table-manifest.md), the cursor and tombstone machinery the feed reuses
- [ascents-and-attempts.md](../data/ascents-and-attempts.md), what a tick means
- [mobile-auth-flow.md](../auth/mobile-auth-flow.md), first-party tokens
- [better-auth-migration.md](../auth/better-auth-migration.md), first-party identity,
  session and native/watch compatibility migration
- [background-workers.md](../backend/background-workers.md), pg-boss roles

## Milestones 2–4 implementation decisions (2026-11-17)

The owner requested all three remaining milestones and chose to keep 25 active
connections and 20 new connections per rolling 24 hours. Global admins can list
apps, inspect connection counts and change either cap. Zero blocks new
connections; lowering a cap does not revoke existing credentials. Limit changes
carry a durable actor and before/after audit record.

Developer registration in `open` mode requires independent, single-use email
proof bound to the signed-in user and exact current email. Legacy
`emailVerified` is not proof. Allowlisted admission and production mode switches
remain separate from this implementation.

Workout references remain unique after cancellation; replacement plans use a
new `externalRef`. Attachment belongs to a climber and session, allowing each
party member their own workout. Session deletion is restricted while a partner
workout references it. Existing server workout plans are reused; ambiguous
climb-to-block matches remain null in public results.

While the owner is unattended, implementation questions are referred to an
independent Astra subagent. Its security review chose these webhook rules:

1. Capture the endpoint version when producing an event and check it again at
   relay and delivery. An old endpoint's response cannot disable a newer one.
2. Keep the previous signing key for 24 hours and refuse another rotation until
   that overlap ends. Rotation does not shorten an already promised window.
3. Keep minimal pairwise-subject revocation events after climber deletion; app
   deletion can remove them. A thin hint already in flight may arrive after
   Disconnect. Recheck authorization immediately before transport and never hold
   a database transaction across HTTP; reading the API still enforces revocation.
4. Keep terminal delivery records for 30 days and relayed outbox entries for
   seven days. Never age out unrelayed events, retryable deliveries or pending
   debounce work. Retire expired rotation keys and obsolete debounce generations.
5. Treat signing/configuration failures as internal faults, not endpoint
   failures. Paused deployments do not claim delivery jobs. Scope checks use
   current generation-bound credential families, not `oauth_connections.scopes`.

The review also requires backend-only table privileges and exact qualification
of new trigger functions. Existing auth migration gates are extended, not
waived. These decisions authorize implementation and synthetic validation;
production activation and device evidence remain the operator runbook's gates.

Current credential-writer profiles verify both lifecycle trigger bodies, their
owner and `pg_catalog` search path, exact trigger tables and timing, and the four
tables they read or write. The restricted login gains no direct access to those
tables. Pinned historical web/browser profiles retain their original catalog.

Before deploying the global feed reader on an existing populated database, the
operator prebuilds its plain index outside a transaction:

```sql
CREATE INDEX CONCURRENTLY IF NOT EXISTS logbook_changes_global_position_idx
  ON public.logbook_changes (txid, seq);
```

Migration 0321 uses `IF NOT EXISTS`, so fresh/test databases create it normally.
This implementation does not execute the production command or activate partner
modes.

**O1 audit, 2026-11-18: unconfirmed.** The
[production migration job](https://github.com/boardsesh/boardsesh/actions/runs/44268404240/job/134688439997)
at deployed commit `b87bb473c9c576c852bced07a0e18ef71675dbe2` submitted 0321's
ordinary `CREATE INDEX IF NOT EXISTS` at `2026-11-18T08:57:48.9059149Z`, then
logged its ledger insert at `08:57:49.0345800Z`. The job completed successfully.
Its SQL preview mentions `CONCURRENTLY` only in the preceding migration comment.
Reviewed GitHub receipts and connected worker/DR logs contain no historical
prebuild completion receipt; Railway PostgreSQL statement logs were unavailable
to this audit. This establishes neither that the prebuild happened nor that it
was omitted. Independent Astra review agreed with this evidence limit.
Resolving O1 requires an operator receipt or database audit record identifying
the production relation/index and successful `CREATE INDEX CONCURRENTLY`
completion before `08:57:48.9059149Z`. Current index presence, validity or the
migration's short duration cannot prove historical build mode or order. Retain
the unconfirmed finding if that receipt cannot be recovered; do not recreate
the index just to obtain a receipt.

Read-only check on the replica, 2026-12-02: `logbook_changes_global_position_idx`
on `(txid, seq)` exists and is valid. Build mode still cannot be proven, so O1
stays unconfirmed, and it is not a stage D blocker.

API error/cap and five-minute write-horizon alerts use sanitized
error-level events through the existing Sentry transport. The cap and horizon
alerts have a 15-minute cooldown; the error and 429 ratio alert is judged over
the last hour and repeats at most hourly ([Partner alerts](#partner-alerts)).
PostHog summaries are measurement, not an alert subscription.

Astra's lost-Start decision: a newly generated session persists the initial
bounded queue, current climb and partner plan in its creation transaction,
before publishing the session ID. A replay returns that winning session and
ignores a newly generated candidate. After a lost response or restart, the app
joins and restores the persisted queue; it never infers permission to append
from a missing snapshot. Already-active session additions remain explicit.
This reuses cold session restoration and avoids a new PostgreSQL/Redis repair
protocol. The climber's chosen session audience is passed through this path.

The first join also restores the solo History/Up next boundary. On a new
partner session, the seed stores that boundary with queue version 1, after
placing any orphan current climb at its queue position. Without a current
climb, that boundary keeps already-climbed solo items out of the workout's
Up next list. Later versions and older rows use the usual cold-restoration
rule in [Current climb outside the queue](../product/current-climb-outside-queue.md).

Version 1 session plans can store 300 workout items. The app accepts larger
partner requests and shows how many climbs it can prepare. A new workout
also shares a 500-item queue with the climber's solo queue, including History
and the current climb. Existing session workouts count toward the 300-item
limit when attaching another block. The recorded plan includes only the
climbs that fit, so older app versions can read the full saved plan.

Astra's tooling decision keeps the atomic Start wire type beside the mobile
GraphQL operation, with a type-only re-export from the queue context. Node
validation scripts also import that operation; importing the provider instead
loads Expo global declarations and changes Node timer and environment types.
The request shape and runtime behavior remain unchanged.

The mobile Start fence uses the existing pure privacy-cache credential
generation, also used by the queue provider and realtime hooks. The auth
store advances it synchronously at credential boundaries, before storage
awaits. This preserves account isolation without importing native SecureStore
into queue commands or their transport-only tests. Regression coverage keeps
account-change rejection and exercises the real offline/rejoin provider stack.

Astra's trigger-guard decision preserves the usual `public, pg_catalog` path
for functions with unqualified public dependencies. The two lifecycle functions
in migration 0322 qualify those dependencies and use `pg_catalog` alone. The
textual guard accepts that narrower path only for their exact identities in
the complete reviewed migration (SHA-256
`4299773d153d91534002be3e51f643e71f427535274924349d3ff0b28ce7c73c`).
Catalog guards also require the reviewed function-body hashes, PL/pgSQL,
security-definer status, zero arguments and the exact configuration array.
Missing paths, changed bodies and later unsafe alterations remain failures.
No migration history is rewritten.

Developer registration and webhook settings take the same per-developer
advisory lock and verify recent sign-in through
`auth/partner/developer-change.ts`. This keeps the webhook worker and GraphQL
registration entry points importable with partner OAuth off. The boundary test
pins each caller's runtime and type-only dependencies. Only the gated loader
imports the partner authority.

Astra's test-cluster lock-budget decision addresses confirmed PostgreSQL
`out of shared memory` errors during concurrent worker schema rebuilds. Those
rebuilds use separate databases, but their relation locks share one cluster
budget. The disposable `test-backend`, `test-auth-compatibility` and `test-auth-mirror`
CI services initialize PostgreSQL with `max_locks_per_transaction=256`. Their
existing exact service-parity guards remain intact; production configuration,
worker parallelism and timeouts remain unchanged. Schema hydration and ordinary tests
continue in parallel.

On the pinned PostgreSQL 18.6 image, startup reported the setting from its
configuration file with no restart pending. Two rounds each of one, three and
four concurrent full schema rebuilds passed: one worker peaked at 2,630
relation-lock rows, three at 7,888 and four at 10,397. Individual rebuilds took
0.62–1.30 seconds locally; the four-worker rounds finished within 1.33 seconds.
The three-worker case matches the current CI runner's default; the fourth
worker checks additional headroom. These are synthetic capacity measurements,
not a claim that the full CI suite has passed.

The email-audit CLI fixture retains its existing deadlines and process-group
cleanup checks. Cleanup failures now report only the existing stop-reason enum,
drain flag, signal and exit code, so a future failure can be diagnosed without
logging child output, credentials or private report paths.

## Review follow-ups (#7811, 2026-11-18)

These implementation decisions supersede conflicting milestone 2–4 proposals;
production activation and device QA remain separate operator gates.

- Shared-session results expose the connected climber's own workout and ticks.
  If that climber did not create the session, `session.notes`, `session.timezone`
  and the creator's private board name are null. Permanent gym sessions refuse
  workout attachment with `APP_WORKOUT_PERMANENT_SESSION`; start a personal
  session instead. Scheduled expiry is the later of seven days after creation
  and the scheduled date's UTC midnight plus two days, preserving the scheduled
  day west of UTC.
- Mobile persists the active `{sessionId, workoutId}` association and free-climb
  timer under the signed-in account. Cold restoration refetches authorized
  workout state; account changes/sign-out clear it, and session end removes it.
  A committed Start/attach that wins after navigation moved still records its
  association. Resume refetches current status and session before navigating;
  stale UI never authorizes attaching the started workout somewhere else.
- Public developer admission uses exact-current-email proof, preserves an
  existing same-address proof on resend, and isolates verification budgets from
  app-operation budgets. `open` bypasses the invite flag and its overrides;
  `allowlist` retains them. Defaults remain 25 active and 20 new connections per
  rolling day, editable by global admins with an audit record.
- Connection email notices allow ten send attempts. Each one-minute run sends
  up to 10, unchanged: the repo documents no sending limit for the mail account
  that sign-in and password mail share. A run takes each climber's oldest due
  notice only, then those round-robin by app, oldest first within each, so one
  app's burst of connections, or one climber connecting many apps, cannot delay
  another climber's "An app connected" email. A send starts only while its
  claim has at least a minute left (one send's own deadline is 20 seconds), so
  a slow run never sends a notice another run has claimed again. Claiming a
  notice sets only a five-minute lease; attempts increase after each send outcome, so
  a crash does not consume the remaining attempts of unsent notices. SMTP stays
  outside the transaction and may produce a duplicate after a crash. Delivered
  notices and exhausted retries are pruned after 30 days in batches of 1,000;
  pending retryable notices remain durable. Partial indexes match those states.
- The example sync CLI refuses a `Retry-After` wait longer than 60 seconds
  and releases its file lock, preserving state for a later retry. Webhook
  throughput, per-step fault isolation, key resealing and retirement,
  bounded signing failures, sustained endpoint failures and recovered-job backoff
  follow [Webhooks](#webhooks). O1 remains explicitly unconfirmed above.
  Migration 0325 appends a nullable `last_failure_at` timestamp to the reviewed
  webhook settings relation. The credential-writer catalog profile records that
  exact physical column; its historical baseline, privileges and trigger checks
  remain unchanged.
