# Long-running tasks on the phone

Posting videos, downloading a board, importing a logbook, exporting a clip: each takes a while and each has its own
engine. This is the one place that knows about all of them, so one screen can list them and one policy can keep them
going. The model is `@boardsesh/long-tasks` ([README](../../packages/shared/long-tasks/README.md)): states, progress,
the system card, when to notify. The app's half is `packages/mobile/src/lib/long-tasks/`.

Posting videos, the check of how videos end, making a board available offline and the work the server does
([jobs on the server](#jobs-on-the-server)) are connected ([the adapters](#the-adapters)). Behind the `long-tasks` flag
the first three also share [one background policy](#in-the-background), and the screens show the registry's tasks
([where tasks show](#where-tasks-show)). With no task in the registry they draw nothing.

## What a task record is

A `TaskRecord` is one task as every surface shows it: its kind, whose it is, a title, how far it is, its state,
whether it goes on with the app closed, and the screen a tap opens. Words are i18n keys with params, never a rendered
string, because a record outlives a change of language. The params end up on the phone's storage, so put in what the
row shows and nothing else: no tokens, no email, no URL.

`owner` is the account the task belongs to. Null means it belongs to nobody, such as writing software to an LED
controller. Anyone holding the phone may see such a row, and it outlives a sign-out. So only the kinds in
`OWNERLESS_KINDS` (`ownerless-kinds.ts`) may have it: `wled-install`. The registry refuses a null owner on any other
kind, with a warning in a dev build. Don't use null for "I don't know who yet". A board download is not on the list,
because the sync only starts for a signed-in account.

## The engines are the source of truth

The registry decides nothing. An adapter reads its engine and tells the registry what it says, at every start and
every tick. An action calls the engine's own function, and the row changes when the engine says so.

Keep the registry out of the engine. An engine works the same with nobody listening.

## What is saved, and why so little

Only tasks that **failed** or were **stopped** are saved, so "Needs a look" is still there after a restart. No engine
holds on to those. Anything running, waiting or paused is in an engine's own storage already, and a second copy would
sooner or later say something else.

- `task-storage.ts` keeps one list per owner in the MMKV instance `boardsesh-long-tasks-v1`: `account:<user id>`, and
  `device` for nobody's.
- It is written when a task becomes failed or stopped, when what such a row says changes (another reason, another
  title), and when it leaves that state or is removed. Never on a tick.
- Nothing is written in a launch with the flag off. Reading, and forgetting an account, always work. The adapters run
  either way (`LongTaskAdapters`), and so does the owner, so the rows are in memory with nothing showing them.
- At most 50 rows per owner, the newest ones, for 7 days.
- A list of another version, a kind this version doesn't know and a row it can't read are dropped. The other rows stay.
- A row that comes back has one action, `clear`. An adapter that can do more says so with `adopt`.
- **Offer "Try again" when `useTaskActions(id).retry` is there, never from the record.** A failed row that comes back
  still says `isRetryable: true`, because the failure was that kind, but until its adapter adopts it nothing would
  happen on a press.

## Whose rows may show

A signed-in climber never sees another account's row. Three things hold that up:

1. `LongTasksRuntime` calls `setOwner` with the signed-in account, read from the token (`readTaskOwner`) and read again
   when the credentials change. Never from `useStoredUserId`: its cached answer can still be the account before
   (#6824), and that would bring back their rows and delete this climber's. `setOwner` drops every other
   account's rows, from memory and from the phone, and brings this one's back.
2. `upsert` refuses a record of any other account. An engine can be a step behind a sign-out.
3. `clearAccountScopedCaches` calls `forgetAccounts`. It runs at every account boundary: a manual or forced sign-out
   (`runSignedOutCleanup` in `auth-provider.tsx`), an expired session, a change of account and a start with nobody
   signed in. It works with the flag off too, so an earlier launch leaves nothing behind.

Nobody's rows stay through all of this. The rules every local read follows are in
[offline reads](../data/offline-reads.md#the-auth-scoping-contract).

## Where tasks show

Views render only: what a row says and which button it has come from pure functions in `@boardsesh/long-tasks`
(`presentation.ts`, `surfaces.ts`). The components are in `packages/mobile/src/components/task-progress/`.

- **Activity sheet.** Running, Waiting, Needs a look, Finished. The list changes only when a task changes section; a
  tick draws one row. Finished tasks are cleared when the sheet closes, through the engine's `clear` when it has one. One
  that offers `askBeforeClear` is left for the climber.
- **A row** has one button. Where the button does something else (Pause, Resume, Try again), Stop or Clear is also a
  trailing swipe, a hold menu and a screen reader action. A row with one action has only its button. Where an action offers `askBeforeClear`, Clear asks in a dialog and
  waits for the yes. A tap runs the engine's `open` action, else opens `home`; with neither,
  the row does nothing and the sheet stays.
- **A waiting row** shows what it waits on: `WAITING_GLYPHS` in `task-state-look.ts` has one glyph per
  `WaitingReason`. `climber-answer` is a question mark, not the offline glyph.
- **A task page** can carry a phase line between its headline and its track: the current phase's words, else the
  subtitle (`taskPhaseLine`). It shows only while the task runs, and keeps its room otherwise so the track doesn't
  jump. The headline stays the task's title. A screen reader is told of a new phase once: a new key, or new text in
  its params. A number in them is a count and says nothing.
- **Home and Settings** have a "Running now" row that opens the sheet. Home's hides with nothing the climber asked for.
  It also leaves out the video import that has a card of its own in Jump back in (`tasksBesideCard`, through
  `useHomeTasks`), so Home says it once: the other tasks are counted anew. The card has a ✕ of its own, which holds
  until the next import: an import that it hid and that still goes on or asks something is in Home's row again. The tab's ring, the sheet and the Settings row
  still have it.
  The one in Settings stays for automatic work alone, so the sheet can always be reached: it counts what needs a look
  (`settingsAttentionRow`), and says only "Activity" when nothing does (`settingsRow`). Both hide with no task, and with
  the flag off.
- **The Home tab** carries the overall ring. The native iOS bar draws pictures only, so it swaps one image per quarter
  (`assets/task-tab/`, made by `scripts/generate-task-tab-icons.ts`). Bars we draw ourselves show a live ring. A "!"
  wins over progress. A task with `tier.via: 'server'` can run for days, so the tab leaves it out of the ring and of
  the spoken count (it still warns when it fails); Home's row and the sheet show it. A task the climber stopped
  themselves gets no "!" and no warning on Home, only "1 task stopped". With the flag on, the Profile tab's posting
  dot is gone.
- **Screen readers** hear a row's new state or next quarter while the sheet is open, never a plain tick. One success
  haptic plays when work the climber asked for finishes with the app in front.
- **Automatic work** (`origin: 'automatic'`) never nags: it isn't counted as running or waiting, draws no ring and no "!" on
  the tab, gives Home no row and never leads one. One that needs a look is in the summary, counted apart
  (`automaticNeedsLookCount`), and shows in the sheet and in the Settings row. In the sheet it comes last in its section.

A record carries no picture yet, so a row shows a glyph for its kind. No time left is shown.

## The flag

`isLongTasksOn()` is the only way to ask. It reads the kept value at the first question and gives that answer until
the app starts again, because a run must not change sides half way. `LongTasksRuntime` keeps PostHog's answer for the
next launch.

As a kill switch it is slow. Turned off in PostHog, a phone hears it in its next launch and goes by it in the one after
that, so off takes two launches, and a phone that is offline goes on with what it has. The kept answer is per phone, not
per account: after a sign-out the next climber starts with the last one's answer until a launch of their own has heard
PostHog. See [feature flags](../operations/feature-flags.md#mobile-flags).

## Reading it in a component

| Hook                 | Draws again when                                             |
| -------------------- | ------------------------------------------------------------ |
| `useTaskIds()`       | a task is added, removed or moves                            |
| `useTask(id)`        | that task changes in a way a climber can see                 |
| `useTaskSummary()`   | the summary changes, at most 4 times a second                |
| `useTaskActions(id)` | that task gets an action it didn't have, or loses one        |

A list reads the ids, and each memoized row reads its own task. Don't read tasks in the list: every tick would draw all
of it. The functions from `useTaskActions` stay the same and call the engine's newest ones when pressed.

## The adapters

They are in `packages/mobile/src/lib/long-tasks/adapters/`. `LongTaskAdapters` connects them once, after
`LongTasksRuntime`. Each has a `…-words.ts` next to it that turns its `Words` into a sentence with literal `t('…')` calls;
`task-progress/task-words.ts` asks those first, so a new one is added there.

| Kind          | Source engine                                                            | Id                                                       |
| ------------- | ------------------------------------------------------------------------ | -------------------------------------------------------- |
| `video-post`  | `video-post/posting-now.ts` (the run) and `video-posts.ts` (its videos)  | `video-post:<id of the first video of the run>`          |
| `ending-scan` | `attempts/ending-scan-engine.ts`                                         | `ending-scan:<id of the run>`; Try again keeps that id   |
| `video-import` | `attempts/import-job.ts`, one that no run started                       | `video-import:<start>-<count>`; Try again keeps that id  |
| `video-import` | `attempts/import-pipeline/`, one whole run                              | `video-import:<id of the run>`; also after a restart     |
| `cloud-download` | `attempts/cloud-queue.ts`, one run of the queue                       | `cloud-download:<start>-<count>`; Try again keeps that id |
| `board-download` | `offline/download-lifecycle.ts` (which downloads there are) and `sync/download-activity-store.ts` (how far each is) | `board-download:<board type>:<layout>:<size>` |

**`video-post`** is one row for everything the climber is posting, as in Your videos. A row that failed before a restart
is taken over with its id, also when its first video is gone. One that went up leaves its row until the app closes.
`updatedAt` moves only when a video, a copy or the state does, so the system card can tell a stuck upload.

| The run says                                       | State                               | Actions                                          |
| -------------------------------------------------- | ----------------------------------- | ------------------------------------------------ |
| getting ready, or posting (also between two tries) | running                             | `stop`: takes back every video on its way        |
| a copy waits for the climber to be back            | paused by the system, or [the reason](#what-a-stop-becomes) | `stop`                   |
| stands still, with the app away and not kept running | [the reason](#what-a-stop-becomes) | `stop`                                          |
| Pause on the notification (Android)                | paused by the user                  | `resume`, `stop`                                 |
| asks about mobile data                             | waiting for the climber's answer    | `stop`                                           |
| waits for Wi-Fi, or for signal                     | waiting for Wi-Fi, or for signal    | `stop`                                           |
| nothing on its way, some failed                    | failed, with the reason of the post | `retry` when one can be, `clear` (asks first)    |
| over, and at least one went up                     | done                                | `clear`                                          |
| over, and they took them all back                  | stopped                             | `clear`                                          |

The failed ones gone, in either place, takes a failed row away. A video that waits for a yes to the rules has no Try again:
it goes on by itself after that yes. The task keeps going only while posting is on the system's card, or asked for it a
moment ago, and a copy that is made then goes on with the app away. Otherwise it needs the app open. With the native uploader it
also keeps going, as `system-transfer` and without a card, once every video on its way is with it and goes on alone, or has all of its
parts on the server (`allGoOnAlone`). After Stop in Android's task manager, or when the phone gave no job, it says it needs the app.

**`ending-scan`** is one row per check. What it found is kept with the videos on the phone, and a
new check after a restart only reads the ones that are left. The run itself is in memory only, so no row is saved
(`MEMORY_ONLY_KINDS` in `saved-tasks.ts`). It makes room for the camera and for a cut, a drawn copy or a comparison
(`attempts/scan-rests.ts`) and goes on by itself after that. With the flag off the check
ends with the screen that started it. The check that an [import starts by itself](../product/attempt-archive.md#import-pipeline) has the same row.

| The check                                        | State                | Actions           |
| ------------------------------------------------ | -------------------- | ----------------- |
| running                                          | running              | `pause`, `stop`   |
| the phone is too hot                             | paused by heat       | `resume`, `stop`  |
| the app was left without the card, Vision stopped, or it made room | paused by the system | `resume`, `stop`  |
| the climber paused it                             | paused by the user   | `resume`, `stop`  |
| Stop                                             | stopped              | `retry`, `clear`  |
| went through every video                         | done                 | `clear`           |

Every scan row also has `open`.

**`board-download`** is one row per board that is being made available offline. Its title names the board and its
`subtitle` says the phase. It has a number only while the engine has one: the climbs that come page by page have none.

| The sync says                                          | State                                | Actions          |
| ------------------------------------------------------ | ------------------------------------ | ---------------- |
| turned on, or another board goes first                 | queued                               | `stop`           |
| downloading, unpacking, finishing                      | running                              | `stop`           |
| no signal, unless it is unpacking                      | waiting for signal                   | `stop`           |
| an automatic one on mobile data                        | waiting for Wi-Fi                    | `stop`           |
| the app is away and the card isn't there               | [the reason](#what-a-stop-becomes)   | `stop`           |
| the next step needs the app in front                   | waiting for the app to be open       | `stop`           |
| broke off, and the climber asked for it                | failed                               | `retry`, `clear` |
| broke off, and nobody asked for it                     | waiting for the server               | `stop`           |
| on the phone                                           | done                                 | `clear`          |
| turned off before it was done                          | stopped                              | `clear`          |

- **Stop is the switch in My boards turned off.** What came in stays on the phone and turning it on again goes on from
  there, so nothing asks first (`confirmStop: false`).
- **A failed one goes on by itself too.** The sync tries again after 30 seconds. `retry` only makes it now. `clear` takes
  the row away until the sync goes on with that board.
- **A download nobody asked for is `automatic`**: one from "download new boards", or one whose tap
  the app no longer knows of. It has a row, but isn't in the summary ("2 running") unless it needs a look, isn't on
  the card and never notifies. In a section it comes after what the climber started. A tap on the board's switch makes
  it theirs. The refresh of a board that is already on the phone has no request, so it has no row.
- **The sync has all its downloads, failed ones too**, so a row it knows nothing of goes at the first look. That look
  waits until the account in the registry is the one that owns the local database. A stopped row stays while the board
  is off.

With the flag on there is no floating pill: `OfflineDownloadPill` draws nothing and keeps no height free at the bottom, so
a download shows on Home, in the sheet and in My boards. With it off the pill is as before. The bar and the spinner in
My boards read the same store and look the same either way.

**Two actions only this app has** (`RowActions` in `registry.ts`):

- `open` goes to the task's screen when a path can't. The wizard of a scan closes itself unless `openReview` opened it.
  Use it before `home`.
- `askBeforeClear` gives the question to ask before `clear`, because clearing throws away videos that are nowhere else in
  the app. Without it, `clear` takes the row away and nothing more.

**Work on the card doesn't notify through the task.** Posting, the ending check and a board download say
`notifyOnDone: 'never'`, because each has a message of its own that goes out right before the card ends (`notices` of its
kind): `posted-video-notice.ts`, `scan-done-notice.ts` and `download-done-notice.ts` in `notifications/`. A general one
too, and the climber hears it twice. A download only has one when it is done, they asked for it and they are away: a
failed one is tried again by itself. See
[when a task ends while they are away](#when-a-task-ends-while-they-are-away).

**`video-import` without a run** is one row per batch of copies that no import run owns: "Importing 12 videos", 3 of 12.
Every screen starts its copies through a run today, so nothing shows this row. It starts when copies are on their way
(`needsImportRow`), so there is none while Photos is open and none for videos that only got a link. The engine holds the picked files themselves, so no row is saved.

| The import                                              | State               | Actions                                    |
| ------------------------------------------------------- | ------------------- | ------------------------------------------ |
| copies                                                  | running             | `stop`: keeps what is in                   |
| Photos sent nothing for 5 seconds                       | running, says so    | `stop`                                     |
| over, and some broke off while the app was away         | [waiting for the app](#waiting-for-the-app-to-be-open) | `stop`; it tries them again on the way back |
| over without some of them                               | failed, with why    | `retry` when one can be, `clear`           |
| over, every video in, or here already                   | done                | `clear`                                    |
| Stop                                                    | stopped             | `clear`                                    |

Every row also has `open`: the wizard, or Your videos once all of them are answered (`open-imported.ts`). `clear` asks
nothing, because it throws nothing away. With a Try again left only the row goes: the videos stay, and
trying again brings the row back. With none left it ends the import, as Dismiss does. The next import takes the
place of the last row.

The phone reports every file up to 4 times a second. The adapter looks at most 4 times a second while videos only come
further, and at once when anything else changes. `updatedAt` moves with a new state, a thousandth of a file or a megabyte.

**`cloud-download`** is a row of its own, not a phase of an import. An import copies what was picked, and when that is in
iCloud, Photos fetches it inside the copy. This queue gets videos that are linked already, after **Get all** or **Get it
now**, also with no import at all. Both can be on at once.

| The queue                                         | State                | Actions          |
| ------------------------------------------------- | -------------------- | ---------------- |
| gets one, or looks for more                       | running              | `stop`           |
| the phone hasn't said what it is connected to     | queued               | `stop`           |
| on mobile data without a yes                      | waiting for Wi-Fi    | `stop`           |
| no signal                                         | waiting for signal   | `stop`           |
| nothing on its way, and the app is away           | paused by the system | `stop`           |
| over, and some did not come                       | failed, with why     | `retry`, `clear` |
| over, and they all came                           | done                 | `clear`          |
| cancelled, in any place                           | stopped              | `clear`          |

It has no number while **Get all** still looks for videos. `retry` never brings a yes to mobile data: the row then waits
for Wi-Fi, and the question is in the list that its `home` opens.

Both need the app open. Neither asks the system for time, and iOS cuts a download short once the app is out of sight.
So both say `notifyOnDone: 'never'`: a word about it while they are away is no promise to make.

**Away is not the same for the two**, and each adapter goes by its engine. The import tries a video again that broke off
while the app was not `active`, also behind Control Centre or a question of the system. The iCloud queue only stops for
the `background`. Paused by the system stands under "Needs a look", though both go on by themselves: that happens once
the app is open again, and no waiting reason says so.

**One video of these**, for a ring on its still: `useImportItemProgress(archive, id)` and `useCloudItemProgress(archive,
id)` answer `{ look, progress }`, or null. A video of an import that isn't in yet has the id `importSlotId(slot)`, and
after that the one of its clip. The pure half is `adapters/item-progress.ts`. No grid draws it yet.

An engine that does one run at a time, keeps no times and forgets a run at its end can use `oneRow` (`one-row.ts`).

## A whole import as one row

A run of the [import pipeline](../product/attempt-archive.md#import-pipeline) is one task from the picker to the last
answer (`adapters/import-run.ts`). The steps are phases with a count each: getting videos, copying, iCloud, matching, and
the check for sends on builds with the native scanner. Links are part of getting videos. A phase this version doesn't
know is shown as work, with no count.

| The run                                                | State                            | Actions                         | `open` leads to |
| ------------------------------------------------------ | -------------------------------- | ------------------------------- | --------------- |
| the picker is open                                     | no row, or the one from before   |                                 |                 |
| works on a step                                        | running                          | `stop`: keeps what is in        | `working`       |
| copies broke off with the app away                     | waiting for the app to be open   | `stop`, or `clear` when nothing came in | `working` |
| the check is too hot, or can't run with the app away   | paused by heat, or by the system | `stop`                          | `working`       |
| offline, the logbook can't be read, or matches again   | waiting for signal, for the server, or queued | `stop`             | `working`       |
| a question is open, videos need a look, or some did not come in | waiting for the climber's answer | `stop`, `retry` when a copy can be tried again | `check` |
| `ready`                                                | done                             | `clear`                         | `done`          |
| nothing came in                                        | failed, with why                 | `retry` when it can be, `clear` | `done`          |
| Stop                                                   | stopped                          | `clear`                         | `done`          |

`open` gives that step to the wizard as `ReviewIntent.step` (`components/attempts/open-review.ts`), or as the route's
`step` when the wizard is open already.

The title is "Importing 12 videos" while it works, then "9 videos ready. 3 need a look." or "12 videos are on your climbs".
A run that is done stays done. Videos that it filed in Low Power Mode are read later without a row, a card or a message,
also after a restart, and a row that was cleared doesn't come back.

A row that needs a look counts down as they answer for those videos, and is done after the last one
(`catchUp` in `auto-file.ts`, with `need-look-watch.ts`). Ready never counts a repeat, which was here before.

Each title is one key with its numbers as params, so a plain `t(key, params)` says it too. A sentence has a plural for one
number only, so one video ready has keys of its own (`oneReady…`).

**What keeps it going.** The Android row follows `subscribeImportTier`. It reads `importTier()` when the service
starts or stops, even between progress events. The Working step says the climber can leave only while the service
covers this import, including matching after copies. A pending or refused request still needs the app open.
On iOS, copies, iCloud and matching need the app open. The send check uses its own system card.

**One row, not three.** `run-owned-work.ts` knows the run that is on, and `import-run.ts` tells it before any other
adapter looks. The rows stay away for:

- an import job that has an `owner`: only the pipeline gives it one.
- iCloud downloads of the run's own videos, while it works or waits. Others, such as from **Get all**, keep their row, and
  its Stop leaves the run's alone. What is still on its way when the run is over goes back to the iCloud row.
- a check that ran while the run was at that step, also after both are over. If the climber goes on with it later, it has
  its own row again.

**Nothing is saved.** `video-import` stays in `MEMORY_ONLY_KINDS`. The pipeline's journal brings back every run that can
go on, under the same id and start time, so a saved row would be a second truth next to it. The runs that the journal
doesn't bring back are over, and a row for one could only be cleared. The journal goes with its account, and so does the
row: it carries the owner of the library, and the registry refuses every other one.

**Its message** (`import-run-notices.ts`, over `end-notices.ts`) has the title of the row. It comes once per run, when the
run ends or first needs the climber while the app is in the background, and never asks for permission. Success needs 30
seconds since the start, as for every task (`shouldNotify`). A tap opens the step where the run is by then. The last run
that was told about is kept on the phone, so a restart doesn't tell it again. While the check is a step of a run, its own
message (`scan-done-notice.ts`) stays away, and the system's card waits until the one of the run is out.

The [general notice](#when-a-task-ends-while-they-are-away) leaves `video-import` out (`notices/own-notice.ts`), or the
climber would hear it twice.

**The checking phase.** On Android 10 and newer, `KeepScanRunning` follows `scanRun` directly, including when
the import owns the row. It requests the offline scan service for a check started by a tap. The import reflects that grant
through `scanWork`. Automatic retries and the search for breaks between tries wait for the app to be in front.

On iOS with the flag on, `BackgroundPolicy` still needs to request the shared card for a `video-import` at its check.
There is no separate `ending-scan` row then.

## Jobs on the server

Some work runs on the server and the app only watches. `adapters/server-jobs.ts` is one adapter for all of it, with a
small file per kind that says which queries to read and what their data means. Its engine is the query cache.

| Kind               | Queries it reads                                                    | Id                                                         |
| ------------------ | ------------------------------------------------------------------- | ---------------------------------------------------------- |
| `logbook-import`   | `logbookImports`, without its MoonBoard row                         | `logbook-import:<brand>`                                   |
| `moonboard-import` | `moonboardImportStatus`                                             | `moonboard-import:<request id>`                            |
| `spray-detection`  | `spray-wall-detection` (the wizard), `sprayImportProgress` (My Boards) | `spray-detection:<wall>:<photo version>`                |
| `data-export`      | `userDataExport`                                                    | `data-export:<board>:<week>`                               |

- **The adapter never asks the server anything.** A job moves when a query that knows about it hears something. The
  screens ask while they are open.
- **`ServerJobsPoller.tsx` asks once they are closed.** It follows exports and photos every 5 s and logbooks every 45 s,
  as their screens do. A job that nothing changed about for 5 minutes, or a question that failed, waits 30 s. It asks
  only while the job is at work, the app is in front and no open screen asks about the same job. MoonBoard has a poller
  of its own. With `long-tasks` off it asks for nothing, so a row then keeps what was last heard, and goes once that
  answer leaves the cache, half an hour after its last reader.
- **It only reads.** The wizard's own query starts looking for holds when the server knows of no job, so the poller asks
  what My Boards asks.
- **The newest answer that covers a job decides.** Two queries can know the same job, and one answer can be about one
  job or about all of them. A job that an answer covers and leaves out is gone. That also tells which saved rows are
  ghosts, so `dropUnclaimed` runs after the first answer and never before it.
- **Only a job that was seen at work gets an end.** The server says "done" for good, and a failed login stays failed for
  months. A row they cleared doesn't come back. The cost: a job that fails while the app is closed has no row at the
  next start, only what its own screen says.
- **A failed job that went through after all takes its row away.**
- **Answers for the account before don't count.** The cache is emptied a moment after the account changes, and what was
  asked for the one before can land after that. An answer counts when it was asked for since the last account left.
- **A Try again that doesn't get through changes the reason** and moves `updatedAt` and `endedAt`, at every press. The row says that
  until the server says something else than failed.
- **A name can come later.** `alsoFrom` names the queries a title or a home comes from, such as the list of boards for a
  Spraywall.
- **No server says how far it is**, so progress is unknown. "3 ahead of you" is `ahead` of `ahead-in-line`.

| State                             | `logbook-import`         | `moonboard-import` | `spray-detection`               | `data-export` |
| --------------------------------- | ------------------------ | ------------------ | ------------------------------- | ------------- |
| queued                            | `QUEUED`                 | `pending`          | `pending`, or first in line     |               |
| waiting, with how many are ahead  |                          |                    | `pending` with a place in line  |               |
| waiting for the server            |                          | `retryable`        | `pending` with a time to retry  |               |
| running                           | `COPYING`                | `running`          | `running`                       | `generating`  |
| done                              | `DONE`                   | `complete`         | `done`, `ready`                 | `ready`       |
| failed                            | `FAILED`, `NEEDS_RELINK` | `needs-attention`  | `failed`                        | `failed`      |
| stopped                           |                          | `cancelled`        | `cancelled`                     |               |

`FAILED` is a first copy that broke off with a login that still works, and says that the last copy stopped.
`NEEDS_RELINK` is a login that ran out, and says to sign in again. The import screen shows "Sign in again" for both.

Every row that ended has `clear`, which throws nothing away. `retry` is there for a photo, and for a MoonBoard copy whose
login still works. The others need something from the climber first (a sign-in, or a yes about changes this phone still
has to send), so their row opens the screen that asks. Nothing has `stop`: only MoonBoard could, by unlinking the
account, and its screen asks before it does that.

The server already says when a logbook is in (`logbook_import_arrived`) and when a photo is through
(`spray_wall_detection_completed`). Neither says that one failed, so those three say `notifyOnDone: 'failure-only'`.
Nothing tells about an export, so that one says `when-away`. `server-job-words.ts` has the sentences.

## In the background

On Android the scan has its own foreground service. The upload and download jobs need a network connection, so
a local scan uses a separate notification and can keep going offline. A tap opens Your videos.

With the flag on, `BackgroundPolicy` asks the system to keep the app running for the tasks the climber started, with one
card for the tasks it handles. Android scans use `KeepScanRunning` in both flag states. The policy is in `packages/mobile/src/lib/long-tasks/background/`. With the flag off none of it runs:
`KeepPostsRunning` and `KeepScanRunning` do what they did before. Each asks `isLongTasksOn()` once, so a launch has one
or the other. [Hosted beta](../operations/hosted-beta.md#how-the-phone-keeps-an-upload-going) has what each system offers.

Each kind has one source of its own on the shared card (`background-work/shared-work.ts`) and follows three rules
(`keep-kind-running.ts`):

1. **Asked in this session.** The card is only asked for with the app in front, after a tap or after coming back from
   another app. Work that goes on by itself after a relaunch asks for nothing. Closing Control Center is not coming back.
2. **Held back.** After the system stopped it or said no, not again until the climber has been away and is back, or asks
   for something of that kind again with the app in front.
3. **Notify, then end.** The card stays until the phone has the message about the work, for three seconds at most.
   More work that comes in meanwhile keeps the same card.

`automatic` work never asks for the card and never joins it. `summarizeTasks` leaves it out as well,
but for one that needs a look: that is counted, whoever started it, and also apart in `automaticNeedsLookCount`. The
activity sheet and the Settings row show it. `warningCount` takes it off for the Home tab and Home's row, because a
warning there is only about what the climber asked for. An automatic board download says
"waiting for the server" instead of failed, because the sync tries it again.

**What the card says** comes from the registry (`task-card.ts`, `aggregateCard`): the title of the task that started
last and how many more there are, "Posting 3 videos and 2 more", then that task's one number, or that it waits for
signal. A tap leads to its `home`. The bar never goes back when a task joins or leaves. A task that says nothing for a
minute leaves the bar, not the card. Posting gives the bar a number of its own (`fraction`), because its row stands still
while a copy is made.

Reading one video can take half a minute in which the ending check's row says nothing new, and iOS may end a card that
stands still. So its bar also moves within a video, once a second, by an estimate that never reaches the next video
(`follow-scan.ts`).

**One keeper for each video.** A video that the native uploader has goes on without the app, so it is no part of the card
(`video-post/card-run.ts`): not of its words, its count, its bar or its bytes. The card is there while a video is made ready or handed
over, and for one that the app sends itself. With the last of those gone it ends, and well, without a message. Android then has the
notification of the upload job. When the job is stopped the video needs the app, and is part of the card again.
The row in Your videos still counts all of them. So does the message at the end: JavaScript says it once for the whole run, as a message on the
phone when the app still runs in the background, or else as the toast at the next start. The native side never says that a video is up.

**The button** (Android) is only there when every task on the card does the same with it: all pause (`pause`, so they can
go on from there), or all stop with nothing lost (`confirmStop: false`). Otherwise there is none. One tap reaches every
task on the card, so each does what the label says. The label names the work ("Pause posting"). With two kinds on the
card it is "Pause all". The words come from the kind's `button`, and a kind without a word for it has no button.

A paused ending check is set aside: going on reads no checked video again. One that belongs to an import stays paused too,
until **Resume**. When an import goes on with its check by itself, that check has no place on the card. Posting is paused by letting the upload queue
think that the app is away (`video-post/posting-pause.ts`). A copy that is being made is finished first. Until then the
card stays, the row is running, and both say that a copy is made. Then the card goes and the row is paused. Coming back
to the app, or doing something with a post, lifts the pause. A pause doesn't hold what the native uploader has, so with only such
videos left there is no pause.

A pause ends the card with `end(false)`, because videos are left. That shows no failure on Android: the native `end` takes
no notice of how it went and the notification is removed. No message goes out either: only a run with nothing left on
its way has one. An iPhone has no button of ours, so there only a check that was stopped or set aside inside the app ends
this way, as it did before.

### Board downloads and the sync's hold

The sync stops when the app is left, because SQLite work in an app that is being suspended crashes it. A
[background hold](../data/offline-sync.md#background-hold-letting-a-download-you-started-keep-going) lets it go on with
chosen boards. **A hold may be there only while the system keeps the app running for downloads.** So one file sets it,
`download-hold.ts`, and it has one question: is `downloadWork` on the card, is the app away and is nobody signing out?
If so it holds the boards the climber asked for that go on by themselves. Otherwise it lets go.

It asks again, in the same call, at everything that can change the answer:

| What happens                                     | What it hears                                                     |
| ------------------------------------------------ | ----------------------------------------------------------------- |
| the app is left                                  | `onAppAway`, right before the engine hears it: the hold is there when it looks |
| they are back                                    | `onAppAway`, right after the engine hears it                      |
| the system says yes with the phone locked already | `onCardChange`; the engine had stopped, so it is woken           |
| the system says no, or takes the card away       | `onCardChange`                                                    |
| time is up                                       | `onExpiring`: lets go and does nothing else, there is half a second |
| the next step needs the app in front             | nothing: [the sync lets go of that board itself](../data/offline-sync.md#background-hold-letting-a-download-you-started-keep-going) and takes no new hold for it |
| done, failed, Stop, the board is removed         | the task changes                                                  |
| sign-out, another account                        | the task goes; `setSigningOut(true)` clears the hold too          |

Don't call `holdDownloadsInBackground` from anywhere else. `download-hold.test.ts` has a test for each way out, against
the engine's own guard and write queue.

On a bad network one percent can take minutes. So `subscribeDownloadTicks` also tells, every ten seconds, that bytes came
in. Only the adapter and the kind ask for that, and only with the flag on. The pill and the switch never hear it.

For the card, a download gives the bar a number where the row has none: it goes on a little with every page and never
reaches the end. On Android the kind also says how many bytes there are while it downloads (`transfer`), and nothing
while it unpacks, because that is work on the phone itself. Without signal a card that is there stays, but none is asked
for.

Where there is no card (before iOS 26 and before Android 14) the row says `needs-app-open`, and the download pauses with
the phone locked as it always did. A board the sync put off until the app is in front (`isWaitingForForeground`) is
`waiting` for `app-open`, not paused: it asks for no look and the row says to open Boardsesh.

### What a stop becomes

`halts.ts` keeps why each kind is no longer kept running, until the climber is back. An adapter reads it for a task that
stands still because of it. In front the work goes on without the card, so a stop there halts nothing: only one with the
climber away does.

| `onExpired` says | The task is        | Where                                                                 |
| ---------------- | ------------------ | --------------------------------------------------------------------- |
| `system`         | paused by system   | every stop on an iPhone, also Cancel in its card; other stops on Android |
| `heat`           | paused by heat     | Android                                                               |
| `network`        | waiting for signal | Android                                                               |
| `user`           | paused by user     | Android, when it says that the climber did it                         |

A task that never had the card, or was told no, is paused by the system once the climber leaves. From `onExpiring` on
nothing counts as kept running, though `onExpired` can be half a second later (`isOnCard` in `share-work.ts`).

### Two rules for work on the phone itself

Work that sends nothing, such as unpacking a catalogue, runs under its own kind of service on Android:

- **Say something every few minutes, also when nothing changed.** Android stops local work that is silent for ten. The
  policy sends an `update` every 60 seconds (`CARD_HEARTBEAT_MS`) while the kind is on the card, and stops with it. That
  is a tenth of what Android allows, and also the time after which a silent task leaves the bar. It sends none once no
  task of the kind has ticked for three minutes (`CARD_HUNG_MS`), so Android can still end work that hangs. The next tick
  brings it back. An adapter must therefore tick (`updatedAt`) whenever its work comes further, however little.
- **Call `end()` after a no.** The card can run for others while this one was refused. The policy does this.

### Adding a kind

Write a `BackgroundKind` (`types.ts`) and add it in `BackgroundPolicy.tsx`. `video-post-kind.ts`,
`ending-scan-kind.ts` and `board-download-kind.ts` are the three there are.

- Give it a source of its own: `sharedWork.source('<kind>')`.
- Give it a `button`: a verb with what it is about, short enough for a notification. Use the row's own key
  (`mobile.longTasks.actions.pause.<object>`), so the card and the row say the same words.
- Leave `asked` out only when nothing but a tap ever starts the work.
- Say `keeps-going` in the record only while `isOnCard()` or `isBeginning()` is true, and look again on `onCardChange`.
- Set `canPause` only when `resume` really goes on from there.
- Its engine must stop by itself when `isOnCard()` turns false with the app away. The policy stops no work.

## When a task ends while they are away

`EndedTaskNotices` (`packages/mobile/src/lib/long-tasks/notices/`) posts one message on the phone when a task ends with
the app in the background. It is mounted once, in `QueueRuntimes`, and does nothing with the flag off. `shouldNotify` in
`@boardsesh/long-tasks` is the only thing that decides:

- **Away** is how things are when the task ends. Never with the app in front. The answer comes in that same call: iOS can
  suspend the app at any wait, and the message would then show over the app once they are back. So what the phone allows is
  read ahead, each time the app comes or goes (`notice-permission.ts`).
- **It went well:** only after 30 seconds of work, and only for `when-away`.
- **It failed:** always, for `when-away` and `failure-only`.
- **Stopped, `never`, or `automatic`:** nothing.

`watch-ended-tasks.ts` adds that it is said once. A task counts only when it was seen at work in this run of the app, so
a row that came back after a restart is no news. After a message the task says nothing more until it is at work with the
climber back in the app: an engine that tries again by itself stays quiet. A failure that the phone still shows is
corrected. Going well after all is told once, however quick it was, in the place of the failure. Where a push tells that,
or they saw it themselves, or the row is gone, the failure is only taken away.

**Several that end within 2 seconds of each other are one message** (`ended-notices.ts`), when they ended the same way and
are the same sort of work: "Finished 3 downloads". The first goes out at once as `long-task:<id>` and the next ones take
its place. A tap on it opens the screen they share, or Settings, which has the Activity row.

The title says what ended, by `taskActionObject` ("Finished your export", "Could not finish importing"), and the body is
the row's own result or reason. Without a result it is the task's title, and for several it is all their titles. On Android it goes to the channel `boardsesh_work_done`. A tap runs the task's `open`,
or opens its `home` when it has none or the app has started again since (`notifications/ended-task-tap.ts`).

| Kind               | `notifyOnDone` | Who says that it went well                       | Who says that it failed            |
| ------------------ | -------------- | ------------------------------------------------ | ---------------------------------- |
| `video-post`       | `never`        | `posted-video-notice.ts`                         | the same notice                    |
| `ending-scan`      | `never`        | `scan-done-notice.ts`                            | nobody: a check has no failed state |
| `board-download`   | `never`        | `download-done-notice.ts`, for one they asked for | nobody: the sync tries again by itself |
| `logbook-import`   | `failure-only` | the server's push `logbook_import_arrived`       | `EndedTaskNotices`                 |
| `moonboard-import` | `failure-only` | the same push                                    | `EndedTaskNotices`                 |
| `spray-detection`  | `failure-only` | the server's push `spray_wall_detection_completed` | `EndedTaskNotices`               |
| `data-export`      | `when-away`    | `EndedTaskNotices`                               | `EndedTaskNotices`                 |
| `video-import`, a whole run | `when-away` | `import-run-notices.ts`, also when it needs them | `import-run-notices.ts`   |
| `video-import` without a run, `cloud-download` | `never` | nobody: both need the app open | nobody                |

**The app must be running, and must have heard.** Two limits follow:

- `ServerJobsPoller` asks with the app in front only. So an end of a server job is told only when the answer comes in
  just after they left. Usually they see it on the row when they are back. Telling them for certain takes a push from
  the server, which does not exist for a failure or for an export.
- The notices for posts and checks require background support. On Android, checks need Android 10 and posts
  need Android 14. On iPhone both need iOS 26.

**A kind on the system card** needs its message handed over before the card ends, or iOS can suspend the app first. That
is `notices` of its `BackgroundKind` ("notify, then end"). So the rule: **a kind on the card always says
`notifyOnDone: 'never'` and tells both ends through `notices`.** A board download tells only
the good one, because the sync tries a failed one again. As a guard, `EndedTaskNotices` says nothing about a kind
that is on the card right then (`background/card-kinds.ts`). A kind that forgets `notices` therefore says nothing at all.
It doesn't cover posts that the native uploader has: their card is gone before they are up. For those only `never` does.

### Asking for permission

`TellMeRow` ("Tell me when it's done") is the only place in the long tasks that brings up the phone's question, and only
on a tap. Nothing asks when a task starts or the app opens. It is under the tasks in the activity sheet and on a task's
page:

| Notifications are            | The row                                            |
| ---------------------------- | -------------------------------------------------- |
| not asked about yet          | "Tell me when it's done", which asks               |
| refused                      | "Turn on notifications in Settings", which opens them |
| on                           | gone                                               |
| any, on Android 12 and older | never there: those phones have no such question    |

It is only there while a task is at work that would tell them (`tells-when-done.ts`). That includes posts, the check
and board downloads where their own notice can go out, and the imports, whose push needs the same permission. It leaves out an export: the
app could not keep that promise, for the first limit above.

## Keeping the screen on

Some work stops when the phone locks. With the flag on, `KeepTasksAwake` (`lib/long-tasks/keep-awake/`) is the one place
that holds the screen on for tasks. `awake-sources.ts` says per kind what it needs, and a new kind doesn't compile
without an answer. It holds with the app in front and lets go when the work pauses, stops or ends, in the background and
when it unmounts. With the flag off each component below does it as before.

| Kind                              | What it needs                                      | With the flag off               |
| --------------------------------- | -------------------------------------------------- | ------------------------------- |
| `ending-scan`                     | on while a check runs (tag `ending-scan`)          | `KeepScanRunning`               |
| `video-post`                      | on while a copy is made, not while it is sent (`video-post`) | `VideoPostRuntime`    |
| `cloud-download`                  | on while a video comes in (`icloud-videos`)        | `ArchiveRuntime`                |
| `board-download`                  | on as `offline/download-keep-awake.ts` says: 10 minutes at most, and not after a minute without progress (`offline-download`) | `OfflineDownloadKeepAwake` |
| `video-import`, `find-tries`      | their page holds it while it is in front (`video-import`, `review-turns`) | the same |
| `compare-export`, `reel-export`   | their page holds it while it is open (`compare-share`, `reel`) | the same            |
| `wled-install`                    | the installer holds it while it writes             | the same                        |
| jobs on the server, `file-logbook-import`, `spray-photo-upload` | nothing, as before   | the same                        |

The one difference with the flag on: the first three also let go in the background. The wall display, the play drawer,
the camera, the rest timer and Bluetooth have tags of their own, and the policy never touches those.

## Waiting for the app to be open

A task that broke off with the app away and goes on by itself on return is `waiting` for `app-open`. It stands under
Waiting and the tab doesn't warn, because there is nothing for the climber to do but come back. `video-import` says it. Use `paused` by the system
only where they have to press Resume.

## Analytics

One event, `Long Task Ended`, says how a task ended: whether tasks finish, and whether going on in the background
works. The builder is in `@boardsesh/analytics` (`long-task-events.ts`), the rule in `ended-task-event.ts` and the
subscription in `count-ended-tasks.ts`, mounted by `LongTasksRuntime`. It goes through `track`, so it follows
[analytics consent](../analytics/analytics-consent.md). With `long-tasks` off nothing listens and nothing is sent.
`Offline Board Download Completed` is still the measure for board downloads: a `board-download` task sends this event
too, but only for a row that was seen at work.

**Once per run.** An event is sent when a task that was seen at work becomes done, failed or stopped. Nothing is sent
for a row restored from disk, a row told again after the account changed, a failed row whose reason changes, or a row
that is cleared. A retry keeps its id and sends one more event when it ends again. A task that is removed while at work
sends nothing, so the events don't count runs that were abandoned that way. That includes
[work that ends with its screen](#work-that-ends-with-its-screen) when they leave the screen first, so for those kinds
the share that ends `done` reads high. A failure counts whatever `ownsFailure` and `notifyOnDone` say: those are about
warnings and notices.

| Prop               | Values                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------- |
| `kind`             | the task's `TaskKind`, such as `video-post` or `data-export`                                        |
| `outcome`          | `done`, `failed`, `stopped`                                                                         |
| `duration_s`       | start of the run to its end, as the lower bound of a bucket: 0, 5, 15, 30, 60, 120, 300, 600, 1800, 3600, 10800 |
| `tier`             | `keeps-going` when anything kept it going at any time while it ran, else `needs-app-open`           |
| `via`              | only with `keeps-going`, the latest one: `system-card`, `foreground-service`, `system-transfer`, `server` |
| `was_away`         | `true` when the app was in the background at any time while it ran                                  |
| `ended_away`       | `true` when the app was in the background as the end was heard of                                   |
| `paused_by_system` | `true` when the system ever paused it, or it broke off away and waited for the app (`app-open`). Heat and the climber's own pause don't count |
| `waited`           | `true` when it ever waited for Wi-Fi or signal                                                      |
| `origin`           | `user`, `automatic`                                                                                 |

Read it with these limits:

- **`ended_away` is what JavaScript heard.** A suspended app learns of an end when it is back in front, and that counts
  as `false`. So it undercounts work that finished while away.
- **A run is what this launch saw.** For a task that goes on over a restart, `duration_s` starts where the new launch
  first knew of it. A server job starts when the app first heard of it, not when the server did.
- **`via` says what was asked for.** `system-card` includes a card that was asked for and not yet shown. No record says
  whether a card was held, so there is no prop for that, and none for why something failed.

Questions it answers, each split by `kind` and the `$os` PostHog adds:

- The share of `origin = user` tasks with `ended_away = true` that have `outcome = done`.
- The share of `was_away = true` tasks that ended `done`, by `tier` and `via`.
- How often `paused_by_system = true`, and whether those still end `done`.
- How long tasks take (`duration_s`), and how much longer with `waited = true`.

## The native uploader

With `native-video-upload` on, a posted video goes up without JavaScript. The app closed by the system, or killed, no
longer stops it where the platform allows that, and the next start shows it posted. Code: `lib/video-post/native-upload.ts`
hands over, `native-follow.ts` follows, `modules/background-work/src/part-upload.ts` is the bridge, `ios/PartUploads.swift` and
`android/.../upload/PartUploads.kt` do the work.

**Who does what.** JavaScript makes the video ready, asks `postClimbVideo` which parts are missing, and hands exactly those
over with their links. From then on the native side owns all of them: when to send, how often to try, what landed. There
is no "complete" call to make. The video server puts the file together by itself when the last part lands, and a part that is sent
twice is answered as taken, so nothing here has to happen exactly once.

A video that was handed over takes no turn in JavaScript's queue. The next one is handed over right after it, so three imports can all
go up with the app closed. The native side sends them one after the other.

**The ledger** is one small file per video on the phone: the account, the video's place, the size of a part, the network it may
use, when the links stop, the pauses between tries, and per part its state, tag, tries and the kind of its last error.

- It is written next to the old one and then replaces it. iOS: Application Support, readable while the phone is locked, kept out of backups. Android:
  the folder that no backup takes.
- A link is a key. It goes from the ledger when its part lands or the upload stops, and the whole ledger goes when the
  post is done, discarded or its account leaves. `read` never returns one, and no log, event or error has one.
- `read` answers only for the account in the ledger. `clearAccountFiles` cancels everything at each way an account leaves,
  an expired session too, and `clearVideosOfOthers` does so for everybody else at each start.

**At every start** JavaScript reads the ledger, asks the server, and hands over what the server misses. The server wins:

| What happened                                        | What the next start does                                                |
| ---------------------------------------------------- | ----------------------------------------------------------------------- |
| closed after some parts, the phone went on           | nothing is missing: it shows the video posted                           |
| closed after some parts, the phone stopped too       | hands over the rest                                                     |
| closed after the last part, before the app heard     | the server has put it together: nothing to send                         |
| the ledger says a part landed, the server misses it  | that part goes again                                                    |
| the server has a part the ledger doesn't know        | it counts as landed                                                     |
| the ledger is gone                                   | starts from what the server has                                         |
| the links ran out                                    | asks for new ones, sends the rest                                       |

**Links last a day** (`PART_LINK_MS` in the video server) and the app counts ten minutes less. With the app closed nothing
can ask for new ones, because that takes the climber's account. So an upload that is not done within a day stops, and
goes on at the next start. The server drops an upload that is not finished a day after it began, and the post then says so and offers Try again.

**Trying again** is one table (`NATIVE_RETRY_AFTER` in `retry-policy.ts`), handed over with the video: 1 second at first, an
hour in the end, until the links stop. No answer, 408, 425, 429 and 5xx count as passing. Any other 4xx ends it at once, because it would say
the same again; JavaScript then asks for new links. Coming back to the app starts the count over. Android counts pauses from when
the phone started, so a changed clock changes none. Only the links go by the clock on the wall.

**Mobile data** is what the climber chose, and the system keeps to it. A video that waits for Wi-Fi is handed over at once as "Wi-Fi
only", and goes up when the phone gets there, also with the app closed. So is one over 50 MB that nobody was asked about, while the app
still asks. Only a yes hands it over again for any network. After "Wait for Wi-Fi" the uploads over mobile data stop before the server is asked.
Wi-Fi only also leaves out a hotspot and iOS's Low Data Mode: `allowsCellularAccess`, `allowsExpensiveNetworkAccess` and
`allowsConstrainedNetworkAccess` on iOS, an unmetered network on Android. The iPhone app takes both for plain Wi-Fi,
so there the native side looks at the network itself (`NWPathMonitor`) and says what an upload waits for (`waitsFor`). The row then says that it
waits for Wi-Fi. When every part file is taken by other videos, it says that this one is up next.

**iPhone.** A background `URLSession` of its own. It only takes whole files, so each part is cut into a file of its own in
Application Support, not in the caches, which the system may empty while it sends.

- At most eight part files are there at once, 64 MB for all videos together, and six for ones that wait for Wi-Fi. Each goes when its part lands, and the next is cut.
  Before the first cut there has to be room for those and 100 MB more. Otherwise the post fails with "phone full".
- With the app closed, iOS sends those eight and then starts the app in the background, which cuts the next eight.
- Requests made in the background are discretionary, whatever the session says: the system picks the moment. That goes for each next eight and for a
  retry after a drop. So a large video, or one on a bad connection, can take much longer with the app closed than with it open.
- After such a start the ledger is only compared with the system once it has told everything (`urlSessionDidFinishEvents`). At any other start that is after 3 seconds.
- A ledger that can't be saved stops the upload as "phone full", and is saved again at everything that happens, so no link outlives its part. Android does the same.
- After a restart the ledgers can't be read until the phone is unlocked. Until then a handover is refused and nothing is deleted, so what is there goes on later.
  Signing out does delete all of it, read or not. An account to keep is kept, and the others go once they can be read.

Nothing is on the lock screen once the app is gone: there is no app to draw it.

**Android.** A job of its own (`UploadJobService`), one per kind of network. On Android 14 and later it is a user-initiated data
transfer, which starts at once and has no ten-minute limit. JobScheduler and not WorkManager: that would be
a new dependency for one worker, and the module uses JobScheduler for its other job already. The system takes such a job only with the app on screen; otherwise, and before Android 14, it is an
ordinary job. Parts are read straight out of the video, two at a time, so there are no part files. The job shows a notification
of its own in the channel for work in progress, with how far it is. Below Android 14 it shows none.

`UploadJobs.kt` keeps which jobs there are. After a pause longer than a minute a job ends, and a fresh one is set for the
right moment, because the system would add its own growing wait to one it runs again. The fresh one is an ordinary job: a user-initiated one
can't be set for later. After Stop there is no job until the climber opens the app. JavaScript's `read` never waits for the disk.
A ledger that makes no sense goes. One that the phone won't open just now stays, and is tried again at everything that happens and by a job every 15 minutes.

**What it can't do**

- Swiping Boardsesh away on an iPhone stops the upload. Apple cancels every background transfer and starts nothing until
  the climber opens the app. It then goes on by itself.
- On an iPhone, a video for any network behind one that waits for Wi-Fi: with the app closed only the parts that were cut go up. iOS starts the
  app when everything it has is sent, and what waits for Wi-Fi isn't. The row then says it needs the app.
- Force stop in Android's settings, or Stop in its task manager, does the same. Swiping it away from Recents doesn't.
- A video that is still being made ready needs the app.

**The flag** counts from the next launch, like `long-tasks`. A post remembers the way it started (`isSentNatively`) and finishes
that way, whatever the flag says by then. In a build without the native side JavaScript finishes it. In a browser there is none
(`native-uploads.web.ts`).

**Tests.** `native-upload.test.ts` has the table above. The ledger, the tries and the links are in `PartUploadsTests.swift` (iOS CI, plain `swiftc`)
and `PartUploadsTest.kt` (Android CI, JUnit), with a clock and a server of their own. `UploadJobsTest.kt` has Android's jobs, and `PartUploadsTest.kt` runs on the same class.

## Writing an adapter

Say there is an engine that packs a file. It has one job per id, tells its listeners when something changes, and keeps
running jobs in its own storage. It forgets the ones that failed.

```ts
import type { TaskRecord } from '@boardsesh/long-tasks';
import { longTasks } from './registry';
import { packing, type PackJob } from '../packing/engine';

const taskId = (job: PackJob) => `data-export:${job.id}`;

function recordOf(job: PackJob): TaskRecord {
  const isFailed = job.error !== null;
  return {
    id: taskId(job),
    kind: 'data-export',
    owner: job.owner,
    title: { namespace: 'common', key: 'longTasks.packing', params: { name: job.name } },
    progress: { type: 'units', done: job.rowsDone, total: job.rows, unit: 'rows' },
    state: isFailed
      ? { is: 'failed', reason: { namespace: 'common', key: 'longTasks.packingFailed' }, isRetryable: true }
      : { is: 'running' },
    tier: { is: 'needs-app-open' },
    origin: 'user',
    canStop: !isFailed,
    canPause: false,
    confirmStop: false,
    home: { path: '/settings/export' },
    notifyOnDone: 'when-away',
    createdAt: job.createdAt,
    startedAt: job.createdAt,
    updatedAt: job.tickedAt,
    ...(isFailed ? { endedAt: job.tickedAt } : {}),
  };
}

const tell = (job: PackJob) => {
  const id = taskId(job);
  const retry = () => packing.start(job.id);
  const actions = job.error
    ? { retry, clear: () => longTasks.remove(id) }
    : { stop: () => packing.stop(job.id) };
  longTasks.upsert(recordOf(job), actions);
};

export function connectPacking(): () => void {
  const tellAll = () => {
    packing.jobs().forEach(tell);
    // Failed in an earlier run: the engine forgot the job, but it can start it again from its id.
    longTasks
      .ids()
      .filter((id) => id.startsWith('data-export:') && longTasks.get(id)?.state.is === 'failed')
      .forEach((id) => longTasks.adopt(id, { retry: () => packing.start(id.slice('data-export:'.length)) }));
  };
  tellAll();
  const leaveJobs = packing.subscribe(tell);
  const leaveOwner = longTasks.subscribeOwner(tellAll);
  return () => {
    leaveJobs();
    leaveOwner();
  };
}
```

What to get right:

- **The title starts with a verb**: "Downloading Kilter Board Original 12 x 12", never the board's name alone. A row is
  read on its own, in the sheet, on Home and on the system card.
- **A failed or stopped task offers `clear`.** It is the row's "Clear", on its button or its swipe: without it the
  climber cannot dismiss the row.
- **One success tap, not two.** The shared haptic taps when a `user` task turns `done` in front of the climber. An engine
  that already taps on success (as `components/video-post/use-reel-link-sheet.tsx` does when a link is added) sets
  `ownsSuccessTap: true` on its records.
- **The id is the same after a restart**, and starts with the kind. That is how a job finds the row it left behind.
- **Tell everything again when the owner changes** (`subscribeOwner`). What came before the account was known was
  refused.
- **Drop the ghosts when the engine keeps its own tasks**, failed ones included. A row can come back that the engine has
  since finished or deleted. Once the engine has loaded, and again in `subscribeOwner`, tell the registry which ids the
  engine still has: `longTasks.dropUnclaimed('video-post', engine.posts().map(({ id }) => taskId(id)))`. That drops the
  rows of that kind from an earlier run that are not on the list and were not upserted or adopted since. Not before the
  engine has loaded: an empty list drops them all. An engine that forgets its failed tasks, like the one above, doesn't
  call it.
- **Every upsert brings the actions that fit the state.** Without any, the old ones stay. They replace what was there,
  so a failed task needs its own `clear`; `adopt` adds to what is there.
- **Set `updatedAt` to the time of the last progress**, not of the last look. The system card tells a slow task from a stuck
  one by it.
- **Check a change with `applyTransition` when the engine can't be sure of its order.** The registry doesn't check.
- **Remove a done task** when its engine forgets it. Done rows aren't saved.

## Work that ends with its screen

Some work lives in a hook of the screen that shows it, and stops when the screen closes. There is no engine to connect,
so the hook says what it is at with `useScreenTask(task | null)` (`lib/long-tasks/use-screen-task.ts`). Its row goes
when the hook says null or the screen closes. `open` on the row goes back to the screen with `router.dismissTo`, so what
was opened over it closes and the work goes on. Progress is told at most four times a second, a change of state at once.
With the flag off the hook does nothing.

| Kind                  | Source                                                         | Id                                    | Actions                                 | Where          |
| --------------------- | -------------------------------------------------------------- | ------------------------------------- | --------------------------------------- | -------------- |
| `compare-export`      | `video-compare/use-share-comparison.ts`                        | `<kind>:<comparison>:<go>`            | `stop`                                  | page and row   |
| `reel-export`         | `video-post/use-reel-clip.ts`, through `InstagramEditorView`   | `<kind>:<run>`                        | `stop`                                  | page and row   |
| `find-tries`          | `attempts/use-turn-review.ts`: one long video                  | `<kind>:<clip>`                       | `stop`; `retry` after it failed         | page and row   |
| `find-tries`          | the same: adding the chosen tries as clips                     | `<kind>:<clip>:clips`                 | none; the page has Cancel               | page and row   |
| `file-logbook-import` | `logbook-import/use-aurora-file-import.ts` and the dialog in Connected apps | `<kind>:<board>`         | none                                    | row            |
| `spray-photo-upload`  | the Spraywall wizard                                           | `<kind>:photo`                        | `retry` unless the no stays a no        | row            |

- **All of them need the app open**, say `notifyOnDone: 'never'` and are in `MEMORY_ONLY_KINDS`. None is on the system card.
- **A failed export has no row.** The dialog or the note in the editor says it, with today's way to try again.
- **A failed one doesn't warn on Home.** `ownsFailure` keeps it out of the summary, because the screen it lives in is
  open and says it. It is in the activity sheet, with its way to try again.
- **The Spraywall photo's row goes two seconds after the photo is up**: the wizard goes on for much longer.
- **A row goes with the screen that wrote it last.** A second screen with the same work keeps it.
- **The check of how videos end rests** while one of them reads or writes video (`attempts/scan-rests.ts`). It goes on
  after a Cancel, and after half an hour, also when the phone never answers.

### The page

`TaskPage` replaces the wait screen of the first three. Give it the record that `useScreenTask` returns as `standIn`, so
the page has something to draw before the registry knows who is signed in. The way out is in the top bar and is the
only button. A hero that shows a video frame goes in a `PostHogMaskView`. The comparison's two
pictures are read when its players are ready, never at the tap on Share: the video that is made then needs the decoders.

What comes next (the share sheet, Instagram, sorting the clips) would cover a track that never closed. `letTrackClose(signal)`
waits 450 ms for it, and not at all with the flag off. A Cancel in that moment still counts, so look at the signal after it.
