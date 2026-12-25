# Climb later

Issue [#6002](https://github.com/boardsesh/boardsesh/issues/6002). A climber saves a climb they came across, in a video or on somebody else's log, and finds it again on one list. It works like a watch-later list: saving is one tap, and sending the climb takes it off.

This page covers the server. The list is private to the climber, always.

## What is on the list

A climb is on the list when all three hold. `openClimbLaterSql` in `packages/backend/src/graphql/resolvers/climb-later/open-list.ts` is the only place that says so, and every read goes through it.

1. **It is saved.** One row in `user_climb_later` per climber, board type and climb uuid. The angle and mirror are where they saw it, and are not part of its identity.
2. **They have not sent it since.** See the next section.
3. **They can still read it.** The draft rule and the spray-wall rule, for the climber as they are now. A climb on a wall that turned private leaves the list and keeps its row, so it returns with the wall.

Order: newest save first, then board type and climb uuid, so paging never repeats or skips a climb.

## The send rule

The row stays when the climber sends the climb. Every read compares the row with their logbook, so deleting the send, or importing one, needs no bookkeeping.

A flash or send, at any angle, takes the climb off when either is true:

- `climbed_at > saved_at`.
- It is a MoonBoard send, `climbed_at` is exactly 12:00:00 UTC, `created_at > saved_at`, and `climbed_at > saved_at - 24 hours`.

The second line is for imports. A MoonBoard import knows the day and not the hour, and stores noon UTC for all of them. Without it, a climb saved at three and sent at five would stay on the list for good. The `created_at` test keeps out a send that was imported already when the climber saved the climb.

Saving a sent climb again puts it back on the list.

What the rule does not catch:

- A send logged by hand for "yesterday" keeps today's time of day. It takes the climb off only when that time falls after the save.
- A MoonBoard send really logged at 12:00:00 UTC, before the save and synced after it, takes the climb off.
- The same hole with an import: a MoonBoard climb sent on Monday, saved on Tuesday before noon UTC, and imported after that, comes off. Monday's noon is within 24 hours of the save, and the import is newer than it.
- A save whose reply got lost is sent again by the phone. If the climb was removed on another phone in between, the retry puts it back: the row and its time are gone, so the server cannot tell the retry from a new save. The climber removes it once more.

The phone runs the same rule over its own copy of the ticks. Change `sendTakesClimbOff`, the phone's copy and this section together.

## Duplicates of a climb

A row keeps the uuid the client sent, even a duplicate's. The phone's copy, the server's row and the tombstone then all name the same key. Reads fold duplicates into the canonical climb: two saved give one entry, the newest save's, and a send logged on either takes it off.

A remove deletes every duplicate of the climb the climber has saved. Each leaves its own tombstone.

Phones have no table of duplicates, so `syncClimbLater` names the canonical climb in `canonical_climb_uuid`. It is null when the save is not a duplicate's, and when a MoonBoard chain of duplicates never ends. Pulled ticks carry the same canonical uuid, which is how a phone matches a send to the save. An app that does not know the field drops it and pulls the rest.

**A duplicate linked later does not send the row again.** The save itself has not changed, so its `updated_at` and the phones' cursors stay where they are. The server's own list is right at once. A phone that already has the row learns the new link when the climb is saved again, or when it downloads the climber's data afresh. Until then, on its offline copy:

- A save that has become a duplicate's shows under the uuid that was saved, and a send pulled from the server, which names the canonical climb, does not take it off.
- A save whose duplicate moved to another climb is still matched to the old one. A send of the old climb after the save hides it there.

No save is deleted by this, on the phone or the server, and a remove still reaches the phone, since the tombstone names the saved uuid. Touching the saves whenever a duplicate is linked would close the gap, but every catalogue import would then look for saves to write, so it is left out.

## The API

Schema in `packages/shared-schema/src/schema/climb-later.ts`. All of it needs a signed-in climber and acts on their own list.

| Field | What it does |
| --- | --- |
| `addClimbLater(input)` | Saves, or saves again with the angle, mirror and time of the newest save. An older save arriving late changes nothing. 120 a minute. |
| `removeClimbLater(input)` | Takes a climb off. 120 a minute. |
| `clearClimbLater(savedBefore)` | Takes off everything saved up to that time, on every board. Returns how many rows went, climbs sent since included. 10 a minute. |
| `myClimbLater` | The entries, all of them. What the save button reads. 60 a minute. |
| `smartPlaylist(type: CLIMB_LATER)` | The list as climbs, with the sorts, filters and paging of the other smart lists. |
| `playlistSetters(smartType: CLIMB_LATER)` | The setters on it, for the filter sheet. |
| `syncClimbLater` | The phones' pull. Every row as stored, climbs sent since included. |

**`savedAt`** is when the climber tapped save, by their phone. A time in the future counts as now, or it would outlive the sends that follow. It is kept to the millisecond, the precision a phone reads and sends. A time before 2016-01-01 is refused with `BAD_USER_INPUT`, here and in the other two writes: every read scans the logbook from the oldest save on, so one save from a phone with a broken clock would make every read of that climber's list scan all of it.

**A climber can hold 5,000 saves** (`CLIMB_LATER_LIMIT`), over all boards. `myClimbLater` returns up to the same number, so no save is ever left out of it. Past it, `addClimbLater` refuses a new climb with `CLIMB_LATER_FULL` and a message to show. Saving a climb that is already there still works, under a duplicate's uuid too. Old saves are never deleted to make room. The count is of rows, so climbs sent since are in it; clearing the list removes those as well. Saves arriving at the same moment can go slightly over, which is left as it is.

**A remove names the save it removes.** `removeClimbLater.savedAt` is the `savedAt` that was read from the list, not the time of the tap. A save made since on another phone is newer, so it stays. Left out, the climb goes whenever it was saved. `savedBefore` works the same way for a clear: pass the newest `savedAt` on screen.

**Spray climbs.** A save takes the lock every reference to a spray climb takes (`lockSprayClimbAgainstDelete`) and is refused with `CLIMB_NOT_FOUND` when the climb is gone. The phone drops that save. Any other uuid is kept, known or not.

## Who can see it

Only the climber, whatever their profile privacy. `smartPlaylist` and `playlistSetters` answer anybody else with an empty list, before any lookup, so neither says whether an account exists or has saved anything.

**`mySmartPlaylistCounts` never returns `CLIMB_LATER`.** Installed apps read that list to draw the library cards, and one from before this type has no card for it. `smartPlaylist` is safe, since it answers only the type it was asked for.

## Deletes and exports

- Deleting a climb deletes its saves (`deleteClimbReferenceRows`). The trigger writes a tombstone for each climber.
- Deleting an account deletes its saves by cascade.
- The data export holds every row, in `climbLater`. A climb the climber may not read, on a private wall or somebody else's draft, is in it without its name. The export worker can start before the migration has created the table, so it asks for the table first and leaves `climbLater` out when it is not there. The export's worker login has its own list of columns it may read, in `packages/db/src/user-data-export-grants.ts`: a new column needs adding there too.
