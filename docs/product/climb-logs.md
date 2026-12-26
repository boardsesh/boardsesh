# Everyone's logs on a climb

How `climbLogs` answers "who has logged this climb, what did they say, and who
climbs like me". Code: `packages/backend/src/graphql/resolvers/social/climb-logs.ts`,
`climb-log-query.ts`, `climb-log-social.ts` and `shared-sends.ts`.

## The rule

The list starts with everybody. Followed climbers, notes and climbers like you are
marks and sections on that list, never a filter that is on when it opens. 84% of
climbers active in 30 days follow nobody (replica, 2026-12-24), so a list that opens
on followed climbers opens empty.

## Reads

- **A page of logs.** Newest first, keyset cursor. `latestPerClimber` gives one row
  per climber: their newest log that passes the filters. A note can sit on an older
  log, so notes are read with `withNotes`, not by picking them out of the plain list.
- **`climberCount`.** Climbers, not logs, with the same privacy rules and filters as
  the page. First page only. It has a 2 s limit, and is null when it fails.
- **`likeMe`.** Climbers on this climb who share sends with the caller, most first, at
  most 50, no cursor. `sharedSends` is set on this read only. A client that wants
  "14 shared sends" on another row looks the climber up in this answer.

`climberCount` and the social fields each cost a statement, and only when the client
selects them. Apps from before these fields pay nothing.

## Likes and replies

A log is a `tick` in the shared vote and comment tables: `vote`, `addComment`,
`comments`, and the `vote_on_tick` / `comment_on_tick` notices to the climber who
logged it. `upvotes`, `userVote` and `commentCount` on each row save a request per
row. Replies have an audience of their own, so `commentCount` counts the ones the
caller may read, which is also what the thread shows.

A log and the climb videos on it have one conversation: `upvotes`, `userVote`, `commentCount` and the answer of `comments`
have the likes and comments on both in them, for whoever can watch the videos. What that means for a like, a
reply and a deleted video is in
[video-comments.md](video-comments.md#one-conversation-with-the-log).

The note on a log is the climber's own (`updateTick` with `comment`). A reply is a
comment on the log. They are different rows and never merged.

## Videos on a log

A video is on one log of its climber, and both have one audience. How a video gets its log, and how it moves to
another, is in [hosted-beta.md](../operations/hosted-beta.md#posting-a-video-from-a-climb).

Deleting a log with videos asks first, and the question says how many go with it. The phone sends
`deleteTick(withVideos: true)` only for a log that the question counted videos on. When the phone couldn't count them,
the question doesn't mention videos and they stay with the audience they had, on another log of the climb when one fits.

## Shared sends

Two climbers share a send when both logged a flash or send on the same climb of the
same board, at any angle.

The ranking is counted per climber and board, kept in Redis for 12 hours, and holds
500 climbers. Each climb page is matched against that list. Ranking everybody on one
popular climb per page read 127,000 buffers for a climber with 656 sends.

| Climber's sends on Kilter | Buffers | Time in memory |
| --- | --- | --- |
| 15 (median) | 3,900 | 25 ms |
| 165 (9 in 10 have fewer) | 79,400 | 283 ms |
| 1,000 (99 in 100 have fewer) | 32,500 | 840 ms |
| 2,300+ (newest 1,000 compared) | 33,800 | 381 ms |

Measured on the homelab replica on 2026-12-24, one climber each. Cold times are not
measured; a cold page has cost 30 ms and more ([query costs](../operations/postgres-query-costs.md)).
So the read has a 5 s limit, then compares the newest 100 sends instead. A list cut
short like that is kept for ten minutes, not 12 hours. At most two lists are built at
once per process, and a third climber waits up to 2 s.

Whatever fails here, in `climberCount` or in the likes and replies, the logs still
load: an empty section, no count, or zero likes.

A climb is matched on the uuid the log carries. Two of 660,000 sends sat under a uuid
merged into another climb (replica, 2026-12-24), and those are not matched.

Privacy:

- A log its author keeps to followers or to themselves is not counted. A count made
  before they hid it can stand for up to 12 hours. It is a number, and the hidden log
  itself disappears at once.
- A private climber is listed only for people they let follow them. This is checked
  again on every read, so going private or removing a follower takes effect at once.
- Somebody else's draft is never compared, so a log on it cannot show who sent it.
- A row still needs a log on this climb that the caller may read.
- Spray walls have no shared sends. All walls are one board type, so a count would
  add up sends from walls where that climber asked not to be named.

## In the app

The player's Climbers card and its Everyone list are the readers. What each shows is in
[the logbook screen doc](../mobile/screens/19-logbook.md#the-players-climbers-card).

- **An app talking to an older server.** GraphQL refuses the whole document over one
  unknown field. The app then asks with the older document, and shows no likes, replies,
  count or "Climb like you". It remembers the refusal for 15 minutes, so the refused
  document is not sent once per climb (`climb-logs-support.ts`). A server with no
  `climbLogs` at all gets no Climbers section.
- **A like is a toggle on the server.** `vote` takes back a like when it is sent again. The
  app therefore says which way the tap meant it. When the answer is the opposite, because
  the heart on screen was stale, it sends the vote once more. A second tap while the first
  is on its way does nothing.
- **One log, several places.** A log can be on the card, in the list at each filter, in
  "Climb like you" and on your own Logbook card at once. A like or a reply is written into
  all of them (`tick-social-cache.ts`). It costs no request: a list that does not hold the
  log is not touched, one that does stays as old as it was, and a page still loading gets
  the change when it lands (`patch-query-data.ts`). A like or a comment on a video of that log
  [goes the same way](video-comments.md#on-a-log), through `one-conversation.ts`.
- **What asks for the logs again.** Saving, editing or deleting your own log, so your row
  never shows an old note. Following, unfollowing or a follow request said yes to at once,
  because a private climber's logs are there only for the people they let follow them.
- **Videos on a log.** A log with a video shows
  [a small picture](../operations/hosted-beta.md#the-picture-on-a-log), taken from the
  climb's list of videos, so the logs themselves say nothing about them. The app draws it
  only next to a log by the climber of the video, and never on an anonymous row.
- **Your own log.** It is never in the list and never in the count, on the app's side:
  the server counts you, and the app takes one off when your row is on the first page.
- **Anonymous on a spray wall.** The author id is made up for each log and the name is
  missing. Such a row has no profile, no follow button, no heart and no thread. The
  shared comment tables know nothing of that anonymity: a reply from that climber would
  carry their name. An unnamed climber who is not anonymous looks the same here and is
  treated the same.
