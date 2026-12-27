# Comments on climb videos

Climbers can comment on a video on a climb, and reply. The backend comes first on this page, then
[the app](#in-the-app). Issue [#9146](https://github.com/boardsesh/boardsesh/issues/9146). How videos are stored and
watched is in [hosted-beta.md](../operations/hosted-beta.md#videos-on-a-climb).

It is the same `comments` table and the same `addComment`, `comments`, `updateComment` and `deleteComment` as for a log
or a climb. The entity is `climb_video`, and its `entityId` is the id of the video in lower case.

## One conversation with the log

A video sits on a log, and the two have the same likes and the same comments
([#9295](https://github.com/boardsesh/boardsesh/issues/9295)). So do several videos on one log. Every like and every
comment stays where it was written, on the log or on one of the videos. They are put together when somebody reads them,
in `services/hosted-beta/log-thread.ts` and nowhere else. A list, a number or a check that needs them asks `threadsOf`.

They belong together when the video is on that log (`tick_uuid`), both are the same climber's, and the viewer may know
that. **On a wall where the climber [goes unnamed](privacy.md) others see two conversations**, because a comment on the video can hold
the name that the log leaves out. Only the climber sees one there.

- **The audience is the log's, for both.** Whoever can't read the log can't watch the video. `threadsOf` asks for
  both ends all the same, for each viewer. One that is closed to somebody gives the same answer as one that never was: an
  empty list, zeros, "Content not available".
- **A video that is hidden, taken down, not ready or reported by the viewer** has no part in it for them. The log
  goes on with its own likes and comments. So does it for everybody while videos are off.
- **A like counts once for each climber**, also when they liked both ends before. Tapping again takes all of them back,
  wherever they are. The answer of `vote` has the number of the whole conversation, under the id that was asked about.
- **A reply goes where its comment is**, whichever end it is sent to. `entityType` and `entityId` of a comment in the
  answer can be those of the other end. There is one level of replies on a log with a video, as under a video.
- **Live updates** come for the end that is open. What somebody writes at the other end is there the next time the
  comments are asked for.

What happens to it:

| | At the video | At the log |
|---|---|---|
| The video comes on a log, or on another one | Go along with the video | Stay |
| The video is hidden or taken down | Gone until it is back | Stay |
| Its climber deletes the video | Move to the log, with the reports and the notices | Stay |
| The same, but it was hidden, on no log, or the climber goes unnamed there | Go with the video | Stay |
| A taken-down video runs out after 30 days | Go with the video | Stay |
| The log is deleted, and the video stays | Stay | Go with the log |

The move is `services/hosted-beta/move-thread.ts`. It happens in the transaction that takes the video from its climber,
so nobody ever finds the comments at neither end. It leaves one like for each climber, and no notice is told a second time.
**Whoever writes here takes the account first, then the log, the video, the comments and the notices.** The likes of a place
are changed by one at a time (`holdLikeCounts`), or `vote_counts` misses one.

`logExtras(tickUuids)` answers the likes, the comments and the videos of up to 100 logs, in as many queries as
for one. A log that the viewer can't read is left out. `videoCount` is for its climber every video they posted there, whatever became of
it and also with videos off, and for others the ones they can watch. For its climber it counts what `deleteTick` would
take: when Aurora gave us one send twice, also the videos on the log that the logbook hides. `audience` is who can read the log and
watch its videos, with the climber's default worked in, and null for everybody but its climber.

## The switch

Comments have none of their own. They are on while videos are, by
[`HOSTED_BETA_ENABLED`](../operations/hosted-beta.md#switches), and whoever can watch a video has them.

With videos off there is an empty list, no live updates, and `CLIMB_VIDEO_COMMENTS_OFF` for whoever writes.
`ClimbVideoAccess.commentsOpen` is the same as `canWatch`. It stays, because the apps ask for it.

**So the app in the stores has to be able to [report a comment](comment-reports.md) before
[videos open to everybody](../operations/hosted-beta.md#launch-day).** Both stores ask for that, and the rules on www say
climbers can.

## Who may read and write

Whoever may watch the video, and only while it is up. A video that is being checked or taken down has no thread, also
for its own climber, and neither has one that isn't ready.

- **A comment you reported** is gone for you, with everything under it. See [comment-reports.md](comment-reports.md).
- **Blocks** work both ways. Neither sees what the other wrote, nor what others wrote under it, and it isn't in the
  count. See [blocking.md](blocking.md).
- **Private accounts.** The climber who posted the video reads everything under it. Everybody else reads a comment by
  the [rules for its author](privacy.md).
- **One level of replies.** A reply answers a comment, not another reply: that is `BAD_USER_INPUT`. The app sends the
  comment at the top as `parentCommentUuid`.
- **No comments on a comment.** Elsewhere a comment can be an `entityId` itself. For a comment on a video that is
  "Content not available" to write and an empty list to read, because the switch, the stop and the rules go by the
  video.

What a write is refused with, in the order they are checked:

| Code | When |
|---|---|
| `COMMENT_WORDS_REFUSED` | The [word filter](comment-filter.md) |
| `CLIMB_VIDEO_COMMENTS_OFF` | Videos are off |
| `CLIMB_VIDEO_POSTING_STOPPED` | An admin [stopped them posting](video-moderation.md#for-admins). That covers comments on videos too |
| `CLIMB_VIDEO_RULES` | They haven't agreed to the [rules](../operations/hosted-beta.md#the-rules) as they are now |
| "Content not available", no code | The video isn't there for them |

Editing a comment on a video asks all of the same. Deleting your own asks nothing.

**On a log with a video that is up** the last ones count too, because it is read under the video: the stop for everybody,
and the rules for whoever can watch one of those on the log. On any other log neither is asked.

**The rules are only asked there of an app that can show them.** It says so with `canShowVideoRules: true` in
`addComment`. Apps from before videos and the comments on www leave it out. For them a refusal would be a comment that can
never be sent, on a log that looks like any other. Editing on a log never asks for the rules, because only www can
edit. The stop goes for all of them.

**The rules are only asked there of an app that can show them.** It says so with `canShowVideoRules: true` in
`addComment`, and our app does for every comment on a log. Apps from before videos and the comments on www leave it out.
For them a refusal would be a comment that can never be sent, on a log that looks like any other. Editing on a log never
asks for the rules, because only www can edit. The stop goes for all of them.

- **What is sent to a video always needs the rules**, whatever the client says, also a reply there to a comment that is
  on the log.
- **A reply on www to a comment that sits on the video of a log is still refused** for somebody who never agreed to the
  rules. It goes [where its comment is](#one-conversation-with-the-log), on the video. www shows that comment on the log
  with a **Reply** like any other, can't show the rules, and says "Failed to post reply". They can comment on the log
  itself there, or reply in the app. 2.9.1 and older have no replies on a log.

## The count

`ClimbVideo.commentCount` counts comments and replies that this viewer can read, those on its log and on the other
videos there included: not the ones that are deleted, that
they reported or that are across a block, and none when the thread is closed to them. A reply whose comment went with somebody's account
isn't counted either, because the thread has no place for it. A few queries for a whole list, however long it is
(`services/hosted-beta/thread-totals.ts`).

## Taking a comment away

- **Its author** deletes it with `deleteComment`, as everywhere.
- **The climber who posted the video** takes any comment off it with `removeCommentFromClimbVideo(commentUuid)`, and off
  any log of theirs too, with or without a video. It works
  with every switch off, on a video that is hidden, and for a comment of somebody they blocked. The author isn't told.
  A comment on somebody else's video or log and one that never was get the same `NOT_FOUND`.

- **An admin** takes away a comment that was [reported](comment-reports.md#for-admins).

All three do the same thing (`social/comment-removal.ts`), for comments on everything else too:

- With replies under it, the comment stays as an empty place and the replies stay under it. Without any it is gone.
- Its words leave the inboxes and the feeds, and an open thread drops it live. An event about it that runs late, or
  twice, writes nothing (`events/standing-comment.ts`), and the inbox and the feed look again when they are read.

When a video or an account goes, the comments that are still on it go with it. `deleteVideoSocialRows` in
`services/hosted-beta/likes.ts` does that for a video, and `deleteTickSocialRows` for a log, because nothing in the
database links the two. It locks the
comments first, in the order of their ids, and then deletes the notices: the same way round as for one comment.

## Where a comment on a video never shows

The feed of everybody's comments, the feeds of followers, Discord and the pages for search engines.

That goes by where it was written. A comment on the log is in those feeds as on any log, also when it was read under
the video. One that moved to the log with a deleted video is a comment on a log from then on.

## Notices

Issue [#9147](https://github.com/boardsesh/boardsesh/issues/9147). What a tap on one does is
[further down](#from-a-notice).

| Type | To | About |
|---|---|---|
| `comment_on_climb_video` | The climber who posted the video | Any comment or reply on it by somebody else |
| `comment_reply` | The author of a comment | A reply to it |

Nobody gets two for one comment. When both are the same person, it is the reply.

A comment on the log is a `comment_on_tick`, whether there is a video on it or not, and a reply to one is about the log. Neither
sends a push. **A like is told once** for the log and all its videos, however often it is taken back and given again and at
whichever end (`services/hosted-beta/like-notices.ts`).

- **What it carries.** `entityId` is the video. `commentUuid` and `parentCommentUuid` say where in the thread, and the
  climb is with it. Older apps open that climb, or for a reply the sheet they have for any comments. The
  climb has no name or holds when the receiver may not open it. The inbox groups by video, and a group is about its newest comment.
- **The app's inbox asks for `commentUuid` and `parentCommentUuid`.** A backend from before those refuses the whole inbox
  for a field it doesn't know, so never roll it back below them.
- **Who gets none.** Whoever wrote the comment, anybody across a block, and anybody who may not read the comment or
  watch the video. It is the rule of the inbox itself (`notificationPrivacyCondition`), asked before the notice is
  written, so the two can't differ.
- **When it goes.** With the comment, however it was taken away, with its author's account, with a block, and while the
  video is hidden or taken down: there is no thread to open then. A like stays through that.
- **The switch.** While videos are off, nothing new is written or pushed, and it isn't tried again. What
  somebody heard before stays in the inbox without the words.

### The push

Both types send one, and nothing else about a video does. Neither does a reply on anything but a video.

The title is the name of the climb, or "New on a climb video" when the receiver may not open it. The body says who:
"Sam commented on your video", "3 new comments on your video", "Sam replied to you". **Never what they wrote.** The
number is the comments since the last push for that video that are still there and unread.

- **One for a video in an hour, and five in a day**, for each climber, both types together. These are the last 60
  minutes and the last 24 hours, not a clock hour or a calendar day. What comes in between is in the inbox only.
- The hour runs from when a push goes out. One that couldn't be sent within an hour of its notice is dropped, so after
  an outage they don't arrive together.
- Several phones count as one. Without a phone to send to nothing is counted. A push that is queued stays counted,
  also when the comment is removed or read before it goes out.
- The counts are rows in `climb_video_comment_pushes`, at most five for a climber. A lock on the climber in the
  database keeps the count right with several backends and comments at the same moment.
- **Asked again right before each try to send it**: everything above, the settings and the switch. A push whose notice
  they have read by then isn't sent.

`data` holds `type`, `notificationUuid`, `videoId`, `commentUuid` and `parentCommentUuid`, and not whom it was for. An app
that doesn't know the type just opens.

### What a climber can switch off

`climbVideoNotificationSettings` reads it and `setClimbVideoNotificationSettings(input)` changes it. All three are on
until somebody switches one off. They are saved with the account (`climb_video_notification_settings`), and work with
videos off.

| Field | Decides |
|---|---|
| `likes` | Likes on their videos, in the inbox |
| `comments` | Comments on their videos and replies to theirs, in the inbox. Off means no push either |
| `commentPushes` | The push for the same |

`input` takes only what changes, so two phones don't undo each other. A setting is about what comes after it: the
notices that are in the inbox stay.

The switches are under **Settings › Videos**, for whoever can watch or add videos, once the server has said how they are.
A switch goes back when it wasn't saved. The one for the push is off and can't move while comments are off, and is as it
was when they are on again. When the phone itself lets no push through, a line under it says so, with a button that asks
the phone, or opens its settings when it can't be asked any more. The account's choice is saved whatever the phone says.

## What the server logs

Never the words. Not when the filter refuses them, and not when the database does: an error of the query that writes a
comment is stripped of its values first (`utils/query-errors.ts`).

The app's error tracking gets the operation and the code, not the comment
([what a report says about a failed request](../analytics/mobile-error-telemetry.md#what-a-report-says-about-a-failed-request)).
That part came with an app update, so a phone on an older one doesn't have it yet. www sends no failed comment
anywhere. Every list of comments is masked in the app's session recordings.

## In the app

**Comments** is on the rail under Like, with the number, or the word while there is none. A climber can
[move it or put it in ⋯](video-swiping.md#the-buttons-beside-the-video). It is only there when `commentsOpen` is
true. Not on one of their own that is going up, being prepared, hidden or taken down, nor for an
admin with a report to decide.

### The panel

A part of the player, not the native sheet. Why is in
[mobile-sheets-vs-routes.md](../mobile/mobile-sheets-vs-routes.md#comments-over-a-playing-video).

- It opens at half height and drags up to 90%, by its top. A pull down closes it, and so do ✕ and
  Android's Back. A tap on the handle changes between the two heights. A tap on the video pauses it, as always.
- **The video is never cropped or covered.** It gets smaller above the comments and keeps looping, without its
  buttons. With 320 points or more of black beside it (an iPad on its side, an open Duo) the comments stand there and
  the video only moves aside.
- **It stays on this video.** The pages don't turn while it is open.
- **The video waits** while they type, while a report or the rules are open, as long as a screen reader is on, and at 90%,
  where there is nothing left to see of it. It goes on after that, unless it stood still before or they stopped it
  themselves meanwhile.
- What they typed is kept until they leave the page, also when they close the panel. A comment that is on its way goes on
  without the panel: what went up is out of the field when they come back, and a refusal is there with its words.
- When the video goes, or they report it, the panel goes too, and the rules with it.
- After closing, a screen reader goes on from the button that opened them. Known gap: when that was the row in ⋯, there is
  no button to go back to, and the phone picks where it goes on.
- 20 comments at a time, newest first. Replies are closed until they ask, and then the 100 newest are there, oldest
  first. An answer to a reply goes under the same comment.

### Times

"0:07" in a comment is a link, when the video is that long. It jumps there and pauses, and at 90% the panel
goes back to half height to show it. Nothing is stored about it (`lib/comments/comment-times.ts`). While the video stands
still a button **Add 0:07** puts that time in the comment.

### On a log

The comments on a log open in the app's comment sheet, from the player, from the Everyone list and from the menu of a row in
a Logbook (`LogThreadSheet.tsx`). In that sheet a log has what a video has: replies under a comment, the rules before a first
comment when the server asks for them, and the same ⋯. It uses the same parts, for a log without a video too. Sessions and playlists have the
sheet as it was, without replies. A time in a comment is only words there, because a log can have several videos or none.

**The app has one place that joins a log and its videos** (`one-conversation.ts`). Every list and the player's videos
say which log a video is on (`logUuid`), and `videoLogs` keeps that for whoever is signed in.

- **The videos** read `videoLikes` and `videoCommentCounts`, which have one entry for a log and everything on it.
- **The lists of logs** have their own copies: the Climbers card and the list behind it, your Logbook card, session
  cards and the rows of a Logbook. A like is written into all of them at once, and goes back in all of them when it
  fails. A comment is counted there once the server has it. The open comments of both ends get it as well.
- **One like at a time**, also when somebody taps the heart on the log while the one on the video is on its way.
- **A like that failed** goes back, and then the app asks how that log is. Only that one, because a logbook can have
  many pages loaded. The same when the video came to another log while the like was on its way: nobody on the phone can
  say which log the answer counted, so the old one goes back and both are asked about (`refreshPlaces`).
- **A video on no log** passes through with its own numbers. So does one that isn't up, and one whose log the viewer may not
  know: the server gives no `logUuid` for it, and the app forgets the one it had.
- **An older server** doesn't know `logUuid`. The app then asks for the same lists without it, and each end has its own
  numbers, as before.
- An answer that comes after somebody else signed in teaches the app nothing.

### When it doesn't send

The text stays in the field, and a line above it says why: the words, comments that are off, an account that was
stopped, too many at once, no signal, a video or a comment that is gone. On a log the line about an account that was
stopped is about the log. For those last two the server has no code, so
`readCommentRefusal` goes by its words. **They have to stay the same** in `social/comments.ts`, `comment-target.ts` and
`entity-validation.ts`, which has them for a log, a session, a playlist, a climb, a board and a gym. Tests in
`climb-video-comments.test.ts` and `comment-refusal-words.test.ts` fail when they don't. For
`CLIMB_VIDEO_RULES` the rules open as **Before you comment**, and after **Agree** the same comment is sent. www says the same things, without the rules: a video has no comments there.

**An answer that gets lost** looks like a failure, while the comment may be up. So the app reads the newest 20 and looks
for a new one of theirs with the same words in the same place. If it is there, it counts as sent. When the phone can't
look either, it says that it failed, and looks again before it sends the same words a second time
(`lib/comments/lost-answer.ts`). All comments go through this. When they chose other people to see it since, the one that
is up is changed to that, and not sent again.

### The ⋯

The same one for comments on videos, logs, sessions, playlists, climbs, boards and gyms.

| | Who sees it | What it does |
|---|---|---|
| Delete | Its author | Asks first. With replies it says that those stay |
| Remove from your video, or your log | Whose video or log it is, on somebody else's comment | Asks first, and says that the author isn't told |
| Report | Everybody else | Five reasons, see [comment-reports.md](comment-reports.md). It is gone from their sight at once |
| Block | Everybody else | See [blocking.md](blocking.md) |

### The number

It follows at once on every screen that has the video, or [another one on the same log](#on-a-log), and goes back when the request fails. A list that is refreshed
updates it too, also in a player that is open. `videoCommentCounts` keeps what the lists say: one that was asked for
before the last answer is older news.

### From a notice

A tap in the inbox and a tap on a push do the same (`use-open-video-notice.ts`). The video opens with the comments up,
at that comment, on another background. For a reply its thread is open.

- **It looks for the comment** down to 10 pages, and stops when they scroll themselves. When the comment is gone, the
  comments are just open. It happens once: when they close the comments, or swipe away and back, those start at the top.
- **The video can't be watched any more**, or is hidden or taken down: a dialog says "This video is gone", and nothing
  else opens. That is also what it says on one of their own, which has no comments then. When watching is off for them it
  says "We can't show this video right now".
- **A push waits** until somebody is signed in. It doesn't say whom it was for, so the app looks first. A comment on a video
  opens only for the climber who posted that video. A reply opens only when its notice is among the newest 50 of whoever is
  signed in. Otherwise it says "We can't open this".
- **A push can come over anything.** Sheets that are up are closed first, because the player would open under them. Over the
  climb's player, another video, a comparison or the Post screen it opens on top. When they go on
  to a climber's profile, all of those close but the Post screen: it may hold an edit, or a post that is still being made.
  The profile is then under it ([#9242](https://github.com/boardsesh/boardsesh/issues/9242)).
- **A like** opens its video without the comments, or the climb.

Stories: `video-comments--*`, `log-thread--*`, `video-notices--rows` and `video-notice-settings--*` in the story index of a development
build.

## Where it is

| | |
|---|---|
| What a log and its videos share | `log-thread.ts`, `thread-totals.ts`, `thread-likes.ts`, `like-notices.ts` and `move-thread.ts` in `packages/backend/src/services/hosted-beta` |
| Reading a thread | `packages/backend/src/graphql/resolvers/social/comment-thread.ts` |
| `logExtras` | `packages/backend/src/graphql/resolvers/climb-videos/log-extras.ts` |
| Who may comment | `packages/backend/src/graphql/resolvers/social/comment-target.ts`, `climb-videos/access.ts` |
| Taking one off your own video or log | `packages/backend/src/graphql/resolvers/climb-videos/comments.ts` |
| Taking one away | `packages/backend/src/graphql/resolvers/social/comment-removal.ts` |
| Notices | `packages/backend/src/services/hosted-beta/comment-notices.ts`, and what still stands in `graphql/resolvers/shared/notification-feed-types.ts` |
| The push and its limits | `packages/backend/src/services/hosted-beta/comment-push.ts` |
| The settings | `packages/backend/src/services/hosted-beta/notification-settings.ts` |
| Tests | `log-thread-sight`, `log-thread-likes`, `log-thread-comments`, `log-thread-notices`, `log-thread-move`, `log-extras`, `climb-video-comments`, `climb-video-comment-removal`, `comment-removal-locks`, `comment-late-events`, `climb-video-comment-notices` and `climb-video-comment-pushes` in `packages/backend/src/__tests__` |
| The panel and the button | `packages/mobile/src/components/video-comments/` |
| The ⋯, sending, one comment, for every kind of comment | `packages/mobile/src/components/comments/`, `packages/mobile/src/lib/comments/` |
| The number | `packages/mobile/src/lib/climb-videos/video-comment-counts.ts` |
| One set of likes and comments for a log and its videos | `one-conversation.ts` and `video-logs.ts` in `packages/mobile/src/lib/climb-videos` |
| The comments on a log | `packages/mobile/src/components/you/CommentSheet.tsx`, `CommentThread.tsx` |
| What a tap on a notice opens | `packages/mobile/src/components/notifications/video-notice.ts`, `use-open-video-notice.ts` |
| The same for a push | `packages/mobile/src/notifications/video-comment-push.ts`, `use-open-pushed-video.ts` |
| Going to the comment | `packages/mobile/src/components/video-comments/use-go-to-comment.ts` |
| The switches | `packages/mobile/src/components/settings/videos/use-video-notices.ts`, `notices-section.ts` |
| www | `packages/web/app/components/social/` |
