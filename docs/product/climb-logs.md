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
  the page. First page only.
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

The note on a log is the climber's own (`updateTick` with `comment`). A reply is a
comment on the log. They are different rows and never merged.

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
So the read has a 5 s limit, then compares the newest 100 sends instead, and at most
two lists are built at once per process. Whatever fails, the answer is an empty
section, never an error on the climb's logs.

Privacy:

- A log its author keeps to followers or to themselves is never counted.
- A private climber is listed only for people they let follow them.
- A row still needs a log on this climb that the caller may read.
- Spray walls have no shared sends. All walls are one board type, so a count would
  add up sends from walls where that climber asked not to be named.
