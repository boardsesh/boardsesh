# Gym comps

A gym runs a competition on one of its boards: a ladder of climbs per category, climbers knocked out when their lives run out, a judge with a phone recording each go. Epic #8916 builds it in slices. This page covers what exists today: the tables, who may do what, the `gym-comps` flag and the setup API (slice 2). Running a category, the score events API, live views and logbook ticks come in later slices and will be added here.

Code: `packages/db/src/schema/app/comps.ts` (tables), `packages/shared-schema/src/schema/comps.ts` (GraphQL), `packages/backend/src/graphql/resolvers/comps/` (resolvers), `packages/backend/src/validation/schemas/comps.ts` (input rules), `packages/backend/src/services/gym-comps-flag.ts` (flag).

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

- `gymComps` answers an empty list, `compSetup` and `comp` answer null.
- Every comp mutation is refused with `FEATURE_DISABLED` before it reads anything.
- The rows stay. Turning it back on shows them unchanged.

The mobile app will read a flag with the same key when it gets comp screens.

## Tables

Seven tables, all named `comp*`. Deleting a gym, its board or a comp removes everything under it: comps, categories and the rows below them cascade. Nothing in slice 2 deletes a comp; cancelling keeps it. Deleting a user account clears `user_id` on entrants and the user columns on comps and score events, and removes their staff rows.

| Table | Holds | Notes |
| --- | --- | --- |
| `comps` | gym, board, name, description, sign-up link (`https` only), start time, status, `revision` | Status `draft`, `scheduled`, `live`, `finished`, `cancelled`. |
| `comp_categories` | name, angle, lives, `format`, status, position, `revision`, `last_event_seq` | Status `draft`, `ready`, `live`, `paused`, `finished`, `published`. `format` has one value, `ladder_knockout`. The start, finish and publish times and `last_event_seq` are for slice 3. |
| `comp_divisions` | name, start rung position, position | |
| `comp_rungs` | position, `climb_uuid`, `mirrored`, `grade_label`, `spare_of_rung_id`, state | State `pending`, `live`, `done`, `skipped`. A spare shares its rung's position. No foreign key to the climb: the rung keeps its copy if the catalogue changes. |
| `comp_entrants` | division, `screen_name`, `user_id`, `name_consent`, running order, status | Status `registered`, `checked_in`, `no_show`, `withdrawn`. Postgres refuses a name of 0 or more than 16 characters. A division with entrants cannot be deleted. One account holds at most one entry per category (a partial unique index on `(category_id, user_id)`); typed entries with no account can repeat. |
| `comp_staff` | comp, user, role, who invited them | Role `host` or `judge`. |
| `comp_score_events` | one row per thing that happened during a category | Created now, written from slice 3. The primary key is the uuid the judge's phone makes, so a retried send is the same row; `(category_id, seq)` is unique. A `void` must name the event it cancels and no other kind may. `top`, `fall` and `withdraw` must name an entrant. Nothing is ever updated or deleted. |

`revision` is the compare-and-set token for running a comp. On `comp_categories` it guards the category's control moves in slice 3 (start, advance a rung, pause, end): it goes up by one when the category's own fields, its divisions or its ladder change, and with every control move. Entrant writes (adds, names, running order, check-in, no-show) leave it alone, so a check-in during a live category never makes the host's "Next rung" fail. On `comps` it goes up with every write to the comp row or its list of categories. Setup writes do not check either one.

The status and kind values are the ones `@boardsesh/comp-scoring` exports (`COMP_STATUSES`, `CATEGORY_STATUSES`, `RUNG_STATES` and the rest). `comps-enum-parity.test.ts` fails if the Postgres enums or the GraphQL enums drift from them, and the input rules read the lives and screen-name limits from the same package.

Indexes cover the reads the API makes: a gym's comps by start time, a comp's categories, a category's divisions, rungs and running order, a user's staff rows. A partial index on `comps.board_id` covers comps that are not finished or cancelled, for the "comp on this board" check slice 3 adds.

## Roles

| Who | Role |
| --- | --- |
| Owner, admin or editor of the comp's gym (see "The comp's gym" below) | Host, with no `comp_staff` row |
| A `comp_staff` row with role `host` | Host |
| A `comp_staff` row with role `judge` | Judge |
| Anyone else | Nothing; staff reads and writes answer as if the comp did not exist (`NOT_FOUND`, or null) |

Hosts change setup. Judges read the staff view, check climbers in and mark no-shows on the day, and, from slice 3, record scores. A judge who tries any other setup write gets `FORBIDDEN` ("Judges score the comp; only hosts change its setup.").

A host adds or removes a judge by user id (`addCompJudge`, `removeCompJudge`), up to 20 per comp. No API adds a `host` row yet; gym editors already cover it.

### The comp's gym

A comp belongs to exactly one gym, and the same rule (`resolveCompGym` in `comps/comp-gym.ts`) decides whose editors host it, which gym lists it and which gym the shapes name:

1. The gym that created it, followed to the surviving gym after a merge. A merge moves the boards and leaves `comps.gym_id`, so after a merge the survivor's editors host the merged gym's comps and the survivor lists them.
2. Only when that gym is gone (deleted without a merge): the gym the comp's board stands at now.

Moving a board to another gym without a merge leaves its comps with the gym that created them: the new gym's editors neither see nor run them.

`requireCompStaff(compUuid, userId)` returns the comp and the caller's role, or throws `NOT_FOUND`. Slice 3 reuses it for scoring.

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

A category holds up to 200 entrants. Names are trimmed, and names with control characters are refused. Withdrawing happens through a score event in slice 3, not here.

## Limits

| Limit | Value |
| --- | --- |
| Requests per connection | Setup writes 120 a minute (`compSetup` bucket); `compSetup` and `comp` reads 120 a minute each; `gymComps` 60 a minute |
| Comps not finished or cancelled, per gym | 20 |
| Categories per comp | 10 |
| Divisions per category | 6 |
| Rungs per category (spares not counted) | 60 |
| Spares per rung | 3 |
| Entrants per category | 200 |
| Judges per comp | 20 |
| Screen name | 16 characters |

## Not built yet

- Starting, pausing, advancing and finishing a category; the score events API; the board check that keeps a board for the comp while a category is live (slice 3).
- Comp screens in the app.
- Climbers joining with their account (`user_id`) and the logbook ticks written at the end of a category (slice 8).
