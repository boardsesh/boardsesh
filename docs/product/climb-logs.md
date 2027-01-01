# Climbers on a climb

The player's Climbers card and list use `climbLogs` in
`packages/backend/src/graphql/resolvers/social/climb-logs.ts`.
Guests see a sign-in prompt. An older app asking while signed out gets an
empty page with no count.

## The rule

The reader must be able to see both the profile activity and the log under
the [privacy rules](privacy.md).
Another climber's log qualifies when at least one of these applies.

- The reader follows the climber.
- The log has a note from the climber. Blank text and replies do not count.
- The log has a published beta video the reader and the public can watch.
- The two climbers have [50 or more shared sends](#shared-sends).
- This log is from a gym or physical board where the reader has logged on
  three distinct days. The server checks the actual placement of both the log
  and the visits. Guessed boards, imports and hidden places do not count.

The list and count apply these rules before picking the newest log per
climber, sorting or paging. This keeps a qualifying note visible when the
same climber later logs the climb without a note.

## Reads

- **A page of logs.** Newest first, keyset cursor. `latestPerClimber` gives one row
  per other climber, with their newest qualifying log. A note can sit on an older
  log, so notes are read with `withNotes`, not by picking them out of the plain list.
- **`climberCount`.** Counts distinct climbers using the same privacy rules and filters as
  the page. First page only. It has a 2 s limit, and is null when it fails.
- **`likeMe`.** Climbers on this climb who share sends with the caller, most first, at
  most 50, no cursor. `sharedSends` is set on this read only. A client that wants
  "54 shared sends" on another row looks the climber up in this answer.

`climberCount` and the social fields each cost a statement, and only when the client
selects them. Apps from before these fields pay nothing.

## Likes and replies

A log is a `tick` in the shared vote and comment tables: `vote`, `addComment`,
`comments`, and the `vote_on_tick` / `comment_on_tick` notices to the climber who
logged it. `upvotes`, `userVote` and `commentCount` on each row save a request per
row. Replies have an audience of their own, so `commentCount` counts the ones the
caller may read, which is also what the thread shows.

A log and the climb videos on it have one conversation: `upvotes`, `userVote`, `commentCount` and the answer of `comments`
include likes and comments from both when the reader can see both and the link between them. What that means for a like, a
reply and a deleted video is in
[video-comments.md](video-comments.md#one-conversation-with-the-log).

The note on a log is the climber's own (`updateTick` with `comment`). A reply is a
comment on the log. They are different rows and never merged.

## Videos on a log

A published video can be public while its log is restricted. See the publication and linking rules in [hosted-beta.md](../operations/hosted-beta.md#posting-a-video-from-a-climb).

Deleting a log with videos asks first, and the question says how many go with it. The phone sends
`deleteTick(withVideos: true)` only for a log that the question counted videos on. When the phone couldn't count them,
the question doesn't mention videos and they stay with the audience they had, on another log of the climb when one fits.

## Shared sends

A send or flash by both climbers on the same board type and climb counts
once, across angles and merged climb IDs. The climb must still be published,
listed and visible in the catalogue. Attempts, spray walls, duplicate Aurora
rows and the other climber's restricted ticks do not count. The other climber
must allow the reader to see their activity.

The server compares against the people who logged this climb using the
primary database. Simultaneous requests for the same reader and climb share
work only until it finishes. It checks the full overlap on the next request,
so a change of audience can remove a match immediately.

Two comparisons run at once per process. If the read times out, the other
reasons for showing a log still apply and the ranking is empty.

## In the app

The Climbers card and list are described in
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
- **What asks for the logs again.** The app reuses results for the same viewer for
  30 seconds, except spray wall logs which it checks immediately. The server
  rechecks eligibility on each request.
  Saving, editing or deleting a log and changes to who you follow can also change
  which rows qualify.
- **Videos on a log.** A log with a video shows
  [a small picture](../operations/hosted-beta.md#the-picture-on-a-log), taken from the
  climb's list of videos, so the logs themselves say nothing about them. The app draws it
  only next to a log by the climber of the video, and never on an anonymous row.
- **Your own log.** The server excludes your rows and your name from the count
  when the app asks for one row per climber. Your Logbook sits above this card.
- **Anonymous on a spray wall.** The author id is made up for each log and the name is
  missing. Such a row has no profile, no follow button, no heart and no thread. The
  shared comment tables know nothing of that anonymity: a reply from that climber would
  carry their name. An unnamed climber who is not anonymous looks the same here and is
  treated the same.
