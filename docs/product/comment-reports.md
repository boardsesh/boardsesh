# Reporting a comment

Any signed-in climber can report a comment they can read: on a video, a log, a climb, a session, a playlist, a board, a
gym or a proposal. An admin looks, and takes it away or leaves it up. In the app it is in the ⋯ of
[a comment](video-comments.md#the-). www can't report one yet. This page covers the backend and the admins' queue in
the app. Issue
[#9146](https://github.com/boardsesh/boardsesh/issues/9146). It works like [reporting a climber](climber-reports.md),
and shares its code where it can.

## The reasons

| Reason | What the climber picks |
|---|---|
| `ABUSE` | Hate, threats or bullying |
| `SEXUAL` | Nudity or sex |
| `CHILD_OR_PRIVATE` | About a child, or private details |
| `SPAM` | Spam |
| `OTHER` | Something else, with a note of at least 10 characters |

A note has at most 500 characters.

## What a report does

`reportComment(commentUuid, reason, note)` puts the comment in the admins' queue, and takes it **out of the reporter's own
sight for good**, with everything under it. That holds in the thread, in every count, in the feeds and in their inbox, also
when an admin leaves it up.

**Nobody else sees a difference before an admin decides**, whatever the reason and however many reports there are. Hiding
a comment on one report would let anybody silence anybody.

- **Once per climber and comment, ever.** A second report answers true and changes nothing.
- Five reports a minute and 30 a day.
- Your own comment is `BAD_USER_INPUT`: delete it.
- A comment that isn't there, and one you can't read, get the same `NOT_FOUND` after the same work. A report must not
  tell who blocks you.
- No [switch](video-comments.md#the-switch) closes it. What somebody has read, they can report.

The words are kept with the report, as the reporter read them, because their author can edit or delete the comment
before an admin looks. Deleting it doesn't take it out of the queue.

A climber who wants a comment off their own video can also
[take it off](video-comments.md#taking-a-comment-away). Report first and then take it off: once it is gone there is
nothing left to report. The same goes for blocking whoever wrote it.

## For admins

Global admins only.

1. `commentReports` has one item per comment, the longest waiting first: the words now, the words of the comment it
   answers, who wrote it, and the reports with who made them and the words they read, when those were different. At most
   50 reports: the ones that wait, oldest first, and then the newest answered.
2. `resolveCommentReports` answers them. `REMOVE` deletes the comment [as its author would](video-comments.md#taking-a-comment-away)
   and answers every report on it. `KEEP` leaves it up and answers the ones the admin saw.

An admin sends `upTo`, the last waiting report they saw. Later ones keep waiting after a `KEEP`. When nothing up to there
waits any more, the answer is `COMMENT_REPORTS_CHANGED`: another admin was first, or the account is gone.

**An admin never sees a report on their own comment**, not in the queue and not in its count. Another admin has to do it.
With only one admin it waits in the `comment_reports` table, and nobody hears of it.

To stop somebody commenting on videos, use [`setClimbVideoPosting`](video-moderation.md#for-admins). Nothing stops them
commenting on other things.

**The reason of a proposal** is the first comment in its thread, and is also kept with the proposal. `REMOVE` takes away
the comment only.

### In the app

The menu › Moderation › **Reported comments**. The button is there for global admins, and the server decides who gets an
answer. One card per comment:

- Whose it is, with the way to their profile over the queue, and whether they were stopped posting.
- **On a video**, on a log and so on opens what it was written on, over the queue. A video opens the player, and doesn't
  count in the admin's own watch history. A session, a gym and a board open their own page. For a climb, a log, a playlist and a proposal the queue has too little to open them:
  a climb comes without its board, for one. There it opens the comments. A video that is hidden, deleted or behind a
  block can't be watched, and a dialog says so.
- The words as they are now, with the words of the comment they answer. A report whose reporter read other words has
  those under "Said then".
- How many of the reports that wait have each reason, when there is more than one. Then each report: the reason, the note,
  who sent it and when.
- **Decide** has Remove, Keep, and Stop Sam posting or Let Sam post. Remove asks first, and says that the replies stay.
  Keep doesn't ask, like leaving up a video.
- A comment that its author deleted says "Not there any more", with the words the reporters read. There is nothing left
  to remove, so it only has Close the reports, which is a `KEEP`.

New reports, another admin who was first and a try that failed work as for [climbers](climber-reports.md#in-the-app).
A failed load or decision also asks again whether this is still an admin, and the page closes itself when not. A server
that doesn't know the queue yet gets a line that says so, and no button to try again.

There is no count on the button. None of the queues has one.

## Who learns what

| | Admins | Who wrote it | Who reported it |
|---|---|---|---|
| That there is a report | Yes | Never | Their own |
| Who reported, how many, the notes | Yes | Never | Never |
| What we did | Yes | Only that the comment is gone | Never |

Nobody gets a notice. The log says `Comment reported` with the comment, what it was on and the reason, never who
reported it and never the words. Nothing is counted in analytics, and the
[data export](user-data-exports.md) doesn't have these reports.

From the app, Sentry and Observe get no [request](../analytics/mobile-error-telemetry.md), so nothing of a report. A
session replay shows text as it is, so the cards of every queue sit in a `PostHogMaskView`
(`components/moderation/ReviewCard.tsx` in `packages/mobile/src`).

**Deleting.** The reports go with the account that wrote the comment, and with the video it was on. When its climber deletes
the video and the comments [move to the log](video-comments.md#one-conversation-with-the-log), the reports move too and
stay open. The reports somebody
made stay without their name, and so do the answers an admin gave. For a comment on anything else that is gone, the report
stays until an admin answers it.

## Reading comments

The rule is `commentInSightCondition` in `packages/backend/src/graphql/resolvers/shared/comment-privacy.ts`: not reported by
this viewer, and nobody in a [block](blocking.md) with them, for the comment and for everything above it.
`commentPrivacyCondition` has it inside, so a new place that reads comments with that has nothing to add. The list of
somebody's own reports is read once per statement.

## Where it is

| | |
|---|---|
| Table | `packages/db/src/schema/app/comment-reports.ts` |
| GraphQL | `packages/shared-schema/src/schema/comment-reports.ts` |
| Reporting | `packages/backend/src/graphql/resolvers/comment-reports/report.ts` |
| Queue and answers | `packages/backend/src/graphql/resolvers/comment-reports/review.ts` |
| Shared with the climbers' queue | `packages/backend/src/graphql/resolvers/shared/report-queue.ts` |
| Tests | `comment-reports` and `comment-report-review` in `packages/backend/src/__tests__` |
| Queue in the app, `/moderation/comments` | `components/comment-review/` and `lib/comment-review/` in `packages/mobile/src` |
| What it shares with the other queues | `lib/moderation/` and `components/moderation/` in `packages/mobile/src` |
| Pages it opens over itself | `session/`, `gym/` and `climber/` in `packages/mobile/app/moderation` |

The queue is drawn without a server in `CommentReview.stories.tsx`:
`vp run mobile:ios-shots -- --story comment-review--queue` and `--story comment-review--gone`.
