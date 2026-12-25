# Comments on climb videos

Climbers can comment on a video on a climb, and reply. This page covers the backend. Issue
[#9146](https://github.com/boardsesh/boardsesh/issues/9146). The app shows none of it yet. How videos are stored and
watched is in [hosted-beta.md](../operations/hosted-beta.md#videos-on-a-climb).

It is the same `comments` table and the same `addComment`, `comments`, `updateComment` and `deleteComment` as for a log
or a climb. The entity is `climb_video`, and its `entityId` is the id of the video in lower case.

## The switch

`climb-video-comments` is a PostHog flag that works like the
[other two for videos](../operations/hosted-beta.md#switches): off when there is no answer, and off everywhere within a
minute. Watching has to be on for the climber as well.

Off means an empty list, a count of 0, no live updates, and `CLIMB_VIDEO_COMMENTS_OFF` for whoever writes.
`ClimbVideoAccess.commentsOpen` tells the app which it is, so it can leave the whole thing out.

**Don't turn it on for everybody before the app can [report a comment](comment-reports.md).** Both stores ask for that,
and the rules on www say climbers can.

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
| `CLIMB_VIDEO_COMMENTS_OFF` | The switch, or watching, is off for them |
| `CLIMB_VIDEO_POSTING_STOPPED` | An admin [stopped them posting](video-moderation.md#for-admins). That covers comments on videos too |
| `CLIMB_VIDEO_RULES` | They haven't agreed to the [rules](../operations/hosted-beta.md#the-rules) as they are now |
| "Content not available", no code | The video isn't there for them |

Editing a comment asks all of the same. Deleting your own asks nothing.

## The count

`ClimbVideo.commentCount` counts comments and replies that this viewer can read: not the ones that are deleted, that
they reported or that are across a block, and none when the thread is closed to them. A reply whose comment went with somebody's account
isn't counted either, because the thread has no place for it. One query for a whole list.

## Taking a comment away

- **Its author** deletes it with `deleteComment`, as everywhere.
- **The climber who posted the video** takes any comment off it with `removeCommentFromClimbVideo(commentUuid)`. It works
  with every switch off, on a video that is hidden, and for a comment of somebody they blocked. The author isn't told.
  A comment on somebody else's video and one that never was get the same `NOT_FOUND`.

- **An admin** takes away a comment that was [reported](comment-reports.md#for-admins).

All three do the same thing (`social/comment-removal.ts`), for comments on everything else too:

- With replies under it, the comment stays as an empty place and the replies stay under it. Without any it is gone.
- Its words leave the inboxes and the feeds, and an open thread drops it live. An event about it that runs late, or
  twice, writes nothing (`events/standing-comment.ts`), and the inbox and the feed look again when they are read.

When a video or an account goes, its comments go with it. `deleteVideoSocialRows` in
`services/hosted-beta/likes.ts` does that for a video, because nothing in the database links the two. It locks the
comments first, in the order of their ids, and then deletes the notices: the same way round as for one comment.

## Where a comment on a video never shows

The feed of everybody's comments, the feeds of followers, Discord and the pages for search engines.

## Notices

A reply sends `comment_reply` to the author of the comment, as everywhere, and only while they can watch the video.
It carries the climb. The apps that are out open the sheet they have for any comments with it. The climber who posted the video hears of no comment yet: that and the push are
[#9147](https://github.com/boardsesh/boardsesh/issues/9147).

## What the server logs

Never the words. Not when the filter refuses them, and not when the database does: an error of the query that writes a
comment is stripped of its values first (`utils/query-errors.ts`). The app sends our error tracking only the operation
and the code of a request that failed. That came with an app update, so a phone on an older one still sends the words.

## Where it is

| | |
|---|---|
| Who may comment | `packages/backend/src/graphql/resolvers/social/comment-target.ts`, `climb-videos/access.ts` |
| The count, and the climber who posted | `packages/backend/src/graphql/resolvers/climb-videos/comments.ts` |
| Taking one away | `packages/backend/src/graphql/resolvers/social/comment-removal.ts` |
| Tests | `climb-video-comments`, `climb-video-comment-removal`, `comment-removal-locks` and `comment-late-events` in `packages/backend/src/__tests__` |
