# Mobile logbook

The profile logbook is `packages/mobile/src/components/you/LogbookTab.tsx`.
`LogbookView`, rows, day dividers, chip/facet controls, the filter sheet, and the
edit/entry-chooser sheets live beside it. Pure filtering, grouping, row building,
and sort semantics live in `@boardsesh/logbook`.

`LogbookTab` only composes. Each part has its own module beside it:

- `use-logbook-feed.ts` picks the grouped or flat feed (and honours the
  `logbook-grouping-kill` flag), builds the rows with `logbook-list-rows.ts` and
  pages the list and a swipe track.
- `use-logbook-filters.ts` holds the filters, sort and climb name, debounces the
  name and fires `Logbook Searched`, `Logbook Filter Changed` and `Logbook Sort Changed`.
- `use-logbook-filter-surfaces.ts` opens the inline rail, the filter sheet and the
  setter picker route.
- `use-logbook-entry-actions.ts` handles edit, the confirm-guarded delete, the
  day-entries chooser and the long-press actions.
- `use-logbook-list.tsx` draws the rows, opens a tapped climb playing from the
  logbook, and mounts the edit, entry-chooser and filter sheets. Edit, delete and
  their swipes are the owner's only.
- `LogbookControls.tsx` draws the heading, capsule row, inline rail and filter tokens.

## The Logbook screen

`/users/[userId]/logbook` (`LogbookScreen.tsx`, #8682) is the same logbook as its
own pushed screen, for your own logbook or another climber's. It is mirrored into
every tab's `users/[userId]` folder like the profile, so back returns to the tab
it was pushed from. Nothing links to it yet.

- `LogbookScreenBody.tsx` composes the same hooks as `LogbookTab`. The climb-name
  search is a stacked field in the navigation bar (`useHeaderSearchField`), on the
  same 300 ms debounce, so the filter sheet has no name field there. The bar and one
  capsule row are the whole chrome.
- `LogbookVisibilityGate.tsx` shows another climber's placards: offline, could not
  load, no such climber, private. Your own logbook skips it.
- Route params, all optional: `period` (`month`, `year`, `allTime`), `month`
  (`YYYY-MM`), `year` (`YYYY`), `boardType`, `layoutId` and `source`
  (`profile_card`, `profile_bar`, `deep_link`, `other`).
  `logbook-route-params.ts` drops anything it cannot read. A month or year becomes
  a Custom date window in the device's calendar, and a board a Board filter; both
  can be removed like any other filter.
- A scope's capsules stay in the one capsule row (`logbook-scope-pins.ts`): Board
  for a board, When for a month or year, even when the climber has not pinned
  them. This holds for the visit only and never writes the saved pins.
- A scoped visit starts from the default filters plus the scope and saves
  nothing, so your saved filters are unchanged when you leave, and removing the
  scope does not turn saving on. Without a scope your own logbook loads and saves
  its filters as the Profile tab's does.
- Ownership waits for a restoring session, then `Logbook Opened` fires once per
  mount with `source` and `own` (`POSTHOG_INVENTORY.md`).

The When label names a whole period (`logbook-date-label.ts`): a Custom window of
exactly one calendar month reads "December 2026", exactly one calendar year
"2026", in the climber's locale. Any other range reads "Dec 1 – Dec 30". The
capsule, the token and both Logbooks share it.

Search and filters cover board/layout, name, grade, result status, dates, angle,
quality, and setters according to the current GraphQL inputs. Grouped and ordinary
feeds use the same filter semantics. Pagination remains bounded and virtualized;
account-scoped offline behavior follows [offline reads](../../data/offline-reads.md).

A log with videos has a small picture on its row, next to the grade, or under the words at large text sizes. What it
shows and opens is in [the picture on a log](../../operations/hosted-beta.md#the-picture-on-a-log). It is a
tap of its own in the swipe row: it goes before the row's, and a swipe or a hold that starts on it is still the row's.
A screen reader gets it as an action of the row. **Videos** in the view options turns it off. The words
behind the picture are one line in a column as wide on every row, so the pictures line up. When the result and the
time don't fit there, the time goes first; a screen reader still says it.

A row says how many likes and comments its log has ("2 likes · 1 comment", nothing for a zero), and **Likes and
comments** in the view options turns that off. The row's menu has **Likes and comments** either way, on your own
logbook and on anybody else's. It opens [the log's thread](#a-logs-thread). A row that stands for several logs adds
them up. Its menu opens the only one that has any, or asks which one. A log that is still waiting to sync has neither.
`useRowSocial` reads the numbers of one row, so one like draws one row again. The words have a line of their own, on a
session card too, and are never cut: a long note is on the line above and gives way there.

## The player's Logbook card

The play drawer's `logbook` section is your own newest log on the climb, not a list
(`packages/mobile/src/components/play-drawer/LogbookSection.tsx`, parts in `logbook/`).
It opens by default; a climber who folded it keeps it folded. The landscape iPad
shows the same card on the side panel's Logbook tab.

The header keeps its summary ("40° · 2 sends · 3 of your crew sent it") while the card
is open, through `keepSummaryWhenExpanded` on `CollapsibleSection`: on a phone the
header and the top of the card are all the first screen shows. When Logbook is the first
section its body mounts once the climb has settled and the thread is idle, without a
scroll. Further down it mounts with the other sections, once the climber scrolls or
unfolds one. Until then a 96 pt placeholder holds its place.

- The newest log at any angle: flash, send or try in words and glyph, then its
  angle and day. A send and tries saved in the same minute count the send as newest.
- One quiet line under it when that log alone hides more: a send before the try on
  top, or how the original and the mirror stand on a board that mirrors. Over such a
  line a try reads "5 tries", without "no send".
- The videos of that log, as the same small picture.
- Its note. With none, the question for that result sits in what looks like an empty
  field ("the gap"). A log still saving has no gap: it has no uuid to edit yet. The
  card shows three lines of a note; VoiceOver and the composer have all of it.
- "See your log" for one log, "See all N logs" after that. Both open
  [the full logbook](#the-full-logbook-the-climb-as-a-project), the only place with your
  own grade, stars, mirror tag and time, and every angle, day and try count. Until the
  climb's history has loaded, the row names no number.
- Likes and comments on that log, when it has any ("3 likes · 1 comment"). The line opens the
  log's thread. The counts come with the logbook rows, so offline the line can be missing.
- Untried: a line saying so and "Log a try", which opens the sheet the tick button
  opens (`use-play-tick-opener.ts`). A log waiting to sync shows its waiting line instead.
- Signed out, offline, failed (tap to retry) and loading each keep their own line.
  None of them says the climb is untried.

The gap and the note both open the note composer (`LogbookNoteSheet.tsx`). `LogbookSheets`,
mounted by `PlayCoreSheetHosts`, hosts it so it presents above `/play` and works from the
side panel. It has a second home inside the full logbook, because iOS presents one sheet per
presenter. The target's `surface` picks the home, so only one is ever open, and both share
one store of unsaved words: a note begun on the card goes on in the full logbook.

- Saving sends `useUpdateTick` with `comment` alone, so the result, date and grade
  stay as logged. Clearing the words removes the note.
- Unsaved words, a running save and a failed one are kept per log uuid
  (`use-note-drafts.ts`), so notes on two logs never mix. Discard drops that log's
  words and its error.
- A failed save keeps the words in the field with the error under the bar. If that
  log's composer has closed by then, a dialog names the climb and offers "Try again";
  a toast would draw behind `/play`. Offline
  the save queues only when offline downloads are on and the log is on the phone.
- The line under the field says who can read the note, from
  `useContentAudience('tick', uuid)`. While that is unknown there is no line.
- The subtitle is grade first, then the climb name, so a long name cannot cut the
  grade. The composer pins the climb, board and angle it was opened at.
- Starters put words in the field and never save. "Soft for" needs the climb's grade.
  A log at another angle, or a spray climb whose stats come from another angle, gets
  no grade and no "Soft for".
- Cancel asks first when the words changed. When the climb on show changes the sheet
  closes; each log's words stay with it while the player is open.

The choices (which log, whether there is a gap, which starters, which send the quiet
line keeps) are in `logbook-note.ts`, and the sentences in `log-lines.ts`. `Logbook Note Prompt Seen` and `Logbook Note Saved` are in
`POSTHOG_INVENTORY.md`; neither carries the note.

### The full logbook: the climb as a project

"Your logbook" (`logbook/LogbookFullSheet.tsx`, drawn by `LogbookFullSheetView.tsx`) tells
your whole history on the climb, over every angle. Days are calendar days on the phone,
numbered from 1, your first day on it at any angle. The angle the board is set to does not
reorder them.

- The headline: "Sent on day 14", "Flashed", or "14 days on it, not sent yet". Under it the
  tries and how long they took, plus the sends when there is more than one. Within one week
  it gives the tries alone. "Flashed" needs the flash to be the first log of all: a flash at
  40° after a week at 45° is a send on a later day.
- The chart, from three days up: a column per day, a dot per try, a tick on a day with a
  send, and the angle under each run of days. A day at two angles counts for the angle it
  went at, else the one with most tries. A day with a note has bright dots, and a ring round
  its tick if it was sent, so a one-try send shows its note too. The legend draws the same
  marks. A column stops at five marks and gets a "+". Days that do not fit the sheet are left
  out from the oldest, and it says so ("Last 14 of 32 days"): larger text means fewer days.
  With room for fewer than three there is no chart. Screen readers get it as one sentence.
- The days, newest first. The newest, those with a note or a video and the day of the first
  send are open; the rest fold into "Days 9 to 11 · 9 tries". Five days or fewer never fold. A tap
  opens a run, and it stays open until the sheet closes, also after a note is saved or
  cleared.
- One question at most, under the newest log when it has no note. Every other open log
  without one gets a quiet "Add a note". Any note opens the composer. A log still saving
  offers neither.
- Logs with the same time: the send first, then the steeper angle. The question follows the
  same order, so it is always on the log at the top.
- A line per angle at the end, when there is more than one and at least one of them has two
  logs or more: "Sent", "Flashed" or "No send yet", then the tries and days there. With one
  log at each angle the lines would repeat the rows. No day number, because days are numbered
  over every angle.
- Until the whole history is here there is no headline, chart, day number, fold or line per
  angle, because each could be wrong. The logs that did load are listed under a quiet
  "Loading your logs", or under a line saying that the earlier ones need signal or did not
  load (tap to retry).
- The sheet stays mounted after it closes. Closed, it never counts `Logbook Note Prompt
  Seen`, and moving through climbs does not redraw its rows.

The numbering, folding and chart columns are pure functions beside the ledger, in
`packages/shared/profile-stats/src/climb-timeline.ts` and `climb-timeline-chart.ts`. Every
state has a story in `LogbookProject.stories.tsx`.

## The player's Climbers card

The drawer's `climberLogs` section, titled "Climbers", is everybody else's logs on the
climb (`packages/mobile/src/components/play-drawer/climbers/`). What the server answers,
and why the list opens on everybody, is in
[everyone's logs on a climb](../../product/climb-logs.md).

- It always opens on everybody, newest first. "Following" and "14 shared sends" are marks
  on a row. They never decide who is listed or in what order.
- The header carries how many other climbers logged it, for a screen reader too.
- Two notes, or three when you have not logged the climb. Each has the climber, the
  result, the log's own angle, their grade when it differs from the climb's at your angle,
  then the note.
- "Climb like you": up to two climbers who share sends with you, with the number.
- A climb with no notes shows its newest four logs two to a line. A climber two to a line
  has one line under the name: shared sends, or the result when there are none, then
  "Following". Screen readers hear the result as well.
- A log with a video has its picture at the end of the row. The logs two to a line have none.
- Nobody is listed twice, and your own log is not listed. It has the card above.
- "See all N climbers" opens the Everyone list.

The card asks for nothing until the climb has settled and the section is on screen. Then
three requests go out together: the newest logs with the count, the newest logs with a
note, and the climbers like you. Only the first can hold the card back. Without the second,
notes come from the first page. Without the third, "Climb like you" is not there. The third
is not sent signed out or on a spray wall.

A server with no `climbLogs` query at all has nobody to list, so the section is not drawn
(`useClimbLogsServed`). It never says that nobody logged the climb on a guess.

### The Everyone list

`EveryoneSheet.tsx` is a virtualized list. It opens with no chip on, and one end reach asks
for one page. Climbers with a note come first, then "Everyone else" two to a line, or one
at large text sizes. A log with a video and no note gets a line of its own there, for its picture. The second read starts only when the notes have no more pages.

- Chips: Like you, With notes, the board's angle, and Sends only. They filter on the
  server, and they are off again the next time the list opens. "Like you" is hidden signed
  out, on a spray wall and on an older server.
- When the chips match nobody, "Clear filters" under the line turns them all off.
- A climber who shares sends with you and is not followed gets a Follow button. A private
  climber's button then says you asked.
- The list, its chips and its thread belong to one climb. When the climb on show changes,
  the sheet closes.

### A log's thread

Tapping a log anywhere opens `LogThreadSheet.tsx`: the app's comment sheet with the log on
top. Any log has one, with a note or without. The heart sits on the row as well.

- What is said there has replies, one level deep, and the ⋯ of [every comment](../../product/video-comments.md#the-),
  with **Remove from your log** on your own. With a video on the log it is
  [the same conversation](../../product/video-comments.md#on-a-log) as under the video.
- It opens at the large detent, so the first comment is in view under the log. Comment sheets
  without a log on top still open at half height.
- The picture of the log's videos is on the line of the heart, at the other end.
- Likes and comments are read again each time a thread opens. Until the likes are in, it
  shows the numbers of the row you tapped.
- The bar names the climb, grade first: a long name is cut, the grade never is.
- iOS presents one sheet per presenter. From the card the thread is a sheet of the player;
  from the Everyone list it is mounted inside that list, with the list as its parent.
- Opening a profile, or signing in, closes the sheets first and then moves on. A route
  pushed under an open sheet cannot be seen.
- Signed out, rows and comments are readable. The heart and the comment line go to sign-in, and nothing says Reply.
- On an older server, or when a climber on a spray wall is anonymous, there is no thread.
  On an older server a tap opens the climber's profile instead.

`Climb Log Thread Opened` is in `POSTHOG_INVENTORY.md`. It says where the thread was opened
from and whether the log has a note, and nothing about who or which climb.

## Logging and editing

`packages/mobile/src/components/LogAscentSheet.tsx` hosts the tick form. Its
save/update/delete behavior is shared through `@boardsesh/board-react` with
platform I/O injected. A zero-degree angle is valid; nullable grade/quality and
send/attempt rules follow [ascents and attempts](../../data/ascents-and-attempts.md).
Do not restore the old web form's window confirmation or MUI field assumptions.

Tick logging from Queue History presents a child form without losing the Queue's
detent or scroll position; see [climb view options](../../product/climb-view-options.md).
User-initiated export is a separate settings task documented in
[data exports](../../product/user-data-exports.md).

## Data operations

- `ticks` / `userTicks` -- User's tick/ascent data (used by `BoardProvider`).
- `userAscentsFeed` / `GET_USER_ASCENTS_FEED` -- Paginated ascent feed with filters (board, grade range, status, date range, angle range, minimum stars, setters, sort). `minQuality` (1-5) compares the stars the row shows (`effectiveQuality`: the tick's own, else the climber's synced rating); `setterUsernames` takes exact usernames, up to 20. `userGroupedAscentsFeed` takes the same filters.
- `userLoggedSetters` / `GET_USER_LOGGED_SETTERS` -- Setters of the climbs in a user's logbook, most-logged first (`setterUsername`, `tickCount`), for the setter filter. Scoped by `boardTypes` / `layoutIds`, optional case-insensitive `search`, `limit` 1-200 (default 50). Same visibility as the feed, and each `tickCount` equals the feed's `totalCount` for that setter. Public.
- `saveTick` -- Creates a new tick/ascent.
- `updateTick` / `useUpdateTick` -- Updates an existing tick (quality, grade, attempts, comment).
- `deleteTick` / `DELETE_TICK` -- Deletes a tick in Boardsesh. The app explains [what stays in the original board app](../../data/ascents-and-attempts.md#deleting-an-entry-from-a-connected-board) for connected board types.
- `attachBetaLink` -- Attaches a beta video URL to a tick.
- `followingClimbAscents` / `GET_FOLLOWING_CLIMB_ASCENTS` -- The 100 newest logs from followed users on a specific climb, plus `hasMore` and a `summary` of climber and sender counts (overall and per angle) that covers all of them. Signed-in only, 120 requests a minute.
- `climbLogs` / `GET_CLIMB_LOGS` -- Everyone's logs on a specific climb, newest first, 1 to 50 per page with a keyset cursor. Optional filters: angle, notes only, sends only, one row per climber, and (signed in) leaving out your own logs and the people you follow, or `likeMe` for the climbers who share sends with you. Each row has its likes, your vote and its replies; the first page has `climberCount`. Public, 60 requests a minute.
