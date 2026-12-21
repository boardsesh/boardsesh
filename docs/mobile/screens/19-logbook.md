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
- `climbLogs` / `GET_CLIMB_LOGS` -- Everyone's logs on a specific climb, newest first, 1 to 50 per page with a keyset cursor. Optional filters: angle, notes only, sends only, one row per climber, and (signed in) leaving out your own logs and the people you follow. Public, 60 requests a minute.
