# Profile activity

A public profile shows totals and recent climbs without a login. Sign in to
read older public entries. A private profile requires an approved follow for
history. A private account's public share can still be opened directly. It
does not place the log in a stranger's discovery feed or Climbers list.
Followers and Only me entries keep their own audiences.

| Reader | Profile logbook | Sessions on the profile |
| --- | --- | --- |
| Guest | Newest 20 eligible public entries on a public profile | Open an independently shared session from its link |
| Signed in | All public entries on public accounts, in pages | Listed, readable sessions |
| Approved follower | All eligible public and Followers entries, in pages | Listed, readable sessions |
| Owner | Own history, including Only me | Own sessions |

The guest preview is picked once across board types before applying the page
cursor, search, date, grade, status, setter or layout. The same rule applies
to named sends, benchmark examples and synthetic daily groups. Chart totals
use the existing summary window of up to 20,000 eligible entries. A chart
request needs no raw history in the browser or app. Guest Progress charts
accept preset timeframes. Custom dates and angle filters require sign-in.
Public first-ascent credit pairs the name and date of the earliest send the
viewer can read, including a send without a note.

## How the lists differ

- Discovery feeds show the reader's own entries, entries by approved follows,
  and eligible entries with a public author's nonblank note or a publicly
  watchable attached beta video. A reply is never an author's note.
- [Climbers on a climb](climb-logs.md) requires sign-in and also recognizes
  50 shared climbs or three verified days at the same place.
- [Session membership](privacy.md#session-members-see-each-other) only widens
  access inside that session. Its feed card, a profile or a climb list gets
  no extra access.
- [Public beta](../operations/hosted-beta.md#enabling-public-beta) can be
  watched independently from a private profile. A restricted log, its
  conversation and its board details retain their own access rules.

## Reading a logbook

`userTicksPage` accepts `userId`, an optional `boardType`, `first` from 1 to
100 (default 50) and the previous `nextCursor` as `after`. Each page checks
current access.
Tied times use the tick id for stable ordering. The result omits provider ids,
sync timestamps and session links. A guest at the end of the preview sees
`requiresSignIn` when more public entries exist. The filterable
[flat and grouped feeds](logbook-sessions.md) use this flag too.

## Activity budgets

Yoga HTTP and WebSocket queries use the same Redis ledger. Network keys use
the trusted visitor address. Account keys span devices. A network serving
many signed-in readers has ten times the account allowance. An alias consumes
a request and a slot, and repeated records in the result count each time.
The response must fit the remaining uncompressed byte and record allowance
before delivery.

| Reader | Fields per minute | Records per minute | MiB per minute | Records per UTC day | Distinct profiles in ten minutes | Concurrent fields |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Guest | 30 | 300 | 2 | 3,000 | 10 | 4 |
| Account | 120 | 1,200 | 8 | 12,000 | 60 | 12 |
| Guest, player | 60 | 600 | 4 | 6,000 | 10 | 8 |
| Account, player | 360 | 6,000 | 24 | 60,000 | 60 | 18 |
| Guest, older Progress | 30 | 300 | 2 | 3,000 | 10 | 12 |
| Account, older Progress | 120 | 25,000 | 24 | 50,000 | 60 | 12 |

The distinct profile count spans all rows of this table for the same reader,
including guest chart queries. The other counters are separate so a ten-board
Progress read or a busy player cannot use up the ordinary feed allowance.
Only documents containing exclusively `userTicks` during compatibility, or
exclusively `climbLogs`, `followingClimbAscents`, `climbVideos` and `betaLinks`,
get their respective limits. Mixed reads use the ordinary limit. Per-operation
caps also apply. Signed-in `climbLogs` allows 180 calls per minute. A test
with 40 climbs and three Climbers sections plus a beta list per climb uses
160 fields and 4,000 rows. This is a simulated request mix.

A limited query returns `RATE_LIMITED` and `retryAfterSeconds`. A missing
ledger returns `SERVICE_UNAVAILABLE`. Owner history uses a separate local
request limit. Aggregate charts and owner sync and export paths remain
available. Redis reconnects with a maximum five-second interval. Aggregate-only
charts keep their local limit during an outage. Offset-based discovery stops at offset 1,000. Follow normal
cursors for signed-in profile history.

## Rollout

1. Deploy the schema and backend first. Check Redis connectivity from each
   backend and exercise both transports with test accounts.
2. Ship the Progress and logbook clients. Follow the
   [maintenance process](../operations/mobile-ota-maintenance.md) for the
   current store runtimes after the shared change lands on main.
3. Set `LOGBOOK_CLIENT_ROLLOUT_AT` to the UTC timestamp when both updates
   are available. Without a timestamp, compatibility stays open. A malformed
   timestamp closes it. The grace period ends after 14 days.
4. During compatibility, the old `userTicks` request can read a complete
   guest preview only when it contains all the public history. Signed-in
   nonowners get at most 2,500 entries per board. The owner’s legacy chart
   request has a separate 20,000-row ceiling per board. Installed clients
   without group continuations can read complete grouped pages up to 2,500
   entries for their own logbook and 1,000 for other profiles during the
   grace period. Owners keep this allowance after the deadline. Overflows
   and retired nonowner `userTicks` requests return `UPDATE_REQUIRED` so a
   partial result cannot be mistaken for a total.
5. Check the per-minute `[Activity] Read quota` summaries for refusals,
   unavailable reads and old clients. To reopen bounded compatibility, clear
   the rollout timestamp. Keep the public video notice and activation on
   their [separate schedule](../operations/hosted-beta.md#enabling-public-beta).
