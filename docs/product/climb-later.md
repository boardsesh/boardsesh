# Climb later

Issue [#6002](https://github.com/boardsesh/boardsesh/issues/6002). A climber saves a climb they came across, in a video or on somebody else's log, and finds it again on one list. It works like a watch-later list: saving is one tap, and a climb stays until the climber takes it off. Sending it changes nothing but its mark.

**The list is the climber's favorites.** `user_favorites` is the one store behind it, on the server and on the phone, so everything ever hearted is on it. Saving a climb adds a favorite and taking it off removes one. Older apps still call it a heart, and theirs and ours are the same rows.

This page covers the server first, then [the list in the app](#the-list-in-the-app) and [the phone](#on-the-phone). The list is private to the climber, always.

## What is on the list

A climb is on the list when both hold. `climbLaterListSql` in `packages/backend/src/graphql/resolvers/climb-later/saved-climbs.ts` is the only place that says so, and every read goes through it.

1. **It is a favorite.** A favorite belongs to its climb. A row from before that rule can exist once for each angle, and all of a climb's rows are one entry: the newest row's time and angle. An angle of 0 means nobody knew it, and reads as none.
2. **The climber can read it.** It exists, and is not somebody else's draft or on a wall they can't see. The row of a hidden climb stays, and the climb is back when it can be read again.

Order: newest first by `created_at`, to the millisecond, then board type and climb uuid, so paging never repeats or skips a climb. A MoonBoard import writes hundreds of favorites in the same moment.

**Saving a climb that is on the list changes nothing.** It keeps its first time, its angle and its place, also when the tap came while the phone was still reading the list. The one exception is saving a duplicate of it, before the phone knows that it is one: that adds a row, and the climb takes the new row's time.

**What a favorite does not hold.** The mirror, and the time of the tap on the phone. A climb opens the way its setter set it. A save made with no signal is dated when it reaches the server.

## Sent

A climb on the list is sent when the climber has a flash or send of it in their logbook, at any angle and at any time, under any duplicate's uuid. When it was saved plays no part. One rule for three things:

- the "Sent" mark on a row,
- which climbs "Remove sent climbs" takes off,
- which climbs Home and the shelf on Climbs leave out.

On the server it is `isSentCondition` in `saved-climbs.ts`. The phone runs it over its own copy of the ticks, in `readClimbLaterLocal`. Change both together. `climb-later-server-cases.test.ts` in `packages/mobile` asks the phone the questions of the server's `climb-later-list.test.ts`.

## Duplicates of a climb

A row keeps the uuid the client sent, even a duplicate's. The phone's copy, the server's row and the tombstone then all name the same key. Reads fold duplicates into the canonical climb: two saved give one entry, the newest save's, and a send logged on either marks it.

A remove deletes every row of the climb, at every angle and under every duplicate. Each leaves its own tombstone.

Phones have no table of duplicates, so `syncFavorites` names the canonical climb in `canonical_climb_uuid`. It is null when the favorite is not a duplicate's, and when a MoonBoard chain of duplicates never ends. Pulled ticks carry the same canonical uuid, which is how a phone matches a send to the save. An app that does not know the field drops it and pulls the rest.

**A duplicate linked later does not send the row again.** The favorite itself has not changed, so its `updated_at` and the phones' cursors stay where they are. The server's own list is right at once. A phone that already has the row learns the new link when it downloads the climber's data afresh. Until then, on its own copy:

- A save that has become a duplicate's shows under the uuid that was saved, and a send pulled from the server, which names the canonical climb, does not mark it.
- A save whose duplicate moved to another climb is still matched to the old one, and a send of the old climb marks it.

The change itself deletes nothing, on the phone or the server, and a remove still reaches the phone, since the tombstone names the saved uuid. A later remove can take off too much, though: when a duplicate has moved to another climb, a remove from a phone that still has the old link also takes off the climb it was linked to before.

A duplicate's link can also be deleted upstream, as the Kilter sync does. If the duplicate has no climb row of its own, the save then drops off the server's list while its row stays, and a phone that pulled it earlier keeps the old link.

Touching the favorites whenever a duplicate is linked would close the gap, but every catalogue import would then look for rows to write, so it is left out.

## The API

Schema in `packages/shared-schema/src/schema/climb-later.ts`. All of it needs a signed-in climber and acts on their own list.

| Field | What it does |
| --- | --- |
| `addFavorite(input)` | Saves a climb. Nothing changes when it is on the list. |
| `removeFavorite(input)` | Takes a climb off, at every angle and with every duplicate of it. |
| `myClimbLater` | The entries, all of them, each with `isSent`. What the save buttons read. 60 a minute. |
| `smartPlaylist(type: CLIMB_LATER)` | The list as climbs, with the sorts, filters and paging of the other smart lists. |
| `playlistSetters(smartType: CLIMB_LATER)` | The setters on it, for the filter sheet. |
| `climbLaterClearPreview` | How many climbs are on the list, how many are sent, and the time to clear up to. 60 a minute. |
| `clearClimbLaterList(input)` | Takes off every climb, or only the sent ones, and answers with which, each with every uuid it was saved under. 10 a minute. |
| `syncFavorites` | The phones' pull. Every row as stored. |

**A clear deletes real favorites, years of them for some climbers.** So the count in its confirm is the server's, and the server decides which climbs are sent. `savedBefore` is the save time of the newest climb counted. A climb whose newest row is later stays whole, so nothing saved after the confirm opened can go. Climbs the list hides stay too, since no confirm counted them. The clear also sends the number the climber was told, as `confirmedCount`. When more climbs would go by then, because a send was logged in between or a save was still being written during the count, nothing is taken off, the answer is `confirmAgain`, and the app asks again with the new number. Fewer is fine. Without `confirmedCount` whatever is due goes.

**One writer at a time.** Every save, removal and clear takes one lock for its climber (`lockSavedClimbs`). A clear and a removal both delete a climb's rows at several angles and under its duplicates, and could otherwise wait for each other until Postgres ended one of them.

Two writers do without that lock, on purpose. The MoonBoard import (`packages/db/src/moonboard/lists.ts`) is one long transaction: with the lock, every tap of that climber would wait for its end. Deleting a climb (`climb-cleanup.ts`) takes it off everyone's list, and would need the lock of each of them. The price: a tap on a climb the import has just written waits until the import commits, and that climber's other taps wait behind it. A tap at another angle can add a second row for the climb, which the next removal takes off too. Rare, and accepted.

**There is no limit.** The list replaced a store that held 5,000 saves. Nothing a climber hearted is refused, hidden or cut off. What long lists cost is under [What it costs](#what-it-costs).

**Spray climbs.** A save takes the lock every reference to a spray climb takes (`lockSprayClimbAgainstDelete`) and is refused with `CLIMB_NOT_FOUND` when the climb is gone. The phone drops that save. Any other uuid is kept, known or not.

### Older apps

Apps up to 2.9.1 know the list as Liked Climbs, and the server has to serve them.

- `smartPlaylist(type: LIKED_CLIMBS)`, its count in `mySmartPlaylistCounts` and the profile's `favoriteCount` keep working. The climbs and their order are those of `CLIMB_LATER`, sent climbs included, but each goes by a uuid the climber saved (`likedClimbsListSql`). These apps look a row's heart up by the row's own uuid, 2.9.1 in its own database, so a climb hearted through a duplicate would show an empty heart under its canonical uuid, and a tap would add a second row. A climb saved only under a duplicate that has no climb row of its own is left out there, as it always was, and is on `CLIMB_LATER`.
- `toggleFavorite` works as before. Taking the heart off now takes every angle and duplicate off, as `removeFavorite` does.

Test builds had Climb later in a store of its own, `user_climb_later`, and so has the browser app since 25 December 2026, because it deploys from `main`:

- Migration `0411_climb_later_to_favorites.sql` copies its rows into `user_favorites`. It adds the missing ones, and changes and deletes none. It has to be run once more after the deploy: see [Release step](#release-step-run-the-copy-once-more).
- `addClimbLater` and `removeClimbLater` write favorites. Writes that wait on a phone are queued under those names.
- `clearClimbLater` is refused with `CLIENT_UPDATE_REQUIRED`. Its confirm, in a test build or a browser tab that is still open, counted only the climbs in the old store, and it would now delete every heart.
- `syncClimbLater` still serves the old table. Nothing writes to it, and dropping it is a later decision.

### Release step: run the copy once more

**A person who may write to the production database does this, once. Not an agent, and not CI.**

The migration runs before the backend is replaced. Until it is, the old server still saves into `user_climb_later`, from the browser app and test builds. Those climbs are missing from the list until the copy runs again.

1. Wait until the backend deploy with migration 0411 is done, and the old instances have stopped.
2. Run the same statement on the primary, from a checkout of the deployed commit:

   ```bash
   psql "$DATABASE_URL" --single-transaction -v ON_ERROR_STOP=1 \
     -f packages/db/drizzle/0411_climb_later_to_favorites.sql
   ```

   It prints `INSERT 0 n`, with n the climbs saved in the gap. Usually that is 0 or a few.
3. Run it again. It prints `INSERT 0 0`.

**Side effect.** A climb that was in both stores and had its heart taken off through the old server, after the migration, comes back: the old server left the row in `user_climb_later`. One more tap takes it off for good. A climb taken off through the new server stays off, because `deleteSavedClimb` empties both stores.

## What it costs

Measured on a test database with 400,000 favorites of 2,000 climbers, 60,000 climbs and the planner settings of production. Milliseconds in Postgres and the resolver, with no network in between.

| | 300 saved | 5,200 saved | 20,000 saved |
| --- | --- | --- | --- |
| `myClimbLater` | 12 | 32 | 70 |
| A page of the list, first or last | 8 | 28 | 66 |
| `climbLaterClearPreview` | 10 | 20 | 27 |
| Remove sent climbs | 11 | 33 (2,600 climbs) | 85 |

`myClimbLater` is not paged. At 5,200 saves its answer is 840 KB before compression, and 3.2 MB at 20,000. A phone asks for it once, until its first sync has finished, and reads SQLite from then on. The browser app has no database and asks at every start and again after a save.

On a phone's database with 150,000 climbs and 10,000 sends, 5,200 saves are read in about 10 ms, a page of the list in 23 ms, and a tap changes the store in 1 ms. Those numbers are from a laptop. A phone is several times slower.

The copy of the old store walks that small table and looks each row up in an index: 14 ms for 1,000 rows, whatever the size of `user_favorites`.

## Who can see it

Only the climber, whatever their profile privacy. `smartPlaylist` and `playlistSetters` answer anybody else with an empty list, before any lookup, so neither says whether an account exists or has saved anything. That goes for `LIKED_CLIMBS` as well, which older apps can ask for with another climber's id. The other reads of `user_favorites` take no climber as input: they answer about the one signed in.

**`mySmartPlaylistCounts` never returns `CLIMB_LATER`.** Installed apps read that list to draw the library cards, and one from before this type has no card for it. It returns the climber's own count as `LIKED_CLIMBS`. `smartPlaylist` is safe, since it answers only the type it was asked for.

## Deletes and exports

- Deleting a climb deletes its favorites (`deleteClimbReferenceRows`). The trigger writes a tombstone for each climber.
- Deleting an account deletes its favorites by cascade, and its rows in the old store.
- The data export holds the list in `favorites`, and what is left of the old store in `climbLater`. A climb the climber may not read, on a private wall or somebody else's draft, is in it without its name. The export worker can start before the migration has created that second table, so it asks for the table first and leaves `climbLater` out when it is not there. The export's worker login has its own list of columns it may read, in `packages/db/src/user-data-export-grants.ts`: a new column needs adding there too.

## The list in the app

Climb later is a smart list, on the same screen as Liked Climbs and Projects. A link to `LIKED_CLIMBS`, the old hearts, opens it (`smartPlaylistByType`). The list called Liked Climbs now is `FIVE_STARS`: the climbs the climber gave five stars when logging them. No page draws both under that name, because `LIKED_CLIMBS` has no title of its own any more and the server's count of it makes no tile. Three ways in: a tile on Discover, "Climb later (3)" in the Climbs list's ⋯, and See all under [Home's Climb later](../mobile/screens/02-home.md#climb-later), which shows the last three. All come from the phone's own list, and all are hidden when signed out and on a server without Climb later. With climbs in it, the tile comes first, ahead of saved playlists. With nothing saved, Home shows nothing, the ⋯ row loses its number, and the tile is the first of the empty smart lists, which only fill the first four places. When the server's counts were drawn before the phone knew its saves, the empty tile stays away until the grid is drawn again: coming in first would push Projects out. Link to it with `smartPlaylistHref('CLIMB_LATER', source)`.

A link opens the reader's own list, whoever sent it. Signed out it asks to sign in, and on a server without Climb later it says there is no such list.

**Order and filters.** "Recently saved" first, every board, with the sorts, filters and "Fits my board" chip of the other lists. The filter sheet leaves Climb later out of Collection here, because every climb on the list passes it. A sort the climber had picked on the old liked list is copied here once, at the first launch (`migrateLikedListSort` in `settings/migrations.ts`); one already picked on Climb later wins.

**Sent climbs stay in their place.** The row says "Sent" with a check, and a send changes nothing else about it. The mark is on the text, not on the board art, and a screen reader reads the word. The counts on Discover's tile and in the Climbs ⋯ include sent climbs, because they are the number of rows the list opens with. Home shows the last three that are not sent, and nothing when every climb is.

**Angle** (`saved-climb-view.ts`). A climb that fits the board the climber is on opens at that board's angle, so a tick is logged right. Any other opens at the angle it was saved at. The row names the board when it is another one, and the saved angle when it differs from the one the climb opens at. The line reads "Sent · Saved at 40° · MoonBoard": the board's name is the longest part and goes last, so on a narrow phone it is cut first. In German and Spanish the words before it can be cut too, so there the angle comes before them ("Bei 40° gespeichert"). When the grade is from yet another angle, the row's "set at" marker says so. The request always carries the active board, with or without a filter, because the server grades that board type's climbs at the wall's angle.

**Tapping and swiping.** Rows of other boards are live here, not dimmed. A climb on another board plays with the saved climbs of that board type.

**Remove and Undo.** "Remove from Climb later" is in the row's ⋯ and its long press. A climb the phone cannot draw has a minus button instead. Undo saves the entry that was taken off, so it goes back to its place. Once the server has made the favorite again the climb is at the top of the list, because the server dates a favorite itself. Undo changes nothing when the climb was saved again in the meantime or when another climber has signed in. `putOnClimbLater` checks both, so callers pass it the very `removed` entry `takeOffClimbLater` returned and not a copy.

**Remove sent climbs and Clear list** are in the header's ⋯ whenever climbs are held, the first one only when some of them are sent. Both ask first, and the confirm says how many climbs go. Clear list also says how many of those are sent. Neither has an Undo. The logbook stays as it is.

From the tap until the confirm opens the list says it is counting your climbs, and from the confirm on that it is taking them off, until it has been read again. Both stand above the rows and as a spinner in the place of the ⋯, so it is in sight on a scrolled list and there is nothing to tap twice (`climb-later-clear-state.ts`).

Both need a connection: hours later, a queued clear would take off climbs saved in between. The steps (`climb-later-clear.ts`):

1. Send what this phone still has waiting, saves and ticks both, for up to 5 seconds (`CLEAR_WAIT_LIMIT_MS`). The server cannot count a save or a send it has not heard of. When that takes longer, the climber is told that climbs are still syncing, and nothing is asked. Only writes that can still be sent are waited for (`hasSendableWrites`): one the server refused, or one that depends on it, would hold up every clear for good.
2. Ask the server for the count, and open the confirm with it. A save the server refused is not in that count and a clear does not touch it, so the confirm also says how many climbs stay because they never got to the server. The climber can send them again from Sync issues or take them off one by one.
3. Clear on the server, up to the time that came with the count and with the number that was confirmed. When more climbs would go by now, start over: the second confirm says that the list has changed.
4. Drop exactly the climbs the server names, in SQLite, the store and the cached pages, under every uuid it names for them: the phone may not know yet that a climb saved on it is a duplicate. A climb saved again meanwhile, and waiting to be sent, stays. The toast says how many went.

When the server did not answer, the phone changes nothing and says so. If the server had cleared all the same, the refresh that follows shows it. If the phone cannot write to its own database after the server's clear, the next sync brings the same removals.

**Keeping up.** `keepClimbLaterListInStep` edits the cached pages whenever the store changes: a remove, an Undo, or another phone's removals. No request is needed. A send changes no page, since a row reads its mark from the store. A climb the pages never held makes them read again. A save or a remove also makes pages that came from the phone read again once it is written, with no signal or after a request that failed. Pages from the server wait until the outbox has sent it, because the server would answer without it.

The Climbs list with Collection set to Climb later is a search, so it is read again after every save, remove, Undo and clear, rows and count both. Other searches are left alone on a tap (`climb-later-search-refresh.ts`).

**Whose list it is** comes from the profile, or from the id stored on the phone until the profile answers, which with no signal is never (`useStoredUserId`). The screen keeps loading while neither is known.

**With no signal** the list comes from SQLite (`get-climb-later-list-local.ts`), with the same sorts and filters. Saves whose climb is not on the phone are counted in a line above the rows, and an empty page then says the climbs are not on this phone. It never says nothing is saved.

**Empty states.** Nothing saved and nothing on this phone are two different texts. "Nothing saved" says where to save from: a beta video or someone's send.

## On climb rows, in filters and in workouts

Climb later took the place of the heart (#6002). What a phone stored with the heart keeps working, because only the words changed.

- **Rows of the Climbs list** show a bookmark beside the grade on a climb that is on the list. `SavedForLaterGlyph` in `ClimbListItemContent.tsx` looks its own climb up in `climbLaterStore` by board and uuid, so nothing is asked for the rows on screen, and a save draws one icon again and no row.
- **The Collection filter** on Climbs has Climb later where Liked was: in the sheet, on its chip, and in the summary. It is still `onlyFavorited` in a filter and `liked` as a chip's value. A recent search is stored with its words, so `recentFiltersForBoard` words one with `onlyFavorited` again when it is read. The sheet's three segments share one row, so there it is the short `climbLater.rail`.
- **A workout block** can fill from Climb later. The stored bias is still `liked` ([Workout stages](workout-stages.md#climbs-youve-tried-sent-or-saved)).
- **A MoonBoard import** puts MoonBoard's favorites on Climb later, and its last page links there.

## On a video

A video posted here has a button of its own (`use-climb-later-on-video.ts` in `packages/mobile/src/components/video-player`). As it comes it is the last one in the rail, right above the climb's picture, and it is the only filled one: violet with "Climb later", dark with "Saved" once saved.

- **What is saved** comes from the video: the climb and its angle. The button does not wait until the phone has found the climb, and works when it never does.
- **After a tap** a line above the climber's name says "Saved to Climb later" with "See list" behind it, for five seconds. With a screen reader on it stays, because five seconds are not enough to get there. The names stand on the bottom, so nothing moves when the line comes or goes, and the gym under the climb stays a button. The app's own messages are hidden behind this page on iPhone, so a save or a remove that failed is said on the same line, with a warning in front. The line is white on a dark plate of its own (`overlays.scrim`), because it can stand higher than the fade behind the names: 5.7:1 over a white wall.
- **With the climb's sheet open** a problem is in the sheet's top bar, on one line. The app reads the whole sentence out as well, on Android too, where the bar may say it a second time. The bar alone is not enough: Android can miss a text that appears together with its live region.
- **In a list of videos** every page has its own button and its own line (`PagedVideo.tsx`). Only the page in front (`isActive`) shows a line or reads one out. A page that is swiped away loses its line, and does not have it again when they come back. The next video of the same climb says "Saved" as well, without a line. A save draws only the pages of that climb again.
- **When the line can't be seen** by the time a save failed, a dialog says so, with the name of the climb. That is when they left, went on to another video, when something covers the page (`isCovered`), and when the names are away, as slower than 1× and under the comments (`areWordsAway`).
- **The climber can move or hide the button**, like the others on the rail ([The buttons beside the video](video-swiping.md#the-buttons-beside-the-video)). Hidden, it is a row in ⋯, "Save to Climb later" or "Remove from Climb later". No button changes then, so the line also says "Removed from Climb later".
- **See list** closes the video, then the climb's player if that is under it (`leaveClimb`, which Home and a notice hand over too), and then goes to the list as every other See list does ([Saving from a menu](#saving-from-a-menu)).
- **No button** on the climber's own videos, on one that is gone or taken down, for an admin who looks at a report, for a climb on a wall they can't see, and on one they reported. The climb's sheet has a row for it, "Save to Climb later", also on their own videos.

The states are drawn in `ClimbLaterOnVideo.stories.tsx`.

## Saving from a menu

Every climb's hold menu and ⋯ has "Save to Climb later", or "Remove from Climb later" when it is on the list. `buildClimbMenuItems` makes the row, so the lists, the queue, the logbook, the MiniPlayer and the player all have it. The row is hidden until the phone's list is read, when signed out, and on a server without Climb later. The player and the MiniPlayer have it only while their own bar does not show the bookmark.

**What is saved.** The climb on the board the menu was opened on, at that board's angle (`climb-later-target.ts`).

**What the climber sees.** `useClimbLaterTaps` answers with a toast: "Saved to Climb later" with See list, "Removed from Climb later" with Undo, or why it was lost: a lost save "didn't save", a lost removal "is still saved". Whether a tap saves or removes is read from the store at the tap, so a quick double tap saves and takes off again.

**No toast over the player, a sheet, a modal screen, the Wall display or the summary after a session.** iOS draws toasts behind those. On the player the answer is [a line in its top bar](#saving-from-the-player). On the others the tap gives a tick in the hand and a line for screen readers, and the row says the other thing the next time the menu opens. The menu's caller says when it is on the first three (`use-climb-later-action.ts`). `useClimbLaterTaps` knows the other two by itself, for every page opened from them (`isWallDisplayOpen`, `isSessionSummaryOpen`). See list is part of the toast and of the player's line, so the others do not offer it.

**A save that is lost** is one the phone could not write to its own database, or without a database could not send. By then the climber can be on another screen. So the reason looks at what is on screen when it arrives (`useClimbLaterLoss`): a toast where one can be seen (`isToastInSight`), otherwise a dialog that names the climb. `isToastInSight` knows the plain pages. Any other page counts as covering, because a dialog is seen everywhere.

**See list** goes through `useGoToClimbLaterList()`, wherever it is offered. From the tabs it pushes the list, with Discover under it for Back. From a page that lies over the tabs, like a profile opened by a notification, it goes back to the tabs, because a push would put a second set of tabs on that page. On the list itself it does nothing. A player or a video that covers the tabs has to be left first, by its own way out.

**In the menu's order** the row sits above the playlist row. In the MiniPlayer's ⋯ it is the first of the three that draw as icons side by side on iOS. The full words do not fit under an icon, so there it says "Climb later" under an outline or filled bookmark, with the full action set as its accessibility label and the selected trait once saved (`palette` in `AppMenu.types.ts`). iOS puts both in the accessibility tree of the open menu, read there in English, German and French. Nobody has listened to it with VoiceOver yet. Every other menu, the player's own ⋯ included, draws it full width with the full words.

**Counting.** `source` is `player` from the player, both its bookmark and its ⋯, and from the MiniPlayer's bookmark. It is `climb_menu` from every other menu.

## On other climbers' climbs

A quiet bookmark, one tap to save. It is an outline until the climb is on the list, then filled. Nobody gets one on their own climbs: the climber's id is compared with the one the list is held for (`isClimbLaterViewer`), so a logbook that has not worked out yet that it is yours has none either. Hidden like the menu row: until the phone's list is read, when signed out, and on a server without Climb later.

| Where | What it saves | `source` |
| --- | --- | --- |
| Session card on Home and in a profile's Sessions tab (`SessionFeedCard`) | The climb the card shows: the one in its video, else the hardest send | `feed` |
| New-climb card (`NewClimbFeedCard`), on every page of it | That climb | `feed` |
| A session's rows (`SessionTickRow`) | That climber's climb | `session` |
| Someone else's logbook, by day or by session (`LogbookRow`, `LogbookSessionTickRow`) | That climber's climb | `logbook` |

The angle is the one that climber used. Workout sets and planned climbs have no bookmark, and neither have the Climbers card and a climb's logs, which are about the climb already on screen. A climb the server has no name for has none, because the list would never show it (`climbLaterTargetOfTick`).

**On a row** it stands beside the press area, never inside or over it (`RowWithBookmark`), because the row owns tap, hold and swipe. The name gives up the room, about 40 pt, and the grade keeps its width. With a bookmark the grade ends 52 pt from the edge on every kind of row, drawn or text only: 44 for the bookmark's touch area and 8 that stay on the body, because a hold lifts the body without the bookmark. The glyph stands 8 pt toward the grade in its touch area. The lifted copy is about 8% larger and lies over the bookmark, and a glyph in the middle showed past its edge. A row with none is laid out as if there were no bookmarks: its host gets `undefined` from `useRowBookmark`, not an element that draws nothing. The place stays empty, so the grades keep one column, on your own rows in a session with several climbers and on a climb without a name beside others that have one.

**On a card** the bookmark stands by the line with the name and the grade, within 8 pt of it at the default text size (`bookmarkTop`). A card with fewer lines under the name has a larger value, and a video on the session card picks its own by the lines it shows. The whole 44 pt touch area is inside the card, with the glyph at its edge. A page of the batch carousel cuts off anything that sticks out.

**What a tap says.** The first three saves on a phone show the menu's toast (`bookmark-toasts.ts`). A save that is lost does not count as one of them. After that the filled bookmark says it, with a tick in the hand and a line for screen readers. Taking a climb off shows no toast, unless the toast of its save is still up, from the bookmark or from a menu: then "Removed from Climb later" with Undo replaces it. On the Wall display and on pages opened from the summary after a session, where iOS draws a toast behind, every tap is quiet and no toast is used up. A lost save or removal always says why.

**Screen readers** skip the bookmark on a row, because the row's menu has the same action. A row whose climb cannot be drawn has no menu, so there the bookmark is read out. On a card it is always a button of its own, "Climb later" and the climb's name.

**Cost.** Each bookmark, and each row's menu, listens to its own climb in the store. In a list of 500, a save draws again only the rows of that climb.

## Saving from the player

**Where the button is.** On the player's bar, in the place the heart had: `⇄ / Angle / Play next · 🔖 · ✓ · Share · Queue`. It is there with a board connected or without one, on spray walls, on boards without lights, and with no board picked. The wall button has its row to itself. On an iPad and the open Duo the MiniPlayer stands in for the player's first row, so it has the bookmark in the same place. An iPhone's MiniPlayer has room for one more button, which stays Next.

**There is no Like on climbs any more.** Climb later took the heart over, so the player and the MiniPlayer have one button to keep a climb with, and neither ⋯ has a Like.

**A bar the climber changed keeps its shape.** Where it had the heart it has the bookmark, on or off as the heart was. A bar that had both keeps one, in the place of the first that was on. A bar nobody changed, or with only the bulb chosen, gets the new default ([Storage](climb-view-options.md#storage)).

**With Previous and next on** the bar has two free places, for the first and the last button. The bookmark is in ⋯ then.

**While the list loads** the bookmark is already there, as an outline. It would otherwise come in late and push the buttons beside it. A tap in that time saves the climb and fills the bookmark. When the climb was on the list already the tap changes nothing there: it keeps its first time and its place. In the moment before the phone knows whose list it is, or when it cannot find out, a tap says that it did not save.

**On a server without Climb later** the bookmark stays in its place, greyed out, in the player and the MiniPlayer. There is no heart to stand in for it, and taking it away would move the buttons beside it. The phone learns this from the server's first answer and asks again after each start of the app. With no signal the bookmark stays live.

**How it looks.** An outline until the climb is saved, then filled and violet, so colour is never the only sign. It is called "Climb later", and a screen reader hears it as selected once saved. `PlayerClimbLater.stories.tsx` draws the states.

**The answer** is a line in the top bar, for five seconds: "Saved to Climb later · See list", "Removed from Climb later", or why the tap was lost, in the words the toasts use (`useClimbLaterLossWords`). While a screen reader is on the line stays until the climb changes. It covers the standing notes on line 2. It gives way to an outage and to what the wall is doing: the busy-wall question, the board let go mid-drive, a crewmate's put-up. It belongs to the climb that was tapped, so a swipe takes it down. A tap that is lost is said in that line only while the climber can read it there. With another climb up, the player closed, a page or a sheet over it, or the wall's own news on the line, `useClimbLaterLoss` says it, as for every other surface. It is never said twice, and a dialog that is already up is not followed by the same one. The bookmark and the player's ⋯ run the same tap (`use-player-climb-later.ts`).

**A save does not draw the board again.** The player reads nothing of the list. The button reads its own climb, and the line reads a small store of its own (`climb-later-news.ts`).

## On the phone

| Part | Where |
| --- | --- |
| Table `user_favorites`, and its two columns only the phone has | `packages/shared/offline-sync/src/db/late-columns.ts` |
| What a pulled page may write | `packages/shared/offline-sync/src/sync/favorite-rows.ts` |
| Save, remove, and dropping what the server cleared | `packages/mobile/src/hooks/favorite-offline-writes.ts` |
| Clear list and Remove sent climbs | `packages/mobile/src/lib/climb-later/climb-later-clear.ts` |
| Reading the list from SQLite | `packages/mobile/src/db/queries/get-climb-later-local.ts` |
| What every button reads | `climb-later-store.ts` in `@boardsesh/climb-actions`, filled by `use-climb-later-loader.ts` |
| The button's hook | `useClimbLater(climb)` in `packages/mobile/src/hooks/use-climb-later.ts` |
| The bookmark on other climbers' climbs | `ClimbLaterBookmark.tsx` in `packages/mobile/src/components/climb-later` |
| A tap that answers with a toast | `useClimbLaterTaps()` in `packages/mobile/src/hooks/use-climb-later-taps.ts` |
| The player's tap, and the line that answers it | `use-player-climb-later.ts` and `PlayerTopCaption.tsx` in `packages/mobile/src/components/play-drawer` |
| See list, from any screen | `useGoToClimbLaterList()` in `packages/mobile/src/hooks/use-go-to-climb-later-list.ts` |
| Whether a toast can be seen now | `isToastInSight()` in `packages/mobile/src/lib/toast-in-sight.ts` |
| Counts for a tile or a menu row | `packages/mobile/src/hooks/use-climb-later-saves.ts` |
| The list's screen | `app/(tabs)/discover/smart/[type].tsx`, with `useClimbLaterList` in `packages/mobile/src/components/climb-later` |

**Two columns on the phone's `user_favorites`,** added without raising the schema version, because the previous stable bundle must still open the database. `canonical_climb_uuid` is the climb the server shows for a duplicate. `is_own_write` is null on a row that came from the server. It is 1 on a row this phone wrote and has not pulled since, and 2 on a row that was there before the column was. Favorites are pulled again once, to fill both on the rows already there.

**Rows from before the column.** The phone cannot tell whether the server has them. When the pull that follows has read every favorite, the rows it did not bring are dropped (`dropUnconfirmedFavorites`), because no tombstone would ever come for them. A row whose save was not sent, or was refused, stays, and so does one written in the last ten minutes, which the server may still be holding back: the next pull settles it. A pull that stops halfway drops nothing. The next one goes on from there.

**Where the answer comes from.** SQLite, once the climber's first sync has finished. Until then the local reader says "cannot say", never an empty list, and the store asks `myClimbLater` and lays the taps still in the outbox over the answer. On a server that does not know that query, `isReady` stays false and buttons stay hidden. On the player and the MiniPlayer the bookmark is greyed out.

**Taps.** The button flips first and the write follows. Several taps on one climb can be in flight: the newest owns the button, its failure puts back the last state that was written, and an older one's failure changes nothing. Each tap cancels every queued write for its climb, those set aside after failing included, and queues its own. A remove is queued even when it cancelled the save, because that save may already be on its way.

**Order.** All favorite taps run one after another, whatever climb they are on: into SQLite (`runOrderedToggle`), and to the server where there is no outbox (`writeOverNetwork`). A remove takes duplicates off as well, so it can name another uuid than the save tapped right after it. In a line per uuid, a retry of the remove could run after that save and lose it.

**Two phones.** The last write to reach the server wins.

- **Both save the climb,** at different angles. The server keeps the first row. The other phone has a row of its own that no tombstone would ever name, so that row goes when the server's arrives (`dropOverruledFavorites`), or when the server's is taken off (`dropFavoriteRemovedElsewhere`).
- **One saves, one removes.** Whichever arrives last stands, on both phones after the next sync.

**A pulled page does not undo a tap.** While a remove is `pending`, a pulled row for its climb is dropped, also a row for a duplicate of it, since this phone may never have pulled that duplicate. While a save is `pending`, a tombstone does not take its row off.

**Taken off and saved again before the remove was sent.** The server never hears of the remove, so it keeps the row it had. The phone puts back that row's angle and time, and the link of a duplicate, as long as the app has not been restarted in between. A climb that was saved under several uuids is a new save instead: the removes of the other ones still go out, and take the whole climb off the server first.

**A save the server refuses** for good is set aside after its retries, stays on the phone's list, and is the climber's to send again from Sync issues.

**Sign-out and another account.** The store empties when the session ends, and a tap, an Undo or a clear begun for one account does nothing in the next. SQLite is wiped at sign-out. If that wipe failed, the rows still belong to the last climber: the next one's taps are refused and their list comes from the server.

**Reads.** One component that renders nothing keeps the store filled (`ClimbLaterLoader`). It reads again when a session starts, when the database opens after a first read gave up on it, and when a tick changes. A read from before the session is ignored. Ticks are only read when something is held.

**A send** marks a climb without a request. The list is worked out again from SQLite whenever `['localTicks']` is refreshed, which every logged, edited, deleted or pulled tick does. A tick that went straight to the server tells the store itself (`noteTick`). Where `myClimbLater` is what the buttons read, as in the browser app, it is read again after a tick was logged, edited or deleted. Once the list comes from SQLite that query is off, and a tick asks for nothing. A new save is read back once it is written, because only the logbook knows whether the climb was sent before.

**Duplicates.** A save keeps the uuid of the row that was tapped, and both that row and the climb the server shows for it read as saved. Removing the climb on any of its rows takes off every save of it, in the store and in SQLite (`getSavesOf`, `uuidsOfClimb`). The outbox gets one remove for each uuid, because the pull and the readers match a waiting write to a row by its uuid. In SQLite the link is `canonical_climb_uuid` ([what it says, and when it is out of date](#duplicates-of-a-climb)), and `myClimbLater` names every stored uuid of a climb in `savedUuids`. A climb's first save on this phone has no link until it has been sent and pulled back. Until then only the tapped row reads as saved, not the climb the server shows.

**A server from before the change.** The list comes from SQLite, which has the favorites already. Where only the server can answer, before the first sync and in the browser app, the buttons stay hidden. Saving and taking off work as they always did for favorites. A clear fails, says so and changes nothing.

Known limits:

- A removal still queued on a test build from before the change is sent as `removeClimbLater`. The server ignores the time in it, so it can take off a heart that was put back later, on another phone. The old store compared the two times.
- `confirmedCount` compares numbers, not climbs. When one climb left the list since the confirm opened and another joined it, the other one goes.
- A climb on a spray wall that turned private stays marked as saved on the phone. The server leaves it off the list. If it is the only save, the tile says 1 and the list says nothing is saved. It returns to the list if the wall opens again. The tile can be too high by the same climbs on a server that no longer has them.
- Online, a refresh that was already asked for when Undo is tapped can hide the row again until the outbox has sent the save. So can the read after an Undo on a weak signal, when that request gets through.
- A session or logbook does not say that a climb is another setter's draft, so its row has a bookmark. The save is kept, but the list never shows it.
- A phone whose clock runs fast dates its own saves too late. When such a climb is taken off on another phone, before this one has pulled its own save back, it stays on this phone's list until it is taken off here. Dropping it whatever its time would also drop a climb that was just saved again, for as long as the server holds new rows back.
- A pull that reads the server just before a tap is written there, and lands just after the phone has noted the answer, shows the older state until the next pull. With a save at another angle, the phone can have two rows for the climb until one is taken off, and shows the newer one's angle and time. When the climb was taken off on another phone in that same moment, it stays on this one until it is taken off here.
- With no signal, a restart of the app anywhere between taking a climb off and saving it again can leave this phone showing its own angle and time for it, until everything is downloaded afresh. That includes a restart after the climb was already saved again once, and then taken off once more. The server keeps the angle and time it had. No save is lost.
- When only the outbox half of a tick could be written, the climb is not marked sent until the next pull brings the tick.
- A climb deleted on the server can stay on Home while the app runs: Home asks for nothing as long as this phone or the list's cached pages have it. Opening the list, or the next sync of a downloaded board, takes it off.
- A climb saved only under a duplicate's uuid is on the list, but not in the Climbs list with Collection set to Climb later. That search looks for favorites of the very climb it shows, on the server and on the phone.
- When Home has to ask the server for its three climbs, it asks for the first page only. An unsent climb further down, that this phone has no copy of, is left out.

**After an OTA rollback** the older bundle has the same favorites and the same outbox entries, and ignores the two new columns. A row it pulls again loses its link to the canonical climb, and gets it back only when it is pulled once more: until then a duplicate can count as a climb of its own and miss its Sent mark. A climb saved while rolled back can also stay on the phone after it was taken off elsewhere, because rows are marked only when the column is added. Phones that had a test build still hold its `user_climb_later` table. Nothing reads or fills it any more, and its trigger still empties it at sign-out.

## The shelf on Climbs

Climbs heads its list with up to six saved climbs that are not sent yet, once a day, until the climber hides it for good.

| Part | Where |
| --- | --- |
| The day and visit rule, pure | `packages/mobile/src/lib/climb-later/climb-later-shelf-rule.ts` |
| What the phone remembers, per account | `packages/mobile/src/lib/climb-later/climb-later-shelf-state.ts` |
| When it goes up and comes down | `packages/mobile/src/hooks/climbs/use-climbs-climb-later.ts` |
| The climbs that fit the board | `packages/mobile/src/hooks/climbs/use-fitting-climb-later.ts` |
| Taps, and the cards | `ClimbsClimbLaterShelf.tsx` in `components/climbs`, `ClimbLaterShelfView.tsx` in `components/climb-later` |

**When it is due.** The climber is signed in, has not hidden it, and has a saved climb that fits the bound board and is not sent. On top of that, one of these holds:

- **A new showing.** The shelf has not been shown on this local day, and one of the climbs that fit was saved more than 30 minutes ago. Without that last part, saving a climb from Climbs and coming back from the player would push the list down.
- **The same visit.** Climbs was last left, with the shelf up, less than 30 minutes ago. Opening a climb, changing tab or the app being killed does not end a visit. While the shelf is up, another angle reads it again with any saves that fit, new ones too. Once it has gone from a board, it needs an older save there again.

The day is used up when half the shelf has been on screen with Climbs in front, not when it is drawn. A visit that goes on only moves `lastSeenAt`, so one that runs past midnight leaves the next day unused. A phone clock moved back is not a visit. All 30-minute figures are guesses.

**When it is judged.** When Climbs gains focus, when the app returns from the background, and when the board, its angle or the climber changes. Never in between, so it does not leave for the time while the climber is looking. The time away counts from when they left Climbs, not from when the shelf came up.

**Nothing jumps.** The shelf comes in with the rows. If its climbs arrive later than 600 ms after the rows, or when the list is not at its top (`isAtTop` in `use-list-chrome-clearance.ts`), it waits for the next visit to Climbs, with the answer cached. So on a slow connection the first look of the day can go without it. A shelf whose visit is over stays while the list is scrolled down, and goes at the next judgement at the top. That does not make the visit longer.

**Only climbs still saved, at the wall's angle.** The cards are the answer for this climber, board and angle, or nothing. After an angle change the shelf is gone until the new list is read, which counts as landing again, and it stays away when that read fails. When the last fitting climb is sent or taken off, the shelf goes at once. Above scrolled rows that moves them up by the shelf's height, once: keeping the space would leave a hole at the top of the list.

**A name in search** puts it away and it returns when the name is cleared. Filters do not.

**Hiding.** The ✕ hides it on every board, with an Undo in the toast. **Show Climb later** in Climbs' View options brings it back, and does not give back a day that was used. Both are kept per account on this phone, survive a sign-out and do not reach other phones. If the record cannot be read, the shelf stays hidden.

**The climbs** come from `smartPlaylist(type: CLIMB_LATER)` with `onlyActiveBoard` and `hideCompleted`, through the query, cache and offline read of the list itself. That filter looks at sends at the wall's angle only, so the shelf leaves out climbs sent at any other by itself (`unsentAsSaved`). When a page holds nothing else it reads the next one, up to five (`FITTING_CLIMB_LATER_PAGE_LIMIT`). Past those the shelf stays away. They open at the wall's angle; "saved at 40°" shows when that angle is another one. That line wraps at large text and is never cut. Every card keeps room for the longest one, worked out before anything is drawn (`saved-line-height.ts`). With nothing saved, or once hidden, nothing is read. The last tile, **See all**, counts the saves on every board, sent ones included, and shows when there are more than the cards.

**With the other prompts.** The gym's "New here?" shelf can show with it, underneath ([gym picks](gym-picks.md#on-climbs)). The first-connect card and the tips wait for both, and for the moment in which either may still turn up: up to 600 ms with rows on screen, 2 seconds without, with or without a signal. That happens once per board. After they were let through, a later look for the shelf can bring it up, but does not take them away first.

## The introduction

Favorites became Climb later, and the heart became a bookmark. Climbers who had favorites under that name are told once, on a sheet with "See your list" as its way forward.

| Part | Where |
| --- | --- |
| Who is told, when the sheet may open and what it can say, pure | `packages/mobile/src/lib/climb-later/climb-later-intro-rule.ts` |
| Which accounts are done with it on this phone | `packages/mobile/src/lib/climb-later/climb-later-intro-state.ts` |
| Whether this account is told, and waiting for a quiet moment | `use-climb-later-intro-owed.ts` and `use-climb-later-intro-turn.ts` in `packages/mobile/src/hooks` |
| Whether the number can be given | `packages/mobile/src/lib/climb-later/climb-later-count-settled.ts` |
| What this launch has already shown | `packages/mobile/src/lib/launch-prompts.ts` |
| The sheet | `ClimbLaterIntroGate.tsx`, `ClimbLaterIntroPrompt.tsx`, `ClimbLaterIntroSheet.tsx` and `ClimbLaterIntroView.tsx` in `packages/mobile/src/components/climb-later` |
| How high it opens, and the heading's line break | `use-climb-later-intro-size.ts` in the same folder |

**Who.** An account made before `CLIMB_LATER_INTRO_ACCOUNTS_BEFORE` is told, once on each phone. A later one never is. Both dates are the server's, so the phone's clock does not matter. The account's date comes with the profile. Without it, on a launch with no signal, the sheet waits. The date has to be the day the change reaches the stores: [release day moves it](../operations/mobile-store-release.md#climb-later-introduction-date).

| Climber | Sees it |
| --- | --- |
| Older account | Yes, once on each phone |
| Older account that signs in later, or on a new phone | Yes, once there |
| Older account after deleting the app and installing it again | Once more, unless the phone restored the app's data |
| Newer account | No |
| Browser app, screenshot mode, integration smoke | No |

The phone keeps one entry per account: seen, or the date it was found too new by. When release day moves that date, a "too new" account is looked at again. An account that is done costs a launch one read of the phone's storage.

**When.** It waits for the launch, the flags, the privacy question, the last queue and the "bring your logbook" verdict. Then a tab's first page has to stay still for 2.5 seconds with no sheet, dialog, keyboard, live session or open player. The Record tab does not count as quiet. It leaves the launch alone when a link or a notification opened the app or arrived since, or when another prompt came first. After it, most other prompts wait for the next launch. The testers' PR prompt comes up at every launch, so it waits for the introduction. It stays away in the launch that showed it, and comes up in one where the introduction gave up. A new launch prompt has to join `launch-prompts.ts`.

**What it says.** The number of climbs is the list's own (`climbLaterStore.getCount`): sent climbs count, and a climb with duplicates or saved at several angles counts once. It is only given when it will not change by itself. On the first launch after the update the phone still has hearts the server never had, and counts a duplicate twice, until the favorites have been pulled again ([on the phone](#on-the-phone)). So a list from SQLite has to wait for a pull of this launch, and a list from the server does not. If the number is not certain after three quiet moments, or there is no signal, the sheet says "Every climb you favorited is on your list" without one. It never says zero. A climber whose list is empty for certain gets "The heart is now a bookmark", because the heart is gone for them too. One line says that Liked Climbs now shows the climbs they gave five stars. Its name in each language has to match the list's (`climb-later-intro-words.test.ts`). The line on who can see the list is only in the version without favorites, to keep the other one short.

**An empty list that is not certain** gets no sheet in that launch. The climber's favorites can all be from another phone, and the version for somebody without any does not say where favorites went. After those three quiet moments the introduction gives up until the next launch, and is still owed. A climber who never has a signal is asked nothing more in between.

**How high.** The sheet opens as high as its text, on a phone, an iPad's card and an open iPhone Duo alike. Longer text, from a larger text size, opens at the large height (90%) and scrolls. It then stays there until the window or the text changes size. On iOS the text is measured and the height set from it. Expo's own fitting would give the sheet a size before iOS has put it up, and one that iOS refused would then count as seen. Android does the fitting itself. The top bar has no visible title, only a spoken one, because the heading says the same. The catalogs join the list's name in the heading with no-break spaces, which are taken out again when the name is wider than the sheet.

**Seen** is written when the sheet is on screen, or when one of its buttons is tapped. If the app closes before that, it comes back at the next launch. A sheet that has not come up after 4 seconds is taken down and does not count. It is tried once more, and after that at the next launch.

Known limits:

- The number can be higher than the list by climbs the server hides, such as those on a spray wall that turned private, just as the tile's can.
- React Native does not say when an `Alert.alert` is open. `useConfirm` and `useChoose` are counted (`lib/open-dialogs.ts`), direct alerts are not. On iOS an alert has a window of its own above the app (`RCTAlertController.mm`), so the introduction most likely opens underneath, counts as seen, and is there when the alert closes. On Android it can open over the alert. This is read from the source, not seen on a device.
- The Chinese translation dialog does not check whether the introduction came first. A climber who switches to Chinese right after it gets both in one launch.
- The invitation sheet is only offered in an account's first 24 hours. An account made on the last day before the date can lose one launch of that to the introduction.
