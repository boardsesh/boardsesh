# Swiping between beta videos

A video posted on Boardsesh opens on a page of its own (`/video`, #9143). Swipe up for the next one (#9144,
part of #9083). What one page looks like and how one video plays is in
[hosted-beta.md](../operations/hosted-beta.md#watching-a-video). This is about several of them.

Only climbers who can watch hosted videos (`useClimbVideoAccess()`) get to those. A climber's own
[private attempts](#private-attempts) play here for everybody who has any.

## What the next swipe shows

The list they came from, in the order of its cards. Fresh beta on Home, a climber's videos and your own logbook go
from climb to climb. Each page names its own climb, grade and angle.

| Opened from | Swipe up | Last page |
| --- | --- | --- |
| A climb, card or **See why** | The climb's other hosted videos | "That's every video on Left Hand First", **Add video**, the Instagram and TikTok links |
| A profile, shelf or See all | The climber's other hosted videos | "That's all of Morgan's videos" |
| Fresh beta on Home, a card or **Watch all** | [The feed](video-feed.md#in-the-app): videos on many climbs, each with why it is there | "You're up to date" |
| The picture on another climber's log | The log's posted videos, then the climber's others | "That's all of Morgan's videos" |
| The picture on a log in your own logbook | The log's posted videos, then its private attempts, newest first. Then the same for the next log in the list that has any | "That was the last one", after the last log |
| The picture on your own log in the climb's player | All of your videos of that climb: log by log as listed there, then what is on no log there. Never another climb | "That was the last one" |
| A row in **Your videos** | The attempts under it in that list, then the ones above it | "That was the last one" |
| A notice about a video | That climb's videos | As for a climb, without **Add video**: a notice doesn't say which board |
| The admin's list of reports | Nothing | None |

- **`openVideo({ video, list })`** takes the list and says where it is from. The player starts where `video` is in
  it. One that is not in there goes first.
- **The list goes on by itself.** A climb's comes in one piece, 50 at most. A climber's comes a page at a time, with
  the page size of the shelf or the grid, so both share one answer. The next page is asked for with two videos to
  go: one request per end.
- **Nothing moves under the finger.** What they were given keeps its place (`grow-list.ts`). A video that is new at
  the end is added. One posted meanwhile goes on top, so it waits for the next visit.
- **A video that is gone**, taken down, reported by them or from a climber they blocked keeps its page, says so, and
  is swiped past.
- **One of their own that goes up again** has another id. The pager remembers that one for the page (`SeenVideo`), or
  Remove would be about the old one. The same goes for a board they changed.
- **Links never take a swipe.** They are cards on the last page and open in Instagram or TikTok.
- **The last page only shows what is real.** No links, no heading. Nobody who can post, no **Add video**. While more
  is on its way there is a spinner and not "That's every video". When it did not load, it says that.
- **With one video** the first swipe is the last page.

## Your own logs

A tap on the picture of your own log opens on that log, with the ones above it before it and the ones under it after
(`OwnVideosPager.tsx`). Swiping back from the first video of a log leads to the last one of the log above. Only the very
first page closes with a swipe down.

**From the logbook** (`logbook-video-list.ts`), as days or as sessions, and from the thread of a log opened there:

- **The list on screen decides**, with its filters and its order. Only its rows count, and a row without a video is not
  in it. For a row with several logs, all of them are, also those the next page adds to it.
- **It runs on into the next logs of the logbook.** More are asked for with two videos to go, one request per end, by
  the same `loadMoreEntries` as the list itself.
- **Private attempts play at once.** They are on the phone, so a log that has any goes in straight away.
- **A posted video can come later.** What is posted on a log comes in an answer of its own (`logExtras`). A log
  without a private attempt on this phone waits for it, and so do the logs after it. At the end of what is there the
  list waits up to 3 seconds, then goes on with what the phone has.
- **What turns up later goes at the end**, so nothing moves under the finger. That is a posted video on a log whose
  attempts are already in, on a log above the one they tapped, or on a log the list stopped waiting for.
- **At most three pages of logs without a video**, or a climber who films once a year would load years of logs. Then the
  last page says "No videos in the next part of your logbook" and has **Keep looking**. When a page did not load, it
  has **Try again**.

**From the climb's player** (`climb-video-list.ts`), and from the thread of a log opened there:

- **One climb, and then it ends** with "That was the last one". It has the logs of the drawer's own logbook, so all
  angles and both directions.
- **Attempts on no log there** come after the logged ones, in the order of Your videos. They are read from the phone
  after the player opens, and only go in at the end.
- **The player can open before the server says what is posted.** Private attempts play meanwhile. Posted videos go at
  the end when the answer comes, and an attempt that was posted waits for its post. Until then, 10 seconds at most, the
  last page has a spinner.
- **All your videos** is then only in the ⋯ of an attempt. If they can't be read, a posted video keeps it as well when
  its log has more.

## Private attempts

A saved attempt that is not posted plays on a page of the same pager (#9347). A tap on a video plays it, wherever it is.
Changing it is one more tap: **Trim and crop**.

- **It never passes for a post.** The pager has a page of its own kind for it, and `PagedAttempt.tsx` draws it. So
  there is no Like, Comments, Share link, Follow, Climb later or double tap, nothing in the
  [watch history](#what-they-watched), and no request for links. The server never hears of it.
- **What it says.** "Not posted" with a lock between ✕ and the sound, which stays when the names fade. "Only you can see this"
  is where the board and the gym are on a posted video. A send has **Post** next to the name, for who can post. Once
  it is posted the pill says "Posted" without the lock, and **Post** goes.
- **The rest of the page** is that of a posted video: the attempt's own still behind it, the line, the speeds, the study
  row and the hint about dragging. The slow speed they picked last goes for both.
- **Trim and crop** is the first button on the rail and the first row of ⋯. It has no switch in Settings.
  `AttemptRail.tsx` is the one place that decides where it is. The page it opens takes the place of the page, and the pages don't move
  meanwhile. So nothing is stacked, and the way back is always the player: paused where they were, or from the start
  of the new part after **Done**.
- **That page** is the one that Share to Instagram has too (`TrimAndCrop.tsx`), without the sound and without the limit
  of a minute. Under the video is [one row](../operations/hosted-beta.md#the-row-under-the-video), and fingers on the
  video do the crop. A clip that isn't upright starts with all of it in sight, until they double-tap or spread two
  fingers to fill the frame. What they pick is saved with the private video, which itself stays whole, and Post and
  Share to Instagram start from it. The player then shows only that part.
- **An edit is never lost, and never lands on another video.** Another screen on top, such as one from a notification,
  leaves the editor as it was, with the video still. When they changed the video in their photos after it was opened
  here, **Done** says so and saves nothing. Going back opens the video as it is now.
- **⋯** has what Your videos can do with one video, with the same words and the same questions. Both ask
  `selectionActions` what is offered, so a row is only there when this phone can do it with this video:
  - **Trim and crop**, **Compare**, **Share to Instagram** and **All your videos**. **Share to Instagram** is there for
    attempts and sends, also for who can't post, and not in a build that can't draw on a video.
  - **Change log**, **Change climb** and **Mark as send** or **Mark as attempt**. The video plays on while they mark it.
    One that is posted stays on its climb, so it has no **Change climb**.
  - Where it is kept: **Keep a copy in Boardsesh**, **Update the copy** or **Remove the copy** for a video in their
    photos, **Free device space** or **Delete provider copy** with personal storage connected, and **Export original**
    when Boardsesh has a file of it, here or in that storage.
  - **Remove**. The question says what is left. A video that links to their photos stays there, one that only Boardsesh
    has is gone for good. A video that is in their personal storage doesn't have **Remove** here either.

  A posted video has no Trim and crop. When the log also has an attempt that is [on no page](#your-own-logs), its ⋯
  has **All your videos** too.
- **What needs the video itself** is only there while the phone can get it: on this phone, in their photos or in
  connected personal storage. For one that is only in storage they disconnected, Trim and crop, Post, Compare, Share
  to Instagram and Export original are gone, here and in Your videos. The page says where to connect that storage. It
  has no **Get it now**, because that would get nowhere.
- **Compare** asks what to put next to it: another one of their videos of that climb, or beta that somebody posted.
  Only the tap asks the server for beta, and it hears which climb and nothing about the private video. The row is there
  for whoever can watch posted videos, and for others once they have a second video of the climb.
- **Change log and Change climb** are about the video that was in front, and the pages stay where they are: it keeps its
  page with the new climb on it, also when that climb isn't what the list was opened for. From a logbook or a climb, **All
  your videos** then opens Your videos for the climb it is on now. Opened from Your videos, the player only closes, and
  they are back in the list they came from.
- **One thing at a time.** While one of these is up or being done, or Post or Share to Instagram is getting the video,
  the pages don't move, Post and Trim and crop do nothing and the rest of ⋯ is off, except **All your videos**. That
  includes the moment after **New log**: the log sheet waits up to two seconds for the climb, and the page shows that it
  is loading until the sheet is up. A copy out of iCloud says how far it is, with **Cancel**. A sheet says itself what went wrong.
  After it is gone, or without one, it is a question with only an OK, because the app's own messages are under the
  player.
- **Post and Share to Instagram** open the same screens as from Your videos. When one of them can't open the video, every
  tap says why, also in the same words as the last one.
- **The file is open for as long as the page has a turn** (`use-attempt-source.ts`). It is let go of once: after a
  swipe, on closing, under another screen, before it is deleted and in the background. One that opens while they are in
  another app is let go of at once, and a download they asked for finishes first. While they edit it stays open.
- **Nothing downloads by itself.** The page before its turn opens only what is on this phone, and asks nothing. One that
  is in iCloud or in their personal storage waits, and says so once it is in front, with **Get it now**. On mobile
  data that asks first. From iCloud it comes through [a queue](attempt-archive.md#getting-videos-from-icloud), so it goes
  on while they swipe through other videos. A video that can't be found says why on the page, with the same way back to
  it as in Your videos.
- **The sound** is the one all pages share. The library doesn't say which attempts have any, so the button is always there.

## Sorting an import

The videos of an import play on the same page before they are saved (`components/your-videos/SortingPlayer.tsx`). What
they are sorted into is in [Attempt archive](attempt-archive.md). They are no attempts yet, so they have a small pager
of their own around `PagerList`:

- **The review says which video is next**: after an answer, Undo or Skip. `VideoPager` counts its own pages and only
  draws posted videos and attempts.
- **The pages keep their order while one is open** (`use-steady-order.ts`), and videos that land meanwhile come after
  them. The list regroups when the logbook has been read. An open page that moved along by several places would lose its
  player.
- **Only the page in front has a player.** The files are on this phone, so there is nothing to load ahead, and no links,
  likes or watch history. `SortingPage` owns that player and the file it plays, and `use-sorting-source.ts` is where a
  video comes out of iCloud after **Get it now**. It comes through the same queue, so it goes on when they swipe away.
- **Under everything else** are the two answers. A filled one is what they said. A dashed one is what the logbook
  says while they haven't. What the finish scan saw is never shown as an answer. Only the page in front takes an
  answer or something from its ⋯, so a tap halfway through a swipe never goes to the wrong video.
- **How the import goes** is a row above the answers, with **Stop** and **Try again** (`ImportNews.tsx`). It stands still
  while the pages move, and they go up by its height, so it is never over the footage. Stop is beside the
  words. **Try again** and **Dismiss** go under them, because German needs the width. The row takes at most 26% of the
  screen, and longer words scroll in it. It leaves out that they can close the review, which the row over the list says.
- **A screen reader hears that once** (`useSpokenImport`), and not again each time that the row moves between the list
  and the player.
- **"4 of 16"** is in a pill between the buttons, like "Not posted" on a private attempt.
- **The sound and the slow speed** they picked last as long as the review, also over the climb choice.
- **A trim plays as if it were all there is.** A finish that was found goes over and over, until they drag. **Loop this
  part** goes back to it (`use-part-loop.ts`).
- **Find tries** is this page with its buttons where the answers are (`components/attempts/ReviewTurns.tsx`, the buttons
  in `TurnTools.tsx`).

## Which video plays

- The page that fills more than half of the screen is the one in front. It plays, and the others stand still.
- **Two players at most**: the page in front, and first the one before it, then the next one
  ([The next video](#the-next-video-loads-before-the-swipe)). `turns.ts` decides, and the place to change it is there.
  A page lets go of its player for new links and in the background, and `VideoPage.tsx` only makes another one a step
  later. So there are never three, not even for a moment. The same goes for everything that shows a video in place of
  the page or over it: the editor, the Instagram screen, and the pictures of Compare and of **Change climb**. They wait
  until the pages have let go of theirs (`useOneAfterAnother`).
- The cover shows until the first frame.
- **A new video starts at 1×.** Back on one they have seen, it goes on from the same second, at the same speed, and
  stays paused if it was. The places are kept until the player closes.
- **The slow speed** they picked last is kept for the whole player. A hold plays at it, on every video.
- **The sound** starts off and stays as they set it. Only the video in front is heard.

## The next video loads before the swipe

It gets a player while the current one plays, so it starts at once when they swipe. The aim is 0.3 s on a real phone.
It stands still, without a sound, and is not in the [watch history](#what-they-watched) until it is in front.

- **The video in front goes first.** The next one gets its player once the one in front has read 8 seconds ahead, or up
  to its end. That comes from what the player reports anyway, so nothing is asked and nothing is timed. On an iPhone a
  video only reports while it moves, so when they pause in the first seconds the next one waits until it plays on.
  Android also reports from a video that stands still, and the next one loads.
- **When the one in front runs dry** (a spinner), a next one that can't play yet is given up until they swipe, and not
  tried again. One that can play keeps what it has and reads no further until the one in front goes on.
- **The one before it makes room.** Its player goes in the same step. Swiping back then loads it again, at the same
  second and speed. Until the next one loads, going back is at once. After they went back, the video they came from is
  the next one, and keeps its player.
- **When the next one doesn't load** nothing is said. It starts over when they get there, with the phone to itself.
- **When the one in front doesn't load** it says so, with **Try again**. After a swipe away and back it starts over.
- **Under another screen** and in the background both players go. The one in front comes back first.
- Only in the player. No list, card or cover ever loads a video.

**How much it reads** (`read-limits.ts`). The server cuts a video in pieces of 4 seconds. At 720p a piece is about
1.7 MB and at 1080p about 3 MB. With 60 pictures a second it is about 2.1 MB and 4 MB, and 2.3 MB and 4.6 MB at
the most. Until 27 December 2026 it was 1.2 MB and 2.3 MB for every video.

| | Wi-Fi | Mobile data, or a connection that costs money |
| --- | --- | --- |
| The video in front | As far as the phone likes | 12 s |
| The next one, and the one before | 8 s | 4 s, one piece |
| Largest picture | 1080p | 720p |

- **Why this much.** On mobile data a next video nobody swipes to costs about 1.7 MB, once, and up to 2.3 MB
  when it has 60 pictures a second: what was read is what they
  watch when they do swipe. A phone alone reads up to 50 s ahead (Android), and many videos are left after a few.
- **Why not a smaller picture for the next one.** Android throws away what it has read when a player gets another
  limit, so 360p would be read twice or be watched. For the same reason a video that was loaded on mobile data stays at
  720p, also after they find Wi-Fi. The next one goes by the new connection.
- **60 pictures a second on mobile data too.** A video filmed at 50 or 60 fps keeps them at 720p and 1080p, because
  climbing is quick. Only 360p, for a weak signal, has 30. Until 27 December 2026 only the largest size kept them.
- **Every loop is downloaded again on Android**, about 26 MB a minute at 720p, and up to 35 MB for a video with
  60 pictures a second. It was about 17 MB. The player keeps nothing of what it
  played, and our videos are never in a cache on the disk. That was so before the next video loaded early, too.
- **What the phone tells** (`lib/connectivity/metered.ts`, the same as for uploads). On both: mobile data. On Android
  also any network marked as metered, such as a hotspot. Data Saver only holds back apps on those, so it needs no
  question of its own. Not known yet counts as costing money.
- **What it can't tell.** On an iPhone, Low Data Mode, and that the Wi-Fi is another phone's hotspot. The modules in the
  app don't know either, and one that does would need a store build.
- A video from the file on this phone has no limits.

**Links** (`link-batches.ts`). `askForLinks` in `VideoPager.tsx` is the one place that says where they come from. A page
asks when it may have a player, and gets the links of up to nine videos after it in the same request. A swipe through
ten videos is one request.

- They stay in memory, go with the player, and are handed out once. After 4 minutes they are thrown away: the server
  gives them an hour at least, and a page asks for new ones after 55 minutes.
- A video that is missing from the answer is asked for by itself, which says why. A server that doesn't know the
  question gets one at a time from then on. Offline is an error with **Try again**, as before.
- Left out: videos that are hidden here, not live yet, or in this phone's own queue.
- An admin who opens a report still gets links the way the report says.

**Measuring it.** `Video Swipe Timed` goes to PostHog for the first swipe to a next video, once each time the player is
open: from the page that turned, halfway through the swipe, to a picture that moves. With their own Allow only,
whichever text that was given to, because it names nothing. It has
the wait, whether the video was ready and whether the connection costs money. Never which video, whose, or how many
they watched. Time in another app or under another screen doesn't count, and neither does a swipe they take back within
a second. In a development build the same line is in the log of Metro.

## Fingers

| Finger | Does |
| --- | --- |
| Up or down | The next or the previous video. Also from the line at the bottom |
| Down on the first video | Closes, past 120 points or with a flick |
| Tap, hold, sideways | As on one video |
| Two quick taps | [Likes it](#likes) |

- **Who gets the finger.** The first 10 points decide. Up or down first is a swipe, and the tap, the hold and the
  sideways drag are over. A finger that stays within that for 0.3 s holds, and may then roll 60 points in any
  direction without turning the page. Sideways first is a drag, until the finger is up.
- **How.** `PagerList.tsx` has a pan of its own next to the list's scroll. It moves nothing and only takes the touch
  away from the page. Without it a slow swipe on Android could become a hold halfway and stop between two pages.
- **A finger that holds or drags leaves only the footage and the line.** ✕, the sound, ⋯, the speeds, the names and the
  rail fade, and come back when it is up. A hold says how slow the video is, at the top. A drag makes the line thicker
  and has the time above the thumb, on the footage and on the line alike. With a screen reader nothing fades.
- The first pause ever says that a drag sideways moves through the video. It goes at the first drag, or when that pause
  is over, and doesn't come back (`videoDragHintSeen`).
- The speeds and the study row stand next to the footage and not in it (`StudyControls.tsx`), so a tap on them never
  pauses. They are inside the pages, so a finger that goes up or down from them turns the page.
- The line at the bottom has the same rule: 10 points sideways to drag it, 10 up or down and it is a swipe. The one in
  Compare still takes 4.
- On the half of a page that is on its way out or in, the speeds and the line do nothing, and neither do the names
  (the climb, the gym, Follow) and the rail.
- Pulling down only closes when the first page was at rest and is again, and the finger ended up lower. Up and flung
  back down is a changed mind. ✕ and Android's Back always close. A delete that finishes after Back closes nothing
  more: the video is no longer in the stack, so going back would take the page under it (`app/video.tsx`).
  There is no iOS back swipe on this screen.
- **No swipe and no tap on a video lights a wall.** That takes a button in the play drawer.
- **A tap on the climb's name or its picture opens the climb** in the play drawer, to look at: no wall lights and
  nothing is queued (`use-open-climb.ts`). Where it opens depends on what is under the video:
  - **No drawer under it** (from Home, a profile, a logbook row, a notice over a page): the drawer opens **over the
    video**. The video stays where it is, paused at the same second, and lets go of its player like any page that
    something covers. Closing the drawer shows it again: [Over the video](#over-the-video).
  - **That climb's drawer under it:** closing the video is all that happens. A `/play` says itself which climb it
    shows (`route-player-handoff.ts`), so a video from a log in the drawer counts, and one from a drawer that has gone
    on to another climb doesn't. The angle isn't compared: the drawer stays as they left it.
  - **A drawer on another climb under it:** the video closes first, and the climb opens in that drawer. A second
    `/play` would read the same target as the first, and closing it would clear the board both of them show. Closing
    the drawer opens the video again: [To the climb and back](#to-the-climb-and-back). Another video that was under
    this one goes too. So does a page between the video and the drawer, and then the climb opens over that page.
  - **A drawer beside a list** (a tablet, an open iPhone Duo) is not a page and doesn't say what it shows, so there it
    goes by whether that drawer opened the video from the climb. Their own videos from the drawer's logbook count too,
    posted or private: that list says so itself (`OwnToWatch.isFromClimb`). The video closes, and nothing comes back.
  - A climb that the drawer wouldn't open, such as one that was withdrawn, leaves the video where it is, and a dialog
    says so. `drawerOpensClimb` is the question, for the drawer and for this.
- The pages don't move while one is busy: getting a file, sharing to Instagram, deleting, or with its comments open.

## Over the video

They tap the climb of a video with no drawer under it. The drawer slides up over the video, and closing it (✕, a swipe
down or Android's Back) shows the same page at the same second, **paused**. Nothing reloads the screen: the pager,
its list and its places stay. Only the player of the page in front goes while the drawer covers it, as under any other
screen, and comes back where it stood. A private attempt lets go of its file the same way and opens it again after.
Nothing counts as [watched](#what-they-watched) while it is covered, because there is no player then. The look doesn't
end there: when they play it again after the drawer, it goes on, so one viewing is one look. Leaving the app, or the
video going while it is covered, still ends it.

**What goes along with the drawer.** A drawer over its video follows the rules of the way back below:

- **Leaving for a page** (a setter, a profile, a gym, the Climb later list, Settings, New climb, Switch to a board by
  way of the picker, deleting the climb): the drawer and every video directly under it go in one dismiss, and then the
  page opens. Left there, the video would cover that page (`/play`'s `usePlayerDismissAndWait(leaves)`, and the same
  count in `use-drawer-board-switch.ts`).
- **Climbing** (queueing, Put on board, lighting with swipes, logging, anything sent to a board over Bluetooth): the
  way back ends, and a close takes the video too, so they land on the app and not back on a video (`closes` in
  `use-way-back-to-video.ts`). Signing out or another account ends it the same way.
- **Only looking**, swiping to other climbs included: closing shows the video. So do another climb opened in the
  drawer, a page that lay over it and came off again, and any time in another app: the video never went, so it is
  still theirs to see (`forgetVideoToOpen` in `way-back.ts` ends only a video that has to open again).
- **A video from the drawer** (its Beta section, a log): the same video of the same climb's list is still under the
  drawer, so the drawer closes and they are back in it. Any other video, posted or their own, **comes in place of the
  one under the drawer**, and then only the drawer slides off: nothing shows between the two. The `/video` route
  stays and is told the new video's id (`registerVideoRoute` in `app/video.tsx`, `navigation.setParams`), and its
  screen starts again on that id, so the one before goes exactly as on a close: its files are given back, its look
  ends and is kept, the file they posted from is given back, and its place, sound and slow speed go with it. The new
  one plays from the start once the drawer is off (a page that came up under the drawer was never left, so it doesn't
  stand still). It counts as a new choice: the way back ends, so nothing opens again after it, and the close takes
  only the drawer even when they queued or logged the climb before the tap (`closeOverVideo`, `keepVideoOnClose` in
  `use-way-back-to-video.ts`). A tap on its climb later starts over. The id is a new one, also for the same video
  from another list, and remembers the account that tapped it: one that signs out before the screen is there closes
  it at once.
  - With **more than one video** under the drawer, or once the video under it is on its way out, the video opens
    once the drawer and the videos under it are gone, with nothing in its way. A video that comes without its own way
    out, such as a notice, uses the drawer's (`leave`). The stack never grows past video, drawer (`openVideo`,
    `drawerOverVideo()`). The page under them shows for a moment then, and no single navigation step avoids it on
    iOS: react-native-screens dismisses every modal above the one that stays before it presents the next, and refuses
    to keep a presented one while those under it go. That is why the common case changes what the route shows instead.
- **Signing out:** the video closes itself and takes the drawer along (`routesFrom` in `app/video.tsx`). A video that
  was deleted elsewhere meanwhile says so on its page when the drawer closes.

The video's light status bar gives way to the app's own while the drawer covers it.

## To the climb and back

When the video had to close for the climb (a drawer on another climb was under it), closing the drawer again opens
the video: the same page of the same list, as long as that list had become, at the same second and speed, with the
sound as it was, and a hold still plays at the slow speed they picked. It is **paused**, and the next pages load as
before. Nothing counts as [watched](#what-they-watched) until it plays again.

[Their own logs](#your-own-logs) come back the same way, posted videos and private attempts alike: with every log that
had come in, and the swipe goes on into the next ones.

**Only when they just looked.** Swiping to other climbs in the drawer is still looking. These end a way back that
opens the video again for good (for a video that stayed under the drawer, only the first and the last line do, see
[Over the video](#over-the-video)):

- Queueing a climb, putting one on the board, starting to light climbs with swipes, or logging one. Also anything this
  phone sends to a board over Bluetooth meanwhile, such as a climb of the crew.
- Another climb that is opened in the drawer, as from the queue.
- Another page, over the drawer or after it: a setter, a gym, another video.
- More than 5 minutes in another app, signing out, or another account.
- Going somewhere in the half second that the drawer takes to close, or opening a sheet on the page under it.

**Never** from a drawer beside a list, on a tablet or an open iPhone Duo, because that one doesn't close. And not where
the climb's own drawer was under the video. Of two videos on top of each other only the top one comes back.

**How.** One place in memory (`way-back.ts`) holds the way back and hands out a token. It either opens the video again
or says that the video stayed under the drawer (`keepVideoUnder`). The token goes along with the climb
(`videoToReturnTo`), so only the drawer that this tap opened can use it, once. `usePlaySwipeDismiss` says whether
they closed the drawer or something opens after it, and asks `closes` how many routes the close takes. A drawer that
goes for any other reason brings nothing back. When in doubt there is no video: one that comes up out of nowhere is
worse than one that stays away.
**A new action that queues, lights or logs a climb calls `forgetWayBack`**, or is wrapped in `endsWayBack` like the ones
in the queue provider. **A new way out of the drawer to a page goes through `dismissPlayerAndWait`**, which takes the
videos under the drawer along.

## The buttons beside the video

Like, Comments, Compare, [Climb later](climb-later.md#on-a-video) and the climb's picture, from the top.
**Settings › Videos › Buttons beside a video** has a switch and ↑/↓ for each, and **Restore defaults**. ✕ and ⋯ are not among them. A change
shows at once, also in a player that is open.

- **Hidden is not gone.** Like, Comments, Compare and Climb later go to the top of ⋯, in the climber's order and with a
  line under them. The climb gets no row there: a tap on its name opens the climb as well, and the name is there whenever
  the picture could be. Two quick taps like a video as before. ⋯ is where that like is taken back, and where a screen
  reader likes.
- **What a video can't have stays away**, on the rail and in ⋯, whatever they chose: likes and comments on one that
  isn't live, Compare on one that can't be compared, or Climb later on their own.
- **A button that is on no video of theirs has no switch**: Comments while the server has them off, Compare without
  Compare tries, Climb later while signed out or before the phone has read the list. Its place and its switch are kept,
  and the arrows step over it.
- **With all of it hidden** the names get the room of the rail. That goes by what they chose and never by the video, so
  the names stand still from one to the next. Beside the video on an iPad nothing changes.
- **On this phone only**, in `videoRailButtonsV1` of the settings store. It works as the
  [MiniPlayer's buttons](climb-view-options.md#storage-1) do: `null` while it is as it came, a button of a later app
  keeps its place and switch, and one that a stored order lacks comes after the button it follows in the defaults. An
  older app ignores the key.

A new button needs its id in `lib/video-rail.ts`, a place in `railParts` and a name in `use-rail-settings.ts`.

## Likes

A heart is the first button on the rail, until they [move or hide it](#the-buttons-beside-the-video). Under it is the number, short ("1.2k"), or **Like**
while there is none. Red and filled is liked. Two quick taps on the video like it too. Those never take a like back:
that is the heart's job. Who may like what, and what the server does with it, is in
[hosted-beta.md](../operations/hosted-beta.md#likes-on-a-video).

- **A pause waits for nothing.** The first tap pauses at once, like any other. When a second one ends within 350 ms of
  it, the video goes back to how it was, playing or paused, and a heart comes up where the finger was. So the price
  is on the like: the picture stands still between the two taps, for 0.1 to 0.3 s. A double tap recogniser would put
  it on every pause: about 0.3 s until the phone knows that no second tap is coming.
- **A finger that holds, drags or swipes is never half of a double tap.** There is no gesture for one. The tap itself
  looks at the time since the last tap (`use-page-gestures.ts`), so nothing changed in who gets the finger.
- Quick taps after the second give another heart each, and no pause.
- It works in slow motion too, when the rail is away.
- **No heart** on one of their own that is going up, being prepared, hidden or taken down, nor for an admin with a
  report to decide. Two taps are two taps there. Their own live video takes their like.
- **It shows at once** and goes back when it did not save, which they are told while that video is still in front.
  Without a signal they are told right away, and nothing shows that is not so.
- **One request at a time.** What they tap meanwhile only changes what they want in the end, and that is sent when
  the first has its answer, if it still is something else. Like, unlike, like is one request. One that failed can have
  arrived with only its answer lost, so then the last wish is always sent, and the lists are asked for again.
- **The same everywhere**, the log it is on included ([one conversation](video-comments.md#on-a-log)). The climb's list, the climber's and the pages of the player each have a copy of the video.
  `videoLikes` knows what was liked on this phone since the app started, and `useVideoLike` looks there first. A list
  that lands is heard only when it was asked for after the last answer about that video, so a refetch that was
  already on its way can't undo a like. The next account starts with nothing.
- A screen reader hears "Like, 12 likes" or "Remove like, 13 likes", with the whole number. The button is its double
  tap. With Reduce Motion the heart fades in and out and does not grow.
- **The notice** "Sam liked your video on Left Hand First" opens the video, or its climb when it can't be watched.
  Notices about [comments](video-comments.md#from-a-notice) open it with the comments up.

## Comments

Under the heart, for whoever can watch. They open over the lower half, and the video goes on
above them. All of it is in [video-comments.md](video-comments.md#in-the-app).

## What they watched

The app remembers which videos a climber watched, so the feed can show them others (#9148). What the server keeps, and
for how long, is in [hosted-beta.md](../operations/hosted-beta.md#what-a-climber-watched).

- **A look** starts when the video in front really plays, not when its page comes up. It ends when they swipe on, close
  the player or leave the app. Coming back starts another one. A glance at the notifications ends nothing, and neither
  does another screen over the video, such as the drawer of its climb.
- **`watchedAt` is when the look ended**, by the phone's clock, and never changes. `sentAt` is that clock again, taken
  for every try.
- **Not counted:** their own videos, one an admin opens from a queue of reports, one that is not there for everybody, and anybody
  who is signed out.
- **How they watched** goes along only under an Allow of their own to a text that named it: how far, how long, replays,
  slower than 1×, and whether they opened the climb. Without one that never gets into the phone's list, so it isn't
  sent either. `putOnBoard` is still sent, and always false: that button is in the play drawer now. The "on" outside the regions where we ask is not an Allow.
- **Which text that was**, only the account knows. The app asks `videoWatchDetail` when it starts, after every change of
  their answer, and again on coming back or finding a signal when there was no reply. The reply counts for that account,
  sign-in and Allow only. No reply counts as no, also from a server that is too old to say. An Allow given on this phone
  to the new text counts at once (`watch-detail.ts`).
- **The whole look, or nothing.** Not allowed at any moment of a look means none of it for that look, also when they
  allow it again. Coming back from a glance the app asks for their answer again and doesn't know it for a moment. That
  is no "No", but a look that ends right then loses how they watched. A "No" strips it from the looks that still wait.
- **It costs no render.** `WatchLook` is a plain object that adds up what the player already reports 20 times a second.
  How far and how long come from the video's own clock, so the phone's can jump.
- **Waiting for a signal.** Looks wait on the phone, 100 at most, for one account. They go 10 seconds after a look, 50
  at a time, and also when the app goes to the background, comes back or finds a signal. A look leaves the phone's list
  once the server has it. Signing out, Clear and the switch empty the list and stop a request that is on its way.
- **A failed send is silent.** No message, and never an error report: the error of a request carries all that was sent.
  `reportError` drops it by the name of the mutation. A failed switch or Clear does get a message, and no report either.

**Settings › Videos** has **Remember what I watched** and **Clear what I watched**, for whoever can watch. Off clears
too, and the question before it says so. The line under them says what is kept for this account now: which videos and
when, or also how. When it is not how, it says that and leaves it there.
Under that, last on the page, are the [switches for notices](video-comments.md#what-a-climber-can-switch-off).

## Without seeing it, or without motion

- The video has two named actions, **Next video** and **Previous video**. On the last video the first one is **Last
  page**, and the last page has only the second one.
- After a turn a screen reader hears "Video 2 of 5", whose it is and which climb. The number is left at "Video 2"
  while more may come. It only finds the page in front.
- The actions cut to the page. Nothing slides that a finger does not move, so Reduce Motion changes nothing here.
- Every frame and cover of a video posted here is in a `PostHogMaskView`. The thumbnails of Instagram and TikTok links
  on the last page are not: those are public over there.

## Where it is

In `packages/mobile/src/components/video-player/`:

| Piece | File |
| --- | --- |
| The list a video is opened with | `open-video.ts` |
| Which list it is, and one page of it after another | `VideoScreen.tsx`, `use-video-list.ts` |
| The feed, its pages and its last page | `FeedVideos.tsx`, `use-feed-videos.ts`, `FeedEnd.tsx`, `lib/climb-videos/feed-pages.ts`, `feed-reason.ts` |
| The page in front, sound, places | `VideoPager.tsx` |
| Who has a player | `turns.ts` |
| How much a player reads | `read-limits.ts`, `lib/connectivity/metered.ts` |
| To the climb | `use-open-climb.ts` |
| Over the video, and back: whether, and to where | `play-drawer/use-way-back-to-video.ts`, `lib/climb-videos/way-back.ts`, `lib/climb-videos/drawer-over-video.ts`, `player-visit.ts` |
| Links, ten at a time | `link-batches.ts` |
| How long the first swipe took | `use-swipe-wait.ts` |
| The list itself, and who gets the finger | `PagerList.tsx` |
| One video and all that can be done with it | `PagedVideo.tsx` |
| Your own videos in one list, and the pager around it | `own-videos.ts`, `OwnVideosPager.tsx` |
| What is in that list | `components/climb-videos/`: `logbook-video-list.ts`, `climb-video-list.ts`, `use-play-logbook.ts`, `use-play-climb-logs.ts` |
| A private attempt, its file, its buttons and its lock | `PagedAttempt.tsx`, `use-attempt-source.ts`, `use-attempt-notice.ts`, `AttemptRail.tsx`, `AttemptPill.tsx` |
| Its trim and crop | `AttemptEditor.tsx`, around `components/video-post/TrimAndCrop.tsx`, and `lib/attempts/clip-edit.ts` for what is saved |
| What its ⋯ does | `use-attempt-menu.ts`, `use-attempt-actions.tsx`, `use-mark-attempt.ts`, `components/video-post/use-share-clip.ts` |
| What it shares with Your videos | `components/your-videos/`: `selection-actions.ts`, `selection-menu.ts`, `use-selection-menu.ts`, `use-compare-selected.tsx`, and `components/attempts/`: `use-attempt-log.tsx`, `use-copies.ts`, `use-removal.ts`. `use-move-attempts.tsx` is the player's own |
| A video of an import, and its file | `components/your-videos/`: `SortingPlayer.tsx`, `SortingPage.tsx`, `ClipPage.tsx`, `ImportNews.tsx`, `use-sorting-source.ts` |
| Where everything on a page goes | `page-layout.ts` |
| The line, and the time over and under it | `PageScrubber.tsx` |
| The speeds and the study row, and when they are there | `StudyControls.tsx`, `SpeedBar.tsx`, `use-study-row.ts` |
| A hold, a drag, a frame, a speed | `use-page-gestures.ts`, `use-study.ts` |
| Always show every speed | `components/settings/videos/use-speed-settings.ts` |
| The last page | `EndPage.tsx`, `EndPageView.tsx` |
| Which buttons are beside it, what goes in ⋯ | `rail-parts.tsx`, `VideoRail.tsx`, `lib/video-rail.ts` |
| Their switches and arrows | `components/settings/videos/use-rail-settings.ts`, `components/section-layout/use-arranged-rows.ts` |
| The heart, the double tap, the heart that comes up | `use-like-video.ts`, `like-button.ts`, `LikeBurst.tsx` |
| Which likes this phone knows | `lib/climb-videos/video-likes.ts`, `use-video-like.ts` |
| The comments | `components/video-comments/`, which `PagedVideo.tsx` has through `use-video-comments.tsx` |
| One look | `use-watch-look.ts`, `lib/video-watches/watch-look.ts` |
| Looks that still have to be sent | `VideoWatchRuntime.tsx`, `lib/video-watches/watch-queue.ts` |
| The switch and Clear | `components/settings/videos/use-watching.ts`, `watching-section.ts` |

`lib/`, `components/settings/` and `components/section-layout/` are in `packages/mobile/src/`.

Stories: `video-pager--*`, `videos-settings--*`, `video-storage--*`, `rail-settings--*`, and `video-screen--liked`, `--not-liked-with-count`,
`--big-count`, `--like-burst`, `--rail-reordered`, `--rail-one-hidden` and `--rail-all-hidden`. For the controls `video-screen--playing`, `--paused`,
`--slow`, `--fast`, `--dragging`, `--holding`, `--all-speeds`, `--first-pause`, `--playing-on-white` and
`--paused-on-white`. For private attempts `video-screen--attempt`, `--attempt-send`, `--attempt-in-cloud` and
`--attempt-gone`. For sorting `sorting-player--*`. All of them are in the story index of a development build.
