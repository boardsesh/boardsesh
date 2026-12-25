# Reporting a climber

Any signed-in climber can report another one: for a name or a picture, for bullying, for pretending to be
somebody else. An admin looks, does what is needed, and answers. Both are in the app. Issue
[#9121](https://github.com/boardsesh/boardsesh/issues/9121).

A report hides nobody. Whoever wants somebody out of their sight [blocks them](blocking.md), and the two go
together well. Videos, comments, links, climbs, boards and gyms have reports of their own: [videos](video-moderation.md),
[comments](comment-reports.md), [Instagram and TikTok links](beta-link-reports.md), [climbs](climb-moderation.md),
[boards and gyms](directory-reports.md).

## The reasons

| Reason | What the climber picks |
|---|---|
| `NAME_OR_PICTURE` | A name or picture that isn't OK |
| `BULLYING` | Bullying or threats |
| `PRETENDING` | Pretending to be someone else |
| `OTHER` | Something else, with a note of at least 10 characters |

A note has at most 500 characters. The rules for it are those of the board and gym reports
(`@boardsesh/directory-moderation`).

## What a report does

It puts the climber in the admins' queue. **Nothing else, and no number of reports changes that.** Their name,
picture, climbs, logs and videos stay where they are for everybody, the reporter included. A video can be hidden
first and looked at later. Doing that to a person would hand every group of friends a way to make somebody
disappear.

- **One report waits per pair.** Reporting the same climber again while it waits answers true and changes nothing. The
  second reason and note are not kept, also when they are graver than the first, and the reporter isn't told. After an
  answer a new report counts, because a person can do something new.
- Five reports a minute and ten a day.
- Somebody you block can be reported, and so can somebody with a private profile.
- Yourself: `BAD_USER_INPUT`.
- An account that isn't there and one that blocks you get the same `NOT_FOUND`, after the same work. A report must
  not tell who blocks you, and neither must the time it takes. So somebody who blocks you can't be reported in the
  app: write to `legal@boardsesh.com`.

The name and the address of the picture are kept with the report, as the reporter saw them. A name can be
changed before an admin looks. The old picture itself is gone by then, because a new one overwrites it, so all we can
say is that there is another one since.

## Sending one

**Report Sam** is in the ⋯ of a profile and of a video on a climb, above **Block Sam**. It is there for whoever is
signed in, on anybody but themselves, and not in the admins' player. Somebody they block already still has it on their
profile, next to Unblock.

- The sheet has the four reasons and a note. It says that the Boardsesh team checks it, and that Sam won't know who it
  was.
- **Also block Sam** is a switch in the same sheet. The report goes first, then the block. It isn't there for somebody
  they block already. Only a profile knows that, so on a video the switch is always there, and blocking somebody twice
  changes nothing.
- A report hides nothing, so the page stays as it is. A video stands where it was when the sheet came up, and goes on
  with Play. With the block, the profile turns into the one about the block, and the player closes with the sheet,
  unless they have swiped to another video by then.
- One that didn't go through can be sent again, with what they wrote still there. When another sheet pushed this one
  away meanwhile, a dialog asks. When only the block failed, the report counts and the sheet offers the block again.
- When the server says `NOT_FOUND` the sheet says "This climber isn't here any more." That covers somebody who blocks
  them too, so the app must never say more than that.
- Without a signal nothing can be sent, and nothing is kept for later. A report also goes with the account that opened
  the sheet: signing out closes it, and the next account hears nothing of one that was still on its way.

It is drawn without a server in `ReportClimber.stories.tsx`:
`vp run mobile:ios-shots -- --story report-climber--report` and `--story report-climber--sent-and-blocked`.

## For admins

Global admins only. An admin of one board type doesn't count.

1. `climberReports` has one item per climber, the longest waiting first. It shows their name and picture now, the
   reports with who made them, and what we answered before. At most 50 reports: the ones that wait, oldest first, and
   then the newest answered.
2. `resolveClimberReports` answers what waits for one climber: `NOTHING_TO_DO` or `DEALT_WITH`. The second needs a
   note about what was done, up to 500 characters. That note is the only record of it, and only admins read it.

An admin sends `upTo`, the last waiting report they saw. Reports after it keep waiting, so nobody answers one they
never read. That goes for the ones over 50 as well: the climber is still in the queue then, with the rest. When nothing up to there waits any more, the answer is `CLIMBER_REPORTS_CHANGED`: another admin was first, or
the account is gone. Reports about one climber are written one at a time, so none can turn up below that number later.

**An admin never sees a report about themselves.** It isn't in their queue or in its count, and answering it is
`NOT_FOUND` whether there is one or not. Another admin has to do it. With only one admin it waits in the
`climber_reports` table, and nobody hears of it.

What an admin can do about a climber today:

- Stop them posting videos (`setClimbVideoPosting`). The item says when that is so already.
- Take down [a video](video-moderation.md#for-admins) or hide [a climb](climb-moderation.md).
- Take off [an Instagram or TikTok link](beta-link-reports.md), once somebody reported it.
- Remove [a comment](comment-reports.md#for-admins) that somebody reported.

There is no way yet to take away a name or a picture, or to freeze an account.

### In the app

The menu › Moderation › **Reported climbers**. The button is there for global admins, and the server decides who gets
an answer. One card per climber:

- Their picture and name open their profile over the queue. Closing it leads back to the card. An admin sees no more
  of it than any climber does: a private profile is a lock with a request to follow, and somebody who blocks the admin
  is "Climber not found". That doesn't mean that the account is gone. The reports about a deleted account go with it,
  so it is no longer in the queue once that loads again.
- Each report has the reason in the words it was sent with, the note, who sent it and when. "Was called Mo then" and
  "New picture since then" are there when what the reporter saw is gone. Under an answered one stands what the admin
  wrote.
- **Decide** has Dealt with, Nothing to do, and Stop Sam posting or Let Sam post. Dealt with asks what they did.
  Stopping somebody answers no report: the card stays until one of the first two.
- When something came in meanwhile, or more waits than the card showed, the queue loads again. The card then has the
  news on it and says "Look again, then decide".
- A climber's place in the queue comes from the oldest report that still waits. What is left is newer, so it can be on a
  page that isn't loaded yet. Then the card goes, and turns up again further down.
- When another admin was first and no card is left, a dialog says that nothing was saved. When a try before that failed,
  it says only that the reports aren't waiting any more: that try can have been saved, with the answer lost.
- What they wrote and what wasn't saved is in the sheet the next time they open it for that climber, as long as the
  queue stays open.

## What people hear

Each reporter gets `climber_report_answered` in the feed, and live in an open app. It is the same for both answers and
says only that we looked. What we did stays with the admins, also towards the reporter: it is about somebody else's
account. There is no push. An app that doesn't know the type shows its general line.

The notice has no actor. Its `entityId` is the climber it is about, and it has no entity type. In the app it says "We
looked at your report about a climber. Thanks for telling us", and a tap opens that climber's profile.

## Who learns what

| | Admins | The reported climber | The reporter |
|---|---|---|---|
| That there is a report | Yes | Never | Their own |
| Who reported, how many, the notes | Yes | Never | Never |
| That we looked | Yes | Never | Yes |
| What we did | Yes | Only by what it does | Never |

The log says `Climber reported` with the climber and the reason, never who reported it. Nothing is counted in
analytics. When a report, the block that goes with it or an answer fails, Sentry and Observe get the operation and the
server's code and nothing of the request, as for
[every failed request of the app](../analytics/mobile-error-telemetry.md#what-a-report-says-about-a-failed-request).
The [data export](user-data-exports.md) doesn't have these reports, and neither should it: somebody who
finds a report in their own export can often guess who made it.

**Deleting an account.** The reports about a climber go with their account, and whoever waited for an answer hears
nothing. The reports somebody made stay without their name, and so do the answers an admin gave.

## Where it is

| | |
|---|---|
| Table | `packages/db/src/schema/app/climber-reports.ts` |
| GraphQL | `packages/shared-schema/src/schema/climber-reports.ts` |
| Reporting | `packages/backend/src/graphql/resolvers/climber-reports/report.ts` |
| Queue and answers | `packages/backend/src/graphql/resolvers/climber-reports/review.ts` |
| Notices | `packages/backend/src/services/report-answers/notices.ts` |
| Tests | `climber-reports` and `climber-report-review` in `packages/backend/src/__tests__` |
| Sending one in the app | `components/user-reports/` and `lib/user-reports/` in `packages/mobile/src` |
| What it shares with the report on a video | `components/report-problem/ReportSheet.tsx` and `use-report.ts` in `packages/mobile/src` |
| Queue in the app, `/moderation/climbers` | `components/climber-review/` and `lib/climber-review/` in `packages/mobile/src` |
| What it shares with the queues for [links](beta-link-reports.md) and [comments](comment-reports.md) | `lib/moderation/` and `components/moderation/` in `packages/mobile/src` |
| Requests of the app | `lib/user-reports/climber-report-requests.ts` in `packages/mobile/src` |
| What the notice says in the app | `components/notifications/report-answer-notice.ts` in `packages/mobile/src` |

The queue is drawn without a server in `ClimberReports.stories.tsx`:
`vp run mobile:ios-shots -- --story climber-reports--queue` and `--story climber-reports--dealt-with`.
