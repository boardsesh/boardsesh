# Long-running tasks on the phone

Posting videos, downloading a board, importing a logbook, exporting a clip: each takes a while and each has its own
engine. This is the one place that knows about all of them, so one screen can list them and one policy can keep them
going. The model is `@boardsesh/long-tasks` ([README](../../packages/shared/long-tasks/README.md)): states, progress,
the system card, when to notify. The app's half is `packages/mobile/src/lib/long-tasks/`.

Posting videos, the check of how videos end and the work the server does
([jobs on the server](#jobs-on-the-server)) are connected ([the adapters](#the-adapters)). Behind the `long-tasks` flag
the first two also share [one background policy](#in-the-background). No screen reads the registry yet.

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
`LongTasksRuntime`. Each has a `…-words.ts` next to it that turns its `Words` into a sentence with literal `t('…')` calls.

| Kind          | Source engine                                                            | Id                                                       |
| ------------- | ------------------------------------------------------------------------ | -------------------------------------------------------- |
| `video-post`  | `video-post/posting-now.ts` (the run) and `video-posts.ts` (its videos)  | `video-post:<id of the first video of the run>`          |
| `ending-scan` | `attempts/ending-scan-engine.ts`                                         | `ending-scan:<id of the run>`; Try again keeps that id   |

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

**`ending-scan`** is one row per check. What it found is in memory only, so no row is saved
(`MEMORY_ONLY_KINDS` in `saved-tasks.ts`). It makes room for the camera and for a cut, a drawn copy or a comparison
(`attempts/scan-rests.ts`) and goes on by itself after that. With the flag off the check ends with its review.

| The check                                        | State                | Actions           |
| ------------------------------------------------ | -------------------- | ----------------- |
| running                                          | running              | `pause`, `stop`   |
| the phone is too hot                             | paused by heat       | `resume`, `stop`  |
| the app was left without the card, Vision stopped, or it made room | paused by the system | `resume`, `stop`  |
| the climber paused it, opened a video or chose a climb | paused by the user   | `resume`, `stop`  |
| Stop                                             | stopped              | `retry`, `clear`  |
| went through every video                         | done                 | `clear`           |

Every scan row also has `open`. `resume` and `retry` do nothing while the review is open on a video, as the button in its
list isn't there then.

**Two actions only this app has** (`RowActions` in `registry.ts`):

- `open` goes to the task's screen when a path can't. The review of a scan closes itself unless `openReview` opened it.
  Use it before `home`.
- `askBeforeClear` gives the question to ask before `clear`, because clearing throws away videos that are nowhere else in
  the app. Without it, `clear` takes the row away and nothing more.

**Neither notifies through the task.** Both say `notifyOnDone: 'never'`, because the app already has a message for each:
`notifications/posted-video-notice.ts` and `notifications/scan-done-notice.ts`. A general one must replace those before
this changes, or the climber hears it twice.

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
(`spray_wall_detection_completed`), so those three say `notifyOnDone: 'never'`. Neither says that one failed, and `never`
covers that too. Nothing tells about an export, so that one says `when-away`. `server-job-words.ts` has the sentences.

## In the background

With the flag on, `BackgroundPolicy` asks the system to keep the app running for the tasks the climber started, with one
card for all of them. It is in `packages/mobile/src/lib/long-tasks/background/`. With the flag off none of it runs:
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

`automatic` work never asks for the card and never joins it.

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

A paused ending check is set aside: going on reads no checked video again. Posting is paused by letting the upload queue
think that the app is away (`video-post/posting-pause.ts`). A copy that is being made is finished first. Until then the
card stays, the row is running, and both say that a copy is made. Then the card goes and the row is paused. Coming back
to the app, or doing something with a post, lifts the pause. A pause doesn't hold what the native uploader has, so with only such
videos left there is no pause.

A pause ends the card with `end(false)`, because videos are left. That shows no failure on Android: the native `end` takes
no notice of how it went and the notification is removed. No message goes out either: only a run with nothing left on
its way has one. An iPhone has no button of ours, so there only a check that was stopped or set aside inside the app ends
this way, as it did before.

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

Write a `BackgroundKind` (`types.ts`) and add it in `BackgroundPolicy.tsx`. `video-post-kind.ts` and
`ending-scan-kind.ts` are the two there are.

- Give it a source of its own: `sharedWork.source('<kind>')`.
- Give it a `button`: a verb with what it is about, short enough for a notification, in every language.
- Leave `asked` out only when nothing but a tap ever starts the work.
- Say `keeps-going` in the record only while `isOnCard()` or `isBeginning()` is true, and look again on `onCardChange`.
- Set `canPause` only when `resume` really goes on from there.
- Its engine must stop by itself when `isOnCard()` turns false with the app away. The policy stops no work.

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
