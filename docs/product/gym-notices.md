# Gym notices

A gym's staff can show their climbers one short text: "Fresh set on the Kilter this Friday. 20 new climbs from V2 to
V8." It is for the app's Home, under "At {gym}", and for the gym page. It is never a push, a feed item or an email.

The app shows it on Home, in [At your gym](../mobile/screens/02-home.md#at-your-gym), and at the top of the gym page.
Staff [post it from there](#in-the-app). Issue
[#3664](https://github.com/boardsesh/boardsesh/issues/3664), part of
[#9611](https://github.com/boardsesh/boardsesh/issues/9611).

## The rules

- **One at a time.** Posting takes the place of the notice that is up. `gym_notices_live_idx` holds that.
- **14 days.** Then it is gone by itself. Posting it again gives it 14 more.
- **3 posts a gym a day**, over the last 24 hours, whoever posts and whatever was taken down since.
- **1 to 280 characters of plain text.** Counted in UTF-16 units, as JavaScript does, so most emoji are two. More than one
  empty line in a row becomes one. An app never makes a link of anything in it.
- **No links and no mail addresses.** `hasLink` refuses web addresses, bare names with a common ending like `gym.com`, and
  any mail address. It is there to keep a notice from becoming an advert, not to win against somebody who tries. In v1
  these get through on purpose: handles (`@ourgym`), phone numbers and "gym dot com". So does `gym.it` in the middle of a
  sentence, where it could be a forgotten space, and a bare name with an ending that isn't on the list.
- **The words of a comment.** The [word filter](comment-filter.md) reads it before it is written.
- **It never changes.** There is no edit, so a report always points at the words it is about.

The words are never logged, also not when the write fails (`withoutQueryValues`).

## Who can post

The gym's own staff, at a gym they run (`listingState` `RUN_BY_GYM`: its owner holds an approved claim or got it from our
team): the owner, admins and editors. The post, the count of posts and the check of who may post happen under the gym's lock
(`lockGymSettings`), so of two posts at once one replaces the other.

- **Not at an unclaimed gym, nor at one that a climber listed.** `GYM_HAS_NO_STAFF`. A climber who put a gym on the map
  doesn't speak for it. They can't claim it either, because they own it already, so a gym that was listed by the people who
  run it has no way to post yet.
- **Not our own team.** Global admins and community leaders can edit a gym but don't speak for it: `FORBIDDEN`, unless they
  are staff there. They can take a notice down.
- **Also during a claim's [probation](gym-claims.md#probation).** Probation stops what a revert can't undo. It leaves
  editing the gym open, and a notice does less: it can be reported and it runs out.

Whoever can edit the gym (`requireGymEditAccess`) can take the notice down, whoever wrote it.

**A notice doesn't move to the next owner.** It comes down in the same transaction when a claim or an admin's handover gives
the gym to somebody else, and when a claim is reverted (`clearStaffContent`, which deletes the gym's
[guest Wi-Fi](gym-guest-wifi.md) as well).

The app asks `Gym.viewerCanPostGymNotice` whether to show the composer. It is false while the flag is off.

## Who reads it

Whoever can see the gym, signed out as well. A gym that isn't public shows it to nobody outside its staff. A gym that its
staff don't run shows none, also if there is one in the table.

To climbers the gym is speaking, so no answer names who wrote it. `postedByStaff` is kept with the notice when it goes up, so
it stays true after whoever wrote it left. It is always true for now, because nobody else can post.

It reads as if there were no notice for:

- somebody in a [block](blocking.md) with whoever wrote it,
- somebody who reported it.

Whoever can edit the gym sees it in both cases. Otherwise they would replace a notice they never knew was there.

`viewerCanRemove` says whether the viewer can take it down with `removeGymNotice`. Whoever can, can't report it, so an app
offers one or the other. It costs nothing: the read works that out anyway.

Home asks for the notice alone (`GET_GYM_NOTICE`). `GET_GYM_PAGE_NOTICE` is for the gym page and the composer: it reads the
gym as well, which costs a lot more.

## Reporting one

`reportGymNotice` takes the reasons and the note of [a comment's report](comment-reports.md#the-reasons), and works the
same way: once per climber and notice, gone for the reporter for good, and no different for anybody else before an admin
decides. The gym never hears of it. Five a minute and 30 a day. Whoever can take the notice down themselves can't report
it.

Global admins answer:

1. `gymNoticeReports` has one item per notice, the longest waiting first: the words, the gym, who wrote it, and the reports
   with who made them. A notice that staff replaced or took down stays in there with its words.
2. `resolveGymNoticeReports` answers every report on it that waits. `REMOVE` takes down that notice, never the one that
   came after it. `KEEP` leaves it up.

**An admin who is staff at that gym, or who wrote the notice, never sees the report**, not even in the count. With no other
admin it waits in the table.

An admin can also take down what is up with `removeGymNotice`. That answers no report.

A notice is decided once an admin answered `REMOVE`, also when staff had replaced it before. A report that comes later
writes nothing.

Nothing stops a gym from posting the same words again, inside its 3 a day. For staff who keep doing that there are
[reverting the claim](gym-claims.md#revert) and taking away their place at the gym.

### Why it isn't a "Report a problem"

[Those reports](directory-reports.md) are about the listing. There is one waiting report per gym and reason, so a second
notice would join the report about the first. A reporter can't file again for 7 days, also when the gym has posted something
else since. And the admins' buttons on a gym's report hide or delete the gym.

## In the app

**Post a notice** is the first row of "Run your gym" on the gym page, for whoever `viewerCanPostGymNotice` is true. It opens
`/gyms/notice`, a page with a copy in the board picker's stack and in the gym map's, like the picks editor. Cancel and Post
are in the bar.

- It counts what the server counts: `gymNoticeBody` cleans up the empty lines first. Over 280, Post is off.
- Every code [below](#errors) has its own line above the text, and what they wrote stays. The next change takes the line
  away. Any other code gets "That didn't go up". Without a code, or when the server broke down (`INTERNAL_SERVER_ERROR`,
  `SERVICE_UNAVAILABLE`), nobody knows whether it went up, so it says so, also when the signal is gone by then, and asks
  what is up now.
- The notice that is up stands under the text, with **Remove notice** in its ⋯. Removing asks first.
- Leaving with something written asks first, also on a swipe back. While it is being sent nobody can leave.
- After a post, a removal or a report, `refreshGymNotices` has Home, the gym page and the composer ask again.

**Moderation › Reported gym notices** (`/moderation/gym-notices`) is for global admins, and works like the queue of
[reported comments](comment-reports.md). **Remove** asks first, **Leave up** doesn't. A notice that isn't up any more only has
**Close the reports**, which answers `KEEP`. When the server says `GYM_NOTICE_REPORTS_CHANGED`, the queue loads again.

## The tables

`gym_notices`, one row per post, never deleted by the app: the gym, who wrote it, the words, `created_at`, `expires_at`, and
`removed_at` with `removed_by` and `removal_reason`:

| `removal_reason` | |
| --- | --- |
| `staff` | The gym's staff took it down, or posted the next one. Also set on one that ran out, by the next post |
| `admin` | Our team took it down or reverted the claim, or the gym got another owner |
| `report` | An admin took it down over a report |

`gym_notice_reports`, one row per climber and notice.

**When an account is deleted:**

- The owner's: the gym goes, and with it its notices and the reports on them, also those that wait for an admin.
- An admin's or editor's: the words they wrote stay, without their name. A live notice stays up.
- A reporter's: the report stays, without their name.

The [data export](user-data-exports.md) has neither the notices somebody wrote nor the reports they made. Old words are kept
until the gym's row goes.

## The flag

`gym-notices` is one switch for the whole service (`packages/backend/src/services/gym-notices-flag.ts`), evaluated for the
fixed id `system:gym-notices`: turn it on with a plain 100% condition. `FEATURE_FLAG_OVERRIDES` decides it on or off, and it
fails closed. Off, `gymNotice` answers null and posting, taking down and reporting are refused with `FEATURE_DISABLED`. The
admins' queue stays open. Turning it back on brings back what hasn't run out.

The reads (`gymNotice`, `viewerCanPostGymNotice`) never wait for PostHog: they use the last answer, which boot reads and
keeps fresh.

**Turn it on once the app with the admins' screen for the reports is out.** Before that nobody sees a report. The composer
needs no flag of its own: `viewerCanPostGymNotice` is false while this one is off.

## Errors

| Code | When |
| --- | --- |
| `GYM_NOTICE_LINK` | There is a link or a mail address in it |
| `COMMENT_WORDS_REFUSED` | The word filter refused it |
| `GYM_NOTICE_LIMIT` | 3 posts in the last 24 hours |
| `GYM_HAS_NO_STAFF` | The gym is unclaimed, or listed by a climber |
| `FORBIDDEN` | They aren't staff of the gym. For taking it down: they can't edit the gym |
| `FEATURE_DISABLED` | The flag is off |
| `GYM_NOTICE_REPORTS_CHANGED` | No report on it waits for this admin any more |

## Where it is

| | |
| --- | --- |
| Tables | `packages/db/src/schema/app/gym-notices.ts` |
| GraphQL | `packages/shared-schema/src/schema/gym-notices.ts` |
| Resolvers | `packages/backend/src/graphql/resolvers/social/gym-notices/` |
| Operations | `packages/shared/graphql/src/operations/gym-notices.ts` |
| App: the card, reporting, the composer | `components/gym-notice/` and `lib/gym-notices/` in `packages/mobile/src` |
| App: the admins' queue | `components/gym-notice-review/` in `packages/mobile/src` |
| Tests | `packages/backend/src/__tests__/gym-notices*.test.ts`, and `__tests__` next to the app's files |
