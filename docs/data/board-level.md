# A climber's level on a board

"At your level" shows climbs at the climber's level **on that board**. A level never comes from another board: V6 on a Kilter says little about a MoonBoard. A board is its board type and layout, so Kilter Original and Kilter Homewall are two boards, while sizes, hold sets and angles of one layout share a level.

Code: `levelForBoard` in `packages/backend/src/services/board-level/level-for-board.ts`, with the rules in `level-rules.ts` beside it.

## The order

1. **Usual range.** The 25th to 75th percentile of each day's hardest send, over the last 10 days with a send in the last 90 days. It needs 3 such days and 10 sends in them. A day counts once, however many climbs it holds.
2. **Best send.** Two grades below their hardest send there, at any age, to one above.
3. **Picked.** The grades they chose for the board, kept in `user_board_levels`.
4. **None.** No level, and no "At your level" list.

A pick never outranks sends, so it stops counting with the first send that has a trusted grade.

The answer is always whole V grades, by that board's own labels (6A is V2 on a MoonBoard and V3 elsewhere). A climber whose days all end on 6c gets V5, which is 6c and 6c+. `bestDifficultyId` is the hardest trusted send, whichever step gave the range.

## Which sends count

- Sends and flashes, imports and "Only me" logs too, by the day they were climbed. A send on a duplicate counts for the climb it was folded into.
- Only with a grade to rely on, at the angle it was climbed at: a `confirmed` or `provisional` row in `board_climb_grades`. The grade the climber logged is never used. Neither are setter grades and estimates.
- MoonBoard has no crowd grades, so there it takes an official benchmark, with its catalogue grade, at the angle it was set at. A climber who sends no benchmarks has no level from sends and has to pick one.

It reads `local_grade`, not `universal_grade`. Lists filter on `display_difficulty`, which is on the board's own scale. The universal grade is shifted to compare boards, by about −1.2 on Kilter, and would make every Kilter list one font grade too easy.

Days are UTC, because a log has no time zone. An evening session in America can be split over two days.

## Who sees it

Only the climber. `myBoardLevel` and `pickBoardLevel` take no user id, and both need a signed-in caller. `levelForBoard` reads "Only me" logs, so its `userId` has to be the climber who is asking. Deleting the account deletes the picks. The data export doesn't contain them yet.

## Which board a list is for

`mySmartPlaylistCounts(boardUuid, sizeId, angle)` and `smartPlaylist` take the board the climber is looking at: a Kilter, Tension or MoonBoard they own, or follow and can still open. If it can't be used there are no recommendations, and never another board's. Without a `boardUuid` it is their biggest Kilter or Tension, as before. On a MoonBoard only problems set at the angle count.

## What still uses one grade for all boards

The video feed (`YOUR_LEVEL`) and the new benchmarks shelf use the hardest send across all boards, with a shift for MoonBoard (`resolveUserMaxVGrade`).
