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

The phone runs the same rule over its own copy of the ticks. Change `sendTakesClimbOff`, the phone's copy and this section together.

## Duplicates of a climb

A row keeps the uuid the client sent, even a duplicate's. The phone's copy, the server's row and the tombstone then all name the same key. Reads fold duplicates into the canonical climb: two saved give one entry, the newest save's, and a send logged on either takes it off.

A remove deletes every duplicate of the climb the climber has saved. Each leaves its own tombstone.

## The API

Schema in `packages/shared-schema/src/schema/climb-later.ts`. All of it needs a signed-in climber and acts on their own list.

| Field | What it does |
| --- | --- |
| `addClimbLater(input)` | Saves, or saves again with the angle, mirror and time of the newest save. An older save arriving late changes nothing. 120 a minute. |
| `removeClimbLater(input)` | Takes a climb off. 120 a minute. |
| `clearClimbLater(savedBefore)` | Takes off everything saved up to that time, on every board. Returns how many rows went, climbs sent since included. 10 a minute. |
| `myClimbLater` | The entries, at most 2,000. What the save button reads. 60 a minute. |
| `smartPlaylist(type: CLIMB_LATER)` | The list as climbs, with the sorts, filters and paging of the other smart lists. |
| `playlistSetters(smartType: CLIMB_LATER)` | The setters on it, for the filter sheet. |
| `syncClimbLater` | The phones' pull. Every row as stored, climbs sent since included. |

**`savedAt`** is when the climber tapped save, by their phone. A time in the future counts as now, or it would outlive the sends that follow. It is kept to the millisecond, the precision a phone reads and sends.

**A remove names the save it removes.** `removeClimbLater.savedAt` is the `savedAt` that was read from the list, not the time of the tap. A save made since on another phone is newer, so it stays. Left out, the climb goes whenever it was saved. `savedBefore` works the same way for a clear: pass the newest `savedAt` on screen.

**Spray climbs.** A save takes the lock every reference to a spray climb takes (`lockSprayClimbAgainstDelete`) and is refused with `CLIMB_NOT_FOUND` when the climb is gone. The phone drops that save. Any other uuid is kept, known or not.

## Who can see it

Only the climber, whatever their profile privacy. `smartPlaylist` and `playlistSetters` answer anybody else with an empty list, before any lookup, so neither says whether an account exists or has saved anything.

**`mySmartPlaylistCounts` never returns `CLIMB_LATER`.** Installed apps read that list to draw the library cards, and one from before this type has no card for it. `smartPlaylist` is safe, since it answers only the type it was asked for.

## Deletes and exports

- Deleting a climb deletes its saves (`deleteClimbReferenceRows`). The trigger writes a tombstone for each climber.
- Deleting an account deletes its saves by cascade.
- The data export holds every row, in `climbLater`. The export's worker login has its own list of columns it may read, in `packages/db/src/user-data-export-grants.ts`: a new column needs adding there too.
