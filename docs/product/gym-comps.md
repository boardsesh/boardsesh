# Gym comps

A gym runs a competition on one of its boards: a ladder of climbs per category, climbers knocked out when their lives run out, a judge with a phone recording each go. Epic #8916 builds it in slices. This page covers what exists today: the tables, who may do what, the `gym-comps` flag, the setup API (slice 2), and running a category: the host's control moves, scoring, the live snapshot and the stale sweep (slice 3), the setup screens in the app (slice 5), and running a comp in the app: the host's console, the judge pad with its score outbox, and the phone that lights the board (slice 6). The climber's comp screen and logbook ticks come in later slices and will be added here.

Code: `packages/db/src/schema/app/comps.ts` (tables), `packages/shared-schema/src/schema/comps.ts` and `comp-live.ts` (GraphQL), `packages/backend/src/graphql/resolvers/comps/` (resolvers), `packages/backend/src/validation/schemas/comps.ts` and `comp-live.ts` (input rules), `packages/backend/src/pubsub/comp-live-channel.ts` (live streams), `packages/backend/src/services/comp-stale-sweep.ts` (sweep), `packages/backend/src/services/gym-comps-flag.ts` (flag).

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
- The stale sweep does nothing.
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

- Shows one category: the one running, unless the pad was opened for a category; with none running, the next to start. On it: the live climb, who is up with their lives as discs (filled for lives left, hollow for lives lost, "Last life" on the last one), the next two, and this phone's taps, newest first.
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

## Tables

Seven tables, all named `comp*`. Deleting a gym, its board or a comp removes everything under it: comps, categories and the rows below them cascade. Nothing in slice 2 deletes a comp; cancelling keeps it. Deleting a user account clears `user_id` on entrants and the user columns on comps and score events, and removes their staff rows.

| Table | Holds | Notes |
| --- | --- | --- |
| `comps` | gym, board, name, description, sign-up link (`https` only), start time, status, `revision` | Status `draft`, `scheduled`, `live`, `finished`, `cancelled`. |
| `comp_categories` | name, angle, lives, `format`, status, position, `revision`, `last_event_seq` | Status `draft`, `ready`, `live`, `paused`, `finished`, `published`. `format` has one value, `ladder_knockout`. `started_at`, `finished_at` and `published_at` are stamped by the control moves; `last_event_seq` is the highest seq written; `updated_at` is the last score or control move, which the stale sweep reads. |
| `comp_divisions` | name, start rung position, position | |
| `comp_rungs` | position, `climb_uuid`, `mirrored`, `grade_label`, `spare_of_rung_id`, state | State `pending`, `live`, `done`, `skipped`. A spare shares its rung's position. No foreign key to the climb: the rung keeps its copy if the catalogue changes. |
| `comp_entrants` | division, `screen_name`, `user_id`, `name_consent`, running order, status | Status `registered`, `checked_in`, `no_show`, `withdrawn`. Postgres refuses a name of 0 or more than 16 characters. A division with entrants cannot be deleted. One account holds at most one entry per category (a partial unique index on `(category_id, user_id)`); typed entries with no account can repeat. |
| `comp_staff` | comp, user, role, who invited them | Role `host` or `judge`. |
| `comp_score_events` | one row per thing that happened during a category | Written by `recordCompScoreEvents` (top, fall, withdraw, void) and by the swap and skip moves. The primary key is the uuid the judge's phone makes, so a retried send is the same row; `(category_id, seq)` is unique. A `void` must name the event it cancels and no other kind may. `top`, `fall` and `withdraw` must name an entrant. Nothing is ever updated or deleted. |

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

- `compSetup(compUuid)` → `CompSetup`, for staff only. Every rung in every state with its climb and grade, every entrant with their screen name whatever their consent, the judges, and the caller's role. Null for anyone who is not staff.
- `comp(compUuid)` → `Comp`, for everyone who can see the gym and read the board without a link. Null while the comp is a draft.
  - `revealedRungs` holds only rungs in state `live` or `done`. The filter is in the SQL query, so a pending climb never leaves the database for a non-staff reader. Before a category starts the list is empty.
  - `entrants` carries `screenName` only when `nameConsent` is true; otherwise null. `user_id` is never sent.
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

A category holds up to 200 entrants. Names are trimmed, and names with control characters are refused. Withdrawing happens through a `withdraw` score event, not here; the entrant row keeps its status and the fold puts the climber out.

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

## Limits

| Limit | Value |
| --- | --- |
| Requests per connection | Setup writes 120 a minute (`compSetup` bucket); `compSetup` and `comp` reads 120 a minute each; `gymComps` 60 a minute; control moves 60 a minute (`compControl`); score batches 240 a minute (`compScore`); `boardComp`, `boardUpcomingComp` and `compLive` 30 a minute each |
| Score events per batch | 50 |
| Comps not finished or cancelled, per gym | 20 |
| Categories per comp | 10 |
| Divisions per category | 6 |
| Rungs per category (spares not counted) | 60 |
| Spares per rung | 3 |
| Entrants per category | 200 |
| Judges per comp | 20 |
| Screen name | 16 characters |

## Not built yet

- The climber's comp screen in the app (slice 7), and the wall button that keeps a board for the comp while a category is live. The kiosk screens are built (see "On the kiosk").
- A public comp page on www, for the kiosk's QR and "Full results".
- Climbers joining with their account (`user_id`) and the logbook ticks written at the end of a category (slice 8).
