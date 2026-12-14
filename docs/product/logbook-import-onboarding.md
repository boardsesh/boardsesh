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

Otherwise the first rule that matches picks the audience:

| Audience | Rule |
| --- | --- |
| `STARTED_FROM_ZERO` | The first tick was logged 60 days ago or more, and the climber logged on 5 or more distinct days |
| `NEW_ACCOUNT` | The account is 7 days old or less |
| `FEW_TICKS` | 11 lifetime ticks or fewer, 0 included |

The guards are one row of primary-key and user-indexed lookups; the tick facts are one aggregate over the climber's ticks. The app calls it at launch, so keep it that cheap.

`recordLogbookImportOffer(event)`: `SHOWN` stamps `user_logbook_import_offers.shown_at` once (the first write wins), so the offer shows once per account. `STARTED` and `DECLINED` store the answer in `outcome`; the latest answer wins.

## Import status per brand

`logbookImports` returns one row per brand the climber linked, asked to import, or holds imported ticks for, in a fixed brand order. It is empty for everyone else.

| Source | State |
| --- | --- |
| Board login expired | `NEEDS_RELINK` |
| Board login whose first copy finished (`last_sync_at` set) | `DONE`, and it stays `DONE` through later routine syncs |
| A worker holds the link, or the queued sync is running | `COPYING` |
| Login in error with no sync queued | `FAILED` |
| Anything else with a login | `QUEUED` |
| MoonBoard request `complete` / `running` / `pending` or `retryable` | `DONE` / `COPYING` / `QUEUED` |
| MoonBoard request `needs-attention` | `NEEDS_RELINK` when the reason is a rejected or unreadable login, else `FAILED` |
| No login, imported ticks (a file import) | `DONE` |

`ticksAdded` counts the brand's imported ticks, with Aurora's duplicate twins counted once, the same rows the logbook shows. `finishedAt` is when the logbook first arrived: the MoonBoard import's completion, else when the first imported tick landed (an Aurora pull copies the upstream log's `created_at`, so its rows are dated by `aurora_synced_at`, stamped when the row is written). It is set only for `DONE` and `NEEDS_RELINK`, and routine syncs never move it, so the app can show the "your logbook is in" card only for a recent `finishedAt`. `arrivalSeenAt` is when the climber closed that brand's replay.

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

Candidates are read newest first, 200 a run, so climbers skipped for now (flag off, no sends yet) cannot crowd out a fresh arrival.

A brand with no imported sends gets no push. For the rest, the flag is asked last, then one transaction writes `user_logbook_imports.arrival_notified_at`, a `logbook_import_arrived` notification and one delivery per active device, and queues them on the shared push queue. The mark is written only where none exists, so each climber gets one push per brand, ever. A failed enqueue rolls the mark back and the next sweep tries again.

The push reads "Your {Brand} logbook is in" / "{n} sends landed." in the device's locale and opens `com.boardsesh.app://logbook-arrival?board={boardType}`. Its data carries `type`, `notificationUuid`, `boardType` and `url`. The notification row exists only for the deliveries: the feed never lists it.

## Storage

Migration `0369_logbook_import_onboarding` adds the `logbook_import_arrived` notification type, `user_logbook_import_offers` (one row per climber: `shown_at`, `outcome`) and `user_logbook_imports` (primary key user and board type; `arrival_notified_at`, `arrival_seen_at`). The offer is not stored on `user_profiles` because the credential writer pins that table's shape (`packages/db/src/credential-writer-acl.ts`).
