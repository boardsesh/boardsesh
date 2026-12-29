# Gym picks

A gym's staff can pick public lists for climbers new to the gym, each tied to one of the gym's boards. The app shows them under "New here?". Climbers new to the gym see them on the gym page, and later on Climbs after binding that board; tapping one binds the board and opens the list. The www gym page, where a gym's poster lands, lists them too. This page covers the backend half (epic #8915, slice 1): the table, the GraphQL API, the rules, who counts as new, and the flag. The app's half is under "The app" below, and the web's under "On www".

Code: `packages/backend/src/graphql/resolvers/social/gym-picks.ts` (resolvers), `gym-picks-read.ts` (the read and the fit count), `gym-picks-newcomer.ts` (who counts as new), `gym-picks-board-merge.ts` (the board merge hand-off), `packages/backend/src/services/gym-picks-flag.ts` (the flag), `packages/shared-schema/src/schema/gym-picks.ts` (SDL), `packages/db/src/schema/app/gym-featured-playlists.ts` (table).

## The table

`gym_featured_playlists`, one row per pick:

| Column | Type | Meaning |
| --- | --- | --- |
| `gym_id` | bigint, FK `gyms`, cascade | The gym. |
| `board_id` | bigint, FK `user_boards`, cascade | The board a tap binds. |
| `playlist_id` | bigint, FK `playlists`, cascade | The list. |
| `position` | smallint | 0-based order across the whole gym. |
| `added_by_user_id` | text, FK `users`, set null | Who first picked it. Kept when a later save keeps the pick. |
| `created_at` | timestamptz | When it was first picked. Kept the same way. |

Primary key `(gym_id, board_id, playlist_id)`; unique `(gym_id, position)`; indexes on `playlist_id` and `board_id`. Migration `0386_gym_featured_playlists`.

The cascades rarely fire. Boards and gyms are soft-deleted, and a board that leaves a gym keeps its row with `gym_id` set to null. What keeps picks right is the read (see below): a pick shows only while its board is live and still on this gym, and the next save drops the rest.

## API

All three live outside the `Gym` type, so an older backend without them only hides the section.

- `gymPicks(gymUuid)`: the gym's picks in order. Open to everyone, signed out included, and not behind the flag, so a gym keeps its picks while the flag is off. Empty for a gym that does not exist or that the viewer cannot see (a private gym is visible only to its staff). 30 reads a minute.
- `gymPickOptions(input: { gymUuid, boardUuid, search, cursor })`: lists staff can pick for one board, newest first, up to 20 a page. It returns only lists a save would take: public, the board's type and layout (or none), at most 4,096 rows, and at least one climb that lights on the board (`pickableOnBoardSql`). Staff and the flag only. 30 a minute. See "Reading options".
- `setGymPicks(input: { gymUuid, picks: [{ boardUuid, playlistUuid }] })`: replaces the gym's whole ordered list and returns it as staff see it. An empty list removes every pick. Staff and the flag only. 10 saves a minute.

A `GymPick` carries `position`, `board` (a regular `UserBoard`), `playlist` (a regular `Playlist`, so the grade band, creator and climb count come with it), `fitCount`, `angle`, `isVisibleToClimbers` and `shownToViewer`. `fitCount` and `angle` are filled only for staff; everyone else gets null (see Fit). A `GymPickOption` carries `playlist`, `fitCount` and `angle`, always filled.

## Fit

`fitCount` is how many of the list's climbs light on the board. It reuses the grade comparison's check (`ledInventoryVariantsSql` in `gym-inventory.ts`): the climb's board type, layout, size and sets must match the board, its angle must be one the board type can route, and a fixed board needs the climb at the board's own angle. A climb stored without an angle counts at the board's angle. The count is over list rows, the way `climbCount` counts them, and stops at 4,096 so a list that grew after it was picked cannot make the read slow.

`angle` is the one angle all fitting climbs share, or null when they are at more than one angle or none fit. It is there because an adjustable board accepts any routable angle: a list built at 20° "fits" a board the gym keeps at 40°, and the row tells staff which angle the list is for.

Only staff pay for this check. `gymPicks` runs on every gym page view, and with 50 picks the count could read 50 × 4,096 rows per request. So `gymPicks` computes `fitCount` and `angle` only for a viewer with gym edit access, and `gymPickOptions` always computes them; climbers get null for both. Climbers rely on the check `setGymPicks` makes when a pick is added (rule 4). A pick that stops fitting later (the board's sets or fixed angle change, or the list's climbs are swapped) keeps showing to climbers; staff see its `fitCount` drop to 0 in the editor and can remove it. The app's cards show the board, the grade band and the climb count, none of which needs the fit.

## Reading options

Most public lists miss most boards. A list with no layout often holds climbs from another layout, and a list that misses has to be read to its last climb to prove it. So `gymPickOptions` (`gym-pick-options.ts`) reads a bounded slice per request:

1. A cheap read takes the next 100 lists by the header rules (type, layout, public, the staffer can see it, the search) and counts each one's rows from the index, stopping at 4,097.
2. It keeps lists, newest first, while their rows add up to 4,096 or less (`scanFloor`). The newest always counts. A list over 4,096 rows adds no climb probe, since its size check refuses it first; it still costs two index reads of 4,097 entries (the count and the size check).
3. The page read runs the fit probe only on those lists and stops at 20 that fit. The probe stops at the first climb that lights. `OFFSET 0` keeps it per list: without it Postgres can hash every list's climbs in the table before returning a row.

So one request probes at most 4,096 list rows for lit climbs, the same bound as one save's fit check, plus the index counts and `fitCount` for the lists it returns. A page can come back short, even empty, with a `nextCursor`. The editor keeps reading on its own while fewer than 8 lists fit, for up to 3 pages, then shows "Show older" for one more page per tap.

## Rules

Saving (`setGymPicks`):

1. The staffer needs gym edit access (`requireGymEditAccess`) and the `gym-picks` flag.
2. No per-board or per-gym quota: staff pick as many lists as their boards need. The only cap is an abuse guard of 50 picks per gym (`GYM_PICKS_MAX`, error `GYM_PICKS_LIMIT`), next to the 10-saves-a-minute rate limit. The same list twice on one board is refused (`BAD_USER_INPUT`).
3. Each board must pass the grade comparison's board check (`selectableGymBoard`): live, on this gym, visible to the staffer, not a spray wall, not a shared-config feed board. Otherwise `NOT_FOUND`.
4. A newly added pick needs a list that is public to a signed-out climber (`PLAYLIST_NOT_PUBLIC`), matches the board's type and has its layout or none, has at most 4,096 rows (`SCOPE_TOO_LARGE`), and has at least one climb that lights (`PLAYLIST_DOES_NOT_FIT`).
5. A pick the gym already has (same board and list) is kept even if its list is private now, so reordering never forces staff to drop it. The same list added to a different board counts as new.
6. A list the staffer cannot see and the gym does not already pick reads as `PLAYLIST_NOT_FOUND`, whether it exists or not.
7. A pick climbers can see and the staffer cannot, because they and the list's author [are in a block](blocking.md), stays where it was (`readPicksBehindBlock`). The editor never showed it, so the save did not ask to remove it. It does not count towards the 50. Another staff member can remove it, and so can this one after lifting the block.
8. The save locks the gym row, deletes the gym's rows and inserts the new list in one transaction, so two saves at once run one after the other and the second one wins. Lock or statement timeouts come back as `TEMPORARILY_UNAVAILABLE`.

Errors that point at one row carry `boardUuid` and, where it applies, `playlistUuid` in their extensions.

## Who sees what

Every pick needs a live board still on this gym (`user_boards.gym_id` equal to the pick's gym, not deleted, not merged away) that the viewer may see in the gym's board list, and a list the viewer may see (`playlistVisibilityCondition` with the real viewer, which also applies the owner's content rules).

- **Climbers** get only picks where `isVisibleToClimbers` is true (the board is listed for a signed-out climber and the list is public to one) and `shownToViewer` is true (they are new to the gym, below).
- **Staff** (anyone who can edit the gym) get every pick: those hidden from climbers, with `isVisibleToClimbers` false, so the editor can show "Private now", with the staffer's own `shownToViewer`, so the editor can mark "Only climbers new to this gym see this" when the staffer is a regular. A list its owner hides even from the staffer drops out of the staff read too; the next save removes it, unless climbers still see it (rule 7).

`position` in the answer is counted over the picks that viewer receives, so it always runs 0, 1, 2 without gaps.

## New climbers only

Picks are for climbers new to the gym, so "New here?" never clutters the gym page for a regular. `gymPicks` decides it once per request, for the whole gym, and returns the answer as `shownToViewer` on every pick:

- **Signed out:** true.
- **Signed in:** true while the climber has ticks at this gym on fewer than 3 distinct days (`GYM_PICKS_FAMILIAR_DAYS`), false from the 3rd day on. A newcomer keeps the picks through their first two sessions; a regular never sees them. A climber who knows a Kilter elsewhere still gets a new gym's Kilter picks. Dismissing the section is the app's job.

A tick is at this gym when its `board_id` is a board now on the gym (`user_boards.gym_id`) and not deleted, any of the gym's boards, not only the picked ones. A board merge moves the merged-away board's ticks to the surviving board (`mergeLockedBoards`), and a tick logged later against the merged-away board follows the merge to the survivor, so those ticks still count. Ticks at other gyms do not count, nor ticks without a board: most imports carry none, so an imported logbook makes nobody a regular. An import that does carry one of the gym's boards counts like any other tick.

`board_id`, not `reporting_gym_id`. `reporting_gym_id` records the board's gym when a native tick was accepted, but only for ticks logged since that column was added, never for imports, and no index leads with it; reading it would scan the climber's whole logbook. `board_id` is set on every tick logged on a board, and `boardsesh_ticks_board_user_idx` (board_id, user_id) answers "this climber on this board" in one descent per board. The cost of the choice: a board that moves to another gym takes its ticks' history with it, so a climber can count as a regular at a gym where they climbed that board before it moved. That is rare and errs towards hiding the picks.

A day is the day the app files the tick under (`tickDay` in `profile-summary/tick-facts.ts`): the reported day for a day-precision tick, otherwise the UTC date of `climbed_at` (a `timestamp` without zone holding UTC, so the session time zone never shifts it). The profile and the year recap file ticks under the same day. Because it is the UTC date, a session that crosses UTC midnight (late afternoon on the US west coast, morning in eastern Australia) counts as two days; at worst a newcomer stops getting picks one session early.

The read is one statement per request, whatever the number of picks (`readIsGymRegular` in `gym-picks-newcomer.ts`). It takes the gym's live boards (at most 50, `GYM_PICKS_BOARD_SCAN`, through `user_boards_gym_idx`), then walks `boardsesh_ticks_board_user_idx` for the climber on those boards: each step takes the first tick on a day not found yet, at most 3 steps, each reading at most 200 entries (`GYM_PICKS_TICK_PROBE`). A climber whose walk stops short of 3 days gets one more probe of the same index at offset 199: one with 200 or more ticks at the gym counts as a regular however few days they span, which keeps the walk bounded. It runs in a read-only transaction under a 2-second statement timeout (shared with the staff fit count when the viewer is staff). EXPLAIN on 2.1M synthetic ticks (a 5-board gym with 100k ticks of its own) with the production indexes: 20 buffers for a regular, 43 for a newcomer, 55 for 250 ticks on one day, all through those two indexes. Signed out, nothing is read.

Staff get their own answer too, from their own ticks: staff with 3 days at their gym see every pick, marked for newer climbers.

## When a board leaves a gym

Handled the way the grade comparison collection is:

- **Detach, delete, move to another gym, account deletion:** nothing writes to `gym_featured_playlists`. The read keeps only boards that are live and still on this gym, so the pick disappears at once. Because the row holds `gym_id`, a board that moves to another gym never carries a pick there. The next save replaces the gym's rows and drops it for good. A board that comes back to the gym before then brings its pick back.
- **Board merge** (`mergeDuplicateBoards`): picks on the merged-away boards move to the surviving board and keep their place; a list the survivor already has is not doubled; every other row of the merged-away boards is deleted. A merge never adds picks to a gym, so it cannot take a gym over the 50-pick guard.
- **Gym merge:** picks stay on the merged-away gym's row and stop showing. Staff pick again on the surviving gym.

## The flag

`gym-picks` is read per person: the backend asks PostHog for the staffer's `users.id` (`createPersonServerFlag`, as `logbook-import-onboarding` and `cnc-packs` do), `FEATURE_FLAG_OVERRIDES` decides it on or off, and it fails closed. It gates `gymPickOptions` and `setGymPicks` with the error `GYM_PICKS_CLOSED` ("Gym picks aren't open to your gym yet."). `gymPicks` never reads it. Target it by `distinct_id` only.

The flag is on at 100%, so all gym staff can set picks. Turning it off stops changes without hiding picks: gyms keep and show the picks they already have, and nobody can change them.

The app has its own kill switch, `gym-picks-kill`, that hides every surface, and reads `gym-picks` itself to decide whether staff get the + card and Edit (see "The app").

## The app

The gym page shows "New here?" under the gym's name, above Start here (slice 2b). Code: `packages/mobile/src/components/gym-page/GymPagePicks.tsx` (the read, who sees what, the taps), `gym-picks-section.ts` (the rule as a pure function), `packages/mobile/src/components/gym-picks/GymPicksShelf.tsx` (the shelf, shared with Climbs), `AddGymPickCard.tsx`, and `packages/mobile/src/lib/gym-picks/` (the tap, the dismissal store, the flags, the editor link). The document is `GET_GYM_PICKS` in `packages/shared/graphql/src/operations/gym-picks.ts`.

- **Cards:** the Discover cards on a horizontal shelf, 160 pt on the gym page (104 pt on Climbs). Each cover draws the list's grade band and its first climb on the pick's own board; the line under the title gives the climb count.
- **Climbers** see the section only when the read returns picks for them. The caption reads "Chosen by the {gym} team." A ✕ in the header hides the shelf for that gym on every surface (MMKV `boardsesh-gym-picks-dismissed-v1`, key `gymPicksDismissed:{gymUuid}`, through `useGymPicksDismissed`) and says "Hidden. Bring it back from the ⋯ menu." The gym page's ⋯ menu then offers "Show New here? lists" while the gym has picks for them.
- **Staff** (anyone who can edit the gym) see every pick under "New climbers also see these on top of Climbs. You stop seeing them there once you've logged climbs here on 3 days." The 3 is `GYM_PICKS_FAMILIAR_DAYS` written out in the copy, so change both together. With no picks yet the caption is "Only climbers new to this gym see this." With the `gym-picks` flag on they get Edit in the header (while there are picks) and a "Pick a list" + card at the end of the shelf; with no picks the shelf is the + card alone. Edit opens the picks editor (`/gyms/picks?gymUuid=…`, or `/boards/gyms/picks` inside the board picker), the + card the same with `&add=1` (`gymPicksHref` in `gym-page-route.ts`). Staff have no ✕ here; one who hid the shelf on Climbs gets the same "Show New here? lists" row, which brings it back there (`canRestoreGymPicks`). With the flag off, staff see their picks with no + card and no Edit, and nothing when there are none.
- **A tap** (`useOpenGymPick`, shared by every surface): already on the pick's board, the list opens. On another board, the app binds the pick's board the way a tap on a gym board row does (`useActivateBoard`: write, follow, offer the download), says "Switched to {board}", then opens the list. With no board yet, it binds without the toast. The list opens in Discover; from inside the board picker the picker closes onto it.
- **Analytics:** one event, `Gym Pick Opened { surface: 'gym_page' | 'climbs', bind: 'same' | 'switched' | 'bound', position }`, sent on the tap. No ids. See `POSTHOG_INVENTORY.md`.
- **Editor gate:** the editor route (`app/gyms/picks.tsx`, and its board-picker copy) opens only while the kill switch is off and `gym-picks` is on. Otherwise a deep link lands on "Gym picks aren't open to your gym yet." with Back (`GymPicksEditorClosed`).

### Start here

The gym page's staff group "Start here" walks a new gym from boards to picks to the poster: Check the boards, Add opening hours, Pick lists for new climbers, Print your poster, Put the wall on a TV. The rule is `startHereFor` in `packages/mobile/src/components/gym-page/gym-start-here.ts`.

- The group stays until the gym has opening hours and at least one pick. The hours row goes once hours are in, the picks row once there is a pick. The boards, poster and TV rows never keep the group on the page.
- The picks row opens the picks editor on adding a list, like the + card. It needs gym edit access and the editor gate to be open. Where the editor is closed, picks count for nothing and hours alone decide.
- While the picks are loading, or their read failed, the count is null. Then hours alone decide and there is no picks row, so the group never flashes in on a gym that is done.
- The poster row shows only on a gym with a public page (`isShareableGym`) and opens the same web poster as the tools' "Print your poster".

On Tension and Kilter boards the editor's list step says that circuits come across as playlists once the account is linked, and that only public lists can be picked. Both syncs carry the source's public setting over; a JSON import always makes private lists.

The staff guide is the help page `share-your-gym`, which the page's staff help row opens.

### On Climbs

When the bound board belongs to a gym, Climbs heads its list with the same "New here?" shelf on 104 pt cards (slice 4). Code: `packages/mobile/src/hooks/climbs/use-climbs-gym-picks.ts` (the read, the dismissal, the taps), `packages/mobile/src/lib/gym-picks/climbs-gym-picks.ts` (which picks and in what order, as pure functions), `packages/mobile/src/components/climbs/ClimbsGymPicksShelf.tsx` and `ClimbsListHeaderCards.tsx` (the cards above the list).

- **Which picks:** every pick of the gym this viewer would get as a climber (`shownToViewer` and `isVisibleToClimbers`, so staff see what a new climber sees), the bound board's first, then the gym's other boards, each in the gym's order. A tap on another board's pick switches boards with "Switched to {board}" (the shared tap above, `surface: 'climbs'`).
- **The gym's page:** the caption "Chosen by the {gym} team." is a link to the gym page (`onOpenGym` from `useClimbsGymPicks`, pushed on the root stack with `returnTo` Climbs). It is accent text through `ShelfHeader`'s `captionAction`, with its 44 pt target leaning up into the title row so the shelf keeps its height, and 52 pt clear of the ✕ at the trailing edge. A board whose gym is left out of discovery (`gymIsListed === false`, as the board detail sheet's "At {gym}" row) or has no name keeps the plain caption (`boardGymLink`).
- **Hiding:** the ✕ is the gym page's per-gym dismissal: one tap hides the shelf for that gym on Climbs and the gym page, with the same toast. Staff get the ✕ here too. Climbs does not read the picks for a gym whose shelf is hidden.
- **Beside Climb later:** when the climber's [Climb later shelf](climb-later.md#the-shelf-on-climbs) is due too, both draw, Climb later first. Its once a day and its hide are its own; neither changes this shelf.
- **One prompt at a time:** while the shelf shows, the first-connect card, the board reveal tip and the quick-actions tip wait (`resolveClimbsListCues` in `lib/onboarding/climbs-list-cues.ts`, `shouldShowQuickActionsTip`). Hiding the shelf brings the first-connect card back if it is still due. They also wait while the picks' first read is out (`isClimbsGymPicksPending`), and the card is not mounted then: a card that showed for that moment would spend one of its two launches, and the quick-actions tip its only showing. A read that fails, or is paused with no connection, lets them through, and so does a signed-in climber whose id is still unknown while the app is offline.
- **First-connect card on a gym board:** a signed-in climber on a gym board gets the card with no buttons but ✕: "Light climbs on {board}", "Tap a climb, then tap Put on board. Your phone connects to the board then." Put on board starts the connect there by itself (`connectsOnCommit` in `play-drawer/wall-state.ts`). A climber's own board, and every signed-out climber, keep the card with Connect and "This wall has no lights", because a signed-out Put on board does not connect (`firstConnectCardPresentation` in `lib/onboarding/first-connect-card-presentation.ts`). Only the card's words and buttons change; when it shows and how it connects do not.

## On www

`www.boardsesh.com/gym/{slug}` shows the same "New here?" section, so a newcomer who scans the gym's poster without the app sees the picks there. It sits under the gym's buttons, above the board list.

Code: `packages/web/app/gym/[gym_slug]/gym-page-picks.tsx` (the section), `gym-page-picks-logic.ts` (which picks and what each row says, as pure functions), `fetchGymPicks` in `gym-page-data.ts` (the read). The document is `GET_GYM_PICKS_FOR_PAGE` in `packages/shared/graphql/src/operations/gym-picks.ts`: the list's name, climb count and grade summary, the board's name and the two flags, without the cover climb or the switcher board the app's cards need.

- **Which picks:** only rows with `isVisibleToClimbers` and `shownToViewer` both true, on a board the page itself lists (a board type behind a visibility flag drops out), in the gym's order. The page never shows a "Private now" row, so staff who are still new to the gym see what a new climber sees; staff with ticks on 3 or more days get `shownToViewer` false, like any regular, and no section.
- **Who reads:** a signed-in viewer reads uncached with their own token, since the gym page HTML is rendered per request and no shared cache holds it; a signed-in regular gets no section, as in the app. A signed-out read has no visitor address on it (the web server makes it), so every signed-out render of every gym would share one anonymous `gymPicks` bucket of 30 a minute. Signed out, the read goes through the web's data cache instead (`createCachedGraphQLQuery`, keyed on the gym uuid, 60 seconds): the answer is the same for every signed-out visitor, so the bucket is spent once per gym a minute. The page's signed-out `gymBoards` read is cached the same way, since the picks are filtered against it. A failed read is never cached.
- **Rows:** the list's name as a link to its public page (`/playlists/{uuid}`), then the board's name, the climb count and the grade band (`resolvePlaylistGradeBand`, one grade when both ends match). No cover art.
- **Failure:** the read has its own catch, like every section of the page. An older backend without `gymPicks`, a rate limit (`RATE_LIMITED`) or a timeout renders no section and the rest of the page, and the next view tries again.
- **No dismissal and no event.** The ✕ and `Gym Pick Opened` are the app's. A tap is an ordinary page view of the list.
