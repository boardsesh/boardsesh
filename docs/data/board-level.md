# A climber's level on a board

On a board the climber selected, "At your level" shows climbs at their level **on that board**. A level never comes from another board: V6 on a Kilter says little about a MoonBoard. A board is its board type and layout, so Kilter Original and Kilter Homewall are two boards, while sizes, hold sets and angles of one layout share a level.

Code: `levelForBoard` in `packages/backend/src/services/board-level/level-for-board.ts`, with the rules in `level-rules.ts` beside it.

## The order

1. **Picked.** The grades they chose for the board, kept in `user_board_levels`, until they clear them.
2. **Usual range.** The 25th to 75th percentile of each day's hardest send, over the last 10 days with a send in the last 90 days. It needs 3 such days and 10 sends in them. A day counts once, however many climbs it holds.
3. **Best send.** Two grades below their hardest send there, at any age, to one above.
4. **None.** No level, and no "At your level" list.

A pick always wins, whatever the climber sends after it: someone who once sent V8 and now picks V3 to V5 gets V3 to V5. `pickBoardLevel` stores or replaces it. `clearBoardLevel(boardType, layoutId)` deletes it ("use my sends") and returns the level their sends give, or null.

The answer is always whole V grades, by that board's own labels (6A is V2 on a MoonBoard and V3 elsewhere). A climber whose days all end on 6c gets V5, which is 6c and 6c+. `bestDifficultyId` is the hardest trusted send, whether the range is the usual one or around the best send. It is null for a pick, which reads no sends.

## Which sends count

- Sends and flashes, imports and "Only me" logs too, by the day they were climbed. A send on a duplicate counts for the climb it was folded into.
- Only with a grade to rely on, at the angle it was climbed at: a `confirmed` or `provisional` row in `board_climb_grades`. The grade the climber logged is never used. Neither are setter grades and estimates.
- MoonBoard has `confirmed` and `provisional` crowd grades like the others (it is in `CROWD_MEAN_BOARDS`, see [Boardsesh grade](boardsesh-grade.md)). A problem there without one still counts when it is an official benchmark, with its catalogue grade, at the angle it was set at. A plain catalogue grade doesn't count.

It reads `local_grade`, not `universal_grade`. Lists filter on `display_difficulty`, which is on the board's own scale. The universal grade is shifted to compare boards, by about −1.2 on Kilter, and would make every Kilter list one font grade too easy.

Days are UTC, because a log has no time zone. An evening session in America can be split over two days.

## Who sees it

Only the climber. `myBoardLevel`, `pickBoardLevel` and `clearBoardLevel` take no user id, and all need a signed-in caller. `levelForBoard` reads "Only me" logs, so its `userId` has to be the climber who is asking. Deleting the account deletes the picks. The climber’s Boardsesh JSON export includes their picks for the selected board type in `boardLevels`, with the layout, lowest and highest difficulty IDs and when each pick last changed.

## The list goes one grade higher

"At your level" shows the level **plus one V grade up**, so a steady V5 climber gets V5 and V6. `resolveAtLevelBand` adds that grade for the list and its count. `levelForBoard` and `myBoardLevel` return the plain level. Trending adds the same grade, New doesn't ([trending.md](trending.md#the-lists)).

## Which board a list is for

`mySmartPlaylistCounts(boardUuid, sizeId, angle)` and `smartPlaylist` take the board the climber is looking at: a Kilter, Tension or MoonBoard they own, or follow and can still open. If it can't be used there are no recommendations, and never another board's. `sizeId` has to be a size of that board, or the request is refused. On a MoonBoard only problems set at the angle count.

## What still uses one grade for all boards

A request without a `boardUuid`, which is every request from an installed app today, is unchanged: the climber's biggest Kilter or Tension, from three V grades below their hardest send on any board to one above (`resolveGradeBand`). It reads no pick, and in `mySmartPlaylistCounts` a `sizeId` or `angle` alone does nothing. The app opts in by sending the board (`GET_MY_SMART_PLAYLIST_COUNTS_FOR_BOARD`).

The video feed (`YOUR_LEVEL`) and the new benchmarks shelf use the hardest send across all boards, with a shift for MoonBoard (`resolveUserMaxVGrade`).
