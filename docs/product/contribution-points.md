# Contribution points

Contribution points (#8409) reward climbing on Boardsesh and what other
climbers get from your work: your sends, the ratings and beta that help other
climbers, and sends of the climbs you set. The rules follow the karma model in
the boardsesh-science repository (PR #1, "karma reward model"), which scored
them against the real logbook before any code was written. That repository is
private, so this page names its findings but never quotes its numbers.

This page is for maintainers: what earns, the guards, the tables, the worker
that writes them, the rebuild and the kill switch. The API is added by a later
PR in the #8409 stack, and referral rows by #8934.

## What earns

Every row has a kind, a price, a source and a bucket. The source names what
the row is for, and at most one live row exists per earner, kind and source.
An invite row has a second guard: at most one live row per invited climber
and kind across every inviter (`contribution_points_referral_once_idx`).
The worker skips an invite restore or insert that index would refuse, so a
moved invite never rolls back a page.
The bucket is the ISO week (UTC) the row is capped in, read from server time.

| Kind | Category | Source | Points | When |
| --- | --- | --- | --- | --- |
| `climb_participation` | climbing | week | 5 | a week with any eligible native tick, attempts and your own climbs included |
| `climb_first_send` | climbing | climb | 5 | your first send of a climb; 30 a week |
| `climb_strength` | climbing | climb | up to 5 | the grade bonus of a first send, for your 10 hardest first sends of the week |
| `help_rating_quality` | help | climb and angle | 2 | your earliest counted send there with a star rating |
| `help_rating_grade` | help | climb and angle | 2 | your earliest counted send there with a grade opinion |
| `help_rating_quality_scarce`, `help_rating_grade_scarce` | help | climb and angle | 1 | fewer than 10 other raters, setter left out, gave that opinion there before you |
| `help_beta_first` | help | climb and video | 20 | the climb's first listed video, at a compatible angle |
| `help_beta_wanted` | help | climb and video | 30 | the climb's first video, posted after at least 5 climbers other than the setter logged a send at its angle (any angle for a video with none) |
| `help_beta_alternative` | help | climb and video | 10 | every other earning video |
| `setting_early` | setting | climb and sender | 3 | a sender ranked 1 to 10 on your climb |
| `setting_later` | setting | climb and sender | 1 | a sender ranked 11 to 50 |
| `community_referral_activation`, `community_referral_retention` | community | invitee | 10, 20 by taper | an invitee you brought in started climbing (signup + 7 days), then came back (signup + 28 days) |

A rating bundle is one rater, climb and angle. Up to 30 bundles a week earn,
and a bundle takes a slot only when one of its fields earns. A poster earns at
most 3 beta rows a week. A setter earns at most 50 points a week, ranked by
each sender's first-send server time; the row that crosses 50 is paid the
remainder. The strength bonus is `min(5, floor(V / 2))` of the climb's current
grade at that angle: a confirmed or provisional crowd grade, or on MoonBoard a
real catalogue benchmark.

Referral rows follow a taper over each signup-month cohort (deviation D12,
owner override of 21 Dec 2026) instead of the model's cap of 3 invitees
(`model.py:315-344`). The cohort is an inviter's referrals signed up in one
UTC month. Invitees that activated, are not excluded or self-referrals, and
whose activation is not vetoed (on its own, by a month block or by an
inviter block, see "Invite vetoes") are ranked by signup time, then referred
id.
Positions 1 to 3 earn 10 and 20, positions 4 to 10 earn 5 and 10, and every
later position earns 2 and 5. A retention row keeps its invitee's position.
A veto, an exclusion or a deleted invitee frees its position, so later
invitees move up and their rows are superseded at the new price. The tail is
open: there is no ceiling (owner decision 6). `referralCohortCeiling` and a
last tier that pays 0 are both built, so bounding it is a new price version.
A ceiling is spent in `earned_at` order (position, then activation first, on
a tie), not position by position as spec 3.1(a) first said: a retention set
before day 28 must never take budget from a later invitee's activation row
that is already written. A ceiling below what positions 1 to 3 earn (90
today), or a 0-point tier from position 3 or earlier, fails validation,
because it would stop a cohort from ever unlocking Community builder.
The dry-run metric for D12 is the tier distribution.

"Help" is the karma category: rating and beta rows count toward both the Rung
and karma. Climbing, setting and community rows count toward the Rung only.

Prices and caps live in `CONTRIBUTION_PRICE_VERSIONS` (`packages/shared/contribution-points/src/values.ts`).
A retune appends a version with a start date. A row keeps the price of the
version in force at its `earned_at` and stores that version in
`config_version`, so a retune never reprices old rows. A referral row takes
its tier and points from the version in force at the start of its signup
month (`referralPriceFor`), so one cohort is never priced two ways. `earned_at` is always
server time, never the climber's `climbed_at`.

The level, "Rung", is a ladder over lifetime points of every category: 25, 60,
125, 250, 500, 1,000, 2,000, 4,000, 8,000 and 16,000, then each floor doubles
(`rung.ts`). The numbers are not public copy and wait for the dry run below.

## Guards

The planners are pure functions over facts (`packages/shared/contribution-points/src/planners/`).
A fact that fails a guard writes no row:

- **Not yourself:** no first send or strength on your own climb, no rating of
  your own climb, no setting row for your own send, no beta row for a video
  on your own climb.
- **Climb filter:** no drafts, no unlisted or hidden climbs, no spray walls.
- **Audience:** an `only_me` tick or video never earns. A hidden video still
  holds "first", so the next video is an alternative.
- **Native ticks:** only ticks logged in Boardsesh earn. A Kilter-detached
  tick is ignored everywhere.
- **Managed opinions:** a tick with `opinion_managed` (saved while climb
  opinions live in `board_climb_ratings`) may carry untouched prefilled stars
  and grade. Until the planners read the real opinion from
  `board_climb_ratings`, such a tick carries no opinion: it earns no rating
  field and counts as no earlier rater. It still counts as a send.
- **Imported history:** a send the Aurora or Kilter sync imported never
  earns, but it makes a later native send of the same climb "not first".
  Which send is first follows pick order: `climbed_at`, then the tick id. A
  backdated native log can become the first send.
- **Beta:** an earning video is attributed, listed, verified (an Instagram
  video with a thumbnail or a username) and visible. Unverified, unattributed
  and Aurora videos earn nothing but still block "first". Filming a friend
  earns: no send of your own is needed. One video earns once per climb.

Each (earner, bucket) is planned whole from its facts, so the answer never
depends on the order writes arrived in. That is what lets a rebuild reproduce
the ledger exactly.

### #8409 guards: kept and dropped

The rule for keeping a guard from #8409: it may decide whether a fact is real
or usable, as the science model assumes upstream. It may not change what the
model pays for a real fact. Numbers are the #8409 alignment spec's (section 3);
the referral floor is its section 4.4.

| # | #8409 guard | Now | Why |
| --- | --- | --- | --- |
| 1 | 14-day account age | Dropped everywhere, setters' senders included | The model has no age term and pays a newcomer's first weeks, where first sends cluster. The setter's weekly cap and the 50-rank limit bound sock accounts. An invitee activates in their first week, so an age gate would forfeit every referral |
| 2 | Not yourself | Kept where the model applies it | Own climb: no first send, strength, rating, setting or beta row. Participation counts your own climbs, as the model does. Self-referrals are Codex's `no_self_referrals` |
| 3 | Catch-up batch (8 sends in 120 s) | Dropped | The model pays batch-logged first sends and only measured batches. A gym backlog would otherwise lose its climbing points |
| 4 | Sender diversity (3 setters) | Dropped | The model pays every ranked native first send on a Boardsesh climb. Home walls and small boards would earn nothing |
| 5 | Setter pair caps (5 a month, 20 for life) | Dropped | A gym with one prolific setter is normal; the setter's weekly points cap bounds it |
| 6 | `setting_star` 4★ bonus | Dropped | Not in the model, and it pays for a high star value |
| 7 | 10 rated sends a day | Replaced by 30 rating bundles a week | The model's bundle cap |
| 8 | Same-value rating streak of 20 | Dropped | The model treats identical ratings as a reason to audit, not as abuse |
| 9 | 2 first videos a day | Replaced by 3 beta rows a week | The model's beta cap |
| 10 | Verified video identity | Kept, for earning only | The model assumes usable, deduplicated video upstream. Unverified rows still block "first" |
| 11 | Own native send needed for beta | Dropped | The model pays any attributed, listed video not by the setter. Filming a friend earns |
| 12 | Referral: 3 help rows on 2 days | Dropped | Replaced by Codex's activation and retention signals (#8934) |
| 13 | Referral: 5-signup vesting floor | Kept as a display floor only | Payout follows the cohort taper, which has no floor. Below 5 counted signups the points are hidden from everyone, the inviter included, and nothing is revoked (section 4.4) |
| 14 | Referral: 10 a month | Replaced by a taper per signup-month cohort: 10 and 20, then 5 and 10 from the 4th invitee, then 2 and 5 from the 11th | The model's cap of 3 invitees, loosened by the owner (D12) |
| 15 | Native only; `only_me` never earns; no drafts, hidden, unlisted or spray climbs | Kept, plus Kilter-detached ticks | The model's eligibility filter, and owner decision 6 |
| 16 | Admin vetoes on (earner, kind, source) | Kept | Applied before the caps rank, so a veto frees one slot |
| 17 | Server time for caps and `earned_at` | Kept | `climbed_at` only picks which tick counts |

## Tables

All eight are backend-only; the web login can neither read nor write them.

| Table | Holds |
| --- | --- |
| `contribution_points` | the ledger. A row is never repriced or deleted: a change revokes it as `superseded` and inserts a new row. Rows go only when the earner's account does |
| `contribution_totals` | each earner's live lifetime, climbing, setting, help and community points, written with the ledger rows |
| `contribution_tick_facts` | every native tick of any status that is not Kilter-detached, copied narrow with its canonical climb, with times as timestamptz. No foreign keys, so a deleted account's ticks can still be found |
| `contribution_send_blockers` | imported sends on a climber and climb that also has a native send: the history that makes a native send "not first" |
| `contribution_state` | one row: the feed cursor, `rebuild_cursor` and `referral_cutoff` (below) |
| `contribution_dirty` | the outbox writers drop keys in (below) |
| `contribution_overrides` | admin vetoes (below) |
| `contribution_override_events` | the append-only audit of every admin veto and restore: who, when and why |

## The worker

One backend job writes every `contribution_*` table. Nothing else writes them.

| | |
| --- | --- |
| Queue | `contribution-points`, `exclusive` policy: one job queued or running across every replica |
| Schedule | every minute (`* * * * *`, UTC), registered by each backend replica at startup, plus a nudge 2 s after a writer drops an outbox key (below) |
| Budget | a run stops starting pages after 25 minutes, under the queue's 30-minute expiry; one retry after 60 s |
| Page | one transaction: up to 1,000 `logbook_changes` rows below the feed horizon, up to 500 `contribution_dirty` keys, and apart from those the oldest two `canon:` and two `climb_state:` keys |
| Code | `packages/backend/src/services/contribution-points/` (`worker.ts`, `tail.ts`) |

Each run starts with the hourly referral cutoff step (next section). Then
each page:

1. reads the tick changes after the cursor and refreshes `contribution_tick_facts`
   and `contribution_send_blockers`;
2. reads the oldest outbox keys in `contribution_dirty`;
3. replans every group those changes and keys touch, and writes the difference
   to `contribution_points` and `contribution_totals`. Invite cohorts first
   lock their inviters (next section);
4. closes deleted accounts (below);
5. moves the cursor in `contribution_state` and deletes the keys it handled.

A `climb_state:` key (a hidden, drafted or unlisted climb) reads 10,000 facts
per page and writes the weeks they name back to the outbox. A `canon:` key (an
alias change) re-syncs 1,000 ticks per page. Each stores where it got to in its
own `reason` (`cursor:<tick uuid>`) and goes to the back of the outbox. If a
writer dirties the same climb while a page works it, the writer's write wins
and the walk starts again from the first fact.

A failed page rolls back whole. The next run reads the same page again, and a
replayed page writes nothing.

### Invites and the referral cutoff

An invite row is written once its `earned_at` (signup + 7 days for
activation, + 28 days for retention) is at or before
`contribution_state.referral_cutoff`. The planner and the rebuild read that
stored value, never the clock, so a rebuild equals the incremental ledger
(`referral-cutoff.ts`).

- **First cutoff.** Only an operator sets it: `start` (Route A) or
  `referral-cutoff init` (Route B), see the runbook. While it is NULL the
  worker writes no invite row, which leaves time to veto farmed invites first.
- **Hourly step.** Each run first moves the cutoff to the start of the
  current UTC hour, in its own short transaction, and writes a
  `referral_cohort:<inviter>:<month>` key for each cohort whose activation or
  retention window ended in between. The window query adds whole hours (168
  and 672), because Postgres adds `interval '7 days'` in the session
  TimeZone and gets 167 or 169 hours across a DST change.
- **Daily backstop.** When the advance passes 04:00 UTC it writes a key for
  every cohort instead (every inviter and month in `referrals` and in the
  ledger), so drift from a writer that skipped its key lasts a day at most. It
  tests the interval, so a worker idle through the whole 04:00 hour still runs
  it on its next advance. One key per cohort: past 100,000 referrals, revisit
  the schedule.
- **During a rebuild** the step still runs. Invite keys never wait for the
  facts backfill: the referral planner reads only `referrals`, the overrides
  and the cutoff, never a tick fact, so a held page still replans
  `referral:` and `referral_cohort:` keys. An admin exclusion or veto then
  lands within minutes, not after hours of backfill.

A page that plans invite cohorts closes over shared invitees: it adds the
cohort of every invitee's current `referrals` row and of any live invite row
naming that invitee, until no new cohort appears. A moved invite's old and new
inviter are then in one diff, so the revoke always comes first. It then locks
the inviters in id order: their `users` rows `FOR KEY SHARE`, then their
`referral_accounts` rows `FOR UPDATE` (`lockInviters`), before any ledger row.
Codex's referral writers take the `referral_accounts` row first too
(`lockAccount`), so the two never deadlock, and an account deletion waits for
the page instead of cascading under it. An inviter whose account is gone is
skipped: their cohorts plan to nothing and the keys clear.

A page then records the inviter's referral progress (`recordProgress`).
With the `contribution-points` flag on, a tail page that writes an activation
row earned within 48 hours of the cutoff may alert; historic credit is
silent, and so is every page while a rebuild is requested or running (its
plan pages and the tail alike), so a backfill moves the stages without a
burst of pushes. A loud page alerts only for the Community builder goals its
fresh rows cross: it first records, silently, the count without them, so an
inviter whose older rows reached a goal months ago is not congratulated for
it again. With the flag off (shadow writes) every page records silently: the
launch backfill runs then, and its stages must already be at their marks when
the flag turns on, or the first invite event after it would alert for goals
reached long ago. A fresh activation credited while a rebuild runs moves its
stage silently, so that one celebration is lost; gap rebuilds are rare.

## Turning writes off and on

Set `CONTRIBUTION_POINTS_WRITES=off` on the backend service and redeploy. Every
run then stops before its first page and the cursor stays where it is. Remove
the variable, or set any other value, to resume. The worker picks up from the
first change it has not applied, so nothing is lost while the pause is shorter
than the change feed's 90-day retention. After a longer pause the worker
starts a full rebuild by itself (next section).

The switch stops writes only. Reads are gated separately by the
`contribution-points` server flag (next section).

## Reading points

Two GraphQL queries serve the signed-in climber, and only them: neither takes a
user argument (`packages/backend/src/graphql/resolvers/contributions/`). Both
answer null when signed out or while the `contribution-points` flag is off for
the service or for this climber (`isContributionPointsShownTo`,
[feature-flags.md](../operations/feature-flags.md)), so during QA a climber
outside the tester list gets no Points shelf.

The app shows the standing in the Points section of your own Profile (section
id `points`, after Logbook by default, left out of Edit sections while the
standing is null). It opens the Your points screen. The avatar menu had a
"Your points" row during QA; it went when the flags reached 100%, so the shelf
is the one way in. On a private account the section's
caption reads "Only you see this". A public account's section reads "Shown on
your profile" when the standing's `shownOnProfile` (below) is true, and has no
caption otherwise.

- `myContributionStanding` reads `contribution_totals` (climbing, setting,
  help and community points; help is karma), sums this UTC month's live rows,
  and places the total on the rung ladder (`rungFor`). "This month" files a
  row by its history period, so an active week counts in the month of its ISO
  Monday: a week that began on Monday 30 November counts in November even when
  its row was earned on 1 December. `pointsThisMonth` therefore equals the
  live points of the month's history groups. It counts the same kinds as the
  month sections, so invite points are never in it: invite groups are lifetime
  groups (below), and a month total that moved when an invitee activated would
  date them. There is no age gate, so
  there is no "points start on" date. `shownOnProfile` says whether another
  climber's profile shows this rung by the public rules below, leaving out any
  one viewer's flag: `contribution-points-public` on, a public account and a
  rung. It is a field resolver, so the standing reads it only when a query
  selects it.
- `myContributionHistory(first, after)` groups the climber's rows in SQL by the
  same rules as `buildHistoryGroups` (`history-model.ts`): the period (UTC day;
  the ISO week's Monday for active weeks; `all` for invites), climb, kind
  group, live or taken back, and the shown reason. Each group says its
  `periodKind` (`day`, `week`, `all`). First sends, strength and ratings of
  one period share a group across climbs; setting and beta group per climb.
  `superseded` rows are left out. A test feeds the same rows, one of every
  live kind, to both and compares them in page order. The reader imports
  `HISTORY_KIND_GROUPS` and `HISTORY_KIND_GROUP_ORDER` from the package, and
  both sort a kind's per-climb groups by the byte order of `board:climb`, the
  unreadable group keyed `unreadable`. Pages are keyset: `cursor` is opaque
  and `first` is clamped to 1..50. A page reads one UTC month of periods at a
  time, newest first, and finds the next month with rows by two index probes,
  so it never groups the whole ledger. An active week whose Monday falls in
  the previous month is filed under that month, so a month's read reaches a
  week past its end on `earned_at`. A cursor the server did not write is
  refused as `BAD_USER_INPUT`.
- Invite (referral) rows are **lifetime groups** (`history-lifetime.ts`,
  owner decision 7): one live group per invite kind and one "Invite no longer
  counts" group per kind, counting invitees, period `all`, shown as "All
  time". They come first on the first page; their cursor's `monthKey` is
  `LIFETIME_MONTH_KEY` (-1,000,000), below every real month, and month reads
  never include the referral family. A month group would split one signup
  cohort across pages (its rows land at signup + 7 and + 28 days) and date one
  invitee's signup; the invitee agreed to totals only. So the API never returns
  a date for an invite row.

What the history never shows: `actor_id`, `tick_uuid` or `source_id`; the
stored revoke reason (another climber's choice always reads `sendRemoved`;
your own climbing, ratings and beta show their own reasons); a climb the
climber can no longer read (`climbReferenceReadableCondition`, spray never),
which comes back as `climb: null, unreadableClimb: true`.

The referral display floor (`displayedTotals`, science-alignment 4.4) applies
to both reads: below 5 counted signups the standing leaves community points
out of the total, the split, the month and the rung, and the history leaves
the invite groups out. From 5 they show, as lifetime groups only. Nothing is
revoked, so the points appear the day the inviter reaches 5 and hide again if
an exclusion takes them back to 4. Counted signups are the referral
dashboard's own `signup` count (`getCounts`: non-excluded `referrals` rows by
`referrer_id`), read by `referral-floor.ts`, so this floor and the dashboard's
`visibleCounts` agree. The public rung read below goes through it too.

### Public rung

Other climbers see two numbers of yours: your rung and your lifetime points,
as the nullable `PublicUserProfile.contributionStanding { rung, lifetimePoints }`
(`contributions/public-standing.ts`). The history, the climbing / setting /
help / invites split, invite counts, points this month and the distance to
the next rung stay private to you; the type has no field for them.

The app reads the field in `GetPublicProfile` and draws it on another
climber's profile only: "· Rung 6" at the end of their follower line (not a
button), and a Points shelf after Logbook with their rung and lifetime points.
The shelf's row opens a sheet that sets their rung beside yours (your own
`myContributionStanding`; no "You" row when that is null or you are signed
out) above "How points work". Your own follower line never carries a rung.
A null field draws neither.

The field is null unless all of these hold:

- the flags (`read-flag.ts`): `contribution-points` on for the service,
  `contribution-points-public` on (it holds public rungs back until the ladder
  is calibrated, [feature-flags.md](../operations/feature-flags.md)), the
  owner's own `contribution-points` answer on, and the viewer's own
  `contribution-points` answer on. A signed-out viewer has no person answer,
  so `contribution-points-public-signed-out` decides for them instead:
  signed-out visitors see no rung until it is on, whatever percentage
  `contribution-points` is rolled out to. Person answers always apply. There
  is no launch mode that skips them: with every whole-service flag on, an
  owner whose own answer is off still shows no rung, to anyone;
- the owner's account is public. A private account shows no rung to anyone,
  approved followers and the owner included, as leaderboards will leave it
  out (#8415). There is no separate "hide my rung" switch: going private is it;
- the viewer may see the owner's activity, the profile's own check
  (`userActivityVisibilityCondition`), so it never shows where the profile
  withholds the climber. That check includes blocks: when either climber has
  blocked the other, neither sees the other's rung ([blocking](blocking.md));
- the owner is on a rung (25 points or more) after the referral display
  floor. Below it the field is null: "First rung at 25 points" on someone
  else's page would read as a put-down.

The totals go through the referral display floor as above, so below 5
counted signups the public total and rung leave community points out too.

Rollout order: first `contribution-points` to a plain 100% condition, so
every climber is shown their own points; then `contribution-points-public`;
then `contribution-points-public-signed-out`. To roll back, turn
`contribution-points-public-signed-out` off first.

The field is read only when a query selects it, in one batch per request for
a whole list (`batchedLookup`): one totals query and one counted-signups query
(`countedReferralSignupsByUser`, the dashboard's own condition and counter)
whatever the list's length. The whole-service answers come first, asked in
parallel and about no person: `contribution-points`,
`contribution-points-public` and, for a signed-out viewer,
`contribution-points-public-signed-out`. While any of them is off the batch
answers null at once, asks PostHog about no person, takes no token and runs
no query. So does a signed-in viewer whose cached answer says they are not
shown points (a non-tester, after their first read). Boot reads the three
answers before the server starts and keeps them warm with the shared
system-flag refresh (`startContributionPointsFlagRefresh`), so a request
rarely waits on PostHog for them. Each batch that gets past them costs one
token of its own rate limit (`publicContributionStanding`, 60 a minute),
because `publicProfile` and the follower lists have none. The token's Redis
step waits at most 100 ms (`withRedisDeadline`): a slow or paused Redis reads
as allowed, and the in-memory step has already counted the request.

Then the viewer's answer and, for a batch of 5 or fewer owners (a profile),
the owners' answers are asked in parallel with both queries
(`startPublicStandingAnswers`), so the rung is there on first open. A longer
list reads the answers of its owners on a rung from the cache instead of
waiting on PostHog per owner: a cold one reads as off and starts a refresh,
so that rung shows from the next read on. On cold caches a profile waits at
most for the service answers (1.5 s), then the token (100 ms), then the
longer of the person answers (1.5 s) and the two queries. A rate limit or a
failed read answers null (a failed read is logged), so the profile or list
that selected the field still loads.

Rollback floor: the app's one profile query (`GetPublicProfile`) selects
`contributionStanding`, and `myContributionStanding` selects
`shownOnProfile`. A server without a selected field rejects the whole
operation, so every other climber's profile shows its error state and
follow counts read 0. Once a bundle with these selections is published, a
backend rollback must not go back past the commit that adds both fields
("feat(backend): show a climber's rung and points on their profile"). The
production OTA publish waits for the live schema
(`scripts/mobile-ota-schema-ready.mjs`); a `pr-<number>` preview does not, so
preview QA of a bundle that selects them waits until that backend is
deployed.

Known gap, for an owner call before `contribution-points-public` is turned
on: points this month stay private only as a field. The lifetime total counts
followers-only ticks (only `only_me` never earns) and setting points from
sends by climbers on private accounts. So a visitor who reads it twice, say
on the 1st and later in the month, gets the month's points by subtraction,
and reading it daily dates followers-only sends on a public account. The
ways out: publish a total without followers-only earnings, publish a delayed
snapshot (such as the total at the last closed week), or publish the rung
only. Until one is picked, the public total leaks this much.

### Community builder and the flag

The referral dashboard's `contributors` count (Community builder, threshold
3) is invitees holding a live activation row (`countContributors`), so it
moves at signup + 7 days, when the row is written, not when `activated_at` is
set. It is filled only while the `contribution-points` flag is on, and never
for a deal's counts, so no cash rule can read it.

Two answers of that flag are read:

- The service-wide answer (`system:contribution-points`) moves the alert
  stages. The worker awaits it once per run. Codex's `reconcile` in
  `claimReferral`, `refreshClaim` and `setExclusion` reads the cached answer
  without waiting (`contributorsRecordableNow`), because it holds row
  locks. Boot warms that cache; a cold cache reads as off and the next worker
  run catches up. Both also read the inviter's own last answer from the
  person flag's cache (`isContributionPointsHiddenNow`, never waits): an
  inviter PostHog last answered off for is not recorded on a loud page, and
  `reconcile` leaves their Community builder stage alone.
- What the climber sees asks for their own `users.id` as well
  (`isContributionPointsShownTo`: service-wide AND per person, both awaited).
  During QA the service-wide answer is on for every climber, so only the
  per-person answer keeps Community builder and Your points to testers.
  `myContributionStanding` and `myContributionHistory` ask it. `dashboard()` asks it
  before its transaction and returns it as `contributorPoints`; the app shows
  the Community builder bar only then. `enqueueReferralPush` asks it before
  queueing, and the delivery driver asks it before its validation
  transaction (`referralContributorsShown`), so a Community builder push
  reaches only a climber who sees points.

**QA period.** A non-tester can cross a Community builder stage during QA.
When the backend already holds their per-person answer (they opened the
referral dashboard or Your points, or an earlier record asked in the
background), their stage stays unadvanced instead of raising an alert that
delivery would drop. Once they can see points, the next loud record for
them (a claim, an exclusion, or a fresh activation page) celebrates it, at
most once; a fresh activation page that first records the older count
silently can still spend it. With no cached answer the record behaves as
before the per-person check: the stage moves, the alert is queued, and
delivery drops it, so that celebration is lost. Keep the QA period short:
every week of it is a week of possibly lost Community builder pushes. No
points or cash depend on it, and the bar always shows the live count.

The bar shows the live count, like the other four achievements; the
100 % alert fires once (stages are high-water marks).

Cash stays independent (`referral-integration.md` 7): no ledger source
imports Codex's cash modules (`referrals/rewards`, `referrals/admin`) or
tables (`referral_deals`, `referral_bonuses`, `referral_reviews`);
`referral-cash.test.ts` checks the imports and proves each side's actions
leave the other's rows unchanged.

## The cursor and `rebuild_cursor`

`contribution_state` holds one row: the feed generation, the `(txid, seq)`
position in `logbook_changes`, and `rebuild_cursor`, the rebuild's position
(`rebuild-cursor.ts`):

| `rebuild_cursor` | Meaning |
| --- | --- |
| `NULL` | no rebuild |
| `requested` | a rebuild waits for an operator to start it |
| `facts:<tick uuid>` | backfilling facts, after that tick |
| `plan:<user id>` | replanning every climber, after that one |
| `totals:<user id>` | recomputing totals, after that earner |

The cursor never skips a change it has not read:

- **First run.** The worker creates the cursor at the feed horizon and sets
  `requested`. The launch backfill waits for an operator, who runs the dry run
  first (runbook below).
- **A gap.** When the feed generation changes, or the cursor falls behind the
  feed's 90-day prune, the worker can't tell which ticks changed. It moves the
  cursor to the horizon and starts a rebuild at once (`facts:`), replacing any
  rebuild already in progress, because the missed changes may sit behind it.
  A `requested` rebuild stays `requested`: the launch backfill still waits for
  the dry run and an operator.

While `rebuild_cursor` is `requested` or in the facts phase, runs keep the
facts and the cursor current and close deleted accounts, but write no ledger
rows: rows planned from partial facts would later be taken back, and those
rows show in history. Runs read and clear only `account:` keys then. Every
other outbox key waits for the first run that replans again. Once the facts
are complete (the plan and totals phases), runs replan as usual beside the
rebuild.

## The rebuild

The rebuild runs inside the worker job, one page per transaction after each
tail page, so the ledger keeps one writer (`rebuild.ts`):

1. **facts:** walk every tick in `boardsesh_ticks` by uuid, 2,000 a page,
   sync the facts and blockers of those ticks, and delete every fact and
   blocker in the page's uuid range whose tick is gone or no longer
   qualifies. A page counts ticks walked, not facts found, so a stretch of
   imported ticks can't make one page read without bound.
2. **plan:** walk every account that could hold or cause a row, 200 a page:
   climbers, Boardsesh setters, beta posters, and every earner and actor the
   ledger names. Replan each whole, every week they have in each family
   (climbing, rating, setting, beta) plus every week the ledger holds for
   them, with the same planners as the incremental path. Inviters are walked
   too, every signup month they have in `referrals` or the ledger, against the
   stored referral cutoff, with the same closure and locks as a tail page and
   progress always silent. Then anonymise any row still naming a deleted
   account.
3. **totals:** recompute `contribution_totals` from the live rows, 1,000
   earners a page, and count the rows that had drifted.

A rebuild never deletes a row. It revokes a row nothing wants, restores an
exact revoked match and supersedes a changed one, as every worker page does.
A rebuild over a correct ledger writes nothing. The equivalence tests
(`__tests__/equivalence.*.test.ts`) hold the incremental path to that: they
run scripted writes through the real resolvers with the worker after every
step, then rebuild into emptied tables and compare every row (bucket
included) and total, also with injected worker failures and under a non-UTC
session TimeZone. The climbing cases cover a first send moved by a delete,
the weekly send, rating and strength caps at their boundaries, the setter's
points cap and imported sends arriving before and after the native one. The
catalogue cases cover an imported blocker deleted and re-pointed, an alias
re-pointed two hops up that moves an import and a native send to another
climb, and a moderator hiding a catalogue climb. The veto cases veto one row
of each kind family: participation, a strength row alone, a first send (which
takes its strength row), both fields of a rating bundle, a setter's row under
the points cap, a beta row that moves from wanted to alternative and a setting
row that moves from early to later. The long seeded script draws all of these
too, and vetoes whichever row of a random kind is live.

## Rebuild runbook

The commands live in `packages/backend/src/scripts/contribution-points-rebuild.ts`.

1. **Dry run on the read-only standby.** Load
   `BOARDSESH_READONLY_DATABASE_URL` and open the tunnel as the database
   runbook says, then:

   ```sh
   DATABASE_URL="$BOARDSESH_READONLY_DATABASE_URL" \
     vp exec tsx packages/backend/src/scripts/contribution-points-rebuild.ts dry-run
   ```

   It reads `boardsesh_ticks` directly in one `REPEATABLE READ READ ONLY`
   transaction, writes nothing and prints a JSON report with counts, never an
   id. It refuses a primary unless you add `--allow-primary`. A long run on
   the standby can be cancelled by a recovery conflict; run it again when
   replay is quiet.

   To compare with the science model, add `--baseline=<file>`: a JSON file
   with the figures from the boardsesh-science karma notebook, shaped
   `{ "weeklyTotal": { "p50", "p90", "p99" }, "categoryShare": { "climbing",
   "karma" }, "top1PercentShare": { "total", "karma" } }`. Keep the file out
   of this repository; the science repository is private.
2. **Read the report.** It holds:
   - rows and points by kind, and points and share per category;
   - the per-earner-week distribution (25th to 99th percentile, mean) of all
     points and of karma, and the share of points the top 1% of
     earner-weeks hold, for all points and for karma. A row counts in its cap
     week, so a late rating field sits in its bundle's week, as in the
     model, and percentiles use the model's inverse ECDF;
   - how many weekly buckets each cap clipped, that is held more candidates
     than the cap (for the setter, more points), counted the way the science
     model counts its cap hits, from a second plan of each page with every
     cap lifted; and how many buckets merely reached a cap;
   - the Rung distribution over lifetime points, which is the launch
     backfill's view, and each earner's Rung 3 and 12 months after their
     first row, among earners with that much tenure (median and 99th
     percentile), which is the view the ladder's targets are set in;
   - for setters with outside sends, how much of each setter's points come
     from their top 3 senders, how many have 3 or fewer senders and how many
     get 80% or more from those 3;
   - the share of rows placed at a gym and on a board, and the insert,
     revoke, supersede and restore counts against the current ledger;
   - with `--baseline`, each figure beside the science's, with their ratio;
   - the deviation counts: for each place the ledger departs from the model
     on purpose, how much it moves. Points from followers-only ticks and from
     private profiles by category; rows whose cap week is not the week they
     were climbed in; rating fields whose scarce bonus differs from the
     model's current-state count; videos held back for `only_me`, for being
     unverified, or because an earlier copy that cannot earn won their video;
     beta pairs whose stored-text and parsed order disagree; first videos
     whose "wanted" flag flips when senders are counted by `climbed_at`;
     managed sends whose prefilled stars or grade earn nothing; and the worst `climb_state` expansion, the most (climber, week) pairs on one
     climb. `notMeasured` names what one snapshot cannot give: grade churn
     between two days (compare two dry runs) and NaN catalogue fallbacks;
   - `referrals`: the cutoff it planned against and where it came from (the
     stored one, or the current hour when none is set yet); rows and points
     per taper tier and per signup month; cohorts of 11 or more invitees and
     cohorts paying more than 195; the deal-attributed share; deal invitees
     now excluded who would otherwise earn; D8 (Codex's activation rule
     against the science model's) and D9 (inviters under 5 signups, whose
     points are hidden); and the cohort count the daily backstop would write;
   - an adversarial profile: one farming account and 5 sock accounts over 90
     days, scored by the real planners. It reports the farmer's lifetime
     points, Rung and best week, and checks that the setter's weekly cap held.
     Its target is pace: with `--baseline`, the farmer's Rung must be no
     higher than an honest climber reaches scoring the model's 99th-percentile
     week every week for 90 days. Without a baseline the target reads `null`
     (open). The caps bound every week, so a farmer still climbs the ladder
     at the weekly ceiling: retune the floors or caps before launch if the
     target fails.
3. **Start the rebuild on the primary.**

   ```sh
   vp exec tsx packages/backend/src/scripts/contribution-points-rebuild.ts start
   ```

   This only sets `rebuild_cursor = 'facts:'` and, when no referral cutoff is
   set yet, the first one (the current UTC hour; it prints which). The worker
   does the work from its next minute. After a planner or price change, add `--plan-only` to skip
   the facts walk and start at the plan phase. `--plan-only` is refused while
   a rebuild is `requested` or in its facts phase, because the facts are not
   complete then: it changes nothing and says to run `start` without it.
4. **Watch it.**

   ```sh
   vp exec tsx packages/backend/src/scripts/contribution-points-rebuild.ts status
   ```

   It prints the phase and whether the rebuild is past its start, never the
   position itself, which is a climber's id. The
   worker logs one line per run with the pages, the phase, the rows written
   and the totals it corrected. While a rebuild is `requested` and nobody has
   started it, the worker warns at most once an hour.

### First invite credit

Invites are credited once the first referral cutoff is set. Until then
nothing is credited.

1. Run the dry run on the standby (step 1). Read the `referrals` lines: rows
   and points per tier, cohorts of 11 or more, cohorts over 195, the
   deal-attributed share, excluded deal invitees, D8 and D9.
2. Deploy. The hourly step leaves a NULL cutoff alone.
3. Review the top inviters and every large or expensive cohort, and veto
   farmed invites, whole months of an inviter, or every invite of an
   inviter (see "Invite vetoes"). A veto can exist before its row does, so
   the first credit pass never writes it, and a month or inviter block also
   covers invites that arrive after it.
4. Set the first cutoff, one way only:
   - the launch rebuild has not run: `start` covers invites (Route A);
   - the ledger is already live: run
     ```sh
     vp exec tsx packages/backend/src/scripts/contribution-points-rebuild.ts referral-cutoff init
     ```
     (Route B). It sets the cutoff, writes a key for every cohort and prints
     how many; normal worker pages credit them. The pass is done once no
     invite key is left in the outbox:
     ```sql
     SELECT count(*) FROM contribution_dirty WHERE group_key LIKE 'referral%';
     ```
     The worker's `[ContributionPoints] Referral cohorts replanned` line counts
     cohorts planned, not rows written, and the daily backstop logs it for
     every cohort, so it never says when the pass is done.
     It refuses to run twice, and before the worker's first run.
     Celebrations go only to invites whose activation window ended in the 48
     hours before `init`. An invite that crossed earlier, between deploy and
     `init`, is credited silently and its inviter never gets that 50 % or
     100 % Community builder push. Keep the gap between steps 2 and 4 short.
5. Verify on the replica, read-only:
   ```sql
   SELECT count(*) FROM contribution_points WHERE kind IN ('community_referral_activation','community_referral_retention') AND revoked_at IS NULL;
   SELECT count(*) FROM referrals WHERE excluded = false AND activated_at IS NOT NULL AND signed_up_at + interval '168 hours' <= (SELECT referral_cutoff FROM contribution_state);
   ```
   Once the outbox is drained, the first count equals the second, minus
   activation vetoes, plus retention rows.

Running both routes, or `start --plan-only` again, writes nothing new
(`__tests__/referral-retroactive.test.ts`).

`start` on a rebuild already running starts it again from the beginning,
which is safe but repeats the walk: check `status` first. Before the worker's
first run there is no state row, and `start` says so and changes nothing.
Turning writes off (above) pauses a rebuild too, and it resumes from its
position.

## Outbox keys

Writers other than tick saves drop a key in `contribution_dirty` in their own
transaction, so the key commits or rolls back with the change. The worker
deletes a key only where its `seq` is still the value it read, so a write that
lands during a replan keeps its key for the next run. It locks the keys in key
order and skips any a writer holds, so a page never waits on a writer and
can't deadlock with one that writes several keys.

After writing a key, the writer asks pg-boss for a run 2 s later
(`nudgeContributionPoints` in `enqueue.ts`), so points land in seconds rather
than at the next minute. The queue's `exclusive` policy turns extra nudges
into no-ops. Without a running job queue (tests, scripts) the cron covers it.

There are two kinds of key. Group keys name what a planner reads directly.
Source keys name what a writer changed, and the worker expands them into
groups against the facts as they stand when the page reads them
(`source-keys.ts`):

| Key | Written by | The worker replans |
| --- | --- | --- |
| `tick:<uuid>` | `setContentPrivacy` on a tick that already existed (`updateTick`, `setContentAudience`). A tick created in the same transaction writes none: the tail replans it | the tick's fact as a tick change with the same before and after (facts carry no audience), so every bucket it earns or blocks in; and the beta rows on the climb of any beta attached to it, attempts included |
| `climb-state:<board>:<climb>` | an approved or reverted hide proposal (`social/proposals/effects.ts`); `updateClimb` when a climb goes back to drafts or is republished | nothing directly: it becomes the `climb_state:` key of the canonical climb, which later pages walk |
| `beta:<board>:<climb>` | a climber's beta insert (`insertUserBetaLink`, from `saveTick` and `attachBetaLink`); `setContentPrivacy` on a beta row; `deleteTick` detaching beta; the climb cleanup deleting beta rows; an admin taking a video off (`resolveBetaLinkReports` with `TAKE_OFF`, under the video's report lock) for every climb it writes a `beta_link_removals` row for and, unless the reason is `NOT_THE_CLIMB`, every climb holding the video identity, which also covers the logs it lets go of; thumbnail and username enrichment when it changes whether an Instagram video is verified (`persistEnrichedBetaLink`); account deletion, for beta the account posted or holds on its sends; the Aurora shared sync for every climb a batch inserts or changes, listing toggles included; the direct-Aurora board re-import (`clearAuroraBoardData`) for every climb whose unattributed rows it clears; `db:dedupe-beta-links --apply` for every climb it touches | the beta rows of every poster on any member of the canonical climb (`poster_climb`) |
| `grade:<board>:<climb>:<angle>` | the grade trigger on `board_climb_grades` and MoonBoard `board_climb_stats.benchmark_difficulty` (below) | the week of every first send at that climb-angle |
| `canon:<board>:<climb>` | the alias trigger on `board_climb_aliases` (below) | re-syncs the facts and blockers stored on the climb and every tick on its members, in pages; the first page also replans the beta on the climb's members (`poster_climb`), which no tick change names |
| `account:<user>` | `deleteAccount` (below) | closes the account |

A source key names the climb the writer touched, which may be an alias; the
worker resolves it to its canonical climb before it names any group.

The Aurora shared sync runs as the restricted `routine-provider` login, which
holds column grants on `contribution_dirty` for exactly that upsert
(`packages/db/src/provider-sync-grants.ts`). It writes a key for every changed
climb, even one holding Aurora rows only: a climber's video may sit on another
alias of the climb, which that login cannot see. No other worker role can
touch the ledger, and the web login is fenced off it.

- A key no planner in this version reads stays in the outbox with a warning
  ("Left outbox keys for a later page or version"). During a rolling deploy
  an older replica may run the job. A replica from before source keys leaves
  `tick:`, `climb-state:` and `beta:` keys in place with that warning; the
  newer one replans them.

Invite keys are group keys:

| Key | Written by | The worker replans |
| --- | --- | --- |
| `referral:<invitee>` | the referral sweep (`refreshClaim`) when an invitee's activation or retention appears or goes; `setExclusion` on a flip; an invite veto | the invitee's current cohort and every cohort the ledger holds an invite row for them in, so a moved invite revokes on one side and inserts on the other |
| `referral_cohort:<inviter>:<month>` | the hourly cutoff step, the daily backstop and `referral-cutoff init` | the cohort, closed over shared invitees (above) |

A new claim writes no key: a new invitee is not activated and takes no
position. A change of timestamp without a change of presence writes none
either, because the planner reads only presence, `excluded` and the signup
time.

### Catalogue triggers

The migration `*_contribution_points_triggers.sql` adds them.

Two writes the planners read never reach `logbook_changes`, so deferred
`SECURITY DEFINER` triggers write their keys at commit, with the grant model of
0298 (pinned `search_path`, schema-qualified tables, bodies pinned by sha256 in
`packages/db/src/auth-web-reviewed-triggers.ts`):

- **Grades.** `log_contribution_grade_change` runs on `board_climb_grades`
  (`local_grade`, `confidence`) and on MoonBoard `board_climb_stats`
  (`benchmark_difficulty`). It computes the strength bonus and its source
  before and after, the way `strengthGradeFor` does (a NaN benchmark is no
  grade, a tie rounds half to even), and writes `grade:` only when either
  moved. It does not ask whether the climb-angle has a send: a worker page
  writes a first send's fact and reads its grade in one transaction, and a
  grade committing in between could not see that fact, so the bonus would
  stay priced at the old grade. A key with no send behind it replans nothing.
  The stats triggers filter in their `WHEN` clause, so the stats recompute
  every tick save runs queues nothing.
- **Aliases.** `log_contribution_alias_change` runs on `board_climb_aliases`
  rows that are not self-aliases. For the old and the new row it writes
  `canon:` for the alias climb and for the climb its `canonical_uuid` resolves
  to at commit (the same walk as `canonical-climb.ts`). 0298 re-logs only the
  ticks on the alias row's own climb; the `canon:` keys reach the ticks further
  up the chain.

### Writers without a hook

- The direct-Aurora board re-import (`clearAuroraBoardData`) deletes and
  re-inserts the board's `board_difficulty_grades`, which map a difficulty to
  the V grade behind every strength bonus. No trigger covers that table. The
  dump carries the same names each time; a re-import that renames one needs a
  rebuild before the ledger matches it.
- The board merge tool moves `board_beta_links.board_id` to the surviving
  board. No planner reads that column (a beta row's board comes from its
  tick), so it needs no key.
- A viewer's own report (`beta_link_reports`) hides the link only from that
  viewer and needs no key. An admin's answer that takes the link off does
  write one (the `beta:` row above).
- A `beta_link_removals` row added by hand, outside the admin tool, writes no
  key. The beta reader applies `linkNotTakenOff`, so a taken-off link neither
  earns nor counts ahead of a later video for first, but only once its climb
  is replanned. Run a full rebuild after one, or call `enqueueBetaReplan` in
  the same transaction: for `NOT_THE_CLIMB` that one climb, for any other
  reason every climb holding the video identity.

## Admin vetoes

`revokeContribution` (`revoke.ts`) writes a `contribution_overrides` row keyed
by the earner, the kind and the row's `source_id`, and drops the keys that
replan the vetoed row in the same transaction. The planners treat an override
as "never earns", so the worker revokes the row as `corrected` and a rebuild
keeps it revoked. The keys are the package's `vetoReplanKeys`: only the
earner's buckets that held the vetoed candidate, since a veto frees a cap slot
and nothing else. `restoreContribution` deletes the override in force and
drops the same keys, so the worker restores the row. Each veto and restore
adds one row to the append-only `contribution_override_events` audit, in the
same transaction; a repeated veto or restore changes nothing and adds none.

### Invite vetoes in `/admin/affiliates`

Global admins only. The "Invite points" panel looks up an inviter, lists every
invite (personal and creator deal) by signup month with its live points, and
vetoes or restores one invite (`setReferralInvitePoints`) or every invite of
one month (`setReferralCohortPoints`, for invite farms). Every change needs a
reason, and each invite shows its audit (`adminReferralInviteEvents`).

- A veto covers both invite kinds and frees the invite's position, so later
  invites in that month move up a tier.
- A month veto vetoes every invite of the month and writes a lasting block
  on the month: a `contribution_overrides` row of kind
  `community_referral_activation` with `source_id` `cohort:YYYY-MM`. The
  planner treats it as a veto of every invite of that inviter and month, so
  an invite that joins the month later earns nothing and never takes a freed
  top position. The month shows "Month vetoed". "Restore this month" shows
  while the block or any invite veto is in force, and lifts both.
- "Stop all invite points" (`setReferralInviterPoints`) writes the same kind
  of block with `source_id` `inviter:*`: every invite of the account, in
  every month, now and later, earns nothing, and Community builder drops with
  it. It writes one audit row and a replan key for each of the inviter's
  cohorts. "Resume invite points" lifts it; invite and month vetoes stay.
  `adminReferralInviteBlocks` lists the blocks in force. No account id starts
  with `cohort:` or `inviter:`, and the account-deletion rewrite touches only
  account ids, so a block never collides with an invite veto.
- It moves points only. `referrals.excluded`, bonuses and reviews stay as they
  are, so an admin can take points off a deal invite and leave the creator's
  bonus alone. Excluding a deal invite from its deal (`setExclusion`) still
  removes both. Deal invitees earn points like personal ones (owner decision
  1); cash bonuses never read the ledger.
- A veto can be placed before the invite has a ledger row (step 3 of "First
  invite credit"), and the first credit pass never writes it.
- Both run under the inviter's `referral_accounts` lock (`lockAccount`) and
  hold the invite's `referrals` row until commit, so a deleted invitee's
  closure always sees the veto and anonymises it.

## Account deletion

`deleteAccount` deletes the account's `logbook_changes` rows in its own
transaction, so the worker never sees the cascaded tick deletes. Instead,
`withdrawDeletedAccountContent` writes an `account:<user>` key. For each such
key whose account is gone, the worker:

1. deletes every fact of that account and replans the climber weeks, setters,
   climb-angles, raters and posters those facts fed;
2. revokes any row the account still causes as actor (`send_removed`);
3. anonymises every row the account caused, live or revoked:
   `actor_id = NULL`, `tick_uuid = NULL`, `source_id = 'closed:' || id`,
   where `id` is the lowest row id of that actor on that climb for that
   earner. A sender's setting rows on one climb keep one shared source, so
   the history still counts them as one sender.

The earner keeps a "Send removed" row that names nobody. The deleted
account's own rows and totals cascade with `user_id`.

A deleted invitee also replans every cohort an invite row names them in
(`referralCohortsOfActors`), so later invitees move up and the invitee's rows
are revoked as `invite_removed` before step 3. Invite vetoes and their audit
rows naming the invitee are rewritten, never deleted, to
`source_id = 'closed:' || <lowest audit id>` for that inviter and invitee
(the same token in both tables), so neither names the account. A key naming an account
that still exists is dropped without touching anything.

Other deletion paths that leave the change rows in place reach the same three
steps: when a page removes facts whose account is gone, the worker closes that
account too.
