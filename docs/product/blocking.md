# Blocking another climber

Issue [#9075](https://github.com/boardsesh/boardsesh/issues/9075). The buttons and the "Blocked climbers" screen are [#9077](https://github.com/boardsesh/boardsesh/issues/9077).

One climber blocks another, and from then on neither finds the other in Boardsesh. The rule works both ways from one block. Nobody else notices anything: other climbers and signed-out readers see both accounts exactly as before.

The person who is blocked is never told. Whatever they try, they get the answer a private or missing account gives today.

A block is not a report. It is between two people and no admin hears of it, while [a report](climber-reports.md) goes to the admins and hides nobody. Somebody you block can still be reported.

## What a block does

1. **Hides each from the other.** Logs, beta links, comments and replies, playlists, sessions, search results, follower and following rows, notifications and the profile itself.
2. **Stops them reaching each other.** Neither can follow, comment on, reply to, vote on or notify the other.
3. **Takes back what they held of each other, both ways, in the same transaction:** follows, waiting follow requests, follows of each other's setter names, membership of and waiting asks for each other's boards, and the notifications about those. Blocking somebody again does this once more.

Lifting a block brings back what was only hidden: a comment, a log, an old notification. It restores nothing the block took back. The two start over as strangers.

**Climbs stay public.** A published climb is in the catalogue for everyone, with the setter name printed on it. Across a block it links to no account: `Climb.userId` is null and the setter page shows no profile.

**A board and a gym are places.** They stay open, without the name of an owner who is on the other side of a block.

**A session belongs to its host.** A block closes it to the other climber, unless they already joined it. A session both climbed in is part of both histories, and dropping somebody out of a live crew would tell them who blocked them. They stay in it, unnamed to each other.

## The API

Schema in `packages/shared-schema/src/schema/user-blocks.ts`, operations in `@boardsesh/graphql/operations/user-blocks`.

| Field | Answer |
| --- | --- |
| `blockUser(userId)` | `true`, also when they were already blocked. Yourself: `BAD_USER_INPUT`. An unknown account, or one that blocks you: `NOT_FOUND`, the same error a missing profile gives. One more than 1,000: `BLOCK_LIMIT_REACHED`, "You can block up to 1,000 climbers. Unblock one first." |
| `unblockUser(userId)` | Always `true`, so it never says whether there was a block. It lifts only your own. |
| `blockedUsers` | Everyone you block, latest first. Never who blocks you. |
| `PublicUserProfile.isBlockedByMe` | Whether you block this person. |

The two mutations share one limit of 30 a minute. None of this depends on `BOARDSESH_PRIVACY_ENABLED`: blocking is a safety control and has to work wherever climbers can reach each other.

The two sides open the same profile and get different answers. The person who blocked still gets the name, the picture and `isBlockedByMe: true`, with no activity and zero counts, so they can lift the block from there. The person who is blocked gets `null`, as for an account that does not exist.

## How it is read

`user_blocks` (`packages/db/src/schema/app/user-blocks.ts`) holds one row per block: `(blocker_id, blocked_id)` as its key, and an index the other way round. One row hides both from each other, so every read asks from both ends.

`notBlockedCondition(userIdColumn, viewerId)` in `packages/db/src/queries/privacy/blocks.ts` is the rule. It is already inside:

- `userActivityVisibilityCondition` and `contentVisibilityCondition` (`privacy/account.ts`),
- the session half of `resourceAccessCondition` (`privacy/resources.ts`),
- the two rules that name people who share a board or a session (`privacy/session-members.ts`).

**Adding a surface.** If it uses one of those, there is nothing to do. If it shows people without asking about their privacy, or adds an exemption with `OR`, put `notBlockedCondition` in its `WHERE`, before the page and the count. For one pair of ids use `isBlockedBetween`, and for a profile opened by its id `blockStanding` (both in `packages/backend/src/services/block-checks.ts`). Then add it to the table below and to the tests.

- **A number of comments** goes through `countComments` (`packages/backend/src/graphql/resolvers/shared/comment-counts.ts`) with the rule its thread is read with. A count above what the thread shows tells somebody that a comment was hidden from them.
- **A write that gives one climber something of another's** (a follow, a place on a board) starts its transaction with `lockReachableAccount` (`packages/backend/src/services/user-blocks.ts`), before any row lock. It takes the lock `blockUser` takes. Without it, a block at the same moment sees nothing to take back, and the grant outlives it.
- **A list in the app whose rows are people** (what they wrote, logged or did) needs its query key in `LISTS_OF_PEOPLE` (`packages/mobile/src/lib/user-blocks/their-rows.ts`). A block takes their rows out of the answers the phone already has, because without signal those stay on screen.

### What it costs

The list of people is an uncorrelated subquery, so PostgreSQL builds it once per statement with two index probes and compares each row with an array in memory. For somebody in no block that array is empty. A signed-out read never names the table.

Measured on a seeded test database with 2,000 climbers, 29,000 ticks, 3,000 sessions and 20,050 blocks. For each feed, its slowest statement ran 11 times with the rule and 11 times with the rule swapped for a constant, turn by turn, under `EXPLAIN (ANALYZE, BUFFERS)`. Median time, for a viewer in no block:

| Feed | Without the rule | With it |
| --- | --- | --- |
| Session cards, everyone (`sessionGroupedFeed`) | 1,619 ms | 1,788 ms |
| Session cards, people you follow | 2,170 ms | 2,267 ms |
| Crew feed | 2,309 ms | 2,375 ms |
| Everyone's logs (`globalAscentsFeed`) | 2,343 ms | 2,380 ms |
| Activity feed | 5,156 ms | 5,070 ms |

The fastest of the 11 runs differ by less than 5% either way, which is what two runs of the same statement differ by here. A viewer in 50 blocks looks the same. The rule reads four pages more per statement, and every scan of `user_blocks` in the plans ran once or never, none of them per row. The test database is much slower than production in both columns, so only the comparison means anything.

The array is as long as the reader's list, which is why one account can block at most 1,000 people (`BLOCK_LIMIT`). How many people block one account has no limit.

Comment counts ask per comment, because a reply also depends on what is above it. Measured the same way, on 20,000 climbers and 204,000 comments, median time for the whole statement:

| Comment count | Before | In no block | In 1,000 blocks |
| --- | --- | --- | --- |
| Your own logbook, 5,000 logs with 3,750 comments | 16 ms | 13 ms | 60 ms |
| Logs on a climb from people you follow, a page of 100 | 0.2 ms | 9 ms | 11 ms |
| A gym with 600 comments | 0.1 ms | 3 ms | 10 ms |
| A gym with none | 0.02 ms | 0.5 ms | 0.4 ms |

## Where it holds

"Shared rule" means the surface asks one of the conditions above and needed no change of its own.

| Surface | Covered | Where |
| --- | --- | --- |
| Profile by id | Yes | `publicProfile` in `social/follows.ts`; `getPrivacyRelationship` in `privacy/follows.ts` |
| Profile stats, percentile, year recap, benchmark progress | Yes: answered as an empty logbook, the percentile as for a private account | Shared rule (tick rules, `canViewUserActivity`) |
| Follow, follow request, approving one | Yes | `requestPrivacyFollow` in `privacy/follows.ts`, under the same lock as `blockUser` |
| Followers and following, rows and list totals | Yes | `social/follows.ts` |
| Search for people | Yes | `social/search.ts` |
| Search for people and setters | Yes, setter names of their account included | `social/search-users-and-setters.ts` |
| Trending and New on a board (`weekOnBoard` and their playlists) | Yes: the climb stays, not marked as by a setter you follow. Climbers you follow who logged it: shared rule | `services/week-on-board/list-sql.ts`, `followed-climbers.ts` |
| Setter page and setter avatars | Yes: the climbs stay, no account is named | `getSetterAccounts` in `social/setter-follows.ts` |
| A climb's `userId` | Yes: null | `climbs/climb-author.ts` |
| New climbs on a layout, listed and live | Yes: the climb stays, under its setter name | `social/new-climb-subscriptions.ts`, `social/new-climb-feed-subscription.ts` |
| Ticks, logbook, ascent feeds, "who you follow logged this" | Yes | Shared rule |
| The climbs an account set (`userClimbs`) | Yes: an empty list. The same climbs stay in the catalogue and under their setter name | `shared/user-climbs.ts` |
| Everyone's logs on a climb, climbers like you, reply counts on a log | Yes: the ranking of climbers like you is cached for 12 hours, and each read asks the rule again | Shared rule (`climb-log-query.ts`, `climb-logs.ts`) |
| Beta links on a climb, on a profile, recent, on a session page, featured on a session card | Yes. On a card another clip stands in | Shared rule (`betaPrivacyCondition`) |
| Videos on a climb, on a profile, by their link | Yes. A link that is already open plays until it runs out, at most two hours | Shared rule (`climbVideoWatchableCondition` in `packages/db/src/queries/climb-videos.ts`) |
| A video of a friend that waits for their yes, and the notices about it | Yes, for the friend. Whoever filmed it keeps it in their own list | `climbVideoOfferedCondition` in `packages/db/src/queries/climb-videos.ts`, `requestNoticeCondition` in `shared/notification-feed-types.ts` |
| The feed of videos across climbs | Yes, also for the pages that are still to come | Shared rule (`climbVideoWatchableCondition`) in `climb-videos/feed.ts` |
| The followed climbers with new videos (`crewVideoRings`) | Yes, and the count leaves theirs out | Shared rule (`climbVideoWatchableCondition`) in `climb-videos/crew-rings.ts` |
| Liking a video | Yes: refused as on a private item | Shared rule (`climbVideoWatchableCondition`) in `services/hosted-beta/likes.ts` |
| Comments, replies, reply counts, the global comment feed, live comments | Yes, with everything under a hidden comment | `shared/comment-privacy.ts`: the exemptions for your own item and your own thread also ask |
| Comment counts on logs, gyms, proposals and videos | Yes: the count matches the thread | `shared/comment-counts.ts`, with the rule of the thread |
| Writing a comment, a reply or a vote | Yes: refused as on a private item | Shared rule (`canReadSocialEntity`) |
| Playlists by author, search, discovery, creators, by link, followed, pinned, gym picks | Yes, also for an editor or viewer of the list. Their role stays, so lifting the block opens it again | Shared rule (`privacy/playlists.ts`) |
| A gym's notice, and reporting it | Yes, except for whoever can edit the gym: it reads as if there were none | `readNotice` in `social/gym-notices/read.ts`, `isBlockedBetween` in `report.ts` |
| A gym's guest Wi-Fi, name and password | Yes, except for whoever can edit the gym: it reads as if there were none | `networkCondition` in `social/gym-guest-wifi/read.ts` |
| Saving gym picks | Yes: a pick its editor cannot see because of a block stays, for the climbers who can | `readPicksBehindBlock` in `social/gym-picks-read.ts` |
| Grade and quality proposals | Yes: the proposal counts, its author is unnamed | Shared rule in `proposals/enrichment.ts` |
| Activity feed, trending, following and global ascents, session cards | Yes | Shared rule |
| Crew feed | Yes | `social/crew-feed.ts`, `social/crew-feed-candidates.ts`: a setter follow finds climbs without an account rule |
| Session detail, summary, workouts, live list, nearby, subscriptions | Yes, except a session both already joined, where each is unnamed to the other | `privacy/resources.ts` and `isShutOutByBlock` in `services/block-checks.ts` |
| Live roster, queue "added by", the Bluetooth holder | Yes: the entry stays, unnamed | Shared rule (`sessionCoMemberCondition`, `redactBoard*`) |
| Board leaderboard, recent senders, hardest send, board history | Yes: unnamed | Shared rule |
| Climbed here today at a gym (`gymToday`) | Yes: not named. They stay in the counts, which are the same for everyone | Shared rule in `social/gym-today.ts` |
| Board by link or in a list | Yes: open, its owner unnamed | Shared rule in `social/boards.ts` |
| Board members and waiting asks | Yes | `resourceAccessRequests`, `approveResourceAccess` and `inviteResourceMember` in `privacy/index.ts`, the invite under the same lock as `blockUser` |
| Asking to climb | Yes: accepted as always, and the owner never hears | `events/board-access-notifications.ts` |
| Board share link | Yes: refused as a dead link | `services/board-share-links.ts`, under the same lock as `blockUser` |
| Friends' boards, serial reveal | Yes | Both need a mutual follow, and a block removes it |
| Gym staff list and gym owner, for a visitor | Yes: unlisted and unnamed | `social/gym-members.ts`, `enrichGym` in `social/gyms.ts` |
| Inbox, grouped inbox, actors, unread count, marking a group read | Yes | `notificationPrivacyCondition` in `shared/activity-privacy.ts` |
| New notifications and pushes, worker and inline writer | Yes: neither stored nor sent | `resolveNotificationActor` in `events/notification-actor.ts`. For a comment on a video `services/hosted-beta/comment-notices.ts`, and `comment-push.ts` right before a push goes out |
| Partner delivery of sessions | Yes | Shared rule; the delivery role may read the two id columns of `user_blocks` |

## Not covered, on purpose

- **Admin and moderation tools.** Boards, gym claims and owners, roles, directory reports, spray walls, partner apps and feedback name everybody. An admin or a community leader can settle a proposal of somebody who blocks them; the proposal itself shows its author as unnamed, as it does for a private account.
- **People who run a gym together.** Whoever can edit a gym sees its owner and its whole staff list. A visitor does not.
- **Gym competitions.** Hosts and judges see every entrant, and the public scoreboard shows the screen names entrants chose for it.
- **A live session both have joined.** It keeps working for both, on the wire too: the queue, the current climb and the head count are shared, and the messages do not say who sent them. A place in somebody's session that was already approved is not taken away.
- **A session a third climber runs.** Both can be in it, unnamed to each other.
- **Numbers.** Votes and likes, sends on a climb, repeats, proposal weights and another person's follower total count everyone. Taking one away would show that somebody is missing. A list's own total does leave them out, so it matches its rows.
- **"Someone reported your climb."** The setter still hears it, unnamed, as when the reporter's account is private.
- **Comments on a public climb.** Both can write under a climb the other set. The other does not see it and is not told.
- **Replies under a hidden comment.** A thread that starts with a comment you cannot read is hidden with it: replies by others, and your own. Yours come back when the block is lifted. Under a private account's comment, replies by others are hidden the same way.
- **`Gym.ownerId`.** An opaque id that the schema promises is never null. No name comes with it.
- **Pages rendered signed out.** The web site's public pages, share cards and the session invite preview read as a stranger. So does anybody who signs out.
- **A feed read from the replica.** The crew feed and the session cards are read there, so a new block reaches them as soon as the replica has it.
- **The climbing data export.** It holds logs, playlists and climbs, not the block list.

## Tests

`packages/backend/src/__tests__/user-blocks*.test.ts`, on real PostgreSQL. `helpers/block-world.ts` holds two climbers who can block each other, a third one, and a signed-out reader. `expectHiddenBetween` asks a surface as all four, before and after a block, selects every field the schema has, and searches the whole answer for the hidden climber, so a leak in a field no test names still fails.

| File | Covers |
| --- | --- |
| `user-blocks.test.ts` | The mutations, the limit, what a block takes back, two people blocking at once, a follow at the same moment |
| `user-blocks-people.test.ts` | Profiles, lists of people, search, setters, following |
| `climb-video-feed.test.ts`, `climb-video-feed-pages.test.ts` | The feed of videos, from both sides, and a block while somebody scrolls |
| `climb-video-crew-rings.test.ts` | The followed climbers with new videos, from both sides |
| `climb-video-viewers.test.ts` | Videos on a climb and on a private wall, on a profile and by their link, from both sides |
| `climb-video-for-friend-viewers.test.ts` | A video that waits for a friend's yes and its notices, from both sides |
| `climb-video-likes.test.ts`, `climb-video-like-notices.test.ts` | Liking a video, the count, and the notice from both writers and in the inbox |
| `climb-video-comments.test.ts` | Comments and replies on a video, and their count, from both sides |
| `climb-video-comment-notices.test.ts`, `climb-video-comment-pushes.test.ts` | The notice and the push about a comment on a video, from both sides, and a block just before the push |
| `user-blocks-content.test.ts` | Logs, profile statistics, beta, playlists, proposals, feeds, leaderboards |
| `user-blocks-conversations.test.ts` | Comments, votes, the inbox, the worker and the inline writer |
| `user-blocks-comment-counts.test.ts` | Every comment count against the thread behind it, and replies under a hidden comment |
| `user-blocks-board-access.test.ts` | An invite and a share link at the same moment as a block, and blocking again |
| `user-blocks-places.test.ts` | Sessions, boards, gyms, moderators |
| `gym-notices.test.ts` | A gym's notice from both sides, and for a colleague of whoever wrote it |
| `gym-guest-wifi.test.ts`, `gym-guest-wifi-reveal.test.ts` | The name and the password of a gym's guest Wi-Fi from both sides, and for a colleague of whoever saved it |
| `gym-picks.test.ts` | A pick kept through a save by a staff member in a block with its author |
