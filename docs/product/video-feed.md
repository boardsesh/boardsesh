# The video feed

Videos from many climbs on one type of board, one after the other, in an order made for the climber who watches. Issue [#9148](https://github.com/boardsesh/boardsesh/issues/9148), part of [#9083](https://github.com/boardsesh/boardsesh/issues/9083). The videos themselves are in [hosted-beta.md](../operations/hosted-beta.md).

The app shows it in two places: [Fresh beta on Home, and the player](#in-the-app).

`climbVideoFeed(boardName, layoutId, angle, first, after)` gives `items`, `endCursor`, `hasMore` and `openForHome`. An item is a video and a `reason`, which the app puts in words itself. A page has 10 videos, or up to 20 when asked.

## The bar

A type of board has a feed once there are **30 videos** on it, from **8 climbers**, **5 of them posted in the last 14 days**. Until then `openForHome` is false and there are no items. Nothing says why, and no numbers are sent.

- Only videos that anybody may watch count, signed out too. Published videos from private accounts count after the [public beta rollout](../operations/hosted-beta.md#enabling-public-beta). A video on a private wall stays out.
- The answer is kept in Redis for five minutes, one yes or no per type of board. Without Redis it is worked out every time.
- It looks at the newest 500 videos at most.
- It is asked on every page. When a board falls under the bar, a feed somebody is in the middle of ends too.
- The numbers are in `bar.ts`. Changing them needs no app update.

## Who sees what

`climbVideoWatchableCondition` decides, as for every other way to a video: blocks, reports, private walls, hidden climbs and take-downs. The [table](../operations/hosted-beta.md#watching-videos-on-a-climb) says who that is. The feed also leaves out the climber's own videos and other types of board.

There is one gate, `onlyWatchable` in `packages/backend/src/graphql/resolvers/climb-videos/feed.ts`. On every page the whole list goes through it, whether a ranker made it or a phone sent it back. What it stops isn't in the next cursor either.

With `climb-video-watching` off for somebody there is no feed for them.

## The order

First everything they haven't watched, then the rest. Both halves have the same five groups, and the newest video comes first in each. A video is in the first group that fits.

| Reason | Which videos |
| --- | --- |
| `TRIED` | On a climb they logged a try on and never a send, at any angle |
| `FOLLOWED` | By a climber they follow |
| `YOUR_LEVEL` | On their layout, filmed within 5° of the angle they ask for, on a climb from three V-grades below the hardest they sent to one above on any board (`resolveGradeBand`; "At your level" uses [the level per board](../data/board-level.md) when a board is selected) |
| `YOUR_LAYOUT` | On their layout |
| `YOUR_BOARD_TYPE` | All others |

- **What they watched** comes from [`climb_video_watches`](../operations/hosted-beta.md#what-a-climber-watched), only that they did and never how. With their history switched off nothing counts as watched.
- **Signed out** there are two groups: the layout, then the board type.
- **Somebody without a graded send** has no level, so that group is empty for them.
- It takes the newest 1,000 videos on the type of board and puts at most 200 in the feed. After those the feed ends.

## Pages

The order is made once, for the first page. The cursor holds what is left of it: the ids in order, each with its reason. So nothing comes twice and nothing is skipped when somebody posts, watches, logs, follows or clears their history in between, or when another ranker is switched on. A new video is there the next time the feed is opened.

A position in the order ("after this video") would not do that. A phone sends what was watched later and by its own clock, logs can be edited and the grade of a climb moves, and any of those moves videos past the place where the climber is.

- A cursor is 4,500 characters at most, and gets shorter with every page.
- It belongs to the viewer, the board type, the layout and the angle. Anything else is `BAD_USER_INPUT` with "Invalid cursor": start again without one. The same goes for a cursor that was cut off or made up.
- It isn't signed, because it opens nothing. Every page asks again who may watch what, and fills up from the rest when something fell out.
- The format and its version are in `packages/backend/src/utils/climb-video-feed-cursor.ts`.

## In the app

Only for climbers who can watch hosted videos (`useClimbVideoAccess()`), and only with a saved board. Home has no scope to pick: it uses the board the climber last selected.

**Home** asks for the first page once that board has loaded (`FreshBetaGate`, `use-video-feed.ts`).

- `openForHome: false`, an error, or a server that doesn't know the question: Home stays as it was, and nothing says why.
- `openForHome: true`: Fresh beta is on by default. A climber who used its switch keeps what they chose, and nothing is asked while it is off. The same goes for a climber who switched every section off ([Home](../mobile/screens/02-home.md#sections)). The default isn't stored, so every launch and every account asks again. While the answer for another board or angle is on its way, the shelf stays as it was. How a default can change while the app runs is in `section-layout-store.ts`.
- A climber who changed anything on Home before this version has a stored switch for Fresh beta, which was off by default then. It can't be told from a choice, so it stays off for them.
- The shelf leads with the videos posted here, then the links to Instagram and TikTok. **Watch all** starts at the first video and a card at its own. A feed without a video for them shows only the links, and no Watch all.
- The title names the board type, "Fresh beta on your Kilter", and never the layout: videos posted here are of every layout of the type. With no board, or on a spray wall, it is plain "Fresh beta".
- Cards are 130×231 (9:16). Under each: the climb and its grade, the climber and the angle, then likes and replies when there are any. The words open the climb; the picture opens the video. The picture is `poster-small.jpg`, 400 pixels on the short side: sharp for a portrait video at 3x, soft for a landscape one, which is cropped to the card.
- Links that are here wait a second at most for the videos (`use-links-first.ts`). When the videos come later than that they go behind the links, so nothing moves under a finger, until the board or the angle changes or they pull to refresh.
- **Watch all keeps the same first page until a refresh:** a pull on Home, a video posted or deleted on this phone, or the app coming back to the front with a page older than five minutes. Then what they watched has moved to the end.

**The player** goes on from the page Home had (`use-feed-videos.ts`). [Swiping](video-swiping.md) works as everywhere else.

- **The reason** is under the names, in the words of `feed-reason.ts`. A reason the app doesn't know shows nothing.
- **One page per end.** The next one is asked for with two videos to go. A page with nothing new on it doesn't ask for another by itself: the last page then has **Try again**.
- **"Invalid cursor"** starts over from the first page, once and with 20 videos. What they have stays where it is, and only videos they don't have yet are added.
- **The last page** says "You're up to date". No **Add video**: that needs a climb.
- It is no React Query list. A refetch would put what they just watched at the end, under their finger.

## New videos on a set of climbs

`climbVideoCounts(climbs)` is not a part of the feed. It says what is new on climbs the app picked itself, such as a climber's projects (issue [#8250](https://github.com/boardsesh/boardsesh/issues/8250)). There is no bar and no order: one answer per climb, in the order asked for, at most 20 climbs. Home uses it for [New beta for your projects](#new-beta-for-your-projects).

| Field | What it counts |
| --- | --- |
| `count` | Videos by others that this viewer may watch |
| `unwatchedCount` | Those they didn't watch yet |
| `newSinceCount` | Those posted after `since`, for example their last try. One posted at that very moment is not new. Without `since` it is `count` |
| `videos`, `newest` | At most 3: those they didn't watch first, then the rest, each newest first. `newest` is the first of those. Signed out or with the history off that is the 3 newest |

- **Who sees what** is `climbVideoWatchableCondition` again, for the counts as for the videos. A video that somebody can't watch isn't in a number either. With `climb-video-watching` off everything is zero.
- **Signed out, or with the watch history off,** nothing counts as watched, so `unwatchedCount` is `count`. An app that wants to say "new" has only `since` then, and what it remembers itself.
- **A merged climb** counts under each uuid it has or had (`climbNames`), and the answer has the uuid that was asked for.
  - `climbVideos` takes no older uuid. So open the climb with `climbUuid` of the video (`videos[].climbUuid`), never with the uuid the app asked with.
  - Two uuids of one climb in the same question both give all of its videos. Each answer is about the climb it was asked for, so nothing is taken out. Show a video id once, and don't add the counts up.
- **`newSinceCount` goes by `posted_at`,** which is set when the upload starts. A video that this viewer could only watch later keeps that time: a friend said yes to it days after, a log was opened to more people, or an admin put it back. When their last try was in between, it isn't in `newSinceCount`. It is in `count`, and in `unwatchedCount` until they watch it. Nothing stores when a video became watchable for somebody.
- `since` needs a time zone. Without one the question is refused.
- The counts and the ids of the newest are one query for all climbs, over `hosted_beta_videos_climb_idx`. For 20 climbs with 20 videos each, half of them asked for by an older uuid, it took 1.4 ms and 5,596 buffers: 50,000 videos, 150,000 climbs and 400 watched, on PostgreSQL 15 with everything in memory. The videos themselves then come from `listVideos`, once for all climbs too.

### New beta for your projects

Home's section, in `packages/mobile/src/components/home/`. [Home](../mobile/screens/02-home.md#new-beta-for-your-projects) has what it looks like.

- **New is unwatched** (`project-beta.ts`). A project whose videos were all watched is not shown, also when they came after the last try. Projects go by their newest unwatched video.
- **Videos gone from this phone,** reported ones and those of a blocked climber, are taken out of the number too, unless they were watched. A video shows once when two projects are one climb by now.
- **It opens by `videos[].climbUuid`,** and the player goes on with the other videos of that climb. What they didn't watch comes first, so the still, the names and Watch are about those.
- **"New" goes away once they watched** (`use-project-beta.ts`). Back on Home the phone sends its looks, and asks again when the server has them. A video they closed before it counted as watched stays new, whatever else they watched.
- **Without a watch history** the server would call everything new forever. The phone then keeps when the newest video was posted at the time they opened a project, for the signed-in account only (`project-beta-seen.ts`). Signing out, Clear and the switch in Settings › Videos forget it. The mark only counts while the server says that nothing was watched. The later of the mark and the last try is `since`, so the number is what came after it.

## Crew rings

`crewVideoRings(first)` gives the climbers that somebody follows who posted a video in the last 14 days, for a row of avatars with a ring around whoever has something unwatched. It has nothing to do with the feed above: no bar, no ranker, no cursor, and videos of every type of board. It is in `packages/backend/src/graphql/resolvers/climb-videos/crew-rings.ts`. The app draws them at the top of Home ([Crew rings](../mobile/screens/02-home.md#crew-rings)).

- **Who is in it:** at most 20 climbers. Those with something unwatched come first, then whoever posted last. Somebody whose videos are all watched stays in, with `unwatchedCount: 0`. Somebody without a video that this viewer may watch isn't in it.
- **Who may watch** is up to `climbVideoWatchableCondition`, in the query that counts and again in `listVideos`. The linked log has its own audience. Blocks work both ways, and counts exclude videos the viewer cannot open.
- **Names** are those of the feed: whoever posted a video is named on it. A climber who goes unnamed on somebody else's Spraywall is named on their video there, as in every list, and `logUuid` stays empty so that nobody can tell which log is theirs.
- **`videos`** has at most five, newest first. When there are more, unwatched ones get the places: with the newest five alone, an older one could keep the ring on and never be there to open. `unwatchedCount` counts all of them, so it can be more than five.
- **`unwatchedVideoIds`** says which of `videos` are unwatched, so an app can start at the first of them. A phone sends what was watched up to 10 seconds late, so back on Home the app sends it at once and asks for the rings again when the server has taken it (`onWatchesSent`).
- **With the watch history off** nothing counts as watched, as in the feed. Everything in the 14 days is unwatched then, `unwatchedVideoIds` has every id in `videos`, and by the server alone the rings would stay on. `videoWatchHistory` tells an app that it is off. The app then keeps a mark on the phone only: per climber the `latestPostedAt` they last opened, in `packages/mobile/src/lib/crew-rings-memory.ts`. It is made with the history on too and doesn't count then.
- **Signed out**, or with `climb-video-watching` off, it is empty.

One query groups the videos and `listVideos` fills them in. It first finds the recent videos of the climbers they follow, and only then checks who may watch: that check is the dear part, and without the `OFFSET 0` between the two Postgres can run it on the recent videos of everybody. It runs in `withSerialPlan`.

Measured with the settings of [What it costs](#what-it-costs): 100,000 videos, 150,000 climbs, 20 videos per climber.

| They follow | One step | Followed first |
| --- | --- | --- |
| 100 climbers | 5 to 7 ms, 5,617 buffers | 5 ms, 6,345 buffers |
| 500 climbers | 59 to 73 ms, 72,580 buffers | 24 to 42 ms, 26,881 buffers |

`hosted_beta_videos_owner_idx` finds a climber's videos and reads the old ones too. Should that get slow, a partial index on `(user_id, posted_at DESC)` for posted, ready videos would read only the 14 days.

## Adding a ranker

A ranker is one file in `packages/backend/src/services/climb-video-feed/` that exports a `Ranker`: a name, and a function from the board and the viewer to at most 200 ids with a reason, best first. `five-groups.ts` is the first one.

1. Write it. Use `isPostedOn`, `isByOthers` and `climbVideoWatchableCondition` in its query, or videos that the gate stops take up places in the 200. A mistake there costs places and never shows somebody a video they may not watch.
2. Read each table of the viewer once, not per video, and stop somewhere on a busy board. Run it in `withSerialPlan`.
3. A new reason goes at the end of `REASONS` in the cursor and into the schema. Installed apps don't know it and show no reason for it.
4. Add it to the list in `rankers.ts`. Its flag is `climb-video-ranker-<name>`, a boolean one per account in PostHog, or that name in `FEATURE_FLAG_OVERRIDES`.
5. Turn the flag on for testers. Everybody else, everybody who is signed out, and everybody while PostHog doesn't answer gets the five groups. The first one in the list whose flag is on wins.

Turning a flag on or off is safe at any time: whoever is scrolling keeps the order they started with.

## What it costs

Measured on PostgreSQL 15 with the planner settings of production (`random_page_cost = 1.1`, no parallel workers, no JIT), everything in memory: 150,000 climbs, 300,000 logs, 5,000 climbers. The viewer has 10,000 logs without a grade of their own, follows 100 climbers, blocks 21 and watched 400 videos. That is a heavy climber.

| Query | When | Of 5,000 videos | Of 50,000 videos |
| --- | --- | --- | --- |
| The bar | Every five minutes per board type | 4.6 ms, 4,701 buffers | 5.2 ms, 4,702 buffers |
| Their level | First page | 23.3 ms, 25,214 buffers | 24.4 ms, 25,214 buffers |
| The order | First page | 15.7 ms, 11,255 buffers | 17.3 ms, 11,192 buffers |
| The gate | Every page | 3.1 ms, 3,281 buffers | 3.5 ms, 3,426 buffers |
| The videos of the page | Every page | 0.7 ms, 406 buffers | 0.8 ms, 404 buffers |

`hosted_beta_videos_feed_idx` serves the bar and the order, which is why ten times the videos cost the same. The check of who may watch is dearer than the sorting, so the query sorts first and checks from the top until it has 200.

## Tests

The app's are `video-feed.test.tsx` (the player), `fresh-beta-gate.test.tsx` and `home-beta-section.test.tsx` (Home), `project-beta.test.ts` and `home-project-beta-section.test.tsx` (new beta for your projects), and `video-feed.test.ts` (pages and reasons), in `packages/mobile/src/`. Stories: `video-feed--*`, `home-beta--*` and `home-project-beta--*`.

On a real database, in `packages/backend/src/__tests__/`:

- `climb-video-climb-counts.test.ts`: the counts per climb.
- `climb-video-feed.test.ts`: the groups, what counts as tried, watched and their level, and who gets to see what.
- `climb-video-feed-bar.test.ts`: the three numbers, and that they say nothing about private videos.
- `climb-video-crew-rings.test.ts`: whose videos, who may watch them, the counts, the order and the limits.
- `climb-video-feed-pages.test.ts`: pages while things change, cursors, the gate against a careless ranker, and rankers on trial.
