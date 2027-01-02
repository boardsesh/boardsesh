# Growth metrics contract

Which PostHog events and filters the growth dashboards count, and why. Project
412845. Written for #5653. The live insights are configured in PostHog; this
file says what they are supposed to count, so a tile can be checked against it.

Every figure here is a count of PostHog people, except active users (below),
which come from our own database. None of them is a count of verified humans
or store installs.

## Active users (canonical DAU, WAU and MAU)

The canonical active-user numbers are the `Active Users Snapshot` event, not a
count of PostHog people. The backend writes one `user_activity_days` row per
signed-in climber per UTC day per platform whatever their analytics consent,
and the scheduler's `snapshot-active-users` job sends one event a day with the
counts (see [analytics-consent.md](analytics-consent.md)).

- **Filter:** `event = Active Users Snapshot` (distinct id
  `system:active-users`, `$lib = posthog-node`). One event per counted day, dated
  midday UTC of that day; a re-run reuses the same event uuid, so it does not
  double a day.
- **Properties:** `day`, `dailyActiveUsers` (that day), `weeklyActiveUsers`
  (7 days ending that day), `monthlyActiveUsers` (30 days ending that day),
  and per platform with a suffix: `dailyActiveUsersWeb`, `…Ios`, `…Android`,
  `…Unknown`. A climber on two platforms counts once overall and once on each.
- **Who counts:** signed-in climbers only. Signed-out visitors are not in it,
  and a signed-out climber who declines analytics can't be counted anywhere.
- **What counts as active:** any authenticated request to the backend, not a
  climber doing something. A background refetch, a sync, or a WebSocket that
  reconnects on its own after the phone wakes all count the day. Read the MAU
  as "signed-in climbers whose app or browser talked to us", which runs higher
  than "climbers who opened Boardsesh on purpose".
- **Platform:** each client says which it is (`x-boardsesh-platform` on HTTP,
  `clientPlatform` on the WebSocket). www's socket sent nothing until October
  2026, so before then a www climber with a socket open counted under both
  `web` and `unknown` on the same day; `unknown` from that period is mostly www.
- **Retention:** 60 days of rows, enough for the 30-day window and a re-run
  of any day up to 30 days back (`snapshotActiveUsers(day: ...)`). A past
  day's counts live on in its snapshot event; the rows behind them do not.
- **PostHog MAU is no longer comparable.** Since the consent prompt shipped
  (PRs B and C of #2644), PostHog sees climbers in the prompt regions (EU, EEA,
  UK, Switzerland, China, South Korea and the rest of `CONSENT_PROMPT_COUNTRIES`) only after they
  choose "Allow", and everyone else unless they switch analytics off (the
  region default). The opted-in share therefore differs by region: European
  numbers drop by the share who declined or never answered, the rest barely
  move. Never compare a prompt-region country with another region by PostHog
  people counts. Read growth from the snapshot; read behaviour (funnels,
  retention) from PostHog people, knowing they are the consenting subset.
- **Persons disappear.** A signed-in No thanks and an account deletion erase
  the account's PostHog person, its split pre-sign-in person, their events and
  their recordings, 15 minutes and again 7 days later
  ([analytics-consent.md](analytics-consent.md#erasure)). Person counts and
  cohorts lose those climbers backwards in time, not only from the day they
  answered. A climber who says Allow again comes back under the same account
  id, which PostHog can keep hidden from insights, cohorts and person-targeted
  flags until someone runs "Reset deleted person" for it; until then they are
  missing from people-based numbers even though their events arrive.

### Historical active-account reconstruction

The monthly active-account history before the first fully covered request-based
30-day window is a separate database reconstruction. It is a lower-bound proxy
for recorded activity, not historical proof of every app open or backend request.

For dates before **2026-10-09**, count accounts that saved a tick with
`origin = native`, created an explicit board session, or joined an explicit
board session. Use tick `created_at`, session `created_at`, and participant
`joined_at`: a backdated `climbed_at` is not evidence of app use on that day.
Exclude imported ticks, inferred sessions, timestamps before account creation,
and future actions. A native tick stays eligible after upload to an upstream
logbook; a populated upstream ID alone does not make it an import.

From **2026-10-09**, use `user_activity_days`. Each historical monthly point
counts distinct accounts over the complete 30-day source union ending on the
last UTC day of the month. Never sum daily or platform counts. October is a
mixed action-proxy/request-history window. The reconstruction stops at October
2026; ordinary `Active Users Snapshot` observations from **2026-11-07** onward
supply the fully request-tracked windows.

`packages/backend/src/services/historical-active-users.ts` owns this query and
the export contract. The operator entry point is:

```sh
vp exec node --import tsx scripts/posthog/backfill-historical-active-users.ts
vp exec node --import tsx scripts/posthog/backfill-historical-active-users.ts --apply
```

The first command is a read-only dry run. The explicit apply sends one
`Historical Active Users Snapshot` per historical month, on
`system:historical-active-users`, with a versioned deterministic UUID and noon
UTC timestamp on the window's final day. Only window dates, count, method,
version and source labels leave the database. No account identifiers or
individual activity records are exported. A successful queue/flush attempt is
not delivery evidence: verify the emitted aggregate rows in PostHog.

Computation uses one repeatable-read, read-only transaction. It refuses the
whole run if a mixed October window cannot be reconstructed from the retained
request-day boundaries. This prevents a later retry, after the retention sweep,
from publishing an artificially lower historical count. Preserved aggregate
events let the chart retain history after source rows expire. Monthly chart
queries keep the historical proxy, October transition, and request-based
observations labelled separately.

## Populations

Mobile samples `Play Drawer Actions Shown` and `Wall Control Shown` at 10% of
SDK sessions. Product outcomes and growth events keep their existing collection
rules. Exposure/action comparisons must use the same observed, sampled sessions;
see [Product event sampling](event-sampling.md) for the metadata, rollout and
weighting rules. Never compare full-traffic actions to sampled impressions.

A PostHog event says who sent it through two properties: `$lib` (which SDK) and
`environment` (which build). Neither one is enough alone. `environment =
production` covers native, www and backend events at once, and two www events
(`Climb Handoff Clicked`, `Playlist Handoff Clicked`) set `environment =
production-web` by hand. So every population filters on both.

| Population         | Filter                                                           | Notes                                                                                                                                  |
| ------------------ | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Native production  | `$lib = posthog-react-native` AND `environment = production`      | iOS and Android store and TestFlight binaries. Split by `$os`.                                                                          |
| Browser app        | `$lib = posthog-react-native` AND `environment = production-web`  | The Expo app at `/app` (`production-deploy.yml` bakes the tag in).                                                                      |
| Preview            | `environment = preview`                                           | `pr-*` OTA bundles (`mobile-ota-preview.yml`). www previews send nothing: the web client only starts on a production host.            |
| Legacy binaries    | `$lib = posthog-react-native` AND `environment` is not set        | Real climbers on store binaries built before 2026-07-25 (2.0.0, 2.1.0, early 2.2.2). They can't take OTAs since the V2 OTA server went away on 2026-08-25, so they stay untagged. Label them; don't fold them into production. |
| www                | `$lib = js`                                                       | Marketing, public climb pages, auth, account. Split by `$pathname` (below).                                                             |
| Backend            | `$lib = posthog-node`                                             | Server-side events. Only a production backend sends (`packages/backend/src/services/analytics/posthog.ts`). Since #2644 none of them is a person: each has its own random distinct id, so never count people on them. |
| Internal and test  | cohort 295337                                                     | Exclude it explicitly. `filterTestAccounts` covers typed insights only; a SQL tile needs its own `person_id NOT IN COHORT 295337`.      |

The internal cohort held one person at the 2026-09-20 audit. Excluding it does
not prove every test identity is excluded.

Routine backend diagnostics belong in structured logs and Sentry, not PostHog.
The client-usage, public-API usage and partner-feed health reporters no longer
send PostHog events. Historical events remain available, but their volume
measures reporting buckets or health probes, not people or product adoption.
Client/version operation counts remain in the per-minute logs; threshold
failures still reach Sentry. See [Backend logging](../backend/logging.md).

### www page groups

Locale prefixes (`/es`, `/fr`, `/de`) come first where present; strip them
before grouping.

| Group        | `$pathname`                                                                                   |
| ------------ | --------------------------------------------------------------------------------------------- |
| Marketing    | `/`, `/about`, `/gym/*`, `/gyms`, `/help/*`, `/docs/*`, `/legal`, `/privacy`, `/support`        |
| Climb pages  | `/b/*` and `/<board>/<layout>/<size>/<sets>/<angle>/…` (`list`, `view`, `play`), plus `/setter/*`, `/playlists/*`, `/profile/*` |
| Auth         | `/auth/*`, `/join/*`                                                                           |
| Other        | anything else (`/settings`, `/session/*`, `/kiosk/*`, …); `/admin` and `/embed/*` send nothing |

## Bot and crawler traffic

- **Before 2026-09-11, www person counts are mostly Applebot.** It renders our
  JavaScript and minted a new person per page load: 917 of 946 www "users" on
  2026-09-10. #5388 stopped known crawlers booting the client on 2026-09-11.
  Treat www people before that date as unreliable.
- **`$virt_is_bot` is wrong for every www event before the #5653 fix deploys.**
  PostHog reads the bot flag from the `$raw_user_agent` event property.
  posthog-js-lite never sends it, and the proxy's forwarded header (#3139) does
  not fill it. Result: 0 of about 660k www events carried a UA over the 120
  days to 2026-09-25, and every one was flagged a bot. From the fix's deploy
  date, www registers the browser UA as a super property. Do not filter www on
  `$virt_is_bot` for dates before that.
- **Country is wrong on proxied events from the #6256 deploy (2026-10-10)
  until the #6342 backend deploy.** The backend PostHog proxy stopped
  forwarding the visitor IP for all traffic, so PostHog placed every web and
  app event at the backend's egress and overwrote person `$geoip_*` properties
  with it. Arm 2 of the www crawler rule below reads `country`, so it is not
  usable in that window. From the fix, consented capture carries the visitor
  IP again; flags and anonymous operational events still do not.
- **Native events send the constant `Boardsesh Mobile`.** The browser app now
  sends the real browser UA (`analytics-user-agent.web.ts`), from the same
  deploy, and no UA at all when the browser reports none, so PostHog flags it.
  About 12 Android people a week are still flagged bots by PostHog despite the
  UA, probably Play pre-launch test devices.

### The www crawler rule

`$virt_is_bot` does not catch the crawlers that make up most of www. From
2026-09-26 to 2026-10-04 www sent 2,418 pageviews from 1,663 people. The flag
was true on 2 of them, and this rule removes 1,389. Use it on every www people
count from 2026-09-26, the start of the window it was measured on. It reads
`$raw_user_agent`, which www only sends since the #5653 fix (merged
2026-09-25), so it cannot be applied to earlier dates: there is no UA to read.

A www person is a crawler when the first `$pageview` they sent matches any of
these, checked in this order:

| Class | Rule | People, 2026-09-26 to 2026-10-04 |
| ----- | ---- | -------------------------------: |
| Lightpanda | `$raw_user_agent` contains `Lightpanda` | 633 |
| Emulator | `$raw_user_agent` contains `Android SDK built` | 9 |
| Windows crawler, arm 1 | UA contains `Windows NT` and `Chrome/15x`, exactly one pageview, and its referring domain contains `boardsesh.com` | 645 |
| Other self-referred single page | exactly one pageview whose referring domain contains `boardsesh.com`, any other UA | 8 |
| Windows crawler, arm 2 | UA contains `Windows NT` and `Chrome/15x`, country `US`, at most two pageviews, no `App Install Click` | 94 |
| Kept | everything else | 274 |

"Contains `boardsesh.com`" is a substring test (`ILIKE '%boardsesh.com%'` in
the query below), and the counts in the table were measured with it. In this
window it means `www.boardsesh.com` in practice, but it also matches the apex
and any other host with that string in its name. Rebuild a tile with the same
test, not an exact match, or the class counts will not reconcile with these.

The Windows crawler is one actor with two shapes, and both arms are needed.
Arm 1 is a page loaded with our own site as its referrer and nothing after it:
a real first visit has an outside referrer or none. Arm 2 is the same UA
arriving with no referrer, in the US, loading `/` and then one `/setter/<name>`
page. Dropping either arm leaves hundreds of crawler "people" in the count.

Arm 2 is a rule about behaviour, not about identity. It also removes a real
person on Windows Chrome in the US who read one or two pages and left without
tapping a store button, and 92 of its 94 people sent some other event. So the
9-day www figure is 274 likely people, and at most 368 if every arm 2 person
was real. Quote it as that range. Do not use arm 2 to judge a US desktop
campaign.

The crawler's Chrome version was 150 to 154 in this window. `Chrome/15x` is a
signature that will age: re-check the classes when the kept count moves and
nothing else explains it.

```sql
SELECT
  multiIf(
    ua ILIKE '%Lightpanda%', 'lightpanda',
    ua ILIKE '%Android SDK built%', 'emulator',
    pageviews = 1 AND entry_referring_domain ILIKE '%boardsesh.com%'
      AND ua LIKE '%Windows NT%' AND match(ua, 'Chrome/15[0-9]'), 'windows crawler, arm 1',
    pageviews = 1 AND entry_referring_domain ILIKE '%boardsesh.com%', 'other self-referred single page',
    ua LIKE '%Windows NT%' AND match(ua, 'Chrome/15[0-9]') AND country = 'US'
      AND pageviews <= 2 AND store_clicks = 0, 'windows crawler, arm 2',
    'kept'
  ) AS class,
  count() AS people
FROM (
  SELECT
    person_id,
    countIf(event = '$pageview') AS pageviews,
    countIf(event = 'App Install Click') AS store_clicks,
    argMinIf(toString(properties.$raw_user_agent), timestamp, event = '$pageview') AS ua,
    argMinIf(toString(properties.$referring_domain), timestamp, event = '$pageview') AS entry_referring_domain,
    argMinIf(toString(properties.$geoip_country_code), timestamp, event = '$pageview') AS country
  FROM events
  WHERE timestamp >= '2026-09-26' AND timestamp < '2026-10-05'
    AND properties.$lib = 'js'
    AND person_id NOT IN COHORT 295337
  GROUP BY person_id
  HAVING pageviews > 0
)
GROUP BY class
```

The classes are per person over the window you query, so a person's class can
change with the window. Keep the window on the tile and in the query the same.

## Identity-split pitfall

A returning climber who signs in on a fresh install is counted twice: once as
their account, and once as a "newcomer" who logged in, saw one screen and never
came back. The anonymous person keeps `Login Succeeded` and often one `$screen`
(`/climbs` or `/home`), and everything after that lands on the account's older
person.

**A fix ships with #6078, and it is not yet confirmed on a device.** The app
used to tell PostHog that its signed-out anonymous person was an identified
one. It no longer does. Whether the split rate below drops is the test: see
"What is still unproven".

### What is measured

Native production, 2026-09-08 to 2026-10-01, internal cohort not excluded:

| Measure                                                             | Android        | iOS             |
| ------------------------------------------------------------------- | -------------- | --------------- |
| Alias pairs that ended on two persons (#6003 analysis)              | 87/467 (18.6%) | 57/898 (6.3%)   |
| Anonymous ids whose identity switch ended on two persons (query below) | 97/990 (9.8%)  | 63/1,754 (3.6%) |
| The same, minus persons that carry an `email`                        | 91/990 (9.2%)  | 54/1,754 (3.1%) |

- The first row only exists while the app sends `$create_alias`. Track the
  third from here on. Target once the split is fixed: under 2% on both.
- The denominator is distinct anonymous ids that were switched to another id.
  Before #6078 it is not a count of sign-ins: the `identify()` the app sent for
  the party UUID while signed out is in there too, and it never splits. From
  #6078 on the app sends no such call, so the denominator is close to sign-ins
  and roughly halves. Do not compare the rate across that date without
  recomputing the old one on sign-in switches only (`distinct_id` is not a
  UUID v4).
- Every one of the 161 flagged persons has two or more distinct ids. None is a
  lone anonymous person.
- Every native `$identify` in the window that changes identity carries an
  SDK-minted anonymous id (UUID v7) as `$anon_distinct_id`. None carries the
  party UUID (v4). About half of those anonymous ids are attached to two ids in
  turn: first the party UUID, then the account.

### What the app did (observed)

A control run on the bundle before #6078: three pristine simulator installs
and one relaunch, read back from production PostHog.

1. Signed out, before any sign-in, each launch sent
   `$identify(distinct_id = party UUID v4, $anon_distinct_id = SDK-minted v7)`.
   No `$set` and no `$create_alias` was involved.
2. PostHog created the party person with `is_identified = 1`.
3. Every signed-out cold start repeated it with a new v7 id.

Real devices show the same shape: over three days, 626 of 794 native
`$identify` events had a v4 `distinct_id` and a v7 `$anon_distinct_id`.

Three things in the app produced it:

- **The signed-out branch identified the party UUID.** The SDK was on its own
  v7 id, so `identify(partyUuid)` was a real identity change.
- **The bootstrap never took.** The client was meant to start on the party
  UUID, but the slot it read was still empty when the client was built:
  expo-router loads `app/(tabs)/_layout.tsx`, which reaches the PostHog client,
  before the root layout that filled the slot (about 1.2 s too late).
- **Every signed-out cold start reset the SDK, twice.** `AuthProvider` reset
  analytics on any session check that found no session while it was still
  loading, and two of those ran per launch about 150 ms apart. Each reset threw
  the anonymous id away and the SDK minted another. The two calls are most
  likely the mount check and the `AppState` `active` check, which native does
  not queue; that pairing is read from the code and was not instrumented.

### What the app does now

The party-profile UUID is no longer an analytics id. The rules are in the
header of `packages/shared/analytics/src/reconcile-identity.ts`, and web
follows the same ones
(`packages/web/app/components/providers/analytics-identity.tsx`):

- Signed out, the SDK stays on its own anonymous id. The app sends no
  `identify()`.
- `reset()` runs only when the SDK is pinned to a person: a sign-out, or a
  session that died while the app was closed. A signed-out cold start on an
  anonymous SDK resets nothing, so the anonymous id survives relaunches.
- Sign-in is one `identify(userId, { email })`. Its `$anon_distinct_id` is the
  anonymous id that carried the pre-login events, and nothing has identified
  that id before.
- The account's person properties (`email`, `role`, `primary_board` and the
  rest of the cohort set) go out after that `identify()`, under the user id.
  They are held back while the SDK is on any other id, so an account's email
  never lands on an anonymous person.
- A second forced sign-out in one launch (two 401s) resets nothing: the first
  one already did, and the anonymous id it left is the one the next sign-in
  merges.
- The bootstrap is gone.
- The client runs with `personProfiles: 'always'`, so signed-out events still
  build a person and carry `$process_person_profile: true`, as they did before.
  The old signed-out `identify()` had switched that on as a side effect;
  without the setting, signed-out installs would have gone personless (the SDK
  default is `identified_only`) and signed-out person counts would have stepped
  down on the OTA date. An anonymous person built this way is not identified
  (`$is_identified: false`), so it can still merge on sign-in.

An install that ran the old bundle while signed out arrives pinned to its
party UUID. The first launch on the new bundle resets it once. Its old party
person stays in PostHog as it is, and the device starts a new anonymous id.
That is one extra anonymous person per upgraded signed-out install, on the
day the OTA lands, and no more after it.

Feature flags read before sign-in are keyed on the SDK's anonymous id. Before,
they ended up keyed on the party UUID, because the app identified as it on
every launch, and that id survived a sign-out. The anonymous id holds across
launches too, so a percentage rollout still gives one answer per install, but
it changes at a sign-out. Upgraded signed-out installs are re-bucketed once,
by the reset above.

Super properties persist with the SDK and a reset clears them. Signed-out cold
starts no longer reset, so one left over from the last launch rides the first
events of the next until the app sets it again. Gym and OTA properties are
re-registered at every launch. `arm_connect_step` is the one that can be stale:
it stays until the first-connect host binds the (signed-out) account and
unregisters it. Signed-in launches always had this window.

### What is still unproven

- **The merge refusal.** The split needs a third step: on sign-in,
  `identify(userId)` carries an anonymous id that belongs to an identified
  person, and PostHog won't merge an identified person into an account that
  already has one. That is PostHog's documented rule and it matches who the
  phantoms are (a brand-new account has no person yet, so nothing splits), but
  it has not been watched happening. A device sign-in test is pending.
- **That the rate drops.** Nothing here is confirmed until the third row of
  the table falls on bundles from #6078 on.
- **Why Android is worse.** The likely reason: the session lives in secure
  storage, which survives an uninstall on iOS and not on Android, so an Android
  reinstall has to sign in again.

### Finding the phantoms

A phantom is a person with no `email` whose distinct id shows up as
`$anon_distinct_id` on a native `$identify` that belongs to a different person.

```sql
SELECT DISTINCT anon.person_id AS phantom_person_id
FROM (
    SELECT
        properties.$anon_distinct_id AS anon_distinct_id,
        person_id AS account_person_id
    FROM events
    WHERE event = '$identify'
      AND properties.$lib = 'posthog-react-native'
      AND properties.environment = 'production'
      AND properties.$anon_distinct_id != distinct_id
      -- native events carry `environment` from 2026-07-25; narrow this to
      -- the cohort's own window where you can
      AND timestamp >= toDateTime('2026-07-25 00:00:00')
    GROUP BY anon_distinct_id, account_person_id
) AS switches
INNER JOIN person_distinct_ids AS anon
    ON anon.distinct_id = switches.anon_distinct_id
WHERE anon.person_id != switches.account_person_id
  AND coalesce(anon.person.properties.email, '') = ''
```

The `email` line matters. Without it the query also flags real accounts: the
previous account after a sign-out and a sign-in to another account on the same
device (15 of the 161 in the window above). Excluding those from a cohort would
drop real climbers.

For the split rate, add `any(properties.$os) AS os` to the subquery, move both
`WHERE` conditions into a `uniqIf(anon.person_id, ...)`, and divide by
`uniq(switches.anon_distinct_id)` per `os`. Split it by OTA bundle as well.

### Rules

- **A newcomer cohort must exclude the phantoms.** Add
  `person_id NOT IN (<the query above>)`, or keep only people whose
  `Login Succeeded` has `is_new_account = true`. The second is cheaper but is
  null on embedded JS and before the 2026-09-21 OTA, and from the #6027 OTA the
  flag can arrive on `Login Account Age Resolved` instead ("Counting sign-ups"
  below).
- **This holds for cohorts after #6078 too**, until the split rate above is
  seen to drop on bundles that carry it.
- **Past phantoms stay.** No fix merges them. PostHog merges can't be undone,
  so nobody should try to repair them by hand.
- **Signing out and into another account on one device** leaves the first
  account's person holding the anonymous id. That is a real account, not a
  phantom, and it is not fixed either.

## Newcomer, bind, board-active

Three words every activation read uses. Use these meanings, and say so when a
number uses another one.

| Term         | Meaning                                                                                                                                             |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Newcomer     | A person whose first-ever event, across every `$lib` and `environment`, is within 1 hour of their first native production event. Phantoms excluded (above), internal cohort excluded. |
| Bind         | The person got a board to climb on: any of `Onboarding Board Activated`, `Board Picker Selection Completed`, `Board Created`, `Board Create Reused Existing`. |
| Board-active | The person lit a climb on a board: at least one `Climb Sent to Board Success` in the window. Name the window ("board-active in 28 days").            |

- "First" has to be first-ever. The first production-tagged event is not: 20
  to 35% of those people were already climbing on an older build or the old web
  client. PostHog's own "first time" filter has the same flaw.
- Android newcomer cohorts take store builds only (`$app_build`; 2.5.0 is
  2001108). Test and Play pre-launch builds add people who almost never scan.
- Before 2.6.0, `Signup Completed` is email registration only. Apple and Google sign-ups show
  up as `is_new_account = true` on `Login Succeeded` or `Login Account Age
  Resolved` ("Counting sign-ups" below).
- A database read of board-active (an account with a light or a tick) counts
  accounts, not PostHog people. Don't mix the two in one rate.
- Report the Activation funnel below next to any narrower measure, so two
  reads can be compared.

## Funnels

All ordered, unique people, the native production population, internal cohort
excluded.

| Name                    | Steps                                                                                          | Window    | Why                                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------- | --------- | --------------------------------------------------------------------------------------- |
| Search to send (main)   | `Climb Search Performed` → `Climb Sent to Board Success`                                        | 3 hours   | Sending straight from search is a success. The queue is optional.                        |
| Queue adoption          | `Climb Search Performed` → `Climb Added to Queue` → `Set Active Climb` → `Climb Sent to Board Success` | 3 hours   | How many use the queue. Not a success measure: it counts direct sends as drop-off.       |
| Activation              | first-ever `$screen` → first `Climb Sent to Board Success`                                      | 7 days    | Replaces the lifecycle-install funnel, whose install events are sparse.                  |

Baseline from the 2026-09-20 audit (2026-08-23 to 2026-09-19 UTC): search to
send 1,808/2,361 (76.6%); queue adoption 323/2,361 (13.7%).

### www hand-offs to the app

Two www buttons send a reader to the same page on app.boardsesh.com. Both are
real links: the click handler only adds the event, and a same-tab click waits
up to 250 ms for it to send before leaving.

| Event | Where | Properties | Arrival event |
| --- | --- | --- | --- |
| `Climb Handoff Clicked` | Climb and board-list pages ("Climb this") | `environment: production-web`, `surface` (`climb_front_door`, `list_front_door`), `tree`, `boardName`, `layoutId`, `angle`, `climbUuid`, `locale`, `campaign: front_door` | `Board Route Handoff` |
| `Playlist Handoff Clicked` | `/playlists/{uuid}` ("Open in your browser"; on a phone the text link "Or open the playlist in your browser" under the store button) | `environment: production-web`, `surface: playlist_front_door`, `boardName` (the playlist's board), `layoutId` (null for a synced circuit), `isPublic`, `playlistUuid` (public playlists only), `locale`, `campaign: front_door` | None |

The playlist hand-off opens the app's `/discover/{uuid}`, which fires no
arrival event, so it has no completion rate. That is why it is its own event
and not a third `surface` on `Climb Handoff Clicked`: in there it would lower
the climb hand-off's `Board Route Handoff` ÷ `Climb Handoff Clicked` rate with
clicks that can never arrive. It first fires with the deploy of the playlist
page redesign; there is no earlier playlist hand-off data.

### Connect release watch (2.7)

The 2.7 phased release is watched on props of two events that already fire,
never on new events, so 2.6.x and 2.7.x read side by side and the event count
per session stays the same. Every one of these is absent on 2.6.x.

`BLE Picker Devices Resolved` (once per picker session that showed its list,
built by `blePickerSessionProps` in `@boardsesh/analytics`):

| Prop                  | Meaning                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------- |
| `targetFiltered`      | Legacy filter flag. Always false on clients that show all nearby boards. |
| `searchedAnyBoard`    | Legacy manual search flag. Always false on clients without the button. |
| `listedCount`         | All nearby boards listed at close, including rows displayed during automatic reconnect. |
| `targetNotListedSeen` | "Your board isn't in the list" was on screen: boards were found, none of them the target.                |
| `tipsSeen`            | The troubleshooting tips (hardware, location permission, Location services) were on screen. From 2026-11 the tips show 5 s into the scan (and for a known board while nothing listed may be the climber's), so the rate is not comparable with earlier events. |
| `tipsShownAtMs`       | Milliseconds from the list showing to the tips first showing; null when they never did. From 2026-11 the tips come in 5 s into the scan, not at its end. |
| `browsedForNow`       | The climber closed the picker with "Browse for now" (2026-11).                                            |
| `secondsOpen`         | Whole seconds from the list showing to the session closing.                                               |
| `phoneNeverConnected` | True until this phone's first connect; null while the phone's history hasn't loaded.                      |
| `entrySurface`        | The `Board Connect Tapped` surface within 2 minutes before the list showed, or null.                      |

The empty-or-not-listed share is sessions with `devicesTotal = 0` or
`targetNotListedSeen = true` over all sessions. The per-group counts
`targetMatchedDevices` / `targetUnknownDevices` / `targetOtherDevices` come
from #7202.

`Board Connect Tapped` gains `boardUuid` (the board the connect is for; the
board moved to on a move to another gym board) and `phoneNeverConnected`, both
absent when not known. A newcomer's first connect is `phoneNeverConnected =
true`. `Drive Mode Ended` already carries `boardType` and `windowSec` (added for the
MoonBoard keep-lighting field test; since 2026-11 a MoonBoard takes the same Stop
driving after as every board), and a window that ran out reports `durationSec`
to its end even when the app noticed late.

#### Dashboard and alerts

The watch has its own PostHog dashboard,
[Boardsesh 2.7 connect release watch](https://us.posthog.com/project/412845/dashboard/2293063).
Every chart is native production (`$lib = posthog-react-native`,
`environment = production`), 2.6.0 and up, internal cohort excluded, daily for
the last 14 days, and split by `$app_version` and OS, with iPadOS counted as
iOS. Each chart shows up to 100 lines, so a release at 5%, the smallest line,
is never the one left off.

| Chart                     | Definition                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Empty list share          | `BLE Picker Devices Resolved` with `devicesTotal = 0`, over all picker sessions.                                                                         |
| Empty or not listed share | The empty-or-not-listed share above.                                                                                                                     |
| Connect success rate      | `Bluetooth Connection Success` over Success plus `Bluetooth Connection Failed`, leaving out `failureReason = user_cancelled` (#3088).                    |
| First light after connect | Sessions with a `Bluetooth Connection Success` followed by a `Climb Sent to Board Success`, over all sessions with a connect (counted by `$session_id`). |
| Drive ends by reason      | `Drive Mode Ended` by `reason`: `window_ended`, `stopped`, `link_dropped`, `always_off`, `connect_failed` and the rest.                                  |
| Dropped link share        | `Drive Mode Ended` with `reason = link_dropped`, over all drive ends.                                                                                    |
| Lock Screen drives        | `Drive Mode Ended` with `startedBy = lock_screen`, by `reason`.                                                                                          |
| Driving-ended disconnects | `Bluetooth Disconnected` with `disconnectTrigger = driving_ended`: Disconnect Bluetooth when driving ends let go of the board.                           |

A Lock Screen stop has no reason of its own. The bulb stops the drive the way
the frosted button does (`stopDrivingForLink`), so it reports
`reason = stopped` and can't be told apart from an in-app stop. 2.6.x sends no
`Drive Mode Ended`, so the drive charts have no store-version line.

`link_dropped` is any loss of the link during a drive that didn't go through a
stop (`resolveDriveModeExit` checks it before `board_changed`): a radio drop,
a switch to another board mid-drive, a connection replaced by a new one, or
another phone taking the box. The dropped link share and its alert count all of
these, deliberate switches included.

Since board plan item 8 (week 2 OTA), a `link_dropped` end the phone didn't
cause carries `takenBy`: `named` (the climber heard "Sam took the board"),
`anonymous` ("Another phone has the board") or null (no one took it: "Board
disconnected"). It is left off a link the phone let go of itself, a hang-up on
a bulb, a board switch or a replaced connection, so `takenBy` set is the drops
a climber heard about, and `takenBy` not set on `link_dropped` is the ones they
made. That end is sent once it is settled, up to 5 s after the drop, still
with the drop's own `durationSec`. Before the OTA no end carries the key.
A `link_dropped` end the phone didn't cause is lost if the app is killed
inside that 5 s wait, so the dropped link share reads slightly low from this
OTA on. Switching Bluetooth off mid-drive (iOS reports it as
`bluetooth_unavailable` with `central state 4`; 3 is a revoked permission and
2 a phone without Bluetooth LE) counts as the climber's own end and carries no `takenBy`.
A Bluetooth stack reset (`central state 1`, or 0) is not theirs: that end
carries `takenBy` like any other drop. On Android switching Bluetooth off still
reads as a plain drop.

An OTA keeps `$app_version`, so items that ship by OTA onto the release can't be
told apart by version. To read one, split a chart by `ota_update_id` (a super
property on every native event, registered by `OtaUpdateTracker`; events sent
before it registers at launch carry none), or compare the 7 days before and
after its publish date.

The table at the bottom of the dashboard, "Connect alerts source", compares
the release under watch (2.7.0 and up) with the store version (2.6.x) on each
OS (iOS and Android, iPadOS folded into iOS) over the trailing 7 days. Four
alerts read it; they were created switched off. The hold rule that uses them,
their thresholds and their volume floor are in `docs/operations/mobile-store-release.md`,
"Phased release: hold at 5%".

#### Bluetooth connection retries

Android retries eligible GATT failures once within the same 12 s budget
(#4143). Native iOS can retry a timeout or setup drop once on the same peripheral
[with fresh preparation](../mobile/screens/12-bluetooth.md#connection-ownership).
The scan and the final outcome keep one attempt ID. On iOS the count measures
requests to native. If the first cancellation never settles, the second request
can time out before CoreBluetooth starts a new connection. Both adapters report
`connectAttempts` and `retried` on the success and classified failure events.
Only an Android retry carries `firstAttemptCode`. Older iOS builds and web
omit the counts and can still send `retrySucceeded = false` on a success.
Split by platform and use only `retried = true` for the retry denominator.

| Prop               | Meaning                                                                             |
| ------------------ | ----------------------------------------------------------------------------------- |
| `connectAttempts`  | 0 = never reached the GATT connect, 1 = one attempt, 2 = the retry ran.             |
| `retried`          | `true` when the retry ran (`connectAttempts = 2`).                                  |
| `firstAttemptCode` | The GATT status that set the retry off: 133, 147, or null when Android left it out. |
| `retrySucceeded`   | The retry connected. On Android this precedes MTU and service discovery.            |

On iOS, `iosFirstConnectMs` measures the first prepared connection request
from JS dispatch to settlement in milliseconds. It includes bridge time and
any wait for a previous cancellation. It excludes scanning, the picker, retry
and first LED write. `iosFirstConnectFailure` is absent on first success.
New native builds distinguish a confirmed drop (`setup_disconnect`) from
silence while waiting for the link (`link_timeout`), services
(`services_timeout`) or write characteristic (`characteristic_timeout`).
`unclassified_timeout` includes older builds and cancellation waits.
Other errors use `other`. An absent duration means the timing is unavailable.

To track time to first failure, take the median duration where the failure
field is present across both final outcomes, including retries that recovered.
Compare by native build and failure stage. Check the retry rate, final success
rate and time to success alongside the median so a shorter deadline that
interrupts healthy connections is visible.

The retry hit rate is `retrySucceeded` over `retried`, across both
`Bluetooth Connection Success` and `Bluetooth Connection Failed`: a failure
event can carry a retry that saved the GATT connect.

`afterBoardSwitch` is on `Bluetooth Connection Success` and on the
`Bluetooth Connection Failed` events classified from the connect error (not
`dropped_after_connect` or `board_switch_timeout`), on every platform. It is
`true` when the app switched boards for the connect: a climb on another board
at the gym (#7001), or the picker's switch to the board a box belongs to. A
failure there shows its own copy, which says the switch happened.

### Spray-wall activation

A spray wall has no Bluetooth (`docs/product/spray-walls.md`, "No Bluetooth, and the
flag it rests on"), so a
climber whose first board is a spray wall can never send `Climb Sent to Board
Success` and reads as a failure in the Activation funnel above. Spray walls get
their own definition:

> A new person created or took a spray wall, then lit or ticked a climb on a
> spray wall, within 7 days of their first-ever `$screen`.

| Step | Events | Filter |
| ---- | ------ | ------ |
| 1. Created or took a wall | `Board Created` or `Wall Taken` | `boardType = 'spray'` on `Board Created`; `boardName = 'spray'` on `Wall Taken` |
| 2. Lit or ticked a climb | `Set Active Climb` or `Tick Logged` | `boardType = 'spray'`; on `Set Active Climb` also `trigger` is null or `put_on_wall` |

Ordered, unique people, native production, internal cohort excluded, both steps
inside 7 days of the first-ever `$screen`.

"Lit" on a wall with no lights is `Set Active Climb`: the climber made a climb
the one on the wall. "Took" is `Wall Taken`, the "I'm on it" turn on a wall
with no light kit.

Saving a climb also fires `Set Active Climb`, because the create screen puts
the saved climb on the queue. Those carry `trigger = 'climb_saved'` and are
left out of step 2. A commit from the Put on board button (or the MiniPlayer
bulb's Put on board) carries `trigger = 'put_on_wall'`; it is a real pick and
stays in step 2. From 2.7 a tap opens a preview, so `put_on_wall` is the main
way a climber starts committing climbs (before 2.7 a tap committed it with no
trigger). The climbs picked while the drive it starts runs commit through list
activation with a null trigger, or with a navigation trigger; a step 2
count across the 2.7 line mixes the two, so split it by app version. Every spray wall starts empty and the first thing anyone
does on one is set a climb, so with saves counted step 2 would read "saved a
climb" for nearly everyone and could not tell a climber who came back from one
who did not. Next and Previous steps also fire it, with `trigger` `next`,
`previous` or `rest_timer`; a step is not a pick, so step 2 leaves them out too.
In HogQL the filter is
`coalesce(toString(properties.trigger), '') IN ('', 'put_on_wall')`: `trigger`
is null on most climbs the climber chose and `put_on_wall` on one put up from a
browse preview (from 2.7, most of them), so the filter keeps both and nothing else.

`boardType` on both step 2 events is the climb's own board, not the board the
app has active. A spray climb opened from a shared link by someone whose active
board is a Kilter counts as spray. `Set Active Climb` falls back to the active
board only when the climb carries no board type.

Read it with these limits:

- **It is unvalidated.** From 2026-09-21 to 2026-10-04 the spray events came
  from testers: `Board Created` with `boardType = 'spray'` was 10 events from 1
  person. No rate has been measured, so there is no baseline and no evidence
  yet that step 2 separates climbers who stay from climbers who leave.
- **Step 2 exists only from the #6027 mobile OTA.** `Tick Logged`, `Set Active
  Climb` and `Climb Created` carried no board type before it, and a spray
  wall's `layoutId` is created with the wall, so earlier events cannot be
  classified. Do not backfill.
- **The two steps are not tied to the same wall.** No event may identify a
  wall, so "a climb on it" is measured as "a climb on a spray wall".
- **Report it beside the Bluetooth activation rate, never added to it.** They
  count different first sessions.

`Climb Created` carries `boardType` too. Setting a climb is not part of the
definition, which is why the save's own `Set Active Climb` is filtered out
above; count it as its own measure. Its `boardLayout` is the empty string
on a spray wall, which is an accident of the layout table and not a classifier.

## Spray-wall health (weekly roll-up)

The funnels above all start with somebody DOING something to a wall. None of
them says how the fleet's walls are LIVING — whether owners climb on them,
whether anyone else gets to, whether holds are coming off. The `spray-wall-health`
batch family (`docs/backend/background-workers.md`) measures that every Monday 08:45
UTC from the app tables and emits ONE personless `Spray Wall Health Weekly`
event per week, with a fixed synthetic actor (`system:spray-wall-health:<weekStart>`,
`$process_person_profile = false`, read it on the backend `$lib = posthog-node`
population). Count WEEKS, not events; every property is an integer and nothing
names a wall, a gym or a climber.

| Property | Kinds | Definition |
| --- | --- | --- |
| `weekStart` | string | ISO date of the measured Monday — the week is `[weekStart, weekStart+7d)` in UTC, always the week that ENDED. |
| `wallsLive` | stock | Walls with both the `spray_walls` row and its `user_boards` row undeleted. |
| `wallsCreated` | week | Stock born inside the week (board `created_at`). |
| `wallsGym` | stock | Live walls attached to a gym. |
| `wallsPublic` | stock | Live public walls that are also not admin-hidden. |
| `wallsActive` | week | Live walls with at least one logged tick or lit climb inside the week. |
| `wallsSecondClimber` | week | Live walls climbed inside the week by someone other than the owner — the shared-with-the-crew signal. |
| `climbsLive` | stock | Listed (non-draft) spray climbs on live walls. |
| `climbsCreated` | week | Of those, set inside the week. |
| `climbsDegraded` | stock | Climbs with at least one hold no longer installed (`missingHoldCount > 0`). |
| `litEvents` / `litWalls` / `litClimbs` | week | `board_climb_events` on live walls: a "lit" on a wall with no LEDs is a climb put on the wall, same reading as spray activation above. |
| `ticksLogged` / `ticksSends` / `ticksNonOwner` | week | Spray ticks by climbed-at: total, flash-or-send (not bare attempts), and the ones written by someone other than the owner. |
| `peopleActive` | week | Distinct people who touched a live wall — every tick-writer and every climber behind a lighting push. |
| `resetsPublished` | week | Wall versions published (a reset landing) inside the week. |
| `reportsFiled` | week | Wall reports raised inside the week. |
| `holdsAlive` | stock | Holds installed across live walls. |

**No cohort, not zero.** With `wallsLive = 0` the event carries only
`weekStart` and `wallsLive: 0`: activity metrics over an empty fleet are
absence, not measurement, and a dashboard reading them as zeros would claim
"walls nobody climbs" in a world with no walls. Every other week every
property is present, and a zero there IS a measurement.

A missing week (worker down, family disabled) is a gap, not a zero:
`spray-wall-health` runs by default; `BATCH_FAMILIES_DISABLED` switches it off (see
`docs/backend/background-workers.md` → "Schedules and `BATCH_FAMILIES_DISABLED`"). Past
weeks re-emit through the operator with a `weekStart` payload, which dedupes
under its own key, not the weekly singleton.

Read it as trend lines, not gates: `docs/product/spray-walls.md` → "Availability and detection quality"
keeps the availability and detection checks beside the client funnels and watches this roll-up
beside them. What the lines say at rollout time decides the next board —
alongside `Board Demand Reported`, which is the same ledger from the other
end: the demand that has not become a wall yet.

## Community monthly recap

The numbers behind the PostHog "Community: monthly recap" dashboard and the
monthly r/kilterboard post: how many climbers lit climbs on real boards, the
ten busiest public gyms and the ten climbers with the most sends, per UTC
calendar month. PostHog has no Postgres connection, so the
`community-monthly-stats` batch family (`docs/backend/background-workers.md`) computes
them from the app tables and sends them as personless events. Active users
are not repeated here: read them from `Active Users Snapshot` (above).

- **Filter:** `event IN ('Community Monthly Summary', 'Community Monthly Rank')`,
  distinct id `system:community-monthly`, `$lib = posthog-node`,
  `$process_person_profile = false`. Each event is dated noon UTC on the 1st of
  the month it measures.
- **Re-sent on purpose.** Every day at 07:30 UTC the family re-sends the
  current and the previous month (`months: 2`); every Monday it re-sends the
  current month and the twelve before it (`months: 13`), plus the month just
  behind that window with every climber name removed (`retireMonths: 1`, see
  "Names age out" below). The first Monday run is the 12-month backfill. The
  current month fills in day by day (`complete` is false until it ends).
- **A `complete` month can still change**, on every re-send for as long as it
  is in the 13-month window. `climbed_at` is set by the climber's device, so a
  tick can be logged or backdated into an earlier month; a deleted account,
  board or gym drops out of every month it was in; and a privacy change moves
  the climber list. A number posted for a month can therefore differ from what
  the dashboard shows for it later. Quote the dashboard's number with the date
  it was read.
- **Dedupe by uuid, keep the newest.** Every re-send reuses the same uuid: a
  v5 hash of `boardsesh:community-monthly:<month>:summary` or
  `boardsesh:community-monthly:<month>:<list>:<rank>`. A query can still see
  several copies of one uuid, so every tile keeps one row per uuid, the one
  with the newest `created_at`, which is the latest measurement
  (`ORDER BY created_at DESC LIMIT 1 BY uuid`). PostHog does not promise to
  dedupe by uuid, so this was checked on 2026-10-24: two probe uuids
  (`Recap Uuid Probe`, `system:recap-uuid-probe`, one dated this month and
  one dated September) were each sent twice with different values, and each
  read back as a single row, the newer one, within a minute. Re-check it if
  names ever linger after a privacy change.
- **No cohort, not zero.** A month in which nobody lit a climb sends no
  summary, not a summary of zeros. It still sends its 20 rank rows, all
  `empty: true`, so a month that had rows before and has lost every lit climb
  since (every board behind them deleted) does not keep its old gym or climber
  rows. Its last summary does stay: read a summary together with the month's
  rank rows, and treat a month whose rank rows are all empty as having no
  lighting.

`Community Monthly Summary`, one per month:

| Property | Definition |
| --- | --- |
| `month` | `YYYY-MM`, the UTC calendar month measured. |
| `complete` | False for the month that has not ended yet; read it as partial. |
| `climbersWhoLit` | Distinct climbers who lit a climb: `board_climb_events` with `source = 'boardsesh'` (a phone pushed it to the LEDs after about 60 s of presence), by `confirmed_at`. A lit climb whose climber deleted their account still counts in `climbsLit`, never here. |
| `climbsLit` | Those lit climbs, on every board. |
| `boardsLit` | Distinct boards they were lit on, every board (home walls and private boards too: it is a count). |
| `gymsWithActivity` | Public, undeleted gyms with at least one lit climb on a public, listed, live gym board (`ENUMERABLE_GYM_BOARDS`) that is not a spray wall an admin hid or its owner deleted. |
| `sendsLogged` | Native flash and send ticks (`origin = 'native'`), by `climbed_at`. Logbook imports never count, so an import does not inflate the month it ran in. A total: no privacy filter. |
| `climbersWhoLogged` | Distinct climbers behind those ticks. |
| `newAccounts` | Accounts created in the month (`users.created_at`), without the reserved system accounts. |

`Community Monthly Rank`, exactly ten per list per month:

| Property | Definition |
| --- | --- |
| `month`, `complete` | As on the summary. |
| `list` | `gyms` or `climbers`. |
| `rank` | 1 to 10. |
| `empty` | True on a padding row: the list had fewer than ten entries. Every other property but these four is null on it. |
| `gymName`, `gymSlug` | The gym's public name and slug (`boardsesh.com/gym/<slug>`; the slug can be null). |
| `climbers` | Distinct climbers who lit a climb on the gym's public, listed, live boards (hidden or deleted spray walls left out). The rank orders by this, then `climbsLit`, then the older gym. |
| `climbsLit`, `boards` | Lit climbs and distinct boards behind `climbers`. |
| `climberName` | The climber's display name (trimmed), under the naming rule below; null otherwise. Never the account name. |
| `named` | Whether `climberName` is set. |
| `sends`, `flashes` | Native flash and send ticks a signed-out visitor may read (`tickPrivacyCondition` with no viewer), and the flashes among them. The rank orders by sends, then flashes, then `sendDays`, then a fixed order that is not sent. |
| `sendDays` | Distinct UTC days with one of those sends. |

**Always ten rows.** A list with fewer than ten entries is padded with
`empty: true` rows, so when a list shrinks (a climber goes private, a gym is
deleted) its old bottom rows are overwritten by the same uuids instead of
lingering.

**The naming rule** starts from the board leaderboard's for a signed-out
visitor on a board the climber does not own (`boardLeaderboard`), and is
stricter about the name itself:

- Only sends a signed-out visitor may read count. A private account's sends
  (except any it marked public itself), `only_me` and followers-only sends, and
  sends on unlisted, draft or private spray-wall climbs drop out of the
  ranking.
- A ranked climber is named only when their account is public, they have
  not chosen "Stay anonymous on boards I don't own" (a global ranking spans
  boards they don't own, so that choice always applies), and they set a
  display name that is not blank. Otherwise `climberName` is null and they
  keep their rank and counts: show them as "Anonymous climber".
- Only the display name a climber chose. The board leaderboard falls back to
  the account name when there is none; the recap does not, on purpose: the
  account name can be the local part of an email address or a legal name from
  a Google or Apple sign-in.
- Nothing else about a climber is sent: no id, avatar or profile link.

A climber who goes private, turns on anonymity or deletes their account drops
out of the current and previous month by the next morning, and out of every
month in the 13-month window by the next Monday.

**Names age out.** The Monday run also re-sends the 14th month back, the one
that just left the window, under its same uuids with `climberName: null` and
`named: false` on every climbers row. Its counts, ranks and gym rows are
re-measured as usual. So a name lives in PostHog for at most 13 months plus
one week, and every month that still holds names is re-sent at least weekly.
Each month spends four or five Mondays in that 14th position, so one missed
run does not leave its names behind. A month with no lighting there sends its
20 empty rank rows like anywhere else.

If the family is off (`BATCH_FAMILIES_DISABLED`, worker down) for more than
four weeks, a month can pass that position without a run and keep its names.
Once it runs again, enqueue one catch-up run that retires every month it
missed, for example after eight weeks off:
`operator.ts enqueue community-monthly-stats '{"months":13,"retireMonths":2}'`
(`retireMonths` goes up to 12 and only with `months: 13`; see
[analytics-consent.md](analytics-consent.md#named-climbers-in-the-community-recap)).

**What may be published.** Totals and per-gym counts may go in the post. A
count of Boardsesh users split by board brand may not, so no tile breaks these
numbers down by board type.

**Dashboard and queries.** The tiles on
[Community: monthly recap](https://us.posthog.com/project/412845/dashboard/2254130)
are versioned in `scripts/posthog/community-queries.ts`: climbers and climbs
per month, the top 10 gyms and climbers of the latest complete month with
their movement since the month before, and a "Reddit post draft" tile that
returns one markdown block to paste. A climber's movement column matches last
month by display name (the events carry no id), so two climbers sharing a name
can show a false move and a climber who renamed reads as new; anonymous
climbers show no movement. The post's 30-day active line comes from
`Active Users Snapshot` and is left out for any month ending before
2026-11-07, the first day that number covers a full 30 days. Each query is
built from three swappable sources; `community-fixtures.ts` runs the same text
against literal rows, and `community-fixture-validation.json` records what
PostHog returned for it (checked by `community-queries.test.ts`). After
changing a query, print the fixtures with
`vp exec node --import tsx scripts/posthog/export-community-dashboard.ts --fixtures`,
run each through PostHog, and record the new rows and hashes; drop
`--fixtures` to print the live queries for the tiles.

## Acquisition

These are separate counts. None of them is a funnel of the same people.

Product analytics reports cover only people with a current Allow. Apple Ads'
download, spend and acquisition-cost reports remain available independently of
the Boardsesh analytics choice. From the 2.6.0 iOS binary, the first-party
AdServices integration connects consenting campaign-attributed people to
verified signups and later activity. App Store
Connect campaign-link tokens below are a separate aggregate measurement.
See [Apple's reporting definitions](https://ads.apple.com/app-store/help/reporting/0023-reporting-options-and-definitions).

| Measure              | Event / property                                         | What it means                                                                                     |
| -------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Landing visits       | www `$pageview`, by page group                             | Visits, after the crawler caveats above.                                                         |
| Landing source       | www `$pageview` and every www `track()` event: `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `gclid` | The tags on the URL the visit landed on. Absent on an untagged visit. See "Campaign params on www". |
| Store clicks         | `App Install Click` (www and browser app), by `platform`, `source` and `placement` | Someone tapped a store button. Not an install. |
| Android install source | person properties `install_source` / `install_medium` / `install_campaign`, classified with the expression below | From the Play Install Referrer, once per install. `campaign`, `organic` or `unknown`. |
| iOS install source   | Apple Ads `apple_ads_*` person properties from the 2.6.0 iOS binary; App Store Connect campaign tokens separately | AdServices can connect consented Apple Ads attribution to a person. App Store campaign-link tokens (`ct`) remain aggregate-only; missing attribution stays unknown. |
| New-user activation  | the Activation funnel above                                 | Counts people, not installs.                                                                      |
| Android link id      | `utm_content` inside person property `install_referrer_raw` ("Link ids on Android installs" below) | Which published link an install came from: on www, the button's `placement` ("Store links" below). Empty before the #6027 web deploy. |
| Sign-ups             | `Signup Completed` from 2.6.0; historical `is_new_account` estimates separately ("Counting sign-ups" below) | Verified new accounts, native only; returning logins do not convert. |

`App Install Click` comes from two populations: www, and the store prompt in the
browser app (phone browsers only, on the signed-out climb view, the login screen
and Home). A store-click tile has to union both. Browser-app clicks carry
`placement` = `browser-app-climb-view`, `browser-app-login` or
`browser-app-home`, with the same `platform` and `source` values as www. A
browser-app click carries no `utm_*` properties: PostHog reads those as the
campaign that brought a visitor in and copies them to the person, so a store
click must not set its own link's tags on the event. (A www click can carry
`utm_*`, but only the tags of the URL the visitor landed on, never the store
link's. See "Campaign params on www".) Break clicks down by `placement`. The tags live on the
store links only, which carry `utm_source=boardsesh`, `utm_medium=browser-app`,
`utm_campaign=<climb-view|login|home>`: on Android that arrives as
`install_medium = browser-app` and `install_campaign`; on iOS it is the App
Store campaign token `ct=browser-app-<surface>`, which App Analytics only shows
once the link also carries the provider token (`pt`, not set yet).

The About screen's **Share Boardsesh** sheet (#6823) hands a climber's friend a
store link by QR code, copy or share, tagged `utm_source=boardsesh`,
`utm_medium=app-share`, `utm_campaign=about`. On Android that arrives as
`install_medium = app-share`; on iOS it is `ct=app-share-about`. The browser
build's About screen uses the same tags, so the two are counted together.
Use of the sheet itself is the `App Share Action` event: `action` = `open`,
`copy-link` or `share`, with `store` (`ios` / `android`, the QR code shown) on
the two button actions. A share that falls back to copying still counts as
`share`.
`share` counts the tap, so a share menu the climber backs out of still counts;
it is not a completed share.

On Android, `Install Attributed` fires whenever the Play referrer has any `utm_*` param.
Play stamps organic installs too (`utm_source=google-play&utm_medium=organic`),
so 584 of the 663 people who fired it from 2026-08-23 to 2026-09-19 were
organic. It also fires on the first launch of an older install that never ran
the referrer code, so it is not a new-install count. Filter new installs on
`install_begin_timestamp`.

Classify the channel from the person properties every Android install already
has. This matches `classifyInstallChannel` in
`packages/mobile/src/lib/install-referrer.ts` and covers every install back to
the start:

```sql
multiIf(
  lower(person.properties.install_medium) = 'organic', 'organic',
  coalesce(
    nullIf(nullIf(person.properties.install_source, ''), '(not set)'),
    nullIf(nullIf(person.properties.install_medium, ''), '(not set)'),
    nullIf(nullIf(person.properties.install_campaign, ''), '(not set)')
  ) IS NOT NULL, 'campaign',
  'unknown'
)
```

The app also sends that result as `install_channel`, but don't build tiles on it
yet. The referrer is read once, on an install's first launch. That launch runs
the JS embedded in the store APK: expo-updates' `fallbackToCacheTimeout` is left
at its default of 0, so an OTA only applies from the next cold start. So
`install_channel` only appears for installs of the next Android store binary
after #5653, and never for anyone who installed before it.

A Google Ads install whose referrer carries only `gclid=…` and no `utm_*` reads
as `unknown` and fires no `Install Attributed`. Its raw referrer is kept in
`install_referrer_raw`.

### Apple Ads (iOS)

The native token and response contract follows
[Apple's AdServices Attribution API](https://ads.apple.com/adsdam/us/en_us/documents/help/0028-apple-ads-attribution-api/2025-03-25/AdServices-API-v3.pdf).

This requires a new 2.6.0 iOS binary. An OTA cannot add the native AdServices
module to an older binary; Android and browser targets do not acquire tokens.
Only a current Allow starts acquisition and exchange. Tokens stay in memory,
travel to our backend and Apple, and never enter logs, PostHog or disk.

`Install Attributed` uses `attribution_provider = apple_ads` and the same
allowlisted properties as the person's `$set_once` properties:

| Property | Meaning |
| --- | --- |
| `apple_ads_attribution_status` | `attributed` or `unattributed`; Apple's negative result does not prove organic acquisition. |
| `apple_ads_org_id`, `apple_ads_campaign_id`, `apple_ads_ad_group_id` | Required positive Apple IDs, represented as strings without numeric precision loss. |
| `apple_ads_keyword_id`, `apple_ads_ad_id` | Optional positive IDs; absent when Apple does not supply them. |
| `apple_ads_conversion_type`, `apple_ads_claim_type` | `Download`, `Redownload` or `PreOrder`; optional `Click` or `Impression`. |
| `apple_ads_country_or_region`, `apple_ads_supply_placement` | Optional region and supported App Store placement. |

Development dummy responses never publish. Invalid responses, exhausted
retries, a missing native module and unanswered/declined consent leave the
source unknown. There is no fallback from these outcomes to `organic`.
Filter iOS campaign reports on `attribution_provider = apple_ads` and
`apple_ads_attribution_status = attributed`. Report `unattributed` separately:
it is an explicit negative Apple Ads result, not the Android `install_channel`
classification. Missing status remains unknown. The publisher accepts only
`attributed` and `unattributed`; test and retry statuses never reach PostHog.
The bounded retry sequence makes at most three exchanges with one token,
waiting at least five seconds between attempts. Apple tokens expire after
24 hours; a later foreground attempt obtains a fresh token after a cooldown.

The install is assigned once to its first verified account. An anonymous
publication can precede that assignment; signing in attaches person
properties without repeating the install event. Signing out or switching
accounts clears pending attribution and prevents transfer to another account.
Withdrawal cancels outstanding work and clears campaign data, retaining only
the ownership/deduplication marker. A late result can enrich an already-sent
signup through person properties; it never sends that signup again.

The live [Apple Ads to Active Climbers dashboard](https://us.posthog.com/project/412845/dashboard/2192729)
now has versioned definitions in `scripts/posthog/apple-ads-dashboard.ts` and
`apple-ads-queries.ts`. Export them with
`vp exec node --import tsx scripts/posthog/export-apple-ads-dashboard.ts`.
The separate Apple Ads sections replace the old claim that campaign reporting
is unavailable; the original all-source iOS charts remain a labelled baseline.

The dashboard keeps three populations separate:

1. **Apple report delivery:** dated warehouse spend and impressions/taps,
   tap/view installs, new downloads and redownloads. Group by currency. Read
   `applesearchads.*` only; underscored tables are aliases, not extra traffic.
   Exact duplicate report rows deduplicate. Conflicting daily versions suppress
   totals. Missing metric fields stay unknown. A partial final reporting day is
   included when selected, while an exact midnight remains exclusive; the
   current incomplete UTC day is excluded by the observation cutoff. Apple
   report timezone is unverified, so report dates are not native UTC cohorts.
2. **Attributed people:** current `persons.properties` attribution joined onto
   canonical native production iOS `person_id`, excluding internal cohort
   295337. Include every attributed person active in the selected range;
   unidentified people and those without a captured screen remain in coverage.
   Split `Download`/`Redownload` and `Click`/`Impression`. Unknown keyword/country
   stays unknown. Current person properties are necessary because this project
   stores event-time person properties: late attribution must enrich earlier
   activity without requiring the campaign to have existed on that event.
3. **Clean newcomers:** the attributed subset with selected entry dates in
   `growth_native_newcomers`. Reuse its first-ever checks and phantom exclusions,
   without rewriting the global first-touch model. The first native screen is
   the exact time anchor. Report verified signup evidence independently of
   screen ordering: the backend creation timestamp can precede the first
   captured screen, including across midnight. Registration evidence therefore
   has its own bounded 365-day scan; it never infers signup from account age.

Outcome windows are exact elapsed intervals from that first screen: seven-day
LED board activation and separate spray-wall activation, two distinct UTC board
days within 28 days, return in days 7–13, and return in days 28–55. The denominator
for each rate is every clean newcomer whose entire corresponding 7/14/28/56-day
window is observed, independent of signup or earlier activation. Outcome
observation is capped by the earlier of the UTC cutoff and the newcomer view's
exclusive `computed_as_of`. Immature cohorts show a null rate and their eligible
count, not zero percent. Spray saves and unrelated queue/navigation triggers do
not activate; `Set Active Climb` requires an absent trigger or `put_on_wall`.

`Install Attributed` is the attribution lookup/publication observation. Apple
installation dates are not part of the normalized contract. It is neither a
store-install timestamp nor proof of earliest paid first touch. A person can be
identified across installations, so the three populations are not an install
funnel. Do not divide store spend by these consenting-person signup or climber
counts as campaign CPA, or label a keyword-report residual as Search Match.

Measurement quality is part of the report. Show store/native/view freshness,
unidentified and missing-screen people, unknown dimensions, and auth event
counts by app version/provider/OTA. The native trends diagnostic limits its
breakdown to 25 values plus Others. The separate SQL integrity check filters to
auth/board evidence before grouping, shows the latest relevant event, puts the
target 2.7.0 release first, then the newest remaining groups, and displays up to
500 groups. Neither bounded diagnostic certifies complete event coverage. Historical 2.6.0 login/signup
capture is known incomplete. Its raw observed signup counts are evidence only,
not a reliable conversion rate. The 2.7.0 repair remains **awaiting verified
release evidence** until an actual release-mode auth test supplies the release,
OTA and timestamp in `apple-ads-deployment.json`; do not invent those values or
backfill events. The repair is next-release-only, with no 2.6.0 backport.

Before closing #6285, record evidence from a real campaign and the released
2.6.0 binary: one fresh attributed download, fresh email/Apple/Google signup
including browser fallback, returning-account login without conversion,
declined and withdrawn consent, and an account switch without transferred
campaign properties. Check PostHog event UUIDs and account ownership, and
confirm App Store privacy disclosures describe advertising measurement and
product analytics. Simulator, mocked and TestFlight dummy responses prove
code paths only; they do not prove real campaign attribution.

### Paid social (Reddit, Instagram)

Dashboard: [Paid social: Reddit and Instagram](https://us.posthog.com/project/412845/dashboard/2297251).

Reddit and Instagram ads link to www tagged
`?utm_source=reddit|instagram&utm_medium=paid-social&utm_campaign=<code>&utm_content=<ad>`.
The dashboard counts sources `reddit`, `instagram` and `meta`, lower-cased. A
landing with a bare `rdt_cid` and no `utm_source` reads as `reddit` /
`paid-social`; one with a bare `fbclid` reads as `meta` / `social`, the same
fallback the store links use. The click ids are read from the event property
when www sends one and from the landing URL otherwise. Instagram adds `fbclid` to unpaid links too (a bio
link), so `meta` is not all paid: read the medium column.

| Tile | Population | What it counts |
| ---- | ---------- | -------------- |
| Landing sessions by day | www (`$lib = js`) | Sessions whose first `$pageview` URL carried a paid-social tag. A later session of the same page load replays the tags but not the URL, so it is not a second landing. Crawler rule applied per person over the same window; arm 2 removals are a column of their own so the count can be quoted as a range. |
| Store clicks and click-through by day | www | `App Install Click` in those sessions. Click-through is sessions with a click over landing sessions. The iOS and Android columns split the same sessions and can overlap. |
| By ad (`utm_content`) | www | The same sessions and clicks per ad over the whole range. |
| Android installs by install day | persons | `install_source` in the list, dated by `install_begin_timestamp`. People without an install time are one all-time row. `link_id` is our button's `placement`, never the ad. |
| Android sign-ups and 7-day activation | persons + native Android events | Installs that began in the range. Sign-up is native `Signup Completed` from an hour before the install on: observed so far, and a 7-day rate over installs at least 7 days old. Activation is the Apple Ads definition: clean Android newcomers (`growth_native_newcomers`) with a `Climb Sent to Board Success` within 7 days of their first screen, maturity capped at the registry's cutoff. |

- Every tile excludes cohort 295337 and uses the dashboard date range. Days are
  UTC.
- www tiles key on the session, not the person: landing visitors are anonymous
  ("Campaign params on www").
- Store clicks from the browser app at `/app` carry no landing tags and are not
  counted.
- The ad (`utm_content`) is known on www only. It never reaches an install: the
  store link's `utm_content` is our link id.
- **iOS installs from these ads can't be joined to a person.** App Store Connect →
  App Analytics → Acquisition → Campaigns lists them under the campaign token
  `reddit-<code>` / `instagram-<code>` (a bare `fbclid` visit is `meta`), after
  5 first-time downloads, and only once `NEXT_PUBLIC_APP_STORE_PROVIDER_ID` is
  set ("App Store" below).

Definitions are in `scripts/posthog/paid-social-queries.ts`; the dashboard layout
and copy are in `scripts/posthog/paid-social-dashboard.ts`. Print both with
`vp exec node --import tsx scripts/posthog/export-paid-social-dashboard.ts`.
Add `--validation` to print the exact queries that were run live for
`paid-social-validation.json`: the five tiles over a fixed window, and the same
SQL against sources that already had traffic (`ig`, `chatgpt.com`,
`boardsesh`). The adjacent test checks each query's SHA-256, so editing a
definition means running it again and recording the new hash and totals.
`paid-social-deployment.json` records the dashboard, insight and tile IDs:
update those insights in place rather than creating new ones.

### Link ids on Android installs

A store link can carry a link id in `utm_content` (#6027). The app's referrer
parser keeps only source, medium and campaign, but the whole referrer string is
stored as the person property `install_referrer_raw`, so the link id is
readable with no app change and for every install already made:

```sql
SELECT
  coalesce(extract(toString(properties.install_referrer_raw), 'utm_content=([^&]*)'), '') AS link_id,
  coalesce(extract(toString(properties.install_referrer_raw), 'utm_campaign=([^&]*)'), '') AS campaign,
  count() AS people
FROM persons
WHERE notEmpty(coalesce(extract(toString(properties.install_referrer_raw), 'utm_content=([^&]*)'), ''))
GROUP BY link_id, campaign
ORDER BY people DESC
```

- The values come out as Play stored them, still URL-encoded (`+` for a space).
- Test for a present value with `notEmpty(coalesce(…, ''))`. HogQL counts
  `NULL != ''` as true, so `extract(…) != ''` matches every person with no
  referrer at all.
- On 2026-10-05 this returns no rows: 2,138 people have `install_referrer_raw`
  and none of them has a `utm_content`, because no link we published set one.
  The www store links fill it from the #6027 web deploy ("Store links" below). The same
  expression on `utm_term` finds 46 people, so the extraction itself works.
- `install_referrer_raw` and the other `install_*` values are person
  properties. They are not on the `Install Attributed` event.
- iOS has no referrer, so there is no link id on iOS.

### Wall posters

A board's printed QR (#4415) and the kiosk screen's install code both land on
`/b/{slug}/{angle}/list`, which fires `Board QR Scanned` once per landing. Its
contract is in `docs/analytics/gym-funnel-analytics.md` ("Which code fires which event").

- **Scans.** Count `Board QR Scanned`, broken down by `surface` and `medium`.
  `medium` is `board` for a per-board poster and `kiosk` for the kiosk screen;
  `boardType = 'spray'` splits Spraywalls from catalogue boards. `surface` is
  `web` on every event today, and on `/b/` that means a phone WITHOUT the app: a
  phone with it opens the app, which does not fire the event yet. No property
  names the board, so there is no per-wall scan count, by design.

  ```sql
  SELECT properties.surface AS surface, properties.medium AS medium,
    properties.boardType AS board_type, count() AS scans
  FROM events
  WHERE event = 'Board QR Scanned' AND timestamp > now() - INTERVAL 28 DAY
  GROUP BY surface, medium, board_type
  ORDER BY scans DESC
  ```

- **Store clicks after a scan.** `App Install Click` with `placement = 'spray-wall'`
  (or `climb-list` for a catalogue board) and `qrMedium` set.
- **Android installs.** `install_referrer_raw` containing `spray-wall.board`, the
  link id a store button on a Spraywall page carries after a poster scan (query
  under "Link ids on Android installs" above). A kiosk scan on a catalogue board
  says `climb-list.kiosk`. The link id never holds a slug or a wall id, because
  `install_referrer_raw` is a person property.
- **iOS installs cannot be attributed to a person** (#3402). App Analytics counts
  downloads per `ct` (`spray-wall.board`) in aggregate only, after 5 first-time
  downloads, and only once `NEXT_PUBLIC_APP_STORE_PROVIDER_ID` is set ("App
  Store" below).

Kiosk scans had no count before this event. Annotate its deploy date.

### Counting sign-ups

From the 2.6.0 integration for #6285, native `Signup Completed` covers verified
email registration and genuinely new Apple/Google accounts, including browser
OAuth fallback. The backend proves account creation; entering through the
registration screen and an account younger than 24 hours are not proof. Its
event UUID is stable per account and its timestamp is the account creation
time. Current Allow and the verified account's SDK identity are required.
Missing metadata from older clients/backends remains unknown.

Use `Signup Completed` for the new campaign report above; keep the historical
age-based read below for earlier builds. Do not union the two as event counts.

PostHog could not count sign-ups before the #6027 mobile OTA. `is_new_account`
on `Login Succeeded` was null whenever the account's creation time was not
known within 5 s of sign-in, and on store version 2.5.0 that was 42% of logins
(week of 2026-09-28: true 203, null 176, false 29). That week PostHog's own
events gave 242 new people. The database figure is about 366 a week, which was
not re-checked when this was written.

From the OTA, a `Login Succeeded` that goes out null is followed by `Login
Account Age Resolved` when the creation time arrives within two minutes, with
the same sign-in properties and the same backdated timestamp. A sign-up is a
person with `is_new_account = true` on either event:

```sql
SELECT
  toStartOfWeek(timestamp, 1) AS week,
  uniq(person_id) AS new_accounts
FROM events
WHERE timestamp >= '2026-10-05' AND timestamp < now()
  AND event IN ('Login Succeeded', 'Login Account Age Resolved')
  AND toString(properties.is_new_account) = 'true'
  AND properties.$lib = 'posthog-react-native'
  AND properties.environment = 'production'
  AND person_id NOT IN COHORT 295337
GROUP BY week
ORDER BY week
```

- "New" means the account was at most 24 hours old at sign-in.
- `2026-10-05` in the query is the day the OTA went out, not a rolling date.
  Keep it as the floor: before it there is no `Login Account Age Resolved`, so
  earlier weeks undercount on this query.
- Before 2.6.0, `Signup Completed` is email sign-up only. Apple and Google find or create the
  account in one step and fire no sign-up event, so `Signup Completed` alone
  undercounts by most of the total.
- `account_age_read` on `Login Succeeded` says how the 5 s went: `ok`,
  `timeout`, `empty` or `error`. The cause of the 42% was not established. If
  the null share stays high after the OTA, this split is where to look, and
  the share of nulls that `Login Account Age Resolved` repairs is the measure
  of whether the follow-up is enough.
- A sign-in still counts as unknown when the app is closed before the creation
  time arrives, or it takes longer than two minutes. Check the remaining null
  share against the database before trusting a week.
- Every login event carries `provider` (`email`, `google`, `apple`) from the
  same OTA, next to the older `auth_method` (`credentials`, `google`, `apple`).
  They are the same fact; use `provider` on new tiles.
- The browser app's Apple and Google return (`flow = 'web'`) and www's own
  `Login Succeeded` carry no account age. This count is native only.

### "New people" has three regimes

A weekly count of first-ever native people is not one series. How a person got
minted changed twice:

| Period | What a first-ever native person is | Use |
| ------ | ---------------------------------- | --- |
| Before 2026-07-27 | Only someone who logged in. People were not tracked before sign-in, so 92 to 95% of new people logged in within 7 days. | New people who logged in. Nothing about people who never signed in. |
| 2026-07-27 to 2026-09-06 | Real people plus throwaway persons minted by app versions 2.3.0 and 2.3.1: one distinct id, about 8 start-up events, one day, no login. About 500 a week on iOS and 220 to 290 on Android. Raw counts are about 3 times the real figure. | Do not read the raw count. |
| From 2026-09-07 | Real people, including those who have not signed in yet. The throwaway persons stop as 2.4.0 and 2.5.0 roll out: 26 to 46 one-day, never-logged-in people a week per platform remain. | Raw count is usable. |

Raw first-ever native people per week from 2026-08-10: 1,070, 1,188, 1,168,
823, 591, 432, 398, 474. The fall is the artifact ending, not people leaving.

The one figure that means the same thing in all three regimes is **first-ever
people who log in within 7 days**: 494, 369, 333, 392 for the four weeks from
2026-09-07, iOS 64%. Put that on any tile that spans a regime boundary, and
annotate both boundaries.

Which 2.3.x change minted the throwaway ids was not traced in code. The dates
come from the data.

## Campaign params on www

www runs posthog-js-lite, which never parses campaign params. Until #6027 no www
event or person had a `utm_*` property: 0 of 6,661 sessions in the 28 days to
2026-10-05 had `$entry_utm_source`, although tagged links did arrive (ChatGPT,
an Instagram bio).

`packages/web/app/lib/inbound-campaign.ts` now reads `utm_source`, `utm_medium`,
`utm_campaign`, `utm_content`, `utm_term`, `gclid` (Google Ads), `fbclid` (Meta) and `rdt_cid` (Reddit Ads) off the landing URL, and
`analytics.ts` sends whichever were present as plain event properties on
`$pageview` and on every `track()` event (`App Install Click`, `Climb Handoff
Clicked`, `Playlist Handoff Clicked`, the gym funnel). PostHog derives the session's `$entry_utm_source`
from those; we do not set it ourselves.

**Break www traffic down by the session property `$entry_utm_source` or by the
event property `utm_source`. Not by the person property `$initial_utm_source`.**
The www client sets no `personProfiles`, so it runs on the SDK default
`identified_only`: an event from a signed-out visitor is sent with
`$process_person_profile: false` and writes no person property. Almost all
landing traffic is signed out, so a breakdown on `$initial_utm_source` shows
close to nothing for www while the tagged visits are all there on the session.
The person property exists only for someone who is identified on www.

- **Read once per page load, from the landing URL, and kept in memory.** A
  client-side navigation keeps it. A full page load (a locale switch, a hard
  reload on a later page) starts over from that page's URL. Nothing is written
  to browser storage.
- **Not on `$web_vitals`.** That event goes through `capturePosthog`, not
  `track()`.
- **An untagged visit sends none of the keys.** Filter on `utm_source IS NOT
  NULL`; do not expect an empty string.
- **No `$current_url` override.** `pageview()` used to pass the pathname as
  `$current_url`. The SDK spreads its own properties after the caller's, so
  every www event has always carried the full URL, query string included. The
  override was removed; the data did not change.
- Values are trimmed and capped at 200 characters. Param names are
  case-sensitive.

Annotate the deploy date: `utm_*` on www starts there and is not backfilled. For
earlier visits, parse `$current_url`.

**`utm_content` on a www event is the landing tag, not the store link id.** A
visitor who arrives on `?utm_content=ad-creative` and taps the hero button sends
`App Install Click` with `utm_content = 'ad-creative'` and `placement = 'hero'`,
and opens a store link whose `utm_content` is `hero`. The link id lives in the
store URL only, and after an install in `install_referrer_raw`. To join clicks
to installs, match the event's `placement` to the `utm_content` extracted from
`install_referrer_raw`. Joining event `utm_content` to install `utm_content`
gives wrong rows for every tagged visitor.

## Store links

Every store button on www builds its URL with `buildStoreUrl` in
`packages/web/app/lib/store-links.ts`. A link says four things:

| Value    | Untagged visit                                   | Visitor arrived on a tagged link     |
| -------- | ------------------------------------------------ | ------------------------------------ |
| source   | `boardsesh`                                      | their `utm_source`                   |
| medium   | `web` for a click on a page, `qr` after scanning a printed code | their `utm_medium`, unless it is `organic` or `(not set)` |
| campaign | `www`, or `gym-<slug>` on a gym page             | their `utm_campaign`                 |
| link id  | the button's `placement`, plus `.poster` / `.kiosk` / `.board` after a scan | the same: the link id is always ours |

The visitor's tags win field by field. A gym that links its page from Instagram
with a source and medium but no campaign still reports `gym-<slug>`. A landing
URL with a `gclid` and no `utm_source` reads as `google` / `cpc`; the click id
itself is not copied into the store link. The same fallback exists for the other
two click ids, only when there is no `utm_source`:

| Bare click id | source   | medium        | Why                                                         |
| ------------- | -------- | ------------- | ----------------------------------------------------------- |
| `gclid`       | `google` | `cpc`         | Google Ads only                                             |
| `rdt_cid`     | `reddit` | `paid-social` | Reddit appends it to ad clicks only                         |
| `fbclid`      | `meta`   | `social`      | Meta also adds it to organic Facebook and Instagram taps, so it cannot be called paid |

With several click ids the order is `gclid`, `rdt_cid`, `fbclid`. The visitor's
own `utm_*` still win field by field.

A visitor's `utm_medium` of `organic` (any case) or `(not set)` is not carried;
the link keeps `web` or `qr`. Play writes those two values itself, and the app
files any referrer whose medium is `organic` as `install_channel = 'organic'`
before it reads the source or campaign. A gym that tags its Google Business
Profile link `utm_medium=organic` would otherwise move every install from our
button out of the `campaign` count. Its source and campaign still carry.

Link ids today: `hero`, `help`, `gym-page`, `gym-page.poster`, `join-page.<session id>`, and since the
store buttons of #6027 `climb-view` (a climb page, in both the config-tuple and
the `/b/{slug}` tree), `climb-list` (a board's climb list), `spray-climb` (a
climb on a spray wall) and `gyms-directory` (`/gyms` and its three board
pages). Since #4415, `spray-wall` (a Spraywall's own page, where its share link
and printed QR land), and on the `/b/{slug}` list pages a scan adds the medium:
`spray-wall.board`, `climb-list.kiosk` ("Wall posters" above). Since #8682,
`recap-share` (a climber's shared month, `/profile/{id}/recap/{month}`), whose links
also carry the campaign `recap_share` unless the visitor arrived with their own
`utm_campaign`. `video-watch` is the store pair under a shared climb video
(`/video?id=`). `help` covers the /help index and its seven sub-pages; tell them apart
by `$pathname` on the click. `site-banner` is the iOS Smart App
Banner, which has a campaign token and no click event (below). The link id equals
the `placement` on the matching `App Install Click`, so clicks and installs
join on it: event `placement` on one side, the `utm_content` inside
`install_referrer_raw` on the other. Do not use the event's own `utm_content`
property for this; that is the visitor's landing tag ("Campaign params on www").

A climb, list or spray climb page shows one store, picked in the browser after
it loads: Google Play on Android, the App Store on an iPhone or iPad, both on a
desktop. The HTML itself always has both store links. Those pages are stored at
the Cloudflare edge for 24 hours with no user-agent split (`docs/operations/cloudflare.md`),
so the HTML cannot be about whoever asked for it first. A crawler, and a reader
with JavaScript off, gets both.

**A session invite link names its session.** The invite page
(`/join/{sessionId}`, #6004) sends `utm_campaign=session-invite` and
`utm_content=join-page.<session id>` to Google Play, so an Android install can
be traced to the invite behind it; the click carries the same `sessionId`. Split
the link id on the first `.` to get the placement back. The App Store token is
`join-page` for every invite: one session never reaches the 5 downloads App
Analytics needs, and its id would not fit in 30 characters. Nothing in the app
acts on the session id yet. Bringing an Android invitee back to the session
after install is a follow-up, and only a new store binary's first launch can do
it.

**`utm_medium=qr` changed meaning with #6027.** Before it, every gym-page Play
link said `qr`, whether or not a code was scanned. After it, `qr` means the page
was reached from a printed code and a plain click on a gym page says `web`.
Annotate the deploy date and do not compare `qr` counts across it. The 3 tagged
installs in the 28 days before the change are gym-page clicks of unknown kind.

The Capacitor retirement screen keeps its bare store URLs. It sends someone who
already has the app to update it, which is not an install.

### Paid social URLs (Reddit, Instagram)

Tag every ad URL by hand; the bare click ids above are only the fallback.

```
https://www.boardsesh.com/?utm_source=reddit|instagram&utm_medium=paid-social&utm_campaign=<code>&utm_content=<ad>
```

- Only source, medium and campaign reach the stores. `utm_content` is replaced by
  our placement link id (`hero`, `gym-page`, ...); the ad name stays on the www
  events only.
- The App Store `ct` is `<source>-<campaign>` cut to 30 characters, so keep
  `<code>` at 18 characters or fewer (`instagram-` is 10, `reddit-` is 7).
- iOS installs from these ads are aggregate-only in App Store Connect (5 or more
  first-time downloads per `ct`) and need `NEXT_PUBLIC_APP_STORE_PROVIDER_ID`.
  Android installs carry the tags into `install_referrer_raw`.

### The iOS Smart App Banner

Www pages carry an `apple-itunes-app` meta tag (root layout, #6027;
`packages/web/app/lib/smart-app-banner.ts`), so Safari on an iPhone or iPad
shows its own banner: "View" for someone without the app, "Open" for someone
with it, handing the app the page's URL without its query string.

Two groups of pages differ. `/kiosk/*` and `/embed/*` have no tag: a kiosk is a
gym's wall display and an embed sits inside someone else's site. `/auth/*` has
the tag without a URL to hand over, because a reset link is nothing without its
query string and the app's reset screen reads one without it as invalid.

**Its taps cannot be counted.** Safari fires no event when the banner is shown
or tapped, so there is no `App Install Click` for it.

**Its downloads can, once the provider id is set.** The tag carries the
`site-banner` link id as a campaign token (`affiliate-data=ct=site-banner`, plus
`pt` when `NEXT_PUBLIC_APP_STORE_PROVIDER_ID` is set), the same way a store
button does, so App Analytics lists them under the `site-banner` campaign after
5 first-time downloads. Not yet confirmed: no banner download has been seen in
App Analytics. Until one is, a rise in iOS downloads with no matching rise in
`App Install Click` is the banner.

### Google Play

The four values go into the `referrer` param, which Play hands the app through
the Install Referrer API, and are repeated as bare `utm_*` params for
readability. The app parses source, medium and campaign into `install_source`,
`install_medium` and `install_campaign`, and keeps the whole string as
`install_referrer_raw`. The link id is read from that string, so it works for
every store binary already installed, with no app change. The query is under
"Link ids on Android installs" above; add `install_source`, `install_medium`
and `install_campaign` from the same person to break it down further.

Counts are small: 3 tagged Android installs in the 28 days to 2026-10-04.

### App Store

An App Store link carries `ct` (a campaign token of at most 30 characters),
`mt=8`, and `pt` (the App Store Connect provider id) when the build has one.
Apple reports downloads per campaign in App Analytics, in aggregate. Nothing
reaches the app, so nothing reaches PostHog.

- `ct` is the link id for an untagged visit (`hero`, `gym-page`,
  `gym-page.poster`), and `<utm_source>-<utm_campaign>` (or just the source) for
  a visit whose link named a source or a campaign. A link tagged with a medium
  and nothing else keeps the link id. Characters outside letters, digits, `.`,
  `_` and `-` become `-`.
- A single gym never appears in `ct`. App Analytics hides a campaign until it
  has at least 5 first-time downloads, which no one gym's page reaches, so all
  gyms share `gym-page` and `gym-page.poster`.
- **`pt` comes from `NEXT_PUBLIC_APP_STORE_PROVIDER_ID`**, a build-time variable.
  It is a GitHub Actions variable in the Production environment, passed as a
  build-arg by `production-deploy.yml` (not a Railway service variable). It must be digits only; anything else is ignored. **It is
  not set yet**: the provider id has to be read out of App Store Connect (it is
  the `pt` value in a campaign link generated there). Until it is set, links
  carry `ct` and `mt` with no `pt`, and App Analytics attributes nothing.
  Setting it needs a new web build (the next push to main), like every
  `NEXT_PUBLIC_` variable.

## Session invites

The invite funnel, host to joiner (#6004). Before it only `Session Joined`
existed, and it over-counted.

| Step | Event | Where | Properties |
| ---- | ----- | ----- | ---------- |
| Host opens the invite sheet | `Session Invite Sheet Opened` | app | `sessionId` |
| Host sends the link | `Session Invite Shared` | app | `sessionId`, `method` (`copy_link`, `system_share`), `shareTarget` (iOS only) |
| Invitee without the app lands on www | `Session Invite Page Viewed` | www | `sessionId` (absent for `not_found`), `state` (`live`, `dormant`, `ended`, `not_found`, `unavailable`), `hasHost`, `hasGym` |
| Invitee taps a store button | `App Install Click` | www | `placement: 'join-page'`, `sessionId`, `platform` |
| Invitee with the app taps "Open in the app" on www | `Session Invite Open In App Clicked` | www | `sessionId` |
| Invitee joins | `Session Joined` | app | `sessionId` (and the older `session_id`, same value), `board_name`, `layout_id` |
| Invitee hits a dead end | `Session Join Outcome` | app | `sessionId`, `outcome` (`not_found`, `ended`, `host_away`, `sign_in_needed`, `error`), `stage` (`preview`, `join`) |

Read it with these limits:

- **`system_share` means different things per platform.** iOS reports a
  dismissed share sheet (nothing fires) and the app that was picked
  (`shareTarget`). Android reports neither, so there the event means the chooser
  was opened. Break the step down by `$os`; do not add the two.
- **A QR scan is invisible.** The invite sheet shows the code as soon as it
  opens. A scan happens on someone else's phone, so the host's side records
  `Sheet Opened` and nothing more.
- **www mostly sees invitees without the app.** An installed phone opens the
  app directly and never loads the page, so `Session Invite Page Viewed` is not
  "invites opened". It is "invites opened by someone who needs the app", plus
  the people whose link opened inside another app's built-in browser, which
  skips the app. `Session Invite Open In App Clicked` counts those who then
  asked for the app; it is a click, not proof the app opened.
- **Tie the funnel together on `sessionId`.** Every step carries it, `Session
  Joined` included from the #6004 deploy on. Joins before that deploy only have
  `session_id`. A landing on a link that names no session (`state: not_found`)
  has no `sessionId` at all: the text in such a URL is arbitrary and is kept
  out of analytics.
- **`host_away`** means the session is running but the app has no usable
  board path after checking the invite and the signed-in climber’s access.
  The screen asks the climber to contact the host and try again. An approved
  guest who can load a private Spraywall can join without the host present.
- **`Session Joined` changed meaning.** It used to fire again for someone
  already in the session who opened the invite. It now fires once per genuine
  entry. Do not compare counts across the deploy.
- **`Session Started`** carries `sessionId` and `isPublic` (the "show this
  session live" switch). It no longer sends `isDiscoverable`, which was `false`
  on every event ever sent because no screen sets the field behind it.
- **`sign_in_needed` is rare by design.** The auth gate sends a signed-out
  invitee to login and replays the link afterwards, so this outcome only counts
  the cases that reach the join screen signed out.

## Retention

Weekly or monthly, with the start and return events named on the tile, the
internal cohort excluded inside any SQL, and only cohorts old enough to have
finished the period shown as final. Mark the current, unfinished period.

## Dates to annotate in PostHog

| Date       | Change                                                          |
| ---------- | --------------------------------------------------------------- |
| 2026-07-25 | Native events start carrying `environment` (legacy binaries never do) |
| 2026-09-11 | Known crawlers stop booting the www client (#5388)              |
| #5653 web and OTA deploy | www and browser app send `$raw_user_agent` |
| next Android store binary after #5653 | New Android installs send `install_channel` (use the expression above until then) |
| 2026-07-27 | Native people start being tracked before sign-in ("new people" regime 2 begins) |
| 2026-09-07 | Throwaway persons from 2.3.0 and 2.3.1 stop ("new people" regime 3 begins) |
| 2026-09-26 | The www crawler rule applies from here (first day of the window it was measured on) |
| #6027 mobile OTA | `Login Account Age Resolved` starts; login events carry `provider` and `account_age_read`; `Tick Logged`, `Set Active Climb` and `Climb Created` carry `boardType`; `Set Active Climb` carries `trigger` (`climb_saved` on a save); `Onboarding Gate Evaluated` gains the skip reason `replayed_board_link` |
| #6078 OTA (fill in the date when it ships) | The app stops sending `$create_alias` and stops identifying signed-out installs. Native `$identify` volume drops by most of its total, upgraded signed-out installs each start one new anonymous person, and the identity split is expected to fall from this date (see "Identity-split pitfall") |
| #6027 web deploy | www events carry `utm_*` and `gclid`; every Play link carries a link id (`utm_content`); `utm_medium=qr` on a gym install starts meaning a scan; `App Install Click` on /help starts sending `placement: 'help'` |
| #6004 web and OTA deploy | `Session Joined` stops firing for someone already in the session; `Session Started` sends `isPublic` and `sessionId` and drops `isDiscoverable`; the four invite events start; www `/join` pageviews become countable (the page no longer redirects on mount) |
| `NEXT_PUBLIC_APP_STORE_PROVIDER_ID` set | App Store campaign links start counting in App Analytics |
| #2644 PR A backend deploy | `Active Users Snapshot` starts (first event the morning after). Backend events stop carrying a user: Live Activity events and `Tick Climb Not In Catalog` get a random distinct id each, so distinct-person counts on them stop meaning anything |
| #2644 PRs B and C ship | PostHog capture needs consent: people-based counts drop to the consenting subset (see "Active users") |
| #6336 OTA (2026-10-11) | The climbs grade row stays open once the Grade chip opens it (hidden by default, kept across launches); `Grade Filter Changed` and `Grade Row Toggled` start; `Climb Search Performed` carries `gradeFormat`. Under V grades one "V0" chip now sets `minGrade` 10 and `maxGrade` 12, so `minGrade != maxGrade` stops meaning "built a range" from this date. Count ranges from `Grade Filter Changed`: `withinRangeWindow = true` (the quick second tap) plus `gesture = 'hold'`. A range misfire is a `withinRangeWindow = true` change followed by a change back to one grade; `msSincePrevious` on that second event is the real gap between the two |
| 2026-10-10 (#6256 backend deploy) | The proxy stops forwarding visitor IPs: event and person country become the backend's location |
| #6342 backend deploy (fill in the date when it ships) | Consented capture is geolocated to the visitor again; country-based filters work from here |
| #6574 OTA (fill in the date when it ships) | The Bluetooth quickstart lists boards with no serial. `Board Quickstart Scan Finished` gains `serialless_count` (boards heard with no serial, one per Bluetooth device: MoonBoards and Kilter-built boxes advertising a bare `Kilter Board`) and `moonboard_count` (the MoonBoard part of it). `found_count` stays serials-only, so its series continues across the change. Both new counts are devices, not boards: an Android controller that rotates its private address mid-scan can count twice. Earlier events have no `serialless_count`; a scan that heard nothing has all three at zero |
| Board picker auto-scan OTA (fill in the date when it ships) | `Board Quickstart Scan Finished` gains `trigger`: `sheet` (the Bluetooth quickstart sheet), `picker_auto` (the board picker's in-range slot scanning by itself on open) or `picker_tap` (that slot's scan button). The picker scans on most opens once its in-range slot ships, so the event's volume jumps; keep `trigger = 'sheet'` (or a null `trigger`, every earlier event) to continue the sheet's series. A picker scan that gives the radio to another Bluetooth scan (the rest timer's connect, for one) ends with the new `outcome = 'preempted'` |
| Gym arrival scan OTA (fill in the date when it ships) | `Board Quickstart Scan Finished` gains `trigger = 'app_open'`: the silent scan when a signed-in climber with Bluetooth allowed opens the app or comes back to it. It is sent for 10% of sessions ([event sampling](event-sampling.md)), so the event's volume rises a little: sum `analytics_sample_weight` to count these scans, and never compare raw counts across triggers. It carries no `bleEvidence*` property. Most of these end as `stopped` within seconds because the climber's own board was heard. Keep `trigger` to `picker_auto` and `picker_tap` for anything about the board picker. A picker opened within 30 s of such a scan can show its boards without a scan event of its own, so `picker_auto` dips slightly. `Gym Arrival Found { evidence, outcome }` starts: once per visit and finding, not once per open |
| Gym arrival card OTA (fill in the date when it ships) | A climber at another gym can be on that gym's board without picking it, so `boardUuid`, `layout_id` and angle on climb events change with no picker event before them. `Board Swap Completed` and the picker events don't count these; `Gym Arrival Auto Switched` and `Gym Arrival Switched` do. `Gym Arrival Card Shown`, `Dismissed`, `Asked` and `Undone` start. Watch `Undone` with `automatic = true` over `Auto Switched`: above 1 in 10, automatic switching goes off ([gym arrival](../product/gym-arrival.md)) |
| Board picker layout OTA (fill in the date when it ships) | The picker's five tiles, Popular setups and the Bluetooth quickstart sheet go. `Board Quickstart Scan Finished` stops sending `trigger = 'sheet'`: every scan from here is the In range slot's (`picker_auto` or `picker_tap`). `Board Picker Add Selected { kind, surface }` starts (the + menu, the empty state, "Where do you climb?"; about 1 per 10 picker opens). `Board Picker Selection Completed` gains `pickSource = 'gym_walls'` (the "Also at {gym}" rows), and its `bluetooth` now means the In range slot. `First Board Path Chosen` `path = 'scan'` now means a tap in the In range slot (the scan link is gone) and `spray_wall` shows on the launch gate entry too. `Board Created` and `Board Builder Abandoned` stop sending `source = 'popular_seed'` |
| #6358 web deploy and OTA (fill in the date when it ships) | Analytics starts on by default outside the prompt regions (EU, EEA, UK, Switzerland, China, South Korea and the rest of `CONSENT_PROMPT_COUNTRIES`), so PostHog person and event counts from those other countries jump on this date. Do not compare those counts across it. Install attribution (`Install Attributed`, Apple Ads campaign fields, `install_*` person properties) keeps needing an explicit Allow, so its counts do not jump; the share of people who carry them falls instead |
| community-monthly-stats first run (fill in the date when it ships) | `Community Monthly Summary` and `Community Monthly Rank` start. The first Monday run sends the 12 months before it as well, so those months appear on one day; read them by their own `month`, not by when they arrived |
| 2026-10-19 (crew browse UI, #4281) | `Set Active Climb` gains `trigger = 'put_on_wall'` when a climber commits a pinned preview on purpose: the Put on the wall (or Set active) button, or the lightbulb relaying it. It is a real pick: filters on `trigger != 'climb_saved'` count it unchanged. Crew commits are the ones with `participantCount >= 2` |
| 2.7.0 store binary (fill in the date when it ships) | The #5654 first-connect confirmation ("Connected to {{board}}") reaches every enrolled account's first connect, in both arms. 2.7.0 is the first binary that enrols, and until this release the confirmation also needed **Light the board when I tap a climb** on, which 2.7 turns off by default: TestFlight or QA-forced readings from earlier 2.7 builds undercount it. It has no event of its own (a one-time dialog, under the gesture rule), so read its reach as the enrolled accounts (`arm_connect_step` set) whose first `Bluetooth Connection Success` comes from 2.7.0 or later. Its body now says what lights next (every tap, Put on board's 45 s window, until stopped on a MoonBoard, or one climb), so a confirmation effect read across builds compares different copy |
| 2.7 preview-first (OTA promoted 2026-11-02 per the changelog refresh `968f583766`; confirm with `vp run ota:rollout -- status`) | A tap on a climb opens a preview instead of lighting it, so `Set Active Climb` with `trigger = 'put_on_wall'` counts the Put on board presses (and the MiniPlayer bulb's Put on board) that start each drive. The climbs picked while its timed drive runs (45 s by default) or a MoonBoard drive runs keep a null or navigation `trigger`. Before 2.7 most picks carried a null `trigger`. Counts of climbs picked that keep null and `put_on_wall` stay comparable; a `put_on_wall`-only count jumps and must not be read as growth. Split by app version |
| MoonBoard drives like every board (#7218 OTA, fill in the date when it ships) | A MoonBoard's Put on board takes Stop driving after (45 s by default) instead of its own Until I stop, and in a crew drives only with In a session too on, as Always drive the wall does there. `Drive Mode Started` / `Drive Mode Ended` with `boardType = 'moonboard'` and `startedBy = 'tap'` shift from open-ended (`windowSec` null) to timed drives, and crew MoonBoard drives drop where In a session too is off. `Setting Changed` stops sending key `moonboardPutOnBoardKeepsLighting`. Split MoonBoard drive lengths at this date |
| Next / Previous telemetry OTA (fill in the date when it ships) | `Set Active Climb` starts firing on every Next and Previous, with `trigger` `next`, `previous` or `rest_timer`. Its volume jumps by about one event per step. A count of climbs picked must keep only `trigger` null or `put_on_wall`; a filter on `trigger != 'climb_saved'` alone counts the steps too from this date |
| #4415 web deploy (fill in the date when it ships) | `Board QR Scanned` starts on `/b/{slug}/{angle}/list`: kiosk and board-poster scans had no count before it. `Gym QR Scanned` starts waiting for consent to settle; before this it fired too early and was dropped, so its earlier counts are near zero for that reason, not for lack of scans. Store buttons on a Spraywall page start sending `placement: 'spray-wall'`, and a `/b` list page reached by a scan adds the medium to the link id (`spray-wall.board`, `climb-list.kiosk`) |
| Dead-swipe fix OTA (fill in the date when it ships) | A swipe in the player no longer waits for good on a next climb whose board never paints: it goes 700 ms after the page is mounted, or at once onto a board that failed. Such swipes add `heldArtState` and `heldMs` to `Queue Navigation`; earlier events have neither, and before this date those swipes did not step at all, so `Queue Navigation` swipe counts per player session rise slightly from here |
| Then-signposts queue sheet OTA (fill in the date when it ships) | `Queue Sheet Opened` gains `from` (`preview` or `current`) and `upNextBucket` (`0`, `1-3`, `4-10`, `11+`). Earlier events have neither; read the share of `from = 'preview'` opens with Up next filled only from this date |
| #6940 OTA (fill in the date when it ships) | Mobile starts firing `Queue Navigation` (Next and Previous in the player and the MiniPlayer, with `method`, `surface` and `outcome`) and `Queue Sheet Opened`. www's `Queue Navigation` stopped with W-16; read mobile's on `surface`, which www never sent |
| Picker At {gym} OTA (picker/velvet-v2, fill in the date when it ships) | The picker's In range rows and Also at {gym} become one At {gym} section. `Board Picker Selection Completed` gains `section` (`at_gym`, `hero`, `your_boards`, `near_you`, `offline`, `map`) and `position` (0-based in that section); `pickSource = gym_walls` now means a wall At {gym} that came from the board you're on, and `bluetooth` one the scan put there. `Board Picker Selection Completed` and `First Board Picker Skipped` gain `nearbyResultCount` (boards Near you had found by then, `null` before it answered), so Near you empty vs results reads per pick and per skip. `Board Picker Opened` gains `locationStatus` as known at the opening, mostly `idle`. |
| Picker Near you first OTA (picker/near-you-first, fill in the date when it ships) | With location allowed, Near you moves above Your boards; without it, Near you is gone and a banner at the foot of the picker asks for location (Allow location, or Open Settings once refused for good). Expect more `section: near_you` picks from climbers with location and none from those without; no new event, so read it from `section` and the opening's `locationStatus`. |
| Home pill opens the picker (fill in the date when it ships) | A tap on the board in Home's bar opens the board picker, so `Board Picker Opened` steps up from climbers who only switch boards. Its first row, the gym's boards side by side, sends `Board Picker Selection Completed` with `section = 'gym_row'` and `pickSource = 'gym_walls'`. Those boards leave `at_gym` and `your_boards` in that picker, so read the three together |
| #8026 web deploy (fill in the date when it ships) | The climb page's second hand-off and store block (the copy under the facts) goes. `Climb Handoff Clicked` with `surface = 'climb_front_door'` and `App Install Click` with `placement = 'climb-view'` keep their names and properties but lose the clicks that block took, so both step down from this date. It is a layout change, not lost interest; read climb-page click-through across it as a new series |
| #8032 web deploy (fill in the date when it ships) | On a phone the climb page's filled button becomes the store ("Get the free app", one store per phone) and the hand-off to the browser app drops to a text link, so `App Install Click` with `placement = 'climb-view'` should step up and `Climb Handoff Clicked` with `surface = 'climb_front_door'` step down from phones. On a laptop the hand-off stays the filled button and a QR code carries the climb to a phone; the store buttons beside the code send `placement = 'climb-qr-card'` (link id `climb-qr-card`), so `climb-view` stays the phone's button. `Climb QR Scanned` starts (`medium = 'desktop'`, one per landing, after consent), and store clicks after a scan carry `qrMedium = 'desktop'` and the link id `climb-view.desktop` (`utm_medium=qr`). Android and non-Safari iOS phones get a sticky install bar once the hero button scrolls away: `App Install Click` with `placement = 'sticky-bar'` starts on climb pages (link id `sticky-bar`, or `sticky-bar.desktop` after a scan). Read climb-page installs as the sum of `climb-view`, `sticky-bar` and `climb-qr-card`, and compare four weeks before and after: there is too little traffic for an A/B test |
| Climb page app module web deploy (seo-pages/a5, fill in the date when it ships) | A climb page gains "What you get in the app" near its end, with its own store pair: `App Install Click` with `placement = 'climb-app-module'` starts (link id `climb-app-module`, or `climb-app-module.desktop` after a scan). Read climb-page installs as the sum of `climb-view`, `climb-qr-card`, `sticky-bar` and `climb-app-module`. The comments section no longer loads for signed-out readers until they tap Show comments, so comment and vote queries from climb pages drop; that is the change, not an outage |
| Location re-ask OTA (add-board wizard PR 2, fill in the date when it ships) | The gym map stops showing the location prompt on every open, and the picker's onboarding handoff stops showing it on arrival: expect fewer system prompts and, at first, fewer climbers with location allowed. `Location Ask Shown` and `Location Ask Answered` start (the "See gyms near you" card on the picker and the gym map; a "Not now" quiets both for 14 days). `Board Picker Opened` now waits for the permission read, so `locationStatus` stops reading `idle` for everyone (allowed climbers read `loading` or `granted`) and gains `locationPermission`. Compare `locationStatus` only from this date on |
| Board-list hero web deploy (B4, fill in the date when it ships) | On a phone the board list's filled button becomes the store ("Get the free app") and the hand-off to the browser app drops to a text link; the second hand-off and store block at the end of the list goes. Expect `App Install Click` with `placement = 'climb-list'` to step up and `Climb Handoff Clicked` with `surface = 'list_front_door'` to step down from phones. On a laptop a QR code carries the list to a phone; the store buttons beside it send `placement = 'climb-list-qr-card'`, so `climb-list` stays the phone's button. `List QR Scanned` starts (`medium = 'desktop'`), and on the config-tuple list store clicks after a scan carry the link id `climb-list.desktop`. Read board-list installs as the sum of `climb-list` and `climb-list-qr-card`. The list's preload moves from the first row's thumbnail to the first climb's full board render, the new hero |
| Store badges web deploy (fill in the date when it ships) | Every www store link becomes the official App Store or Google Play badge (a text button stays only for the retired Capacitor app's "Update the app"). The home hero changes most: on a phone the filled "Get the free app" button becomes the badge for that phone's store (`placement = 'hero'`, unchanged), and from 1100px the App Store / Google Play button pair becomes a QR code card with both badges (`placement = 'home-qr-card'`, new), so `hero` clicks become phone-only and step down while laptop clicks move to `home-qr-card`. `Home QR Scanned` starts (`medium = 'desktop'`), and a phone's store click after a scan carries the link id `hero.desktop`. Read home installs as `hero` + `home-qr-card`, and compare four weeks before and after |
| Setter, playlist and list integration web deploy (B5, fill in the date when it ships) | On a laptop a setter page and a public playlist show a QR code that carries the page to a phone. `Setter QR Scanned` and `Playlist QR Scanned` start (`medium = 'desktop'`), and store clicks after a scan carry the link ids `setter.desktop` and `playlist.desktop`. The QR cards' store buttons send `placement = 'setter-qr-card'` and `'playlist-qr-card'`. From md the setter page's own store pair (`placement = 'setter'`) is replaced by the card, so `setter` clicks become phone-only and step down. On a phone the playlist's filled button becomes the store ("Get the free app", `placement = 'playlist'`) and the hand-off drops to a text link, so `App Install Click` with `placement = 'playlist'` should step up from phones and `Playlist Handoff Clicked` step down; on a laptop the hand-off stays the filled button. Read setter installs as `setter` + `setter-qr-card` and playlist installs as `playlist` + `playlist-qr-card` |
| Front-door store badges web deploy (fill in the date when it ships) | The last text store buttons become the official badges. On a phone the climb page, board list and playlist's filled "Get the free app" button becomes the badge for that phone's store (`placement = 'climb-view'`, `'climb-list'`, `'playlist'`), and the gym page's App Store / Google Play buttons become the two badges (`placement = 'gym-page'`). Placements, link ids, `qrMedium` and the click payloads do not change, so a step in those placements' `App Install Click` is the look alone. The sticky install bar keeps its "Get the app" button. Compare four weeks before and after |

None of these repairs past data. Annotate them; do not backfill.

## Growth dashboard extension: October 2026

Dashboard [Growth: monthly baseline](https://us.posthog.com/project/412845/dashboard/2170056)
adds engagement distribution, newcomer progression, acquisition retention and
contribution reporting. Reusable HogQL definitions live in
`scripts/posthog/growth-queries.ts`. This extension uses existing events and
adds no product tracking.

| Insight | Content |
| ------- | ------- |
| Who comes back: board-day distribution | Bucket sizes, population shares, returners and the overall weighted rate. |
| Weighted retention: adjacent 28-day windows | Completed board and app return rates on the fixed grid. |
| Newcomer activation: 28-day preview and 56-day funnel | Ordered registration-to-board-day progression with eligible counts. |
| Acquisition quality: first-touch sources | Independent activation outcomes, observation maturity and source quality. |
| Acquisition cohorts: app retention | Weekly acquisition cohorts returning with a screen view. |
| Acquisition cohorts: board retention | Weekly acquisition cohorts returning with a successful board send. |
| Acquisition cohorts: engagement contribution | Completed-period contribution history and shares of the active base. |

The first two extend existing insights; the other five are additions. The Apple
Ads status text card describes missing inputs without inventing acquisition or
cost figures. Existing activity tiles stay on the dashboard.

### Shared population, dates and identity

All product activity uses native production events and excludes internal cohort
`295337`. Count canonical PostHog `person_id`, not event `distinct_id`, devices,
accounts or reported installs. A merged person is counted once; the unresolved
identity splits described above remain a measurement limit.

Calendar reporting uses a fixed 28-day UTC grid anchored to **2026-10-09
00:00:00 UTC**. Intervals include their start and exclude their end. Each
retention observation compares a preceding period with the following,
non-overlapping period. Publish it only after both periods have ended. The
historical trend advances one 28-day period per point; adjacent observations
reuse a period as the previous point's return period and the next point's
starting period, so trend points are not independent samples.

Native production tags begin on 2026-07-25. Omit retention comparisons whose
preceding period starts before that date: those intervals contain days before
this population was recorded. On this grid, **2026-10-09 is currently the only
fully covered, completed retention point**. The trend gains its next point on
2026-11-06; it must not fill earlier points with incomplete legacy coverage.

Default activity reporting covers 168 days. The daily view retains activity
from the latest fixed-grid boundary minus 168 days, so the raw refresh can cover
up to 195 days and never truncates the oldest complete reporting period.

The newcomer registry retains up to 365 days of acquisitions and their native
activity. This allows all six 28-day age intervals to mature before people age
out; source-quality totals cover this same acquisition horizon. Older or unclean
people remain in the existing/unclassified contribution group. The versioned
`ACQUISITION_HISTORY_DAYS` constant can extend longer comparisons. Each matrix
has at most 53 weeks × 6 intervals, within its explicit 400-row bound.

Event scans are bounded by dates and event names. Newcomer first-ever checks inspect
older events only for candidate identities; they must still check every library
and environment. The
`growth_native_person_days` view aggregates daily activity;
`growth_native_newcomers` holds first-ever acquisition, cohorts and milestones.
Both shared views are materialized and refresh daily. Show the refresh time
and do not label incomplete periods as final.

### Engagement distribution and weighted retention

A board-active day is a UTC calendar date with at least one `Climb Sent to Board
Success`. Multiple sends on one date count as one day. A successful Bluetooth
connection alone does not count. Buckets are mutually exclusive: 1, 2–3, 4–7
and 8+ days in the preceding period.

The bucket table shows unique people, share of all preceding-period board-active
people, returning people and return percentage. A return is at least one
successful send in the following period, irrespective of its frequency. The
overall row and trend use **sum(returners) / sum(previous-period people)**;
averaging the four bucket percentages gives the wrong denominator.

Verified baseline: preceding **2026-08-14 to 2026-09-11**, return
**2026-09-11 to 2026-10-09**, all endpoints at midnight UTC.

| Previous board-active days | People | Population share | Returned | Return percentage |
| -------------------------- | -----: | ---------------: | -------: | ----------------: |
| 1 | 870 | 42.88% | 343 | 39.43% |
| 2–3 | 678 | 33.42% | 437 | 64.45% |
| 4–7 | 371 | 18.28% | 299 | 80.59% |
| 8+ | 110 | 5.42% | 107 | 97.27% |
| All board-active people | 2,029 | 100% | 1,186 | **58.45%** |

Reconcile these totals with the existing activity and return insights using the
same population and exact dates. The app-retention comparison retains its own
app-active denominator: people with at least one `$screen` in the preceding
period, returning with at least one `$screen` in the following period.

### Newcomer progression and observation maturity

Use first-ever newcomers as defined above, starting **2026-09-07**, after the
documented throwaway-identity regime. Require a first native production `$screen`
and exclude events before it. Exclude people whose first-entry app version is
2.3.0 or 2.3.1. Android candidates use verified released store builds
`2001018` (2.4.0) and `2001108` (2.5.0); maintain that allowlist after confirming
new releases. Newly observed 2.6 builds are not yet verified and do not qualify.
Phantoms and internal people are excluded. Do not replace the first-ever test
with the first production-tagged event or count a returning account's fresh
installation as an acquisition.

The six-stage progression is first app screen, registration, first successful
board send, second distinct board-active day, fourth distinct board-active day,
then a successful send during days 28–55. Registration and board-day milestones
must occur during days 0–27 and in that order. Day 0 is the UTC calendar day of
the first screen; activity on that day still has to occur at or after the first
screen's timestamp. The ordered funnel counts distinct board days after
registration, beginning with the first qualifying send. Show each stage's
people, percentage of entrants, and percentage of the previous stage. The
completed funnel includes only newcomers
whose entire 56-day window has elapsed. A separate first-28-day preview includes
the first five stages for completed first periods; the full funnel remains
pending until its 56-day observations mature.

Registration evidence is `Signup Completed`, or `is_new_account = true` on
`Login Succeeded` / `Login Account Age Resolved`, deduplicated per person.
Recover missing evidence from a valid `person.properties.first_seen_at` account
creation timestamp: shared `buildCohortPersonProperties` writes it with
`$set_once`. Explicit registration evidence takes precedence when it conflicts
with that property. Invalid, missing or out-of-window evidence remains unknown;
an old account timestamp must not turn a returning account into a new sign-up.

Show people with no successful send, plus overlapping subcounts with observed
`Climb Search Performed` browsing or `Bluetooth Connection Success` without a
send. Missing send evidence means **no observed successful board send**, not
proof that the person has never climbed. Browsing and connection success do not
count as board activation or retention. Keep the existing spray-wall activation
definition separate: spray walls cannot emit successful Bluetooth board sends.

As of **2026-10-10**, no clean newcomer cohort has a completed 56-day observation.
Do not publish a zero retention rate for those pending cohorts.

### Acquisition quality and cohort retention

Group newcomers by acquisition week (Monday UTC). Retention periods are relative
to each person's acquisition day, not calendar reporting buckets. App retention
requires `$screen`; board retention requires `Climb Sent to Board Success`.
Both matrices show full cohort size and retention percentage. Their linked
“Acquisition retention: eligible and retained cohort counts” table shows the
exact eligible and retained people for each 28-day age period. A cell's denominator includes only people whose full
period has elapsed; immature cells are pending. People with no board day remain
in the eligible board-retention denominator.

Source comparisons show newcomers, registration conversion, first-send
conversion, 2+ first-period board-day conversion, exact Day-28 app and board
retention, days-28–55 app and board retention, and mean first-period board-active
days. Mean board days includes zero-day people. Source conversions measure
independent outcomes among all eligible newcomers; board outcomes do not require
the ordered funnel's registration stage. First-period outcomes use newcomers
with a completed first 28-day period; exact Day 28 requires completion
of that UTC day, and subsequent-period retention requires all 56 days. Label
app and board return definitions separately.

First-touch attribution chooses the earliest meaningful acquisition-linked web
landing or timestamp-matched install evidence, independently of later campaign
interactions. Play attribution is eligible only when immutable
`install_begin_timestamp` is within the 24 hours
before `first_native_at`, the earliest native production event (not the first
screen). Older-install referrers remain unknown for this acquisition. The live
www schema does not yet carry UTM event properties; parse verified
`$current_url` at the earliest linked landing when it carries meaningful attribution for initial tags and
use acquisition-linked referrer evidence. Do not assume UTM event properties
exist or assign an unrelated later web campaign to a native acquisition. Keep
the evidence and campaign fields beside the derived source.
Sources are verified Reddit/community, known organic store discovery, Apple
Ads, direct/unknown, and other identifiable sources. Known Android organic
discovery is distinct from unknown iOS acquisition. A missing referrer, iOS
device, store-button click or App Store campaign aggregate proves neither an
organic install nor an Apple Ads acquisition.

### Contribution and Apple Ads readiness

The cohort-contribution table groups by acquisition cohort and completed
calendar activity period. It shows board-active people and their share of all
board-active people in the same period, board-active person-days, successful
board sends, `Tick Logged` events, submitted grade ratings, submitted quality
ratings and `Climb Created` events. These are observed contribution counts,
not unique published climb or database-record counts. Tick events with
`hasDifficulty = true` or `hasQuality = true` count the respective rating
submissions. Report draft creations separately; a creation event does not prove
publication, and later draft publication cannot yet be counted reliably.

The Apple Ads status card links to the separate campaign dashboard. Store
reporting and current person attribution are available, but consent coverage,
identity continuity and the historical 2.6.0 signup gap still limit product
conversion interpretation. Keep Apple delivery, attributed people and validated
newcomers separate, as specified in [Apple Ads (iOS)](#apple-ads-ios).

Known limits:

1. Historical 2.6.0 auth success/signup telemetry is incomplete; 2.7.0 still
   requires release evidence. Missing events cannot establish failed signup.
2. iOS has no install referrer; reliable anonymous web-to-iOS acquisition joins
   and known organic App Store attribution are unavailable.
3. Current Apple association does not prove earliest paid first touch.
   Consent, missing screens and unresolved identities affect the observed subset.
4. Unique published-climb identifiers and draft-to-publication evidence are
   missing. Creation-event counts must not be called unique published climbs.
5. Retention needs fully mature cohorts. Older acquisition regimes and partial
   windows must not fill a pending 56-day cell.

### Versioning and validation

Export the reproducible definitions with
`vp exec node --import tsx scripts/posthog/export-growth-dashboard.ts`. The export
includes two materialized views, four existing-insight updates, five dashboard
additions and three saved detail insights. `deployment.json` records their live
IDs; use updates for those IDs rather than creating duplicate insights. Read
`latest_history_id` before a view update and pass it as `edited_history_id`.
After changing a view, run a full refresh and check its status before forcing
insight refreshes. Preserve dashboard membership and all existing tiles.

Export synthetic integration queries with the same command plus `--fixtures`.
Execute those queries through PostHog, then refresh `fixture-validation.json`
with each query's SHA-256 and returned rows. The local test verifies that the
current exact HogQL matches the executed query and checks bucket edges, stale
refresh boundaries, distinct dates, registration ordering, invalid account
dates, first-touch precedence and 28/29/56-day observation maturity. It uses
recorded synthetic SQL results; it does not contact live PostHog during CI.
`live-validation.json` records the independent count reconciliation.

As of 10 October: 452 clean newcomers have complete first-28 observations;
394 registered, 201 sent a climb, and 121 reached two board-active days. The
ordered registration-first funnel has 198 first senders, 119 two-day users and
63 four-day users. Those smaller counts reflect its registration prerequisite.
No one has a mature 56-day observation yet. Latest-period contribution totals
reconcile to all 2,387 board-active people.


### Apple Ads dashboard deployment and fixture validation

`apple-ads-deployment.json` records stable dashboard/insight/tile IDs and the
actual deployment time. Keep the existing all-source insight IDs; publishing
adds the separate sections and moves the old charts into their labelled
baseline section without deleting them. Update the baseline growth dashboard's
status text from the versioned `paidAcquisitionBody` too.

Export synthetic calculations with
`vp exec node --import tsx scripts/posthog/export-apple-ads-dashboard.ts --fixtures`.
Execute every exact query in PostHog and record its query SHA-256 and returned
rows in `apple-ads-fixture-validation.json`. The adjacent test checks the hashes
and edge-case results, so a calculation edit needs fresh execution evidence.
Fixtures contain synthetic identities and synthetic spending only; do not put
actual campaign finances in repository fixtures. Reconcile live campaign and
ad-group delivery totals and inspect coverage before publishing the dashboard.

## Website refresh journeys (#7844, #7868)

The refresh owner waived the historical-baseline prerequisite. The event names
below describe clicks, not completed installs, app loads or donations. All use
www's existing consent and production-host checks; a declined or unanswered
visitor sends none of them. There is no new consent-answer counter.

| Journey | Event and bounded properties | Outcome to inspect separately |
| --- | --- | --- |
| Install | `App Install Click {platform, source, placement}` | Store-link attribution; never call a click an install |
| Browser app | `Web App Opened {placement}` | A later app climb opened or successfully lit |
| Compatibility | `Compatibility Board Selected {board, source}` | Store clicks by the selected board |
| Import | `Import Path Chosen {source}` (`account-link` or `aurora-export`) | `Board Account Linked` |
| Spray wall | `Spraywall Path Clicked {placement}` | `Board Created {boardType: spray}`, then `Climb Created` |
| Build plans | `Build Plans Path Clicked {placement}` (`home`) | `Build Plans Page Viewed`, then `Build Plans Preview Requested` |
| Navigation | `Nav Link Clicked {area, target}` | The bounded destination chosen in header, menu or footer |
| Support | Existing `Support CTA Clicked {cadence, currency, src, option, placement}` | A donation completion, only when a payment provider confirms it |

The shared builders are in `@boardsesh/analytics`; www's
`website-journey-analytics.ts` bridge applies the existing analytics gate.
`StartClimbingButton` defaults to the hero placement; header and footer pass
explicit placements. Same-tab app handoffs use the existing 250 ms flush bound;
new-tab and modified clicks keep normal browser behavior. Store links keep every
historic placement, including `bring-your-logbook`, and add the refresh's new
placements without renaming past attribution.

Use the populations, internal cohort 295337 and www crawler rules above when
building insights. Behavioural conversion measures cover consenting people;
first-party active-account snapshots use a different denominator. Board
activation means a successful board send or logged tick within seven days of
an observed first app visit. Spray-wall activation means creating a spray wall
and its first climb within fourteen days of that visit. Week-two return means
an observed app activity on days 7–13 after that visit; count only cohorts whose
whole window has elapsed. Do not divide a mature numerator by immature arrivals.

A website click cannot be joined to an iOS install person via App Store campaign
tokens. Android link IDs permit aggregate attribution by placement, not proof
that the clicked browser and installing phone belong to the same person. Keep
website clicks, store reporting and app activation as separately labelled
observations unless verified shared identity exists. Assisted spray-wall setup
cannot be separated from self-service without an explicit assistance signal.

New pages should call the shared builders when adding their actual CTA. Partner
enquiry submission and completed donations are not inferred from email or
external-link clicks. Card giving and running-cost publication remain deferred
in #7877. No synthetic events, baseline figures or human comprehension results
are created by this change. These events fire only on deliberate clicks; no
new render, scroll, timer or hover events consume the event budget.

## Public website figures

The homepage proof (`marketing.home.hero.proof`) uses `communityStats`: distinct non-null signed-in user IDs and count of `board_climb_events` rows newer than 30 days. Rows require approximately 60 seconds of sustained board presence. Repeated lighting of the same problem counts again, so copy says “times”, never distinct climbs or sends. Climbers round to hundreds; lighting events round to thousands. These figures exclude photo-only spray wall use and are not all-product MAU. Source: backend `social/community-stats.ts`; public cache TTL is one hour.

The homepage and directory location figure counts directory listings, including gyms, clubs and home walls from public board-location sources and climber submissions. It measures directory coverage, not customers or Boardsesh adoption. Do not publish a per-board climber split or an unverified all-product monthly-active figure.

For epic #7844 the owner explicitly waived baseline collection before shipping the website improvements. No elapsed observation or experiment is claimed by these changes.
