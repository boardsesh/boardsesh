# Reporting and taking down climb videos

Any climber who can watch a video on a climb can report it. An admin looks and decides. The climber who
posted the video can ask once for another look, and the owner of a Spraywall can take videos off their
wall. This page covers the backend (#9076). The screens and the words for the notices are #9077. How videos
are stored and played is in [hosted-beta.md](../operations/hosted-beta.md#videos-on-a-climb).

This is about videos that we store. An Instagram or TikTok link on a climb has
[its own reports](beta-link-reports.md), and so do [climbs](climb-moderation.md),
[boards and gyms](directory-reports.md), [climbers](climber-reports.md) and [comments](comment-reports.md).

## The reasons

| Reason | What the climber picks | Who stops seeing it at once |
|---|---|---|
| `DID_NOT_AGREE` | I'm in it and didn't agree | Everyone |
| `ABUSE` | Nudity, hate or abuse | Everyone |
| `CHILD_OR_PRIVATE` | It shows a child or private details | Everyone |
| `NOT_THEIRS` | It's somebody else's video | The reporter |
| `NOT_THE_CLIMB` | Wrong climb, or not climbing | The reporter |
| `OTHER` | Something else, with a note of at least 10 characters | The reporter |

A note has at most 500 characters. The rules for it are those of the board and gym reports
(`@boardsesh/directory-moderation`).

- **Reporting is once per climber and video, ever.** The video leaves the reporter's sight for good, also
  when an admin leaves it up. A second report answers true, changes nothing and does not say what became of
  the first.
- A friend can report a video [that waits for their yes](#a-video-that-waits-for-a-friend). They can't say yes to it any
  more after that.
- Your own video is `CLIMB_VIDEO_OWN`. A video that you can't see gets the same `CLIMB_VIDEO_UNAVAILABLE` as
  one that never was, so a report never tells whether a video exists.
- Five reports a minute and 30 a day.
- None of this asks for the [switches](../operations/hosted-beta.md#switches). Reports, appeals, the queue and the
  sweep keep working while posting and watching are off.

### Keeping the instant hide honest

A video that is hidden by mistake is back within the time an admin needs. A video of a child that stays up
can't be taken back. So the first three reasons hide first, with two limits:

- **Once an admin left the video up, the same reason no longer hides it.** The report still goes to the
  queue. One of the other two reasons does hide it, because nobody has looked for that yet.
- **A climber can have five of these open or turned down.** That counts reports that hid a video and still
  wait, and those of the last 30 days where the video was left up. Beyond five their reports go to the queue
  without hiding anything. A report that ends in a take-down no longer counts, and neither does one of a video
  that the owner of the wall took off, whatever an admin answers.

## What happens to a video

| State | In the table | Climber who posted | Everyone else |
|---|---|---|---|
| Up | `hidden_at` empty | Normal | Normal. Gone for whoever reported it |
| Being checked | `hidden_at` | `removedReason: CHECKING`, still plays | Gone |
| Taken down | `hidden_at`, `taken_down_at`, `hidden_reason` | The reason, the day it is deleted, still plays | Gone |
| Another look asked for | also `appealed_at` | `appeal: WAITING`, no day | Gone |
| Turned down | also `appeal_closed_at` | `appeal: DECLINED`, the day again | Gone |

"Gone" is the same answer as for a video that never was. Nobody else learns that a video is hidden or why.

`review_since` is set while anything waits for an admin, and puts the video in the queue. It keeps the time
of the first report or appeal, so the one that waits longest is first.

**Every change locks the video's row first** (`lockVideo` in `services/hosted-beta/reports.ts`), so a report, an
appeal and a decision happen one after the other. `review_revision` goes up with each. An admin sends the
revision they looked at, and gets `CLIMB_VIDEO_REVIEW_CHANGED` when something came in since. That way nobody
leaves up a video over a report they never read, and two admins can't both decide.

**Taking down** gives the climber one reason: the one the admin picked, or else the gravest of the reports, in
the order of the table above. **Leaving up** clears everything and the video is back where it was, with the links
that were out.

### Another look

A climber can ask once about a video that is taken down, with or without a note. It goes back into the queue.
Granted, the video is back, and the reporters who heard "taken down" hear that it is up again. Turned down, that
is the last answer.

### The owner of a wall

`removeClimbVideoFromWall` works for the owner of the Spraywall that the climb is on, for every video of somebody
else. It is their wall, so there is no reason to pick and nothing to appeal. An admin can't undo it either:
leaving the video up then only answers the reports. For their own video they have delete.

The 30 days start when the owner takes it off, also when we had taken it down before. A climber can have waited
longer than that for our answer to an appeal, and still gets the time to save their video.

A gym's staff can't do this unless they own the wall. They can report. The climber can
post another video there once they delete this one, because a climb has room for
[one of theirs](../operations/hosted-beta.md#one-video-on-a-climb). An owner who doesn't want that has to take them
off the wall.

## Hiding it at the Worker

The row decides, and the backend gives no new links from that moment. Links that are out work for up to two
hours, and only the Worker can end them. `worker_confirmed` says whether the Worker has confirmed what the row says
now. Every change of `hidden_at` sets it to false in the same update (`hide` and `bringBack` in `take-down.ts`). A
change by hand has to do that too.

- Right after a report or decision the backend tells the Worker, and waits for the answer.
- When that fails, the sweep tries again every minute until the Worker has confirmed.
- An answer that gets lost counts as no answer. The Worker can have acted on the call, so it is told again, also
  when the video went back to how it was in between.
- One call at a time per video, and each reads the row when it is its turn. A slow `hide` can't overtake the
  `show` that undid it, and its answer doesn't count for the row that changed meanwhile.

A phone may keep the small cover picture on its screen for an hour after a take-down.

## Deleting the files

The files of a video that is taken down go after 30 days, also when its climber never opened the app. An appeal
that waits stops that. When it is turned down after more than 30 days, they go with the next sweep. A video that
is only being checked is never deleted, however long that takes.

The sweep clears the owner of the row, and from there it is the
[same removal](../operations/hosted-beta.md#recovery-and-rollback) as for any other video. The reports, the
likes, the comments and the notices about those go with the row. The notices in the next section stay.

## What people hear

In the feed and live in an open app. There is no push yet. An app that doesn't know the type shows its general
line.

| Type | To | With |
|---|---|---|
| `climb_video_hidden` | The climber | `CHECKING` |
| `climb_video_taken_down` | The climber | The reason, or `WALL_OWNER` |
| `climb_video_stays_down` | The climber, after another look | The reason |
| `climb_video_restored` | The climber | Only when the video was hidden |
| `climb_video_report_resolved` | Everyone who reported it | `TAKEN_DOWN`, `LEFT_UP` or `GONE` |

A climber hears nothing about a report that left their video up all along. `GONE` means that it went before anybody
decided. What a notice says is in `climb_video_notices`, next to the notification. It outlives the video.

## Who learns what

| | Admins | The climber | Reporters | Others |
|---|---|---|---|---|
| That there is a report | Yes | Only when it hid or removed the video | Their own | No |
| Who reported, how many, their notes | Yes | No | No | No |
| The reason | Yes | After a take-down | No | No |
| That the video is hidden | Yes | Yes | No | No |
| That a climber can't post | Yes | Yes | No | No |

- While a video is being checked its climber doesn't hear the reason. With one friend in the frame, "didn't agree"
  would say who it was.
- A notice has no actor. No count, id or time in the API says that there was more than one report.
- The name of the climb stays out of a notice when its reader can no longer open the climb.
- An admin who didn't come through the queue has no more rights to a video than anybody else.

**Deleting an account.** The reports somebody made stay without their name, because they are about the video. Their
notices go. The videos somebody posted go with their files and the reports about them, and whoever still waited for
an answer hears `GONE`. A stop on posting goes with the account.

### A video that waits for a friend

Nobody but that friend sees [a video that waits for their yes](../operations/hosted-beta.md#a-video-for-a-friend), so
nobody else can have reported it. Whatever says that there is a report would say who made it.

- Whoever filmed it hears nothing of the report. In their own lists the video still waits, also when the report hid it.
- An admin sees it in the queue as hidden, with who filmed it (`climber`) and who it is for (`waitingFor`).
- It stays there until an admin decides, also when the friend says no, blocks whoever filmed it or deletes their
  account. Only whoever filmed it can still delete it, like any other video.
- Both decisions delete it, because there is no yes to come. Whoever filmed it gets `climb_video_not_approved`, the same
  as after a no, and nothing when one of the two blocks the other. There is no take-down to appeal. The friend hears
  `TAKEN_DOWN`, or `GONE` after `LEAVE_UP`.

Once the friend has said yes, a report is about their own video. `filmedBy` then tells an admin who filmed it, also when
that account is private.

## For admins

Global admins only, the same people as for [Spraywall reports](spray-walls.md). An admin of one board type doesn't
count.

1. `climbVideoReports` has the video that waits longest first, with the reports on it, at most 50 of them. The
   playback links in it work for a hidden video too. Its likes and comments are those of the whole
   [conversation](video-comments.md#one-conversation-with-the-log), also while it is hidden, and whoever may read them.
2. `resolveClimbVideoReports` answers everything that waits for one video at once.
3. `setClimbVideoPosting` stops a climber posting videos and [commenting on them](video-comments.md), also on a log with
   a video that is up, or allows both
   again. `climbVideoPostingStops` lists who is stopped. Their videos and comments stay up. Both answer `CLIMB_VIDEO_POSTING_STOPPED`. An upload whose links are out
   [still lands](../operations/hosted-beta.md#recovery-and-rollback), so look at their latest videos too.

An admin's own videos are in the queue as well, with who reported them. There are too few admins to keep them out.

A climber can delete their video while it waits. Then it leaves the queue, and the reports go with it. If it was hidden, so
do its likes and comments. Otherwise those [move to its log](video-comments.md#one-conversation-with-the-log). The log keeps
`Video reported` with the video, who posted it and the reason, but never who reported it.

Reports and take-downs are [counted](../operations/hosted-beta.md#what-to-watch) by reason, without the video, the climb
or anybody's account. A take-down counts once, so turning down an appeal adds nothing, and neither does the wall's owner
taking off a video that was down already.

## Where it is

| | |
|---|---|
| Tables | `packages/db/src/schema/app/climb-video-reports.ts`, and the columns on `hosted_beta_videos` |
| GraphQL | `packages/shared-schema/src/schema/climb-video-reports.ts` |
| Reports, appeals, the wall's owner | `packages/backend/src/graphql/resolvers/climb-videos/reports.ts` |
| Queue, decisions, stops | `packages/backend/src/graphql/resolvers/climb-videos/review.ts` |
| Worker, 30 days, notices | `take-down.ts`, `reports.ts` and `notices.ts` in `packages/backend/src/services/hosted-beta` |
| Who may watch | `climbVideoWatchableCondition` in `packages/db/src/queries/climb-videos.ts` |
| Tests | `climb-video-reports`, `climb-video-review` and `climb-video-take-down` in `packages/backend/src/__tests__` |
