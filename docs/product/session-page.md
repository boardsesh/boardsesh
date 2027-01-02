# The session page

What `sessionDetail` adds for the page of one session in the app. Both are field resolvers in
`packages/backend/src/graphql/resolvers/social/session-detail-page.ts`, so a client that doesn't ask pays no query.
The app asks with `GET_SESSION_PAGE`.

## Who sees which videos

`SessionDetail.videos` has the newest 100 videos on the logs of the page, newest first. Each passes the same checks as
on a session's card on Home: the audience of the log, blocks, reports and take-downs, and the switch for watching.

A video says who climbed it. So there are none of a climber whom the page leaves unnamed.

## Who sees the gym

`SessionDetail.gymName` follows the rule for the board on somebody else's video. Everybody else sees the board and no
gym. All of these have to hold:

- The gym is public and listed. The board shows its place, and the viewer may see the board.
- It is the board that the session is on (`board_sessions.board_id`), or the board of a `daily:board:` day. Never one
  that came in with a log, because anybody can put a log on a session. Never one found by the name in the path,
  because another board can have that name by now.
- The page names its host and every climber. Next to the gym, an unnamed climber could be found.
- No climber on it stays anonymous on boards they don't own, except the viewer. Crew members see those climbers by
  name, and still don't get to read where it was.
- No admin took the Spraywall down.

The climbers of a session have no exception. A home wall in a private gym never names that gym, also not to its owner.

A session that is over keeps its board: `updateSessionBoardPathIfChanged` changes nothing then. Otherwise a socket that
is still open could put another gym on everybody's page.

**Known and accepted:** a named climber's own video can still say where it was filmed, because that climber chose so.
And a stranger who stays anonymous can put a log on a session, which takes the gym off its page.

## The page in the app

`SessionDetailScreen` reads the session, `page/SessionPageLead` what the head needs besides (likes, the viewer's own
videos), and `page/SessionPageHeader` draws everything above the climbs from plain props. The stories are
`session-page--*`. The order is fixed, and a part without anything to say isn't there:

1. **The head** on a light in the colour of the hardest send: name or date, board and gym, when, the workout, the
   numbers, who climbed, and what the viewer can do. The board's size ("Kilter 12×12") is only there when the server
   named the gym: without a board that it knows, the size that a climb is drawn on is a guess.
2. **The videos.** Without any, the hardest send leads, and the numbers then leave its grade out. The numbers also
   count logs that the viewer doesn't get to see: when a harder send is among those, nothing leads.
3. **The viewer's own videos**, while some are on their way, wait to be sorted or are saved. Before the first import
   that is only a button in the head.
4. **The goal and the note**, beside the face of whoever ran the session.
5. **The sent grades** as one line, each as long as its sends.
6. **The crew**, from two climbers on: most sends first, then flashes, then the hardest send, then the fewest tries
   (`page/session-standing.ts`).
7. **The climbs**, or without a workout one list of them under that name. See below.

A day's logs (`daily:` ids) have no session on the server. They can't be liked, commented on, edited or imported to.

## The climbs in the app

`sessionClimbRows` (`components/session/climbs/session-climb-rows.ts`) makes the rows, `SessionClimbRow` draws one.

- **One row per climb**, mirror and angle (`session-climb-entries.ts`), the hardest first. It has a line for everyone who was on it, with their result over all their logs of it here. The name is
  only there in a crew.
- **What sets a climb apart** has a small line under its name: a benchmark, its rules, a route of several frames, and
  the angle and "Mirrored" when the session has the same climb both ways.
- **A tap** plays from that climb on. The player knows a climb by its id, so each comes up once, at its first place in
  the list: a second angle, the mirrored one and a second block are not reached by a swipe. A hold opens its menu. A
  video or link added there goes on the viewer's last send of it, or on their last try.
- **Its videos** stand beside it: two, or one next to a bookmark and in large text. The last one says how many more there are, and the
  shelf has them all.
- **A workout** has a heading per block, and a 4x4 a row per set with its reps. The server says which log is of which
  block. An older one doesn't, and then a climb that is in two blocks fills them in turn (`assignWorkoutTicks`).
- **A climb of the plan without a log to open** keeps its place. It says that it was skipped, or what its block counted
  when the log is one that the viewer may not see.
- **Off plan** has the other climbs of whoever ran the workout, and **Crew** everybody else's. Both come last.
- **Profiles** open from the crew further up. The names on a row are not links.

## The videos in the app

They come right under the head of the page (`SessionBeta`). `betaOfSession` (`lib/climb-videos/session-page-videos.ts`)
makes the list: the climber's own unfinished videos, the others as the server lists them, then the Instagram and TikTok links of the logs. A
link to the same send as one of the videos has no card, and neither has one that is gone or was reported.

- **Several** are a shelf of large cards with **Play all**. That one only shows when there is more than one video for
  our own player, and it starts at the first one that everybody can see. **One video** shares a wide cover with its climb. Without any there is no section.
- **A tap on the picture** plays it, and the next swipe stays in this session
  ([Swiping between beta videos](video-swiping.md)). A tap on the words under it opens the climb.
- **A session that another screen has already** opens at once, and its videos follow.
- **An older server** doesn't know `videos` or `gymName`. `useSessionPage` then asks the way it used to, and the page
  still has its links.
- **The links to the stills run out** after one to two hours. One that doesn't load asks for the page again, and so
  does coming back to it, both only once the links are an hour old. Nothing saves them on the phone.
- **A video that came, went or moved** refreshes the page (`refreshVideoLists`). `useSessionDetail` is the same session
  without videos, for the screens that only count.
