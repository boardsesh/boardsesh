# Logbook sessions

The Logbook groups a climber's ticks under the session they were logged in
(epic #8761). This page is the backend contract. The app side lands in later
slices of the same epic.

## What the feeds send

`userAscentsFeed` and `userGroupedAscentsFeed` are still paged by tick (offset,
20 a page), and filters, search and sort work as before. Two fields were added.
Both are additive, so older apps that do not ask for them see no change and the
server does no extra work for them.

- `AscentFeedItem.sessionId`: the session the tick was logged in, or null.
- `AscentFeedItem.importedFrom`: the service the tick was imported from, as a
  board type, on the climber's own logbook only. Aurora pulls and Aurora JSON
  exports give the tick's board type (`kilter` or `tension`), a Kilter
  PowerSync pull gives `kilter`, a MoonBoard export gives `moonboard`. Null for
  a tick logged in Boardsesh and for every other viewer. The app labels a day
  group "Imported from …" only when its ticks carry this.
- `sessions: [LogbookSession!]!` on both results: one summary for each distinct
  session among the page's rows, newest last tick first.

A row has a `sessionId` exactly when the page carries a summary for it, and the
page carries no summary without a row: the app marks a session's rows complete
from its summary, so the two always match. Rows without one (no session, or a
session the viewer may not see) fall into the app's day groups.

`LogbookSession` fields:

| Field | Meaning |
| --- | --- |
| `sessionId` | The session's id |
| `origin` | `explicit` (someone pressed Start) or `inferred` (built from a run of ticks) |
| `isLive` | True only on the climber's own logbook, for an explicit session that has not ended. Legacy permanent sessions are never live |
| `viewerCanEdit` | True when the viewer created the session, `updateSession`'s rule. An inferred session is created for its climber. The app offers Rename and Edit only when it is true |
| `name` | The session's name, if it has one |
| `firstTickAt`, `lastTickAt` | The climber's first and last counted tick, ISO 8601 UTC with milliseconds |
| `durationMinutes` | Minutes between them; null when both fall in the same minute |
| `boardTypes` | Board types of the counted ticks |
| `wallLabels` | Each counted tick's wall as its row reads it, deduplicated and sorted: the board's name where the row may name it (`boardDisplayName`, `boardIdentityVisibleCondition`), else the climb's layout (`getLayoutDisplayName`). No angle, so one wall at two angles is one label |
| `participantCount` | Climbers with a tick the viewer may see in the session, this climber included |
| `climbCount` | Distinct climb + angle + mirror |
| `tickCount`, `totalSends`, `totalFlashes` | Counted ticks; sends include flashes |
| `hardestGrade`, `hardestDifficulty` | The hardest send by the grade the row shows (logged, else consensus). Null with no send |
| `upvotes`, `commentCount` | High-fives on the session, and its comments the viewer may read |

## The numbers are whole-session, not per page

Totals cover every counted tick in the session, whatever page it is on and
whatever filter is set. A 300-tick session sends the same summary on its first
page and its fifteenth. Under a filter the app derives "3 of 12" from the rows it
has loaded; the server sends no filtered count.

## Privacy rule

A session id is its invite link, so it is handed out only where the Sessions
feed already hands it out.

1. The climber reading their own logbook gets the id of every session their
   ticks are in.
2. Any other viewer, signed in or not, gets an id only when
   `listedSessionCondition` passes for them: the session's own audience without
   the unlisted link, plus its host and anyone who joined it. A private or
   unlisted session they did not join gives `sessionId: null` on the row and no
   summary, so its name and numbers never reach them. The climber's account
   must also let the viewer see its activity (`userActivityVisibilityCondition`,
   the check that empties a private account's Sessions feed for a non-follower):
   a private account can make one tick public, and that tick shows on its row
   without a session.
3. Counts include only this climber's ticks that the viewer may read, through
   the same conditions the feed rows use (`buildAscentTickConditions` and
   `buildAscentClimbConditions` with no filter): the tick author's audience, the
   climb's draft and listing rule, the spray wall rule, and Aurora twins counted
   once. A crewmate's ticks and hidden ticks are never counted.
   `participantCount` is the one crew number; it counts climbers, not ticks,
   under `sessionTickVisibleCondition`, the rule the session card's participant
   list uses.
4. `exportId` is never read or sent.
5. Only a signed-in caller counts as a viewer for these checks.

## Videos on a session card

`SessionFeedItem`, the card in `sessionGroupedFeed` and `crewFeed`, has `videos`
(at most 3, newest first) and `videoCount` (all of them). They are the hosted
videos on the logs that the card counts: of the session, of one climber's day on
a daily card, of one climber or board where the feed is for one. A video on no
log is on no card.

- `climbVideoWatchableCondition` and `climbVideoLogCondition` decide for each
  viewer, so the log's audience, blocks, reports, take-downs, hidden climbs and
  private walls hold here too. `videoCount` never counts one they can't watch.
  Climbers still find their own hidden video on their own card, as on their log.
- A card that doesn't name a climber leaves out their videos and doesn't count
  them. That is the board's own feed, for a climber who stays anonymous on
  other people's boards.
- With `climb-video-watching` off for somebody, they get `[]` and 0.
- A query that selects neither field costs no video query (`asksForCardVideos`).
- `posterUrl` is the small cover (400 pixels on the short side), as in every list
  of videos. `largePosterUrl` is the encoder's full-size one, for a cover that is
  drawn across a card. One signature covers both, and only `GetCrewFeed` asks for
  the large one.
- One query per page finds the videos, on the primary like every other list of
  videos, and `listVideos` reads the ones to show. The code is in
  `packages/backend/src/graphql/resolvers/social/session-feed-videos.ts`, its
  tests in `session-feed-videos.test.ts`.
- **In the app** `SessionVideos.tsx` draws them on Home's cards, see
  [Home](../mobile/screens/02-home.md#videos-on-a-session-card).
  `refreshVideoLists` in `packages/mobile/src/lib/climb-videos/video-lists.ts`
  invalidates `['crewFeed']` too, or a video that was deleted, reported, moved or
  taken down would stay on its card. `refreshHostedLists`, which a failed like
  and an attached link use, leaves the feed alone. The links to the covers work
  for one to two hours after the answer, so `crew-posters.ts` asks for the feed
  again once its first page is an hour old: as they come back to Home, or when a
  still does not load.
- Only the `GetCrewFeed` document asks for them. An app update waits for the
  backend, see [publish ordering](../operations/mobile-ota-updates.md#publish-ordering-an-ota-must-not-outrun-the-backend-schema).

## Cost

After the page query, six batched reads, each an indexed `IN (…)` over the
page's ids: tick → session, the gate, then in parallel the aggregate, the
participant count, high-fives and comments. They run only when the query
selects `sessions`, a row's `sessionId` or a row's `importedFrom`. The first
read also returns each page tick's origin, which is all `importedFrom` needs.

## Where the code lives

- `packages/backend/src/graphql/resolvers/social/session-summaries.ts` wraps the
  two feed resolvers; it is spread after `tickQueries` in the resolver map.
- `packages/shared-schema/src/schema/logbook-sessions.ts` holds the types.
- Tests: `packages/backend/src/__tests__/logbook-session-summaries.test.ts`.

In the app, the climbs on a session card show the videos of their log under the grade. **Videos** in the
Logbook's view options turns that off. See
[the picture on a log](../operations/hosted-beta.md#the-picture-on-a-log). They also say how many likes and
comments that log has ("2 likes · 1 comment"), which **Likes and comments** turns off. The likes and
comments in the header are the session's own.

Imported ticks still arrive without a session until the importers reconcile
inferred sessions; see [inferred sessions](../data/inferred-sessions.md).
