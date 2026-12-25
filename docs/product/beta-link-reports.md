# Reporting a beta link

Any signed-in climber can report an Instagram or TikTok link on a climb. An admin looks and decides: it comes
off, or it stays on. Both are in the app. Issue [#9124](https://github.com/boardsesh/boardsesh/issues/9124).

A link is not a video of ours. The video stays on Instagram or TikTok whatever we do, so all this settles is
whether Boardsesh points at it. [Videos that climbers post here](video-moderation.md),
[climbs](climb-moderation.md), [climbers](climber-reports.md) and [boards and gyms](directory-reports.md) have
reports of their own.

## The reasons

The gravest first.

| Reason | What the climber picks | Where it comes off |
|---|---|---|
| `DID_NOT_AGREE` | I'm in it and didn't agree | Every climb |
| `ABUSE` | Nudity, hate or abuse | Every climb |
| `CHILD_OR_PRIVATE` | It shows a child or private details | Every climb |
| `SPAM` | Spam or ads | Every climb |
| `NOT_THE_CLIMB` | Wrong climb, or not climbing | That climb |
| `OTHER` | Something else, with a note of at least 10 characters | Every climb |

A note has at most 500 characters. The rules for it are those of the board and gym reports
(`@boardsesh/directory-moderation`).

## Which video it is

A link is known by its video, not by its address (`betaLinkIdentity`). Every spelling of an Instagram address or of
a long TikTok address means the same video, and a report or a decision about one spelling counts for all of them.

**Known gap:** a short TikTok address (`vm.tiktok.com/...`) doesn't say which video it is, and we never follow it. So
each one counts as a video of its own. When the same video comes back under another short address, it needs a report and
a decision of its own.

## What a report does

It puts the link in the admins' queue and takes it out of the reporter's sight for good, whatever the admin
decides. For `NOT_THE_CLIMB` that is on that climb, for the other reasons on every climb.

**It never hides the link from anybody else, for no reason and no number of reports.** We don't host the video, and a
wrong report would only cost a climb its beta.

- One report per climber, video and climb, ever. A second one answers true and changes nothing, also once the link
  is gone: it must not say what became of it.
- Five reports a minute and 30 a day.
- Somebody can report a link that they added themselves. No screen takes one off for them today, so this is a
  way out.
- A link they can't see on that climb is `BETA_LINK_UNAVAILABLE`, "This link is already gone". That is the same for one
  on a private wall, one by somebody who blocks them, one that is off, and one that never was there, after the same
  work.

## Sending one

The ⋯ on a card in a climb's **Beta Videos** has **Report this link**. On a reel it stands under
[Compare with this reel](compare-tries.md#getting-in), with a line between them. Whoever is signed out has no Report,
and with nothing to compare no ⋯. A board's own list can have links to neither Instagram nor TikTok. Those have no
Report, because the server takes none on them: both sides ask `isBetaVideoUrl`.

The cards on Home, on a profile and in a session have no ⋯. They only lose what was reported.

- **The sheet** has the reasons above, a note, and who gets to see it. There is no "Also block": the name on the card
  is the one on Instagram or TikTok, and that is often not who added the link.
- **It goes at once** from every list in the app, and comes back when the report did not go through. The app hides as
  much as the server does for the reason they picked (`comesOffEverywhere`): for `NOT_THE_CLIMB` the video on that
  climb (`linkId` in `gone-videos.ts`), for the other reasons the video on every climb (`linkVideoId`). The line of
  thanks says which. Until the app starts again it can hide more: the server keeps nothing about a link that is gone
  already, and only the first reason when somebody sends a second one.
- **Once the report arrived** the app asks again for the links on climbs and for recent beta. A profile and an open
  session stay as they are, because the video is out of them already and a profile would go back to its top. The
  server's list is shorter then, by one for each climb the video was on, so the next page of that profile can miss as
  many until it is opened again.
- **The sheet stays** when the shelf under it goes, because `LinkReportHost` holds it and not the card. That one sits
  next to `CompareReelHost`, in both of [its places](compare-tries.md#comparing-with-a-reel) and for the same reasons.
  Each link gets a form of its own, so the next one starts empty while the last is still on its way.

## For admins

Global admins only. An admin of one board type doesn't count.

1. `betaLinkReports` has one item per video and climb, the longest waiting first. It has the link, the name on
   Instagram or TikTok, who added it to Boardsesh, and the reports with who made them. At most 50 reports: the ones that
   wait, oldest first, and then the newest answered. Links on private walls are in it, and so are the admin's
   own.
2. `resolveBetaLinkReports` answers with `TAKE_OFF` or `LEAVE_ON`. For `TAKE_OFF` the admin can pick the reason, which
   decides how far it reaches. Without one it is the gravest of the reports they saw.

An admin sends `upTo`, the last waiting report they saw. Reports after it keep waiting, so nobody answers one they
never read. When nothing up to there waits any more, the answer is `BETA_LINK_REPORTS_CHANGED`: another admin was first.

**One exception: taking a video off every climb answers every report of it**, also those on other climbs and those that
came in since. Off everywhere is the most we can do about a video, so there is nothing left to decide.

`isOnClimb` is false when the link went from the climb since, or is off already. It can still be answered. Taking
off a link that is gone keeps it off when a sync brings it back.

`LEAVE_ON` for a link that is gone only closes its reports. They are kept as `LEAVE_ON`, because nobody took it off and
a sync can bring it back. Its reporters get the same notice as for a link that is on. So that one says "We didn't take
it off, but you won't see it", and never that the link is still there.

After `NOT_THE_CLIMB` later reports on that climb still wait, because they can ask for more. Answering those with
`LEAVE_ON` leaves the link as it is, and that is off. The reports are then kept as `TAKE_OFF` and that is what the
reporters hear.

### In the app

The menu › Moderation › **Reported links**. The button is there for global admins, and the server decides who gets an
answer. One card per video and climb:

- The picture opens the video on Instagram or TikTok. The badge on it says which of the two. The picture stays out of
  session replays.
- Beside it are the climb, the board, the name on Instagram or TikTok, "Added by Sam", how many reports wait and since
  when. "From the board's own list or a deleted account" stands there when nobody can be named: the server can't tell
  the two apart. "Not on this climb any more" is `isOnClimb`.
- Each report has the reason in the words it was sent with, the note, who sent it and when, and what was decided.
- **Decide** has Take it off and Leave it on. For a link that isn't on the climb any more the second one is Close the
  reports.
- **Take it off** asks why, in the words that whoever added the link gets to read. The gravest report that waits is
  picked already. Under the reasons it says "It comes off every climb and stays off", or for the wrong climb "It comes
  off this climb only". The app always sends the reason that is picked.
- Off every climb takes every card of that video off the queue at once, also those of other climbs and with reports that
  the admin didn't see. The server answered all of them.
- When something else came in meanwhile, or more waits than the card showed, the queue loads again and the card says
  "Look again, then decide". With no card left a dialog says that nothing was saved, or after a try that failed only that
  the reports aren't waiting any more. That is the same as for [climbers](climber-reports.md#in-the-app).

The server's `id` of an item is that of its oldest waiting report, so it changes with an answer. The app knows a card by
its board, climb and video (`linkReviewKey`).

## How a link stays off

A removal is a row in `beta_link_removals` and a rule for every read (`linkNotTakenOff` in
`packages/db/src/queries/beta-links.ts`). The link's own row stays, so a sync that writes it again changes nothing.
Adding it by hand is refused: `BETA_LINK_TAKEN_OFF`, or `BETA_LINK_NOT_THIS_CLIMB` where only that climb is the wrong one.
The app says both in its own words (`components/beta-link/use-attach-trouble.ts`), also for a link shared from Instagram.
A log that comes with such a link is saved without it.

Somebody can add the video while an admin takes it off. One waits for the other then: the link is refused, or it is there
in time and comes off with the rest. Otherwise it would hold on to its log, and to the video, with nobody seeing it.

The [nightly snapshots](../data/board-snapshots.md) leave it out from the next one on. One that is already out keeps it.

Taking a link off also:

- lets go of the log it hangs on, so that its climber can put another video there. The removal keeps which log it was.
- for `NOT_THE_CLIMB` only, lets go of the video, so that it can go on the climb it shows.

### Putting it back

There is no way back in the app. By hand, with the video from the row in `beta_link_removals`:

```sql
BEGIN;

-- Every climb where somebody lost the link has a row. For NOT_THE_CLIMB, add the climb to all three statements:
-- AND removal.climb_uuid = '...'
UPDATE board_beta_links AS link
SET tick_uuid = removal.tick_uuid
FROM beta_link_removals AS removal
JOIN boardsesh_ticks AS tick ON tick.uuid = removal.tick_uuid
WHERE removal.video_identity = 'tiktok:7312345678901234567'
  AND link.board_type = removal.board_type
  AND link.climb_uuid = removal.climb_uuid
  AND strpos(link.link, substr(removal.video_identity, strpos(removal.video_identity, ':') + 1)) > 0
  -- Only their own row. The same video can be on the climb from a sync too, and a log holds one link.
  AND link.created_by_user_id = tick.user_id
  AND link.tick_uuid IS NULL
  -- They can have put another video on that log since.
  AND NOT EXISTS (SELECT 1 FROM board_beta_links AS other WHERE other.tick_uuid = removal.tick_uuid);

-- Only does something after NOT_THE_CLIMB, and only when the video isn't on another climb by now. A row of the
-- Aurora sync never had this.
UPDATE board_beta_links AS link
SET video_identity = removal.video_identity
FROM beta_link_removals AS removal
WHERE removal.video_identity = 'tiktok:7312345678901234567'
  AND removal.reason = 'NOT_THE_CLIMB'
  AND link.board_type = removal.board_type
  AND link.climb_uuid = removal.climb_uuid
  AND (link.created_by_user_id IS NOT NULL OR link.board_type = 'moonboard')
  AND strpos(link.link, substr(removal.video_identity, strpos(removal.video_identity, ':') + 1)) > 0
  AND NOT EXISTS (SELECT 1 FROM board_beta_links AS other WHERE other.video_identity = removal.video_identity);

DELETE FROM beta_link_removals AS removal
WHERE removal.video_identity = 'tiktok:7312345678901234567';

COMMIT;
```

"Recent beta" on Home can take up to a day to show it again, or until somebody adds a link. Whoever reported it still
doesn't see it. Nobody hears that it is back.

## What people hear

In the feed, and live in an open app. There is no push. An app that doesn't know the type shows its general line.

| Type | Who gets it |
|---|---|
| `beta_link_report_taken_off` | Everybody whose report got that answer |
| `beta_link_report_left_on` | The same. It says that we didn't take the link off, not that it is on: it can be gone |
| `beta_link_taken_off` | Whoever added the link, on every climb where it came off. Not when they reported it themselves: they get the first one |

None of them has an actor. `entityId` is `board:climb:link` and there is no entity type. The feed adds the climb, and
leaves its name out for somebody who can't open it any more.

Whoever added the link can ask why it came off, with `betaLinkTakenOffReason` and the notice's id. The reason is not in
the notice itself, because an app that asks its feed for a field that the server doesn't have gets no feed at all.

A link that came with a board's own list was added by nobody, so nobody hears about that one.

In the app a tap on `beta_link_taken_off` asks for the reason and says it in a dialog, with legal@boardsesh.com for
somebody who doesn't agree. When the link was put back by hand it says "Your link is back on the climb". The two for a
reporter open the climb. When they can't open it any more, a tap only marks the notice as read.

## Who learns what

| | Admins | Who added the link | The reporter | Everybody else |
|---|---|---|---|---|
| That there is a report | Yes | Never | Their own | Never |
| Who reported, how many, the notes | Yes | Never | Never | Never |
| That it came off | Yes | Yes | Yes | When they try to add it |
| Why | Yes | Yes | Never | Whether it only is the wrong climb |
| That we didn't take it off | Yes | Never | Yes | Never |

The log says which video, on which climb, and for what reason, never who reported it. Nothing is counted in analytics.
The [data export](user-data-exports.md) doesn't have these reports.

**Deleting an account.**

- Of a reporter: the report stays without their name, because it is about the link. They hear nothing.
- Of an admin: what they answered and took off stays, without their name.
- Of whoever added the link: the link stays off, or in the queue without their name. The removal keeps the id of the log
  it hung on, which leads nowhere once the log is gone, and nothing else about them.

## Where it is

| | |
|---|---|
| Tables | `packages/db/src/schema/app/beta-link-reports.ts` |
| Read rule | `packages/db/src/queries/beta-links.ts` |
| GraphQL | `packages/shared-schema/src/schema/beta-link-reports.ts` |
| Reporting | `packages/backend/src/graphql/resolvers/beta-link-reports/report.ts` |
| Queue | `packages/backend/src/graphql/resolvers/beta-link-reports/review.ts` |
| Answers | `packages/backend/src/graphql/resolvers/beta-link-reports/decide.ts` |
| Notices | `packages/backend/src/services/report-answers/` |
| Adding it again | `packages/backend/src/graphql/resolvers/ticks/beta-link-insert.ts` |
| Tests | `beta-link-reports`, `beta-link-report-review`, `beta-link-report-answers` and `beta-link-taken-off` in `packages/backend/src/__tests__` |
| Sending one in the app | `components/link-reports/`, and the ⋯ in `components/video-compare/ReelCard.tsx`, in `packages/mobile/src` |
| Queue in the app, `/moderation/links` | `components/link-review/` and `lib/link-review/` in `packages/mobile/src` |
| Requests, reasons and lists in the app | `lib/link-reports/` in `packages/mobile/src` |
| The words for a reason in the app | `components/link-reports/use-link-reason-words.ts` in `packages/mobile/src`. Those that a video has too are in `components/report-problem/use-reason-words.ts` |
| What the notices say and do in the app | `components/notifications/report-answer-notice.ts`, `use-explain-link-off.ts` in `packages/mobile/src` |

Both are drawn without a server. The sheet is in `ReportLink.stories.tsx`:
`vp run mobile:ios-shots -- --story report-link--report`. The queue is in `LinkReports.stories.tsx`:
`--story link-reports--queue` and `--story link-reports--take-off`.
