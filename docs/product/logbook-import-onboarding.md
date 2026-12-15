# Bring your logbook

A climber who logged sends on Kilter, Tension, another Aurora board or a MoonBoard before Boardsesh can bring that history in. This page covers the backend half: who is offered the import, how each brand's import reports its state, the arrival numbers the replay shows, and the once-per-brand push. The app's screens are described in their own PRs.

Code: `packages/backend/src/services/logbook-import/` (rules and reads), `packages/backend/src/graphql/resolvers/users/logbook-import.ts` (GraphQL), `packages/shared-schema/src/schema/logbook-import.ts` (SDL).

## The flag

Everything climbers see sits behind the PostHog flag `logbook-import-onboarding`. The app reads it with `useFeatureFlag` and only calls the queries and mutations below while it is on. The backend does not gate those reads: a server gate would block a tester's in-app override, and every read is the climber's own data.

The backend reads the flag in one place: the arrival push. It asks PostHog per climber (`createPersonServerFlag` in `packages/backend/src/services/person-server-flag.ts`, the same evaluation `cnc-packs` uses), `FEATURE_FLAG_OVERRIDES` decides it on or off, and it fails closed: no answer means no push. Target the flag by `distinct_id` (the `users.id`) so the app and the backend agree.

## Who is offered the import

`logbookImportOffer(activeBoardType)` returns the offer, or null for "don't show". It is null when the climber:

- is signed out or unknown;
- holds any tick that is not `native` (anything imported or synced);
- has any stored board login (`aurora_credentials`), any board account mapping (`user_board_mappings`, MoonBoard's included) or any MoonBoard import request, whatever its state;
- was already shown the offer (`user_logbook_import_offers.shown_at`);
- climbs a board with no import path. The board is the one with the most ticks, else the `activeBoardType` the app sends; spray walls and Woods have none.

Before a new account's first board pick there is no board to name a brand by, so the app asks `logbookImportOfferBeforeFirstBoard` instead. It runs the same guards, reads and rules and returns only the audience, or null: null too when the climber's main board has no import path. A climber with no ticks gets the audience, and the app asks which app they logged on. `logbookImportOffer` is unchanged for every app that already ships it.

Otherwise the first rule that matches picks the audience:

| Audience | Rule |
| --- | --- |
| `STARTED_FROM_ZERO` | The first tick was logged 60 days ago or more, and the climber logged on 5 or more distinct days |
| `NEW_ACCOUNT` | The account is 7 days old or less |
| `FEW_TICKS` | 11 lifetime ticks or fewer, 0 included |

The app asks at every launch, so the reads go cheapest first and stop at the first answer (`services/logbook-import/offer.ts`, `offer-tick-probes.ts`). `boardsesh_ticks` has no index on `origin` or `created_at`, so a filter on either reads one heap page per tick; until an offer is likely, every tick read is a LIMIT or a few single-row index probes.

1. One row: the offer row and the account by primary key, then the three link checks. Postgres runs each link check only when it gets to it, so a climber who saw the offer reads no link table.
2. The 12 oldest ticks by climbed date, through (user_id, climbed_at). An imported tick in them ends it; imported history is usually older than anything logged here. Fewer than 12 rows is the whole logbook, and the rules run on it in memory.
3. Twelve or more rules out `FEW_TICKS`. An account older than 7 days then needs `STARTED_FROM_ZERO`: 5 climbing days, found a day at a time with one (user_id, climbed_at) probe each, and a log 60 days old, found in the oldest page, from the least recent `updated_at` (one probe of the sync cursor index), or else by a scan that stops at the first old log. That last scan only runs when every tick was touched in the last 60 days, nearly always a climber in their first weeks here.
4. The board types, one (user_id, board_type) probe each. All without an import path ends it; a mix counts ticks per type from that index alone.
5. Only then the one aggregate over every tick, which also checks for any imported tick. The app records `SHOWN` when it paints the offer, so this runs about once per climber.

`recordLogbookImportOffer(event)`: `SHOWN` stamps `user_logbook_import_offers.shown_at` once (the first write wins), so the offer shows once per account. `STARTED` and `DECLINED` store the answer in `outcome`; the latest answer wins.

## When the app asks

The once-only offer is `/onboarding?step=logbook`. A climber with a board sees the branded page (`packages/mobile/src/components/logbook-import/LogbookOfferRoute.tsx`); a new account before its first pick sees "Which app did you log on?" (`LogbookPickRoute.tsx`), one row per brand. Two openers ask for the offer:

- **At launch**, `LogbookImportOfferGate` joins the launch prompts after consent, the first-board picker and the MoonBoard invite. It asks only on the tabs, online, with no deep link and nothing else shown this launch, and it checks the deep link and the walkthrough before it reads the offer. A failed read, or one with no answer after 8 seconds, skips the launch, so the invite that waits on the verdict never hangs. For a MoonBoard climber the page replaces the MoonBoard invite and marks it seen; for anyone else the invite waits for the next launch. The rule is `decideLogbookOffer` in `packages/mobile/src/lib/logbook-import/logbook-offer-gate.ts`.
- **Before a new account's first board pick.** The launch gate asks `logbookImportOfferBeforeFirstBoard` (`use-open-first-board.ts`) when the account is signed in and online, and waits at most 4 seconds. With an offer the order is logbook step, then `/boards?firstBoard=1`, then Climbs. No offer, offline, a timeout or an error opens the picker straight away, so the pick is never blocked. A brand row opens `/import-logbook?board=…&onboarding=first-run&entry=offer`; closing the import (Done on either finish page, the close button, Android Back) goes on to the picker, and the swipe down is off. A `?board=` brand whose logbook is already in goes straight on to the pick, also when its status arrives after the first paint. The first-board picker keeps its own board order; only the replay's board step puts the chosen brand first. The gate reads the offer before it re-checks the route and counts the showing: a deep link, a shared climb, a board bound, a sign-out or an account switch during the read opens nothing and spends none of the two showings. Nothing opens after the pick, and the link step never shows while the flag is on.

Settings' "Replay walkthrough" (`/onboarding?replay=1`) shows the same brand page between the framing card and the board step, as a preview: it reads no offer and records nothing, so the climber's real offer is untouched. Its brand rows open the real import, which returns to the board step with that brand's boards first. The decisions are pure functions in `packages/mobile/src/lib/onboarding/logbook-before-pick.ts`.

A null answer quiets the launch read for that account for 7 days (`logbookOfferNoneUntilV1` in the settings store), because the read can cost a scan of the climber's ticks. A failed read does not start the quiet. Sign-out and an account switch drop it, and a stamp ending more than 7 days ahead (written while the phone's clock ran fast) is ignored.

The page sends `SHOWN` on its first paint, `STARTED` from "Bring my {Brand} logbook", "Different board?" or a brand row, and `DECLINED` from "Not now" or Android Back. Back before the offer has painted records nothing.

## Import status per brand

`logbookImports` returns one row per brand the climber linked (a board login or a board account mapping) or asked to import (a MoonBoard request), in a fixed brand order. It is empty for everyone else, and then reads only those three small per-user tables: the imported-tick count runs only for the linked brands. A file import with no link is not listed; the climber watched it finish in the app.

| Source | State |
| --- | --- |
| Board login expired | `NEEDS_RELINK` |
| Board login whose first copy finished (`last_sync_at` set) | `DONE`, and it stays `DONE` through later routine syncs |
| A worker holds the link, or the queued sync is running | `COPYING` |
| Login in error with no sync queued | `FAILED` |
| Anything else with a login | `QUEUED` |
| MoonBoard request `complete` / `running` / `pending` or `retryable` | `DONE` / `COPYING` / `QUEUED` |
| MoonBoard request `needs-attention` | `NEEDS_RELINK` when the reason is a rejected or unreadable login, else `FAILED` |
| A mapping with no login, imported ticks | `DONE` |

`ticksAdded` counts the brand's imported ticks, with Aurora's duplicate twins counted once, the same rows the logbook shows. `finishedAt` is when the logbook first arrived: the MoonBoard import's completion, else when the first imported tick landed (`user_logbook_imports.first_imported_at`, below), else the link's latest sync for a finished copy of an empty logbook. It is set only for `DONE` and `NEEDS_RELINK`, and routine syncs never move it, so the app can show the "your logbook is in" card only for a recent `finishedAt`. `arrivalSeenAt` is when the climber closed that brand's replay.

### When the first imported tick landed

A tick says when it landed in Boardsesh through `aurora_synced_at` (an Aurora pull or JSON import, which copy the upstream log's `created_at`) or else `created_at` (Kilter, MoonBoard). The earliest of those can move: an Aurora sync rewrites `aurora_synced_at` whenever upstream changes the row, a tombstone clears it, and a MoonBoard claim relabels a native tick. Read straight from the ticks, editing a lone imported tick upstream would re-date the arrival, and a relinked old logbook whose rows were all rewritten would look fresh.

So `recordFirstImportedTick` (`packages/db/src/queries/ticks/first-imported-tick.ts`) freezes that minimum in `user_logbook_imports.first_imported_at`, once, where it is unset. Inserting a row can never move the minimum (a new row lands after every row already there), only rewriting, clearing, deleting or relabelling one can, so the writers that do those stamp first, inside their tick transaction:

| Writer | Where |
| --- | --- |
| Aurora ascents and bids (`aurora_pull`; claims of `json_import` rows) | `lockUserTicksForImport`, which takes the user tick lock and then stamps |
| JSON import (`json_import`; a re-import rewrites the rows it holds) | the import handler, before the import runs |
| MoonBoard logbook import (`moonboard_import`; claims relabel native ticks) | `lockUserTicksForImport` |
| The arrival sweep | before it reads a candidate |

Kilter pulls (`kilter_pull`) need no stamp of their own: they keep the insert `created_at`, never set `aurora_synced_at`, and soft-detach instead of deleting. The arrival sweep stamps a fresh Kilter link within one run of its first copy.

A brand with no stored time reads the ticks' own minimum, which no writer can move without stamping first. That is the seed for everything imported before the column existed: the first writer that would move the value stores it as it stands, an aggregate over that climber's ticks of that brand through `boardsesh_ticks_user_board_idx`, at most once per climber and brand. For rows rewritten before the column existed the seed is the later rewrite time, the value the app read until now, so nothing gets worse; from then on it is fixed.

The provider worker roles hold column grants for this (`packages/db/src/provider-sync-grants.ts`). The stamp first checks the login's privileges in the catalog and skips itself without them, so a worker that starts before the migrator has granted them, or a login that never gets them, keeps syncing and reads the fallback.

## The arrival

`logbookArrival(boardType)` reads the imported part of one brand's logbook, null when nothing was imported. Native ticks never count.

- `tickCount`, `sendCount`, `flashCount`, `firstClimbedAt`.
- `hardestSend`: the send with the highest grade, the climber's own grade first, else the consensus at that angle. A tie goes to the earliest send.
- `goToClimb` and `goToSendCount`: the climb sent most often, only once it was sent 3 times or more; a tie goes to the one sent most recently. The climb shown is its latest send.
- `gradeCounts`: sends per difficulty id, easiest first. Ungraded sends are left out. The app turns ids into V-grades.

Both climbs come as `ArrivalClimb`: the canonical climb uuid, name, angle, mirror, difficulty, frames, layout and a `RenderBoardConfig` resolved the same way ticks resolve theirs (the tick's board, else the climber's own boards), so the app can draw it.

`markLogbookArrivalSeen(boardType)` stores the first close in `user_logbook_imports.arrival_seen_at`.

## The arrival push

A pg-boss sweep (`logbook-arrival-sweep`, every 5 minutes, `services/logbook-import/arrival-sweep.ts`) looks for brands that just arrived:

- a MoonBoard import that completed in the last 2 days;
- a board login created in the last 7 days whose copy finished, and whose first imported tick landed in the last 7 days. A climber who re-links an old login gets no push.

A climber skipped for now (flag off, no sends yet) stays a candidate until the window closes, so a run walks the whole window: newest first, in keyset pages of 100 (MoonBoard by latest completion and user id, then links by `created_at` and id). A run stops when it has spent 60 seconds waiting on the flag or 150 seconds in all, well inside the job's 240-second expiry. It counts the candidates it left (`deferred`) and hands back the last one it finished, and the next run on that process resumes after it, so a crowd of skipped links can delay an older arrival by a run but never hide it until it ages out.

A brand with no imported sends gets no push. For the rest, the flag is asked last, then one transaction writes `user_logbook_imports.arrival_notified_at`, a `logbook_import_arrived` notification and one delivery per active device, and queues them on the shared push queue. The mark is written only where none exists, so each climber gets one push per brand, ever. A failed enqueue rolls the mark back and the next sweep tries again.

The push reads "Your {Brand} logbook is in" / "{n} sends landed." in the device's locale and opens `com.boardsesh.app://logbook-arrival?board={boardType}`. Its data carries `type`, `notificationUuid`, `boardType` and `url`. The notification row exists only for the deliveries: the feed never lists it.

## The Home card and the replay (app)

Code: `packages/mobile/src/lib/logbook-import/` (rules, tested) and `packages/mobile/src/components/logbook-arrival/` (views).

- **Home card**, in Home's notices slot. While any brand is `QUEUED` or `COPYING` it reads "Copying your {Brand} logbook" with a thin indeterminate bar (held still under Reduce Motion); after 24 h queued it says "Still in the queue. Nothing to do on your side." Once a brand is `DONE` with `ticksAdded > 0`, `finishedAt` in the last 30 days and no `arrivalSeenAt`, it reads "{n} sends landed" over a still frost of the hardest send, and a tap opens the replay. Climbers can hide it in Customize Home (`homeLogbookImportCardShown`); the row shows only while the flag is on. Home draws one notice at a time and this card comes first: while it shows, the year recap, the support card and the store prompt wait, and while the import list or a landed brand's arrival is first read, none of them draws (see "Notices: one at a time" in `docs/mobile/screens/02-home.md`).
- **Polling.** `logbookImports` is asked again every 45 s only while a copy is queued or copying, and never with the app in the background. The arrival is read only for the brand the card will show.
- **Replay**, `/logbook-arrival?board=`: the count (900 ms count-up, none under Reduce Motion), the hardest send drawn on the board with its grade beside it, a grade pyramid of at most 8 bars (the easiest V-grades merge into one), then the go-to climb, or the flash count when no climb was sent 3 times. A page with nothing to say is left out. Closing it from any page, or swiping it down, calls `markLogbookArrivalSeen` and updates both cached reads at once.
- **Push.** `logbook_import_arrived` opens the replay for its `boardType`.

## The "Sent on {Brand} before Boardsesh?" card (app)

Progress shows it under the records card, and the one-scroll Profile (`profile-summary`) at its top. Both decide through one rule, `logbookImportCardBoard` (`packages/mobile/src/lib/integrations/logbook-import-card-eligibility.ts`), and one hook, `useLogbookImportCard`: flag on, your own profile, not closed on this phone, no linked board account, no MoonBoard link or import, and a main board with an import path. The Profile adds one input Progress has no read for: the summary's account-wide `hasImportedTicks`, so a logbook that came over from a file hides it there too. A tap opens `/import-logbook` on that board.

The ✕ is one device-wide record (`dismissLogbookImportCard`), cleared at the sign-in boundary like the logbook's link card, so closing the card on either surface closes it on both, including a page already open underneath. The Profile sends `Import Hint` (POSTHOG_INVENTORY.md); Progress sends `Logbook Import Card Action` (below).

## Analytics

The server rows are the primary measure and need no consent: `user_logbook_import_offers` (offer `shown_at` and `outcome`) and `user_logbook_imports` (per brand, `arrival_notified_at` and `arrival_seen_at`), plus each brand's import state from `logbookImports`. PostHog only fills in what those rows cannot say. Every event goes through the app's consent-gated `track` (a card's `shown` uses the same gate's `capture`, which also says whether the event was taken), and none is sent while the flag is off: each surface below renders nothing then. A file import or a MoonBoard copy request can end after the climber left the list, so before it sends its result the app checks again that the flag is still on and that the same account is signed in (`isLogbookImportOnboardingLive` and the auth credential generation). A result that lands after a sign-out, a switch to another account or the flag going off is not sent.

Signing in to an Aurora board or Kilter from the import list already sends `Board Account Link Started`, `Board Account Linked` and `Board Account Link Failed` with `source: 'import_logbook'`; that link queues the copy. MoonBoard's sign-in sends none of those, so `Logbook Import Requested` marks its copy request instead. Hiding the Home card is a Customize Home switch and sends `Setting Changed` (page `homeScreen`, key `logbookImport`). The five events below add the rest. Names and props are typed in `packages/shared/analytics/src/logbook-import-events.ts`; the app sends them from `packages/mobile/src/lib/logbook-import/logbook-import-analytics.ts`.

| Event | Props | When |
| --- | --- | --- |
| `Logbook Import Opened` | `entry`: `offer`, `progress_card`, `profile_card`, `connected_apps`, `link_prompt` or `other`; `boardType` (the board it opened on, or null) | Once per visit to `/import-logbook`. Each door passes `?entry=`; a link without one reads `other`. |
| `Logbook Import Card Action` | `card`: `progress` or `home`; `action`: `shown`, `tapped` or `hidden`; `boardType`; `state`: `copying`, `done` or null | `shown` once per card, state and board per signed-in account and app launch, sent by the card as it draws (a Home notice that loses to another is not counted), and marked sent only once capture took it, so a card drawn before consent counts when it is drawn again after an Allow; `tapped` on each tap; `hidden` is the Progress card's ✕. The Profile's copy of the card sends `Import Hint` instead. |
| `Logbook Replay Closed` | `boardType`; `source`: `home_card`, `push`, `import_list` or `other`; `pageCount`; `pagesSeen`; `finished` | Once, when the replay unmounts: Done, the close button, a swipe down or Android Back. `pageCount` 0 means it closed before it loaded; `finished` is Done on the last page. |
| `Logbook File Import` | `boardType`; `outcome`: `started`, `succeeded` or `failed`; `stage`: `file` or `import` on `failed`; `partial` on `succeeded` | `started` on Import. Each start ends in one `succeeded` or `failed`, unless the app is closed mid-import. A file refused before Import is `failed` with stage `file`. No ending is sent after a sign-out, an account switch or the flag going off. |
| `Logbook Import Requested` | `boardType` (`moonboard` today) | Once when a MoonBoard sign-in from the list linked the account and the server took the copy request, under the same account and with the flag still on. |

No event carries a name, an account id, a climb or a count of ticks. `boardType` is the closed list in `boardTypeProperty`.

### Measurement plan

Read two weeks after launch, on the native production population with the internal cohort left out ([growth metrics](../analytics/growth-metrics.md#populations)).

1. **Offer.** From the offer table: SHOWN, then STARTED versus DECLINED. No PostHog needed. These are aggregate totals: `user_logbook_import_offers` does not record which audience (branded page or "Which app did you log on?", and which brand) the climber was in when the offer showed, and today's account state cannot rebuild it, because linking a board or importing changes it. Split by audience only if the original audience can be read from another source that does not change after the offer, such as a stored audience column added later.
2. **Doors.** `Logbook Import Opened` by `entry`: which door brings people to the list, and how many open it without the offer.
3. **Import list to copy.** From each `Logbook Import Opened`, the share that reaches a copy within a day by one of three paths: `Board Account Linked` (source `import_logbook`) for an Aurora board or Kilter, `Logbook Import Requested` for MoonBoard, or `Logbook File Import` `succeeded` for a file. Follow the first two to the server's `logbookImports` state to see whether the copy reached `DONE`. Count a file import as finished from its `succeeded` event itself (with `partial` for a part copy): `getLogbookImports` leaves out a file import with no linked board account, so a file-only copy has no server row to follow.
4. **Cards.** Per card, `tapped` over `shown` people, and `hidden` (or the Home `Setting Changed`) over `shown`.
5. **Replay.** From the server, how many arrivals were seen. From `Logbook Replay Closed`, `finished` over all closes and the `pagesSeen` spread, split by `source`.

Consent means PostHog sees only part of the climbers, so read PostHog numbers as rates within that part and take totals from the server rows.

The yearly recap uses the same hook for a year with fewer than 10 sends: the December and January year card and the hero's link offer the import instead of the story (`use-year-recap-entries.ts`). It passes `ownDismissal`, so the card's ✕ neither hides it nor is read. That entry closes on its own record, once per account and year (`profileYearRecapCardDismissed`). While the year card offers the import, the Profile drops its import card (it stands down from the moment the year card's year is loading or thin, so `Import Hint` `shown` is never sent for a card nobody saw), and while either card is up the hero's link stands down (`ProfileScreen`), so only one invitation shows. It sends no events.

## Storage

Migration `0369_logbook_import_onboarding` adds the `logbook_import_arrived` notification type, `user_logbook_import_offers` (one row per climber: `shown_at`, `outcome`) and `user_logbook_imports` (primary key user and board type; `arrival_notified_at`, `arrival_seen_at`). Migration `0370_logbook_first_imported_at` adds the nullable `user_logbook_imports.first_imported_at`, with no default, so Postgres records it in the catalog without rewriting the table. The offer is not stored on `user_profiles` because the credential writer pins that table's shape (`packages/db/src/credential-writer-acl.ts`).
