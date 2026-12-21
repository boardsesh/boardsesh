# Gym comps

A gym runs a competition on one of its boards: a ladder of climbs per category, climbers knocked out when their lives run out, a judge with a phone recording each go. Epic #8916 builds it in slices. This page covers what exists today: the tables, who may do what, the `gym-comps` flag, the setup API (slice 2), and running a category: the host's control moves, scoring, the live snapshot and the stale sweep (slice 3); the setup screens in the app (slice 5); running a comp in the app: the host's console, the judge pad with its score outbox, and the phone that lights the board (slice 6); climbers' own entries, claim codes and the logbook ticks a finished category writes (slice 8); and the climber's side of the app: holding the board during a comp, the lead-up, the Comp screen, joining and claiming, and the iPad wall display (slice 7).

Code: `packages/db/src/schema/app/comps.ts` (tables), `packages/shared-schema/src/schema/comps.ts` and `comp-live.ts` (GraphQL), `packages/backend/src/graphql/resolvers/comps/` (resolvers), `packages/backend/src/validation/schemas/comps.ts` and `comp-live.ts` (input rules), `packages/backend/src/pubsub/comp-live-channel.ts` (live streams), `packages/backend/src/services/comp-stale-sweep.ts` (sweep), `packages/backend/src/services/gym-comps-flag.ts` (flag). Climbers' entries: `packages/shared-schema/src/schema/comp-entries.ts`, `resolvers/comps/entry-mutations.ts` and `entry-queries.ts`. Logbook ticks and claim codes: `packages/backend/src/services/comp-logbook/`.

## Words

| Word | Meaning |
| --- | --- |
| Comp | One event on one board of one gym. |
| Category | One angle, one ladder, a number of lives (1 to 5, default 3) and a running order. A comp has up to 10. |
| Division | A podium inside a category, with the rung its climbers start on (`start_rung_position`). Every climber belongs to one. |
| Rung | One place on the ladder: a climb, whether it is mirrored, and the grade shown for it. A spare is a rung kept ready to replace another. |
| Entrant | A climber in a category: a screen name of at most 16 characters, whether the gym may show that name (`name_consent`), a running order and a status. |
| Staff | Hosts and judges. |

## The `gym-comps` flag

One switch for the whole service (`createSystemServerFlag`, evaluated for the fixed id `system:gym-comps`, so turn it on with a plain 100% condition). `FEATURE_FLAG_OVERRIDES` decides it on or off in every environment, and it fails closed: no PostHog key, no answer or a flag PostHog does not have all read as off.

Off:

- `gymComps` answers an empty list; `compSetup`, `comp`, `boardComp` and `boardUpcomingComp` answer null.
- The `boardComp` and `compLive` subscriptions send null and end. An open stream does the same at its next event after the flag goes off.
- Every comp mutation, control moves and score batches included, is refused with `FEATURE_DISABLED` before it reads anything.
- `myCompEntries` answers an empty list.
- The stale sweep does nothing.
- The logbook job writes nothing and finishes. Turning the flag back on does not write those ticks by itself; the category's next publish, void or End does.
- The rows stay. Turning it back on shows them unchanged.

This is the kill switch for a comp in progress: turning the flag off blanks every kiosk and phone at their next event and stops all scoring at once. Nothing is lost; turning it back on carries on from the same state.

The mobile app reads its own `gym-comps` flag (a positive flag in the mobile catalogue, off by default; `useGymCompsEnabled`). Off, the gym page has no Comps shelf and nothing calls the comp API. Both flags must be on for a host to set up a comp in the app.

## Setup in the app

Slice 5 gives gym staff the setup screens in the mobile app (`packages/mobile/src/components/comp-setup/`, data layer in `packages/mobile/src/lib/comps/`). They are pushed routes under `app/gyms/comps/`, each copied into the board picker's stack like the other gym screens (`comp-setup-route.ts`).

- The gym page's Comps shelf lists the gym's comps (`orderGymComps`: live, upcoming soonest first, drafts for staff, the last three finished). Climbers see it only when a comp is listed; staff always see it, with New comp.
- A comp's overview holds its details, its categories in order and its judges. The host schedules a draft from the header and cancels it at the bottom.
- A category holds its name, angle (the board's angle table), lives (1 to 5, default 3), planned start, divisions with their starting climb, and Mark ready. The three readiness checks run on the phone first (`categoryReadinessProblems`) so the host reads them in their language; the server's message shows inline for anything else.
- The ladder screen copies a playlist in (add to the end or replace), orders climbs, edits grade labels, mirrors climbs on boards that mirror, and adds spares from a playlist. Each climb is one row with its own board render.
- The roster adds one climber or pastes a list (`parseRosterPaste`: one per line, "name, division", every problem named by line before anything is sent), shuffles or moves the running order, and checks climbers in. Screen names count characters as Postgres does (`screenNameLength`). Turning on "Show name on screens" asks the host once per comp, while the app is open, to confirm the climbers agreed.
- Judges are invited through the app's climber search.

Reordering uses each row's ⋯ menu (and the same actions for screen readers), not drag handles. Times show in the phone's time zone, said under the pickers: the API has no gym time zone yet.

## Running it in the app

Slice 6 adds the console, the judge pad and the lighting follower (`packages/mobile/src/components/comp-console/`, logic in `packages/mobile/src/lib/comps/`). Both screens are pushed routes like the setup screens (`app/gyms/comps/console.tsx` and `judge.tsx`, copied into the board picker's stack). The comp's overview links to them once the comp is scheduled: "Run the comp" for hosts, "Judge the comp" for judges.

### Console

- One group per category, in order: its status, the live climb, how many are still climbing it and how many are through, and who is up.
- A host gets the moves the status allows (`consoleControls`, the same checks the server makes), with the fold's suggestion first (`hostPrompt`: Next climb when everyone is done, End category when nobody is left). Swap climb shows only when the setup view has an unused spare for the live climb (`hasSpareLeft`).
- Every move sends the category revision from the last snapshot. On `conflict` the console shows the snapshot that came back and one line: "Someone else moved the comp. Showing the latest." It never sends the move again by itself. A move the status refuses shows the server's message. The line uses the same card as a refused tap on the pad (`CompNotices`): a warning mark, the line and Dismiss. The screen reader reads it out once, a repeat conflict again. It stays until Dismiss or the next move that goes through. The pad's Next climb shows its line the same way.
- Swap, Skip, End and Publish ask first. Next climb asks first while anyone is still climbing the climb it closes, because they go out there and nothing undoes that.
- Judges see the same groups without the moves, and open the pad from it.

### Judge pad

- Shows one category: the one running, unless the pad was opened for a category; with none running, the next to start. On it: the live climb, who is up with their lives as discs (`CompLives`, the same discs the Comp screen and the wall display draw: filled for lives left, a ring for lives lost, both in the label colour; "Last life" on the last one), the next two, and this phone's taps, newest first.
- Close leads the top bar. A host also gets Next climb, trailing. It is held while this phone has taps waiting, because the server would refuse them once the climb moves on. Swipe-back is off, so a thumb at the screen edge never leaves the pad.
- Fell and Sent sit in a `BottomActionBar`, allowlisted in `no-bottom-footers.test.ts`: a judge taps them for every go while watching the wall. Withdraw is in the up-now climber's ⋯ menu and asks first. Judges log every go; climbers never touch a phone.
- After each tap, Undo shows for 5 seconds. It voids that tap only while the tap is still `lastUndoableEventId`; once a later tap, on this phone or another, moves past it, the Undo goes. Each counted or waiting go in the history has its own Undo while the category is live, paused or finished, the statuses the server takes a void in. A waiting tap the fold already refuses shows no Undo. An Undo is never offered on an Undo.

### Score outbox

- Each tap gets a uuid on the phone, which is the score event's id. Taps are written to a persisted outbox before they are sent (MMKV `boardsesh-comp-score-outbox-v1`, one key per account; not SecureStore) and go out in tap order, one category batch of up to 50 at a time, through `recordCompScoreEvents`. The server dedupes by id, so a resend after a lost answer counts nothing twice. Only the server's answer takes a tap off the waiting list.
- A failed send retries after 1 second, doubling up to 30 seconds. Coming back online or back to the app sends at once. A refusal that resending cannot fix (no longer staff on the comp, the comp cancelled or gone, the flag off) holds that category's taps and offers Try again or Discard, which asks first. Order only matters inside a category, so the wait and the hold are per category: taps for another category keep going out. When some of the discarded taps were already sent, the confirm warns that they may count and asks the judge to check who is up and their lives first.
- When the server turns a tap down, the pad says so in one line at the top, naming the climber, what was tapped and why ("Undo for Sam didn't apply: the server never got that go."). Each reason the server can give (`CompScoreRejection`) has its own sentence, with a generic one for a reason the app doesn't know yet. The screen reader reads each new line out once. The line stays until the judge dismisses it or the server counts a later tap for that climber. The refused tap's row in "Your taps" is marked too, and so is the row of a go whose Undo was refused. Refused taps live in the saved history with the dismissal (`dismissRefusal`), so a relaunch shows the same lines (`comp-pad-refusals.ts`).
- The pad shows each tap at once. It folds the waiting taps onto the snapshot with `@boardsesh/comp-scoring`, the same fold the server runs, and applies the server's refusal rules, so a tap the server will refuse shows as refused. While a sent tap has no answer yet, the pad folds onto the snapshot read just before it was sent (`pinned`), because a newer snapshot may already hold it. Once the category has moved on (another status or another live climb), the pad uses the newest snapshot instead (`padBase`). Once the answer lands, the pad's fold equals the server's snapshot; the tests check this over random tap sequences.
- "3 taps waiting to send" shows at the top of the pad. Signing out with taps waiting says how many in the sign-out confirm. The taps stay on the phone under that account and go out when it signs in again.

### Lighting follower

- On the console a host can turn on "This phone lights the board". It is kept on the phone per account (MMKV `boardsesh-comp-lighting-device-v1`); the server never hears of it.
- While the comp's board is the board open on that phone, the follower (`comp-follower-machine.ts`, mounted at the app root by `CompRuntime`) puts the live climb in the queue and starts the player's own open-ended drive (`startDrive`, `startedBy: 'comp'`), so the existing auto-sender lights it. It follows Next climb and Swap climb, leaves the board as it is during a break, and stops its own drive at End. It never stops a drive the host started by hand.
- If another phone takes the board (presence says another climber holds the wall, or the board answers that it is taken), the switch stays on (this phone is still the lighting phone) and the card says so in one line: "Another phone has the board. This phone is still set to light it, so take it back to carry on." One button, Take it back, runs the board's usual connect path and starts the drive again. The line stays through a break and through the next climb until the host taps Take it back; End clears it. If the host stops the drive, the follower does not start it again by itself, not even on the next climb; Light it does. Turning the switch off, or the follower unmounting, stops only a drive it started.
- It writes nothing to the Bluetooth layer.

## The climber's side in the app

Slice 7 (`packages/mobile/src/components/comp-climber/`, rules in `packages/mobile/src/lib/comps/`). Everything here sits behind the mobile `gym-comps` flag: off, nothing reads the comp API and every screen is as it was.

**Reads.** `boardUpcomingComp` is the cheap read for a board, cached a minute on the phone. The `boardComp` stream opens only on comp day: from 24 hours before the start until the board stops showing the comp, and it stays open on a `finished` snapshot until the server clears it (`useBoardCompWatch`). Each reader opens its own subscription over the app's one WebSocket, and all of them write one cache entry per board: the hold watcher for each watched board, the Comp sheet while it is open, the iPad wall display and the Comp screen. The Climbs capsule opens none; it reads the server clock from the cache.

### Holding the board

While a category on a board is `live`, a climber's phone does not light or take that board. A break (`paused`), the time between categories and the time before and after the comp leave the board alone. The rule is `resolveCompWallGate` in `components/play-drawer/wall-control-comp.ts`, built on the shared lock rule (`isBoardLockedForViewer`).

One answer per board. `CompBoardHoldRuntime` (mounted inside the Bluetooth provider) watches the active board, plus any board a screen asks about, and publishes the rule's answer to `lib/comps/comp-board-hold.ts`. Every path that lights or takes a board asks that store at the JS decision layer, above the Bluetooth code, and a held path opens the Comp sheet instead:

| Path | What a held climber gets |
| --- | --- |
| Wall button in the player and its bar | "Comp on this board"; a tap opens the sheet (`withCompWallControl`) |
| Bulb in the toolbar, the Climbs header, the app bar, the board control indicator and the first-connect card | Connect, take a wall with no lights and relay open the sheet (`useLightbulbControl`; a spray wall's bulb in `PlayCore`) |
| Put on {board} (`move_to_board`) | The board moves; before connecting, the phone waits up to 3 s for the new board's answer (`holdBoardForCompOnArrival`) |
| Create climb's light-up | Connect and take a wall open the sheet (`useAuthoringWallControl`) |
| Swipe to drive | The swipe does nothing and opens the sheet (`drive-runner.ts`) |
| Android notification Reconnect | Opens the sheet (`reconnectFromNotification`) |
| iPad wall display: Connect, Take the wall, the empty state | Open the sheet |
| A link or wall this phone already holds (auto-send on a climb change, a reconnect) | `CompBoardHoldRelease` lets go of the link and the wall once, and opens the sheet once |

Letting go cuts a climber off mid-session, so the release asks more than the paths do (`getCompBoardRelease`). The answer must be settled, the snapshot behind it must be one the runtime's own stream received since it last (re)subscribed (a socket drop or a stream retry makes it stale until the server answers again), and it must be about the board the link belongs to: the active board when the link came up. In the render between a board switch and the provider tearing the old link down, the link is still the old board's.

It cannot ping-pong. The app never brings a link back by itself: after a deliberate disconnect, a return to the foreground adopts only a link the iOS Live Activity bulb made, a dropped link is not retried, and the serial and switch-board reconnects run only from a press that asks the store first. Each link someone does bring back is let go once.

Never held:

- the comp's staff (judges, hosts), read from the viewer's role on the gym's comp list. While that read is loading, parked offline or failed, the viewer counts as staff;
- the comp's lighting device: the phone a host marked with "This phone lights the board" for this comp (`useLightingCompUuid`, per account), even when the role read says that account is not staff. Its follower connects and drives on its own, and nothing here stops it;
- a phone that is offline: the snapshot it has may be stale, so the rule fails open;
- every flag-off phone;
- the let-go actions (disconnect, release a wall, stop driving) and Switch board, which light nothing.

A board the phone cannot answer for in 3 seconds is not held. The sheet, "Comp on now", has Open (to the Comp screen) as its top bar's brand capsule. It says what Boardsesh does ("won't light this board until the comp takes a break") and asks, rather than claims, that other apps stay off it. The copy never says "locked".

What the rule cannot stop:

- Other apps and older Boardsesh builds can still connect and light the board. Nothing on the board enforces the rule.
- The iOS lock-screen Reconnect button connects in Swift before JS runs. A hang-up keeps that pairing for 10 minutes, so each tap can light the board once before the release lets go of it. Forgetting the pairing on a comp release needs a change in the Bluetooth code (`lib/ble`), which this slice does not make.

### The lead-up

There is no push. A climber whose active board has a comp coming sees a capsule in the Climbs header's title slot, only when the wall has no climb to show:

| Stage | When | Capsule |
| --- | --- | --- |
| `week` | Starts 1 to 6 days from today. The same weekday next week waits a day, so the weekday never reads as today | "Comp Sat 6 PM" |
| `today` | Starts today, or its start passed earlier today, less than 12 hours ago, and nobody started it | "Comp today 6 PM" |
| `live` | A category has started | "Comp on now" |

The comp's name sits under that line. In a title slot under 100 points (a 320-point Display Zoom bar leaves 96) the capsule drops the name and splits the line in two: "Comp" over "Sat 6 PM", "Comp today" over "6 PM", "Comp" over "on now". Each locale has its own short words ("Competi", "Compét", "Wettkampf ab 18 Uhr"), chosen so the longest line fits a 375-point phone's 151-point slot and the compact lines fit 96 points at the default text size; larger text shrinks to fit rather than cut. A time in a locale that prints the hour as a bare number ("18" in Spanish and Italian) gets its minutes.

"Today" is the calendar day in the phone's time zone (the API has no gym time zone yet), measured on the server's clock when the phone knows it. The stage is checked again every minute while the list shows. A left swipe, or the screen-reader action, hides one stage of one comp on this phone (`compLeadUpHidden.v1`, the newest 20 kept), so a climber sees each comp at most three times.

The gym page shows the same comp as a card above its Comps list, with "I'm in" at the trailing edge: the first comp the climber does not staff that is live or in its lead-up. Staff get their setup rows instead. Every row of the list now opens: staff get the setup, everyone else the Comp screen.

### The Comp screen

A pushed route, `/gyms/comps/watch?compUuid=…&boardUuid=…` (also in the board picker's stack). It reads the public `comp`, the board's `boardComp` snapshot when that board is running this comp, and the climber's own `myCompEntries`.

- The category and its angle, the climb on the wall as board art with its words beside it (nothing drawn over it), who is on the mat with their lives and attempt, and the next two.
- Standings per division, lives as discs (filled for left, a ring for lost, one spoken value), and "joins at climb N" for a division that starts higher up. The rank column appears once anyone has a place; before the start the names sit at the gutter.
- Podiums for every division once a category is over, then the schedule. A place's "Reached V5" keeps the grade whole: the words shrink or wrap, and the grade wraps to its own line before it is ever cut (`reachedParts`).
- The climber's own card: their place in the rotation ("2 climbers go before you"), their lives, out with the climb and grade they reached, or their place, said as the locale says it: "You placed 3rd in Open", "Tu es 1er en Open", "Platz 3" in German (i18next ordinal plurals, `climber.you.place_ordinal_*`). After their category ends it says "Your comp climbs are in your logbook" with a link to their logbook.
- Names exactly as the server sends them. A climber who did not agree to show their name reads as "Climber 3", their running order.

Results come from the board's snapshot, which the server sends for 12 hours after a comp ends. After that the screen shows the comp without places, and says so.

### Joining and leaving

"I'm in" opens a sheet at the large detent, so the whole form shows without scrolling on a 667-point iPhone SE: the category (only `draft` or `ready` ones in a `scheduled` or `live` comp the climber has no entry in), the division, a screen name of at most 16 characters counted as Postgres counts them, "Show my name on the gym's screens" (on by default) and the consent line: "Judges log your climbs for this comp. They land in your logbook." The server also takes late entries while a division's first climb is unlit; the app leaves those to staff.

Leave sits on the climber's card until their category starts, behind a confirm. Errors are read from the GraphQL code, never the message (`comp-entry-errors.ts`): `CONFLICT` on a join is "already entered" when the climber's entries show it and "not taking entries" otherwise.

### Showing a claim code

A host or judge opens a climber's ⋯ on the roster and picks "Show claim code". It is offered for every entry without an account (`hasAccount` false in the staff view), withdrawn ones too, before, during and after the comp, until the comp is cancelled (`rosterPermissions` in `CompRosterView.tsx`). The judge pad has no such action: its live snapshot is the public shape, which never carries `hasAccount`.

The sheet (`CompClaimCodeSheet.tsx`) makes a code as it opens and shows its QR, the climber's name, what scanning does, and the minutes the code still works. The minutes count from when the request left the phone, using the lifetime the code itself carries (`exp` minus `iat`), so a phone with a wrong clock still counts right (`comp-claim-code.ts`). Once the code runs out the QR goes and the top bar's trailing action is New code; when the request failed it is Try again. Close leads the top bar, and nothing in the body is a button. A `CONFLICT` reads as "linked to an account". The roster has no live feed, so the sheet reads it again as it closes, and the menu stops offering a code to a climber who just claimed.

The QR is drawn with `react-native-qrcode-svg`, the same library as the session invite and share-app sheets.

### Claim links

The claim code's QR opens:

```
com.boardsesh.app://comps/claim?token=<claim code>&comp=<comp uuid>
```

`buildCompClaimLink` builds it; the route is `/comps/claim`. `comp` is optional. The server answers `CONFLICT` both for an entry linked to another account and for a climber who already has an entry in that category; with `comp`, the app tells them apart from the public roster and the climber's own entries, and without it shows one message that covers both. The screen's states: linking, done (with "See the comp"), expired, already claimed, already entered, not available, comps off, signed out (with Sign in) and no connection (with Try again).

Signed out, the app never draws that screen today: `AuthProvider` sends every signed-out route outside `/auth` to `/auth/login` (the browser app's signed-out exceptions in `read-only-routes.ts` do not include `/comps/claim`), and a sign-in on native lands on the app's entry with no way back (`?next=` is web only). The claim code is lost, so the sheet asks the climber to sign in first and then scan; a climber who scanned first scans again. The screen's signed-out state is a fallback nothing reaches yet. The link uses the app's scheme, so a phone without the app installed cannot open it.

### The iPad wall display

The wall display draws the same screen model as the web kiosk's TV (#8971): `buildCompScreenModel` from `@boardsesh/kiosk` (slice 4, #8926), so the iPad and the TV agree on who is up, which rows show and when a call ends. `useCompScreenModel` builds it on the server's clock and drops a call after its six seconds without waiting for the next snapshot. The app's snapshot goes into the kiosk builder through one cast, `asCompScreenSnapshot`: both read the same `boardComp` selection, and only codegen's optional fields differ from the kiosk's wire type.

Once a category starts, the wall display swaps its usual screen for a full-screen comp view (`WallDisplayCompGate`). Before that (the kiosk's `lead_up` and `doors_open`) it stays itself, because the board is open. Each state:

| State | Art | Beside it | Under it |
| --- | --- | --- | --- |
| Category starting | The bare board | "Climbers to the board", who is first up, the lives rule, where each division starts | The running order, "+ N more" past 18 |
| Climb live | The climb, nothing over it | The climb and its grade; who is up with lives and attempt, then the next two; "Next climb coming up" between climbs | A column per division: who is still in, the climber on the mat marked with a shape as well as colour, then the OUT stack with places and short grades |
| Break | The bare board | The break line and the climb it resumes at | The field, with nobody marked on the mat |
| Category finished | None | "{category} is over." and what is next, or that it was the last | A podium per division, with the next three places under it |
| Comp finished | None | "The comp is over." | Every category, last first, with each division's top three |

The latest call (SENT, LIFE LOST, OUT, WINNER) sits under the rail in any state, with where it leaves the climber ("Through to climb 6", "=5th · reached V4"). A final (four or fewer climbers left on the climb) draws the names a size up. Grades beside names are the short V-grade (`splitCompGrade`), never cut. The display stays clear of its own Exit and Settings in the top corner.

Sizes come from the window (`wallDisplayLayout`): the climb takes 58% of the height but never more than half the width, so the rail stays on screen; columns and podiums are at least 264 points wide and wrap under each other when they don't fit side by side. At the narrowest iPad split (320 points) the two podiums stack and each place keeps 58 points, room for "V5+" on its own line up to the 22-point Dynamic Type size.

The other comp stories show times in UTC (`CompTimeZoneContext`, `STORY_COMP_TIME_ZONE`), so a shot reads "Sat 6 PM" on any machine; the app itself always uses the phone's zone. The wall display stories draw the kiosk's own fixtures (`@boardsesh/kiosk/comp-fixtures`), which build their times in the machine's zone, so they read them in the phone's zone.

## Tables

Eight tables, all named `comp*`. Deleting a gym, its board or a comp removes everything under it: comps, categories and the rows below them cascade. Nothing in slice 2 deletes a comp; cancelling keeps it. Deleting a user account clears `user_id` on entrants and the user columns on comps and score events, and removes their staff rows.

| Table | Holds | Notes |
| --- | --- | --- |
| `comps` | gym, board, name, description, sign-up link (`https` only), start time, status, `revision` | Status `draft`, `scheduled`, `live`, `finished`, `cancelled`. |
| `comp_categories` | name, angle, lives, `format`, status, position, `revision`, `last_event_seq` | Status `draft`, `ready`, `live`, `paused`, `finished`, `published`. `format` has one value, `ladder_knockout`. `started_at`, `finished_at` and `published_at` are stamped by the control moves; `last_event_seq` is the highest seq written; `updated_at` is the last score or control move, which the stale sweep reads. |
| `comp_divisions` | name, start rung position, position | |
| `comp_rungs` | position, `climb_uuid`, `mirrored`, `grade_label`, `spare_of_rung_id`, state | State `pending`, `live`, `done`, `skipped`. A spare shares its rung's position. No foreign key to the climb: the rung keeps its copy if the catalogue changes. |
| `comp_entrants` | division, `screen_name`, `user_id`, `name_consent`, running order, status | Status `registered`, `checked_in`, `no_show`, `withdrawn`. Postgres refuses a name of 0 or more than 16 characters. A division with entrants cannot be deleted. One account holds at most one entry per category (a partial unique index on `(category_id, user_id)`); typed entries with no account can repeat. |
| `comp_staff` | comp, user, role, who invited them | Role `host` or `judge`. |
| `comp_score_events` | one row per thing that happened during a category | Written by `recordCompScoreEvents` (top, fall, withdraw, void) and by the swap and skip moves. The primary key is the uuid the judge's phone makes, so a retried send is the same row; `(category_id, seq)` is unique. A `void` must name the event it cancels and no other kind may. `top`, `fall` and `withdraw` must name an entrant. Nothing is ever updated or deleted. |
| `comp_logbook_ticks` | one row per logbook tick the writer created: tick uuid, entrant, rung, climber, `recorded_by`, `content_stamp` | The writer's ledger (see "Logbook ticks"). One row per entrant and rung. Deleting the comp, entrant or rung removes the row, not the tick. Deleting the climber's account removes both. Deleting the recorder's account clears `recorded_by`. |

`revision` is the compare-and-set token for running a comp. On `comp_categories` it guards the category's control moves (see "Running a category"): it goes up by one when the category's own fields, its divisions or its ladder change, and with every control move. Entrant writes (adds, names, running order, check-in, no-show) leave it alone, so a check-in during a live category never makes the host's "Next rung" fail. On `comps` it goes up with every write to the comp row or its list of categories. Setup writes do not check either one.

The status and kind values are the ones `@boardsesh/comp-scoring` exports (`COMP_STATUSES`, `CATEGORY_STATUSES`, `RUNG_STATES` and the rest). `comps-enum-parity.test.ts` fails if the Postgres enums or the GraphQL enums drift from them, and the input rules read the lives and screen-name limits from the same package.

Indexes cover the reads the API makes: a gym's comps by start time, a comp's categories, a category's divisions, rungs and running order, a user's staff rows. A partial index on `comps.board_id` covers comps that are not finished or cancelled, for the "comp on this board" reads.

## Roles

| Who | Role |
| --- | --- |
| Owner, admin or editor of the comp's gym (see "The comp's gym" below) | Host, with no `comp_staff` row |
| A `comp_staff` row with role `host` | Host |
| A `comp_staff` row with role `judge` | Judge |
| Anyone else | Nothing; staff reads and writes answer as if the comp did not exist (`NOT_FOUND`, or null) |

Hosts change setup and run each category. Judges read the staff view, check climbers in and mark no-shows on the day, and record scores. A judge who tries any other setup write gets `FORBIDDEN` ("Judges score the comp; only hosts change its setup.").

A host adds or removes a judge by user id (`addCompJudge`, `removeCompJudge`), up to 20 per comp. No API adds a `host` row yet; gym editors already cover it.

### The comp's gym

A comp belongs to exactly one gym, and the same rule (`resolveCompGym` in `comps/comp-gym.ts`) decides whose editors host it, which gym lists it and which gym the shapes name:

1. The gym that created it, followed to the surviving gym after a merge. A merge moves the boards and leaves `comps.gym_id`, so after a merge the survivor's editors host the merged gym's comps and the survivor lists them.
2. Only when that gym is gone (deleted without a merge): the gym the comp's board stands at now.

Moving a board to another gym without a merge leaves its comps with the gym that created them: the new gym's editors neither see nor run them.

`requireCompStaff(compUuid, userId)` returns the comp and the caller's role, or throws `NOT_FOUND`. Scoring uses it; control moves use `requireCompHost`.

## Staff view and public view

Two GraphQL shapes, kept apart so the staff one can never leak:

- `compSetup(compUuid)` → `CompSetup`, for staff only. Every rung in every state with its climb and grade, every entrant with their screen name whatever their consent and `hasAccount` (the entry is linked to an account, so it needs no claim code), the judges, and the caller's role. Null for anyone who is not staff.
- `comp(compUuid)` → `Comp`, for everyone who can see the gym and read the board without a link. Null while the comp is a draft.
  - `revealedRungs` holds only rungs in state `live` or `done`. The filter is in the SQL query, so a pending climb never leaves the database for a non-staff reader. Before a category starts the list is empty.
  - `entrants` carries `screenName` only when `nameConsent` is true; otherwise null. `user_id` is never sent, nor whether an entry has an account.
- `gymComps(gymUuid)` → `[CompSummary]`. A host sees every comp at the gym. Anyone else sees comps that are scheduled, live or finished on a board they can read without a link, plus any comp they judge. Earliest start first; comps with no start time last. A gym lists the comps that belong to it by "The comp's gym" above, including those of gyms merged into it.

### Draft climbs on a ladder

A host can only put a climb on a ladder if they can read it: published, or their own draft. Once it is on the ladder, the staff view shows its name and holds to every host and judge, even a judge who could not read that draft in the catalogue. Putting a draft on a comp ladder shares it with the comp's staff. The public view shows it from the moment its rung goes live.

## The ladder is a copy

`importCompLadder` takes a playlist the host can read and copies, in playlist order:

- the climb uuid,
- `mirrored = false` (playlists carry no mirror flag; set it per rung with `updateCompRung`),
- the grade at the category's angle (`board_climb_stats.display_difficulty`, rounded, named from `board_difficulty_grades`), or none when the climb has no grade at that angle.

It skips a climb that does not fit the comp's board (another board type, a size or hold set the board lacks), one the host cannot read, or one already on the ladder, and returns how many it added and skipped. With `replace: true` it clears the ladder first.

The playlist is read once. Editing or deleting it afterwards changes nothing in the comp.

Other ladder writes:

- `reorderCompRungs`: send every main rung once, in the new order; spares follow their rung.
- `addCompSpareRung`: a spare for a main rung, up to 3 per rung, from any climb that fits the board and is not already on the ladder.
- `updateCompRung`: change the grade label or the mirror flag.
- `removeCompRung`: also removes its spares. Rungs after it move up one, and so does any division start after it, so those divisions keep starting on the same climb. A division that started on the removed rung now starts on the climb that took its place.
- Changing a category's angle reads every grade label again at the new angle.

A ladder holds up to 60 rungs, spares not counted.

## Statuses and what each write allows

### Comp

| From | Write | To |
| --- | --- | --- |
| — | `createComp` (a gym editor, on a board at that gym that is not deleted or an archived spray wall) | `draft` |
| `draft` | `scheduleComp`: needs a start time and at least one category | `scheduled` |
| `draft`, `scheduled` | `cancelComp` (repeating it is a no-op) | `cancelled` |
| any but `cancelled` | `updateComp`: name, description, sign-up link, start time | unchanged |
| `scheduled` | the first category starts | `live` |
| `live` | every category is `finished` or `published` | `finished` |
| `finished` | a category is reopened | `live` |

The last three follow the categories: every control move, and deleting a category, works the comp's status out again from its categories' statuses. A category still `draft` or `ready` keeps the comp `live` after the others end, and while the comp is `live` no other comp can start on its board. The host clears it by running that category, or by deleting it (a `ready` category goes back to `draft` with `setCompCategoryReady(ready: false)` first); once every remaining category is `finished` or `published`, the comp is `finished` and the board is free.

A cancelled comp refuses every write with `CONFLICT`. A started comp cannot be cancelled. A gym can have 20 comps that are draft, scheduled or live at once.

Spray walls can host a comp: scoring and the gym TV work the same, only lighting the climb needs a board with LEDs.

### Category

A category's ladder, divisions, angle, lives and name change only while it is `draft`. `setCompCategoryReady(ready: true)` moves it to `ready` after checking:

1. the ladder has at least one rung,
2. it has at least one division,
3. every division's start rung is on the ladder.

`ready: false` moves it back to `draft`, and only from `ready`. A category can be deleted while it is `draft`.

### Entrants

| Write | Who | Allowed while the category is |
| --- | --- | --- |
| Add one, or paste up to 100 lines (name and division) at once | Hosts | `draft`, `ready`, `live`, `paused`. While live or paused, only into a division whose start rung has not been lit yet; a late entry joins the end of the running order. A paste adds every line or none. |
| Change name or consent | Hosts | `draft`, `ready`, `live`, `paused` |
| Set the running order (send every entrant once) | Hosts | `draft`, `ready`, `live`, `paused` |
| Check in, mark no-show, back to registered | Hosts and judges | `draft`, `ready`, `live`, `paused`; not for a climber who withdrew |
| Move to another division | Hosts | `draft`, `ready` |
| Remove (the running order closes up) | Hosts | `draft`, `ready` |

Every other status (`finished`, `published`) refuses these with `CONFLICT`. None of them moves the category's `revision`.

A category holds up to 200 entrants. Names are trimmed, and names with control characters are refused. A judge withdraws a climber with a `withdraw` score event, not here; the entrant row keeps its status and the fold puts the climber out.

Every setup write, check-ins, no-shows and late entries included, publishes the comp's live snapshots after it commits (see "Live snapshot").

## Running a category

Hosts run a category with nine control moves. Each takes `{ categoryUuid, expectedRevision }`, the category revision the host's console last saw, and answers `CompControlResult { status, revision, snapshot }`:

- `applied`: the move happened. `revision` is the category's new revision and `snapshot` the staff snapshot after it.
- `conflict`: the revision was stale, so nothing changed. `revision` and `snapshot` are the current state, so the console can show what won and let the host decide again. Two consoles sending at the same revision get one of each.

A move the category's status does not allow is refused with `CONFLICT` and a message saying why. Judges get `FORBIDDEN`; anyone else `NOT_FOUND`.

| Move | From | To | What it writes |
| --- | --- | --- | --- |
| `startCompCategory` | `ready`, on a comp that is not a draft | `live` | Lights the first climb, stamps `started_at` |
| `advanceCompRung` | `live` | `live` | The live climb goes `done`, the next climb on the ladder goes `live`. Refused on the last climb: end the category instead |
| `pauseCompCategory` | `live` | `paused` | |
| `resumeCompCategory` | `paused` | `live` | |
| `swapCompRung` | `live`, `paused` | unchanged | A `rung_swapped` event; the live climb goes `done` and its next unused spare `live`. Refused when no spare is left |
| `skipCompRung` | `live`, `paused` | unchanged | A `rung_skipped` event; the live climb goes `skipped` and nothing is lit until the host advances |
| `endCompCategory` | `live`, `paused` | `finished` | Stamps `finished_at`. The live climb stays lit, so a reopen carries on from it |
| `reopenCompCategory` | `finished` | `live` | Clears `finished_at` |
| `publishCompCategory` | `finished` | `published` | The live climb goes `done`; stamps `published_at`. Results are final |

The fold reads where the ladder stands from the rung rows, so the moves keep them in one shape: the climb being climbed is `live`, climbs closed are `done`, a dropped climb is `skipped`, everything else `pending`. A swap or skip writes its event and the rung rows in one transaction.

Two rules keep one comp per board:

- Only one category of a comp is `live` or `paused` at a time. Starting or reopening another answers "End {name} before starting another category."
- Only one comp per board is `live`. Start and reopen take a transaction lock on the board first, so two hosts starting two comps on one board at once cannot both win. A comp between categories still counts as `live` here: it keeps another comp from starting.

That rule is about which comp may start. Climbers' use of the wall is a different rule: clients treat a board as held by a comp only while one of its categories is `live` (snapshot phase `live`). A comp between categories, upcoming or finished does not hold the board.

Every applied move moves the category's revision and the comp's revision on by one, and works out the comp's status again (see "Comp" above). Control moves share a rate limit of 60 a minute per caller (`compControl`).

## Scoring

`recordCompScoreEvents(categoryUuid, events)` takes 1 to 50 events from a host or judge. Each event carries an `id` made on the phone (a uuid), a `kind` (`top`, `fall`, `withdraw` or `void`), and:

- `top`, `fall`, `withdraw`: `entrantUuid` and `rungUuid`.
- `void`: `targetEventId`, the event it cancels.

The category row is held for the whole batch. The server stamps each accepted event's `seq` from `last_event_seq`, so seqs are gap-free and strictly increasing however many judges write at once. Events are checked one at a time, in the order sent, each against everything before it:

1. An id already stored in this category answers `accepted` with its stored seq and writes nothing. A retried batch is a no-op and gets the same answer. An id another category used answers `duplicate_id`.
2. Tops, falls and withdrawals need the category `live` or `paused`. Voids may also land while it is `finished`, so a host can correct results before publishing. Anything else answers `category_closed`.
3. The rung must have been lit: a pending rung answers `rung_not_reached`, a skipped one `rung_not_active`.
4. The event is folded with `@boardsesh/comp-scoring` with itself appended. If the fold rejects it, the fold's reason comes back (`already_topped`, `entrant_out`, `not_through` and the rest). A go on a climb that was swapped out would count for nothing, so it answers `rung_not_active`.

Each event answers `{ id, accepted, seq, reason }`. Refused events are not stored; accepted events in the same batch still are. The answer also carries the staff snapshot after the batch.

Scoring never moves the category's revision, so a judge never makes the host's next move fail. It does stamp the category's `updated_at`. Score batches have a rate limit of 240 a minute per caller (`compScore`).

### Undoing a swap or skip

Voiding a `rung_swapped` or `rung_skipped` event undoes it. Because the fold reads the ladder from the rung rows, the void puts the rows back in the same transaction:

- Undo a swap while that position is still being climbed: the climb the fold now climbs there goes `live` again, the spare goes back to `pending` and off the public view.
- Undo a skip while nothing has been lit since: the skipped climb goes `live` again.

Only hosts may do it (`host_only` for a judge), only once and only directly: voiding that void answers `ladder_redo`, and undoing after the host has moved on answers `ladder_moved_on`. Swap or skip again instead.

This is the one score event that moves the category's revision, because it changes which climb is live, which is what the revision guards. It leaves the comp's revision alone.

## Live snapshot

One snapshot shape, `CompLiveSnapshot`, serves the kiosk, phones and the host's console. Each event sends the whole snapshot again, so a screen that missed one catches up on the next.

| Read | Who | What |
| --- | --- | --- |
| `boardComp(boardUuid)`, query and subscription | Anyone who can read the board without a link and see the comp's gym, signed in or not | The public snapshot of the comp the board shows, or null |
| `compLive(compUuid)`, subscription | The comp's hosts and judges | The same snapshot with every screen name |
| `boardUpcomingComp(boardUuid)`, query | As `boardComp` | The board's live comp, else its next scheduled comp within 7 days, or null |

The staff snapshot is its own stream (`compLive`) on its own Redis channel, so a staff copy never travels on the board's channel. `boardComp` is always the public shape, even for staff.

A board shows, in this order:

1. its live comp;
2. else a scheduled comp starting within 24 hours, or whose start slipped by up to 12 hours, soonest first;
3. else a comp that finished within the last 12 hours, so the podium stays up.

Drafts and cancelled comps never show.

What never appears in a public snapshot, anywhere in it:

- A climb before it is lit. Rung uuids appear only for rungs that are `live` or `done`; a pending climb, an unused spare or a skipped climb is left out, and a climber who went out on one reads `outRungUuid: null`.
- A screen name without consent. The snapshot's `comp` is the public `Comp`, so `screenName` is null; clients show "Climber {runningOrder}".
- The ladder, each climber's per-rung record and rejected events. They stay on the server.

Fields, with the readings this API takes where contracts.md leaves room:

- `phase`: `live` if a category is live, `break` if one is paused, `finished` once the comp is finished, `between_categories` if a category has started, else `upcoming`.
- `liveCategoryUuid`: the live or paused category.
- `revision`: the comp's revision, which moves on with every control move and setup write.
- `lastSeq`: the highest seq of the category screens follow (the live or paused one, else the one that started last), or null. Optimistic judge events use seqs above it.
- `serverTime`: stamped as each copy leaves the server, for the screen's clock offset.
- `categories[]`: every category's fold. Besides the contract's fields, each carries `status`, `revision`, `lastSeq`, `hostPrompt` (`next_rung`, `end_category`) and `lastUndoableEventId`, and standings rows carry `status`, `highestToppedPosition` and `goesOnToppedRungs`. `hostPrompt` and `lastUndoableEventId` drive the host's console, so only the staff stream (`compLive` and the mutations' answers) fills them; `boardComp` always sends both as null, and no score event id appears on a public stream. `estimatedStartAt` is the actual start once a category has started.
- `lastCall`: the newest go that counts in the category screens follow. `out` for a fall that used the last life, `life_lost` for another fall, `winner` for a top that leaves the climber alone and first in a division of more than one, `through_all` for a top on the last climb, else `sent`. `at` is when the server recorded it.

Publishing: after every control move, score batch and setup write commits (check-ins, no-shows and late entries included), the backend reads the comp once and publishes the staff snapshot on `boardsesh:comp-staff:{compUuid}` and the public snapshot of whatever comp the board now shows (which may be another comp, or null) on `boardsesh:board-comp:{boardUuid}`. A failed publish is logged and never fails the write. See `docs/backend/websocket-implementation.md`.

`boardUpcomingComp` is cached in Redis for 5 minutes per board (`boardsesh:board-upcoming-comp:v1:{boardUuid}`). Every comp write drops the board's entry. The gym check runs per viewer on every read, cached or not.

Subscriptions subscribe first, then send a seed snapshot, so nothing published in between is lost. Before every event they check access again: a board that goes private, or a host removed from the comp, gets null and the stream ends. `boardComp`, `boardUpcomingComp` and `compLive` have a rate limit of 30 a minute per connection each.

## On the kiosk

The kiosk page (`/kiosk/{gym}/{kiosk}`) follows `boardComp` for every distinct board in its slots, on the same anonymous socket as `boardNowPlaying`. Code: `packages/web/app/components/kiosk/comp/`, and `decideKioskCompDisplay` and `buildCompScreenModel` in `@boardsesh/kiosk`.

| Phase on any slot's board | The TV shows |
| --- | --- |
| `live`, `break`, `between_categories`, `finished` | The comp, full screen |
| `upcoming` | Its normal boards, with the comp's card (title, start time, categories) on top of the rail |
| null, or no stream | Its normal boards |

- Two boards with comps: the one furthest along wins (live, break, between categories, finished), and slot order breaks a tie. With only upcoming comps, the soonest start shows its card.
- Full screen runs from the first category's start to the podium, which stays up for the 12 hours the server keeps showing a finished comp. The normal boards stay mounted underneath, so the TV goes back to them without a reload. Before the first start the card is all there is: the full-screen doors-open screen exists only on the dev preview.
- The break screen's board shows the climb lit on the wall now, from board presence, and nothing when none is lit.
- Times come from the server's clock: the offset is `serverTime` minus the TV's clock when the snapshot arrived. A call shows for 6 seconds after `lastCall.at`, and the screen redraws when it ends. Times show in the TV's own time zone, because the kiosk's data has no gym time zone. The gym logo is the kiosk gym's.
- No QR and no "Full results": www has no comp page, and the gym page does not show the comp. The finished screen says "Thanks for coming" instead. Add the QR once a public comp page exists.
- `hideComps`: the kiosk editor's "Show comps on this screen" switch, on by default. Off, the TV keeps its normal boards and shows no card, but still follows the comp for the session rail. The switch shows only when the gym has a comp (`gymComps` answers an empty list while the flag is off) or the saved layout already hides comps, so it never appears for a gym without the feature.
- The session rail leaves out every climb lit on a comp's board inside the comp's window, so the host's lighting phone never tops it. The public stream names no device, so the window is time: from the first category's actual start, open while the comp runs (breaks and gaps between categories included), closing at the last go that counted once the comp finishes. Anyone else who lights that board in the window is left out too.
- A stream error shows the normal boards at once and subscribes again after 30 seconds; a stream the server ends (flag off, board gone private) after 10 minutes. graphql-ws subscribes again by itself after a reconnect. The server only publishes when a comp is written, so while no comp runs (null, upcoming or finished) the kiosk reads the board again every 15 minutes: a scheduled comp's card appears within 15 minutes of its 24-hour window opening, and a podium leaves within 15 minutes of its 12 hours ending.
- `/kiosk/dev-comp-preview/{state}` renders each screen over fixtures in development builds and answers 404 everywhere else.

## When nobody ends a category

A pg-boss job (`comp-stale-sweep`, every 5 minutes) ends any category left `live` or `paused` for an hour with no score event and no control move, exactly as a host's End would, then publishes the snapshot so the kiosk stops showing a comp nobody is running. A host can reopen it.

"No activity" is the category's `updated_at`: every accepted score batch and every control move stamps it; check-ins do not. Each category ends in its own transaction after its rows are locked and the hour read again, so a judge scoring at that moment wins. One run ends at most 100 categories. It does nothing while the flag is off. If the job cannot be registered at startup the backend still boots and logs it.

## Joining a comp

A climber enters themselves with `joinComp({ categoryUuid, divisionUuid, screenName, nameConsent })` and gets back a `MyCompEntry`.

**Joining a comp lets its hosts and judges log the climber's goes into the climber's logbook.** Joining is the climber's consent, and it is the one case where someone else writes a climber's logbook; `saveTick` itself stays the caller's own. The join screen says so in one line, and so does the description of `joinComp` in the schema. Claiming an entry (below) is the same consent.

The checks run in one transaction that locks the category row:

1. The caller is signed in and can see the comp under the public rules (not a draft, the gym visible, the board readable without a link). Otherwise `NOT_FOUND`.
2. The comp is `scheduled` or `live`. Otherwise `CONFLICT` ("This comp is not taking entries.").
3. One entry per category per account. A second join answers `CONFLICT`, and the partial unique index on `(category_id, user_id)` backs this up.
4. The category takes the entry the way it takes a host's add (see "Entrants"): `draft` or `ready`, or `live` or `paused` into a division whose start rung has not been lit. A late join goes to the end of the running order.
5. The screen name follows the host's rules: 1 to 16 characters, trimmed, no control characters. The climber chooses `nameConsent`; nothing sets it for them.

`leaveComp(categoryUuid)` works only before the category starts (`draft` or `ready`): the entry is deleted and the running order closes up. Once the category has started (`live`, `paused`, `finished`, `published`) it answers `CONFLICT` and changes nothing. The judges' record is not the climber's to detach mid-comp: a judge can withdraw them with a `withdraw` event, and once the category is over the climber's way out is deleting the ticks from their logbook. It answers `false` when the caller has no entry in the category.

`myCompEntries(compUuid)` lists the caller's own entries in one comp, one per category, in category order, with the screen name whatever the consent. Signed out, or with the flag off, it answers an empty list. It reads only the caller's own rows, so it does not check the comp's visibility again: an entry stays listed after the board goes private.

Joining, leaving and claiming publish the comp's live snapshots after they commit, like a host's entrant writes. They share a rate limit of 20 a minute per caller (`compEntry`).

## Claiming an entry

A host can type in a climber who has no account or has not signed in. To link that entry to an account later:

1. A host or judge calls `createCompEntryClaimToken(entrantUuid)`, and the app shows the token as a QR code.
2. The climber scans it, and their app calls `claimCompEntry(token)`.

The token:

- is signed with HMAC-SHA256 under a key derived (HKDF) from the existing `NEXTAUTH_SECRET` with its own label, so it never passes as another kind of token and no new secret is deployed. Without the secret, minting answers `SERVICE_UNAVAILABLE`;
- lives 15 minutes;
- names one entrant. It is not single-use, but an entry links only once, so a replay does nothing: the same climber claiming again gets their entry back, and anyone else gets `CONFLICT`.

Minting answers `NOT_FOUND` to anyone who is not staff of the comp and `CONFLICT` for an entry that already has an account; the staff view's `hasAccount` says which entries those are, so the app offers a code only where it can work. It has its own rate limit of 60 a minute per caller (`compClaimToken`), for a judge handing out codes at the desk.

A claim works before, during and after the comp, unless the comp was cancelled. It refuses:

- an expired, altered or forged token (`BAD_USER_INPUT`, "This code has expired or is not valid. Ask a judge for a new one.");
- an entry already linked to another account (`CONFLICT`);
- a caller who already has an entry in that category (`CONFLICT`). A claim and a join run under the same category lock, so a climber claiming and joining at once gets one entry and `CONFLICT` for the rest, never a database error.

The claimant does not need to be able to see the comp; a code a judge handed them is enough. A claim on a category that is already `finished` or `published` queues the logbook write in the same transaction, so the climber gets their ticks straight away.

## Logbook ticks

When a category is over, every entrant with an account gets one tick per rung they went on, written to `boardsesh_ticks` with origin `comp`. Entrants without an account get nothing; their results stay on the comp.

Code: `packages/backend/src/services/comp-logbook/` (`plan.ts` reads, `apply.ts` writes one climber, `writer.ts` runs a category, `enqueue.ts` and `worker.ts` are the job).

### What is written

`entrantLogbookTicks` in `@boardsesh/comp-scoring` turns the folded events into one row per rung:

| On the rung | Status | `attempt_count` |
| --- | --- | --- |
| Topped on the first go | `flash` | 1 |
| Topped after one or more falls | `send` | goes on that rung |
| Never topped | `attempt` | goes on that rung |

Voided goes and goes the fold rejected do not count. The rest of the tick:

- climb and mirror flag from the rung, angle from the category, board from the comp;
- `climbed_at`: when the server recorded the climber's last counted go on that rung;
- grade, stars, comment and benchmark empty, for the climber to fill in.

The tick's uuid is a UUIDv5 of (climber, entrant, rung) in a fixed namespace, so the same result always names the same tick.

### When it runs

The pg-boss job `comp-logbook-write` writes one category. It is queued in the same transaction as:

- End, including the stale sweep's end;
- Publish;
- a score batch that voids a go while the category is `finished` (a correction before publishing);
- a claim on a category that is `finished` or `published`.

The queue uses pg-boss's `singleton` policy with the category uuid as the key: one run at a time per category, and a send during a run queues one more, so the latest state is always written. A failed run retries 5 times, 30 seconds apart and backing off. A run on a category that is no longer over (it was reopened) writes nothing; the next End writes it. With no job queue (tests, a backend that could not start pg-boss) the send is logged and skipped.

Nothing is written per tap. A judge's mis-tap and its undo never reach the logbook, climb stats or the grade model.

### Running it again

The writer is idempotent. Each run reads the whole category in one REPEATABLE READ snapshot and plans every tick. Then it writes each climber in a transaction of their own, under the climber's tick lock, in user-id order:

- a tick it has not written before is inserted;
- a tick it wrote that nobody touched since is updated to the plan if they differ (a reopen added goes, or a void changed the outcome);
- a tick it wrote that nobody touched since, and that the plan no longer owes, is deleted with its likes, comments and beta links, as `deleteTick` does;
- a second run over the same results changes nothing.

If one climber's write fails, the others are still written; the job then fails, and its retry finishes the rest.

### What it never does

**It never writes over a tick the climber edited, and never brings back a tick the climber deleted.** The ledger `comp_logbook_ticks` holds a row for each tick the writer created, with `content_stamp`: the tick's `COALESCE(edited_at, updated_at)` at the end of the writer's transaction. On the next run:

| Ledger row | Tick | Meaning | The writer |
| --- | --- | --- | --- |
| none | none | not written yet | inserts the tick and the ledger row |
| yes | gone | the climber deleted it | leaves it gone for good |
| yes | stamp differs | the climber edited it | leaves it as it is for good |
| yes | stamp matches | still the writer's | updates or deletes it |

A trigger sets `edited_at` on any change to the tick's content (migration 0374), and a session regroup leaves it alone, so grouping sessions never makes a tick look edited. Any other change to the tick does, so a Kilter pull that adopts a comp tick as the same ascent, or a MoonBoard import that claims it, hands the tick to the climber as well. An edited tick stays even if a later void means its go no longer counts.

It also never:

- writes a tick for an entrant without an account, or for a category that is not over;
- touches a tick with the planned uuid that is not in the ledger. It skips it with a warning.

### After the write

The ticks belong to the climber like any other:

- They appear in the climber's logbook and ascent feeds and in inferred sessions. Each write passes the times it touched to `reconcileImportedTicks` (see `docs/data/inferred-sessions.md`).
- The climber can edit or delete them with `updateTick` and `deleteTick`.
- They reach the offline pull. A written tick's `updated_at` moves to `clock_timestamp()` before commit, and a deleted one leaves a `sync_deletions` tombstone.
- They count as ascents in climb stats, recomputed after the write, like a tick saved in the app. The Logbook does not label them as imported.
- They do not send the follower activity event that a tick saved in the app sends. Imported ticks do not send it either, and one comp writes many ticks for many climbers at once.
- Gym reporting, community and active-user stats, the year recap and the Boardsesh grade model count `native` ticks only, so they leave comp ticks out, as they leave imports out.

**Kilter and Tension.** Comp ticks go to a linked Kilter or Tension account exactly as a tick saved in the app does. Today that means they do not go at all: no tick is pushed to Aurora or Kilter. Kilter's `pushPendingTicks` is off (`KILTER_SYNC_PUSH_ENABLED`) and nothing calls it, and the Aurora pull claims only `native` and `json_import` ticks.

**Privacy.** The ticks follow the climber's normal logbook privacy. `recorded_by`, the account that recorded the go a tick is dated from, is stored only in the ledger. No GraphQL or partner shape reads it, so the judge's identity never reaches a public shape.

## Limits

| Limit | Value |
| --- | --- |
| Requests per connection | Setup writes 120 a minute (`compSetup` bucket); `compSetup` and `comp` reads 120 a minute each; `gymComps` 60 a minute; control moves 60 a minute (`compControl`); score batches 240 a minute (`compScore`); `boardComp`, `boardUpcomingComp` and `compLive` 30 a minute each; joining, leaving and claiming 20 a minute together (`compEntry`); claim codes 60 a minute (`compClaimToken`); `myCompEntries` 120 a minute |
| Score events per batch | 50 |
| Comps not finished or cancelled, per gym | 20 |
| Categories per comp | 10 |
| Divisions per category | 6 |
| Rungs per category (spares not counted) | 60 |
| Spares per rung | 3 |
| Entrants per category | 200 |
| Judges per comp | 20 |
| Screen name | 16 characters |
| Entries per account per category | 1 |
| Claim code lifetime | 15 minutes |
| Logbook job retries | 5, from 30 seconds apart, backing off |

## Not built yet

- A public comp page on www, for the kiosk's QR and "Full results". The kiosk screens are built (see "On the kiosk").
