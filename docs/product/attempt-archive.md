# Private attempts on a climb

## Decision before implementation

Base 59eece189a. A project belongs to one signed-in account and is keyed by board family and climb UUID across sessions, angles and mirrors. A video belongs to the climber, independently of a tick, comparison or public post. No expiry, billing, server index or GraphQL change for private tries, and analytics only counts steps (see [Counted steps](#counted-steps)): nothing about a video. A future coach grant needs a separate recipient, explicit clip selection, revocation and expiry. A local URI cannot serve as that grant.

[Cost study and caveats](https://github.com/boardsesh/boardsesh-science/pull/11) model the encoding load even when failed attempts are eventually discarded. Keep the free hosted allocation to one replaceable send per account and climb. Retain private tries at zero Boardsesh media cost. Leave [hosted beta](../operations/hosted-beta.md) delivery, access controls, consent, moderation and explicit removal in force.

1. **Native foundation.** Local storage and bulk review ship in the next capable native release without a mobile feature flag. Require the optional storage module, native video and a current signed-in owner. Bind the directory to a SHA-256 account key. Use a separate SQLite index beside persistent media so an offline resync, cache purge, logout or account switch cannot delete the archive. Fence reads, writes and UI on the credential generation. Retire the handle on owner change. Signing in again as that same account regains access. Export before deleting an account or uninstalling. Deleting the account strands a retained device archive, and a new account with the same email cannot claim it. Use app storage controls for intentional erasure. No raw errors, filenames, paths or frame captures in telemetry.
2. **Logbook and comparison.** Reference the real saved tick UUID. Offline SaveTick uses the outbox idempotency key, while optimistic temp- rows are provisional. A many-to-one nullable link lets a climber attach after recording or relink after a tick disappears. Keep angle, mirror, layout, session, timestamp, ordinal and outcome per recording. No cascade on tick deletion. Enter Your videos from climb or history, filter, select two clips, or bring in a hosted MP4 for [Compare tries](compare-tries.md). Only the comparison owns its scratch copies. Removing an alignment cannot remove a library file.
3. **Capture.** Freeze the climb before opening the camera or system picker. Keep the board session mounted. Repeat silent 720p takes in place, committing each before the next. An interruption stops capture and waits for the native recorder to finalize. If a finalized take arrives after sign-out, the capture keeps it in the original account’s storage for review on the next sign-in. Recovery requires a completed file and writable storage. Avoid changing audio routes or queue state. Import picker copies, never remove camera-roll assets. Store one original with trim and poster offsets. Use native players and request small stills for visible rows. Protect every frame with a replay mask. Prefer indexed pages and bounded players to decoding the whole library. Allow edits without repeated compression. At an illustrative 4 Mb/s, ten 30-second takes occupy about 150 MB, 100 about 1.5 GB. Measure actual bytes and thermal behaviour on phones before changing defaults.
4. **Settings → Videos.** Show the way to all videos with their count and how many wait to be sorted. **Storage** has what they take up here and with the provider, climb by climb, then sync and deletion scope. No automatic cleanup on send. A missing send or changed selection cancels the plan. Keep everything by default. Offer explicit selection and confirmed removal of failed tries while preserving sends. Separate device eviction from destructive removal. Export via the OS share sheet. Public copies have independent deletion controls.
5. **Personal storage.** Off until the owner turns it on in Settings, with explicit consent. Run serially on foreground, edits and retry. A file committed to a provider is distinct from an OS backup. Store immutable media plus versioned association sidecars, publish the sidecar last. Reconcile manifests on re-entry, validate owner, IDs, metadata, sizes and content before making a download playable. Retry partial work idempotently. Never evict the local copy on timeout, provider change, lack of space, missing manifests or failed transfer. Keep downloaded clips until deliberate eviction. Restore by signing in, reconnecting the same folder and opening clips as needed. Do not propagate destructive deletes across devices implicitly.
6. **Posting.** Needs posting access from the server, on-device export and an explicit send selection. Confirm in the existing editor, with an independent, trimmed upload copy. Signing off on a tick, marking a send, or enabling personal storage cannot enqueue a post. Changing the hosted slot is a deliberate action. The post goes on the attempt's log, and an attempt without one gets the log that was picked or made on the Post screen once the post is queued. It keeps its `postId`, also when **Change log** moves the video later. No production flag, release, rollout or submission in this work.

## Links to the phone's library

`modules/video-intake/src/library.ts` can link to a video in the phone's own library instead of copying it. The archive holds such links. **Import videos** makes them wherever the app has the module, and copies in an older app or without access to their photos. Copies from before stay as they are. **Settings › Developer › Video links** makes them too, to time them on testers' phones, and those are not in the archive.

- **What we open.** Only videos that were picked or filmed, by their id. The library is listed in one case: right after iOS's first question was answered with a limited selection, to get the videos just chosen in it. From **Find videos** only the ones we had before are linked. We write a filmed video and our own album, and delete nothing. `video-library-promise.test.ts` fails when code does more.
- **Playing.** `open` gives a `uri` that plays until `release`. The player, the frame reader and `modules/video-cut` all take it. Slow motion plays at the speed it was filmed. When Photos supplies a composition, Boardsesh can reuse the original file for a speed change alone. For a trim, a join within one movie, a rotation, a different camera track or removed audio, it makes a temporary copy from the edit. This keeps the selected frames in playback order, including repeats. Muted tracks stay out of the copy. The original in Photos stays untouched.
- **An edit.** `isSameVersion` compares length, size and the edit state. The date of change is no use: marking a favourite moves it.
- **Saving.** `save` takes a key and writes down the id that Photos reserves before the video is in the library, so a second try after a crash finds the first one.
- **Errors** carry a code and nothing else, because the phone's own can hold a file name or an id.
- **Android keeps few links.** The phone holds 512 lasting permissions per app from Android 11, 128 before that, and drops the oldest without a word. `LinkLedger` counts every one the app has, leaves 32 for picks that are open, and `room` tells what is left: 480 or 96. A video saved by `save` needs none. Only videos on the phone itself can be linked: one in Google Photos' cloud answers `cloud`, one from another app `unsupported`.
- **A new Android phone.** `Paths.document/attempt-index` is the only folder that moves along, and only from phone to phone (`plugins/with-secure-store-and-attempt-transfer.js`). Google's backup leaves it out: above 25 MB Android would save nothing of the app at all.

### Links in the archive

- **Where they are.** A linked video is a normal row in `clips` or `review` with one more row in `sources` (`link-rows.ts`): the link, the shared id, the version of the video, what the phone last said about it, and its still. Its row gives a size of 1 byte. A size of zero would be refused by an app from before links, and nothing counts that byte as space.
- **Saving.** `links.take(job)` links a whole pick in one transaction with one refresh. The rows are `ready` at once: recovery deletes an unfinished row without a file. A video that is here already, also under Android's other address for it, is a repeat, and picking it again repairs its link.
- **Opening.** `archive.openVideo(id, { network })` is the one way to a video, whether it is a file here, a link, or a copy in personal storage. Only finding the row waits in the archive's queue. `archive.uri` knows files and nothing else, and a link is its own type, so code that moves or deletes files can't get one.
- **Out of reach.** `gone` and `access` are only shown. They never remove a link or an attempt, because both can pass. The app looks again at the start, when it comes back to the front, and after a video was opened. It saves and refreshes only when something changed.
- **When one can't play** the picture, the climb and the result stay, with one reason and one way back (`cant-play.ts`, `CantPlay`, and `use-attempt-notice.ts` on its page in the player). Access that was never asked for: **Continue**. Turned off: **Open Settings**. Not among the chosen videos: **Give access**. Deleted: **Pick it again**. On another phone: **Find it**. In iCloud: **Get it now**. No room, no signal or anything else: **Try again**. Remove is in ⋯ of either player, whatever the reason.
- **Picking it again** (`links.repair`) only takes a video with the same length and size. Another one needs a yes, because the trim and cover start over. One that belongs to another attempt is refused.
- **An edit in Photos** gives the row the new length and size and takes back our trim and cover. A copy in Boardsesh stays as it was made.
- **On screen.** A list only shows the stored still. The [wizard's card](#the-import-wizard) and the [player](video-swiping.md#private-attempts) open the video for as long as it is on screen. Both ask before they fetch one from iCloud, because swiping to a video is not a tap on it, and then leave it to [the iCloud queue](#getting-videos-from-icloud). Everywhere else the tap on the video is the question, except on mobile data: then the app asks once for each opening (`openAsking`, `useMayFetch`). Each shows how far iCloud is, with Cancel.
- **While they are busy with it.** `openLatest` opens a video together with the attempt as it is by then, both of the same version. After an edit during a long download it opens the video once more. `links.certain(id)` is the attempt as it is now, and fails when the phone can't say which video it is. A copy in Boardsesh can't have changed, so that never fails. Saving a trim and posting ask it through `links.isSame(attempt)`, and the batch asks it before and after the cut.
- **A copy in Boardsesh** (`copies.ts`) is only made when the climber asks, with its size said first. It plays instead of the video in their photos and stays as it was made. **Update the copy** makes it anew after an edit. **Remove the copy** first checks that the video itself still opens. `sources.copy` is the journal, so an app that ends halfway repairs it at the next start. An update keeps the old file next to the new one (`.earlier`) until the row is saved, so there is always one that plays. A copy whose file got lost is an ordinary link again. Before the app asks to delete a copy it looks whether the video is still in their photos. If not, or without an answer, it says that this may be the last one.
- **Stills** are in `attempt-index/<account>` (`stills.ts`), made right after the save, so a video that is gone still shows.
- **Clearing up.** Removing an attempt drops the source, the still and the link that Android holds for us, never the video. The rest is swept at the start and when the app comes back. One change to Android's list at a time, so a sweep can't give back a link that is on its way in.
- **A new phone.** The archive itself never moves along. Its list does: `attempt-index/<account>/list.json` (`link-list.ts`), next to the stills, written 1.5 seconds after a change. It holds each linked video's climb, result, trim, cover, still and shared id, and never a path. It is read once, only into an archive that has no list of its own yet, and every video from it waits to be found. A file in a newer format is left alone, also by an app that went back a version.
- **Finding them.** An iPhone on iOS 27 finds them by their shared id once the app may read Photos. Otherwise **Find videos** (Your videos) opens the picker for many at once. `matchVideos` goes by length (50 ms), size (either way up) and film time (2 s), the nearest first and each only once. Without a film time it only takes a pair that nothing else fits, and an ordinary import only when neither of the two has one. When nothing was found it says why, such as videos that are not on the phone yet. Videos that match nothing are not imported.
- **Personal storage** never gets a linked video. Each one has the `exclude:` mark that also stops an app from before links.
- **An app from before links** shows these rows as missing files and marks them so. `healLinks` takes that back at the next start of a newer app.

## Videos filmed in Boardsesh

Where the app has the module, a video that is filmed here goes to the climber's photos and becomes a link (`films.ts`). Android before 10 is left out, because saving there takes access to every file. Recordings from before this stay files in Boardsesh.

- **When.** The camera notes `film:<id>` in `preferences` together with the recording. Once the camera is closed, `useFilmSave` sends them. The first time on an iPhone, `FilmGate` says what happens before the phone asks. It never asks while the camera is open, because that ends a take. Opening Your videos does the same for videos that still wait, unless it opens with a video playing. The archive tries again at the start and on each return to the app, and then it never asks. With access turned off, the camera says that they stay in Boardsesh.
- **The order.** `save` with the attempt's id as the key, then a look whether the video opens with the same length (500 ms). In one step the attempt becomes a link and the file is marked for removal, then the file goes. An app that ends anywhere in between finishes at the next start and never makes a second video. The film time stays the start of the take, and no place is added. The attempt takes over the length and size as the phone measures them, because Find videos goes by those on a new phone.
- **When it stays here.** Without access, or when the phone doesn't take it, the mark becomes `refused`. Your videos says so the next time there is a screen to say it on, and then it is `told`. A later try says nothing new. Personal storage may have a `refused` or `told` one, and what it has stays a file. It keeps away while the mark is `waiting`, or `again` during another try (`pendingUploads`). It asks that again before each upload, because the video can have become a link since. With the flag off they become `told` without a word, and go once it is on again. One that is being saved at that moment is let through first, or there would be a second one in personal storage. One case is left: the phone has the video, the camera opened before it became a link, and links or access to Photos went off before the next try. Then personal storage has one too, because the video would have no other backup for that long.
- **In use.** `films.hold()` stops everything until it is let go. The camera, the post editor and a batch of posts hold, because they work with the file. `films.lend(id)` is for an export: another app has the file then, and nobody hears when it is done, so that one stays until the app starts again. One that plays is skipped until the next time.
- **After a sign-out.** A take that ends then waits for its account with the mark in its descriptor, and goes to the photos after that climber has put it on a climb. That happens on the next return to the app, or when they open Your videos.
- **Whose photos.** The phone's, whoever is signed in. The screen before the question says so.

### The album

**Settings › Videos** has a switch for a "Boardsesh" album in Photos, on an iPhone or iPad, off at first (`album.ts`). It holds every linked video, takes no extra space and never decides what is in Boardsesh. Apple only allows it with access to all photos. Our own words about that come before the question of the phone. When it is taken away the switch says that it is paused. The table `album` remembers what we put in, so a video that the climber took out stays out. A video that leaves Boardsesh leaves the album and stays in Photos. When they delete the album, the switch goes off. We never delete one. The switch and the album's id don't move to a new phone, so that starts a new one.

**Settings › Videos › Storage** (`VideoStorageScreen.tsx`, `storage-sections.ts`) lists the climbs whose videos take up space, the biggest first, 20 at a time. A row has what is on this phone and, under it, what is with the provider, and opens Your videos on that climb. The sizes come from `usage()`. A linked video counts as nothing in both, so a climb with only linked videos is not in the list. Videos that wait to be sorted have a row of their own, and Compare's copies are in the total. When the sizes can't be read, the page says so with **Retry** and keeps the rest. When personal storage lost its access, is out of space, can't be reached or failed, the **Storage** row on the page before it says so (`personal-status.ts`), and personal storage is above the climbs. Its place is settled when the page opens, so a retry never moves it. No name or size on it goes into analytics or a replay.

## Your videos

`components/your-videos/YourVideos.tsx` is the one library screen, on the route `/my-attempts`. It has three scopes:

- **One climb**, from a log, the climb or the player (`openAttempts`). Opened from a log it starts with the videos of that log. The filter always has the way to the rest of the climb then, and a log without videos offers an import and **Show all videos of this climb**.
- **One session**, from the session row on a recap or a past session (`openSessionVideos`). The heading is the session's name, or its day or time when it has none, as on the screen it came from. Rows name their climb. The **need a look** row counts only this session's, and what is answered or imported from here is matched against this session. The list and the number on the session row come from one rule (`savedInSession` in `review-session.ts`), so they always agree. There is no Record, because that needs a climb.
- **All climbs**, from Settings → Videos and the end of their own Profile (`openAllVideos`). The link `/my-attempts` without a key opens it too, for whoever is signed in. An unknown or used key closes the screen, because the key is all that a URL ever has.

Rows have no buttons. A tap plays the video, a long press selects it. A row says at most one thing about its state: Posted, Cloud only or File missing. A tap on a missing one opens the player, which asks for it (**Find it** or **Pick it again**).

- **N videos need a look** is one row on top of all climbs and of a session, for videos without a climb or a result. It opens [the wizard](#the-import-wizard) on its questions.
- **What they are posting** is one row under that, while something is on its way or has failed: “Getting 2 of 5 ready” until a video is in the upload queue, then “Posting 2 of 3” with a bar, or what it waits for (`PostingRow.tsx`). It reads its own state, so a percent never draws the list again. A tap opens [the sheet with all of them](../operations/hosted-beta.md#posting-a-video-from-a-climb). The row has no buttons.
- **+** has Record (only on a climb), Import videos, and Find videos while some are missing. With only one of them it does that at once, without a menu. An import with all climbs or a session open opens the wizard. **Add videos to this climb** [puts them straight on that climb](#one-climb-through-the-pipeline).
- **The filter** is one menu, and it is there from 8 videos or 2 angles on, while something is filtered, or after a log. It is plain text, in the accent colour while it leaves something out. The rules are in `library-filter.ts`.
- **Selecting** puts everything in the top bar. **Post N** counts climbs. When you select several sends of one climb, Boardsesh offers the newest first. It is not there when nothing can be posted. It opens the Post screen (`postSelectedSends`), and nothing uploads before Post there. The ⋯ has only what can be done with this selection (`selection-actions.ts`). Attempt and Send only change what the video is called here, never the logbook. An action that went through ends selecting.
- **Messages** are on the page under the bar. The screen is a cover on iOS, and a toast would be behind it.

Posted videos that this phone has no copy of are only on the page of a climb: the server lists them by climb.

### Names that were missing

A video on a climb of a board that isn't on the phone can be saved without the climb's name, or with the server's “Unknown Climb”. That text counts as no name (`lib/climb-name.ts`), also in an answer and when an import is matched with the logbook. `fillNames` (`fill-names.ts`) finds the name later, for saved videos and for those that still have to be sorted: from another video of that climb, from the boards on the phone, from the session or day of its log, or from the climb itself when its layout is known. It starts with the archive, and looks again after a change to it, when the app comes back and when there is a signal. It asks the server at most five questions in a row, rests 15 seconds, and repeats one that didn't help after half an hour. The server hears a session, a day of logs or a climb. It never hears that there is a video or when it was filmed.

The name goes into the table `climb_names` of `attempts.db`. The catalog puts it beside its video in one place (`foundName` in `catalog.ts`), so every list, the player, the wizard and Post have it, and a name that a video was saved with always wins. The video itself is not edited. A new revision in the background would be an edit for personal storage, and two phones that both fill in the name would be two edits that don't agree. Another phone finds the name by itself. Until it is found the video keeps what it was saved with. A video without a log, a session and a layout can only get its name from this phone.

## Importing a session from Photos

There are four ways in. **Import videos** always opens Photos, and videos that still wait for a climb or a result have their own **need a look** row next to it. There are four ways in.

- **The recap after a session** has one row under the numbers. It reads the running import, the videos that need a look, Your videos with how many are saved, or Import videos, whichever comes first for this session. **Your videos** opens the videos of this session, also without a signal, and more are added with the **+** there. It is not a prompt, so the store review, Strava and offline offers keep their order. Opening it cancels a store review that was about to show.
- **The page of a past session** has the same row for a climber with logs in it. It covers everyone who leaves a crew session without a recap, and clips that reach the phone later. The toast for them links there with **See session**.
- **Logbook** and **Your videos**.

The session row counts videos filed under one of the session's logs, or filmed from 45 minutes before its start to 45 minutes after its end (`session-videos.ts`). A video without a recording time belongs to the session it was imported for. Saving it keeps that session with the video (`undated` in its entry), here and in the copy other phones get, whatever climb it ends up on; a log of another session still wins. While it waits for an answer, the session is only known until the app restarts. Such a video comes last in every list, under **Filmed time unknown**, and its row says no time. Older leftovers never stand in for the session on screen. The session travels to the wizard in memory only.

The moment such a video came in only keeps an order, and never decides anything. Anything that needs a filming time asks `filmedMsOf` (`types.ts`), which is null for it.

- **Its log.** Post never picks one by time. A video that is on a log stays on it. Otherwise the row says **Which log?** and Post waits, or it makes a new log when the climb has none (`logToPost`). A ticked send gets its page for this, whatever its logbook has.
- **A new log for it**, from Post (`use-save-new-log.ts`) or from Your videos (`LogSend`), goes in the session the video was imported for, on the day that session started, and claims no time of day (`reportingTime` with the precision `day`). Post saves no log while nobody can say when that session was. The log form opens on now after two seconds, without the session. Without a session, or when it is gone, the log is one of now, as for a video from Photos without a time. It never goes in the session that happens to be on. When some of the videos for one new log do have a time, the log goes by those.
- **Where one video stands for several.** The last one in the videos of a log, in Change climb and among the sends of one climb, so a dated one is the picture, the page and the post.
- **Tries.** It may have been a go before a send, so the log form says Send and not Flash, but doesn't count it.
- **Compare tries** shows it without a time, and the two stay in the order they were picked.

A log shows its videos once it has some, saved and posted ones in [one picture](../operations/hosted-beta.md#the-picture-on-a-log). A tap plays them: what is posted first, then the private ones. A swipe goes on to [the next log](video-swiping.md#your-own-logs), or in the climb's player to all of your videos of that climb. **All your videos** in the player's ⋯ opens Your videos for that log. There a tap on a row plays it too, and **Trim and crop** in the player opens the editor. "Posted" on an attempt goes off once its post is known to be gone, and it can then be moved to another climb again. A post that another phone may still have to send is not known to be gone. Videos of theirs on the climb that this phone has no copy of are at the end there, for watching only. The first ones go in from the row's menu, **Your videos**, next to Edit. A row without a menu keeps the button in sight.

### Links instead of copies

A video that is on the phone is linked. A second one is only stored when nothing else will do.

- **Before the picker** (`use-import-gate.ts`, `PickIntro`, iPhone and iPad only). One page before the first import says what happens to the videos and that they stay in Photos. Only its **Continue** brings up the question of the phone, and only **Continue** writes down that the page was read: closed before that, it shows again. It also shows again when access is back to “not asked”, after a reinstall or a reset. Every other import opens the picker at once, whatever the access is. The picker shows every video, also with access to some of them. With access turned off the videos are copied. Android has no such question, so nothing shows.
- **After the picker** (`link-picked.ts`). The whole pick, up to 300 videos, is linked in one step. What has no link is copied, or asked about once per reason: see **Questions** under [Import pipeline](#import-pipeline). iOS can end the app when access changes in Settings, and then the videos have to be picked again. Apple has no page about this, so the question doesn't say it. A question about copies says how much room they take, on Android only: an iPhone doesn't know the size before a video is copied.
- **The same video twice.** A link is known by its address. A copy and a link of one video are told by length, size and film time (`isSameFilm`), so a video we have as a copy isn't linked as well, and one that is linked isn't copied. A video without a film time never counts as the same. Where links are off, Your videos doesn't look for earlier copies.
- **Still copied:** videos shared to the app from the Photos share sheet, because iOS doesn't say which video it is, both sides of [Compare tries](compare-tries.md) when they are picked there, and a video posted straight from the phone, whose copy goes when the post is sent.

### While videos are copied

The picker of `modules/video-intake` answers as soon as it closes, and `open-intake.ts` then asks for one file at a time, two on an iPhone. An app without that module, and the browser, use `expo-image-picker`, which copies the whole batch before it answers. Only the phone's picker copies can move into the archive. The app checks one movie at a time with the same decoder and recording-time reader used by the video share sheet. It removes abandoned picker copies from its own cache. A bad video does not stop the rest of the import.

`import-job.ts` owns the copies, not the screen. Close the wizard and the videos keep coming in while the app is open. The first video comes alone, then as many side by side as the phone's picker can prepare. A video that stopped moving, for example one in iCloud on a bad connection, does not hold back the others: up to two of those wait beside the ones that do arrive. It never estimates. **Stop** keeps the videos that are in. A file that arrived is kept for the next try. It only counts as damaged when it is empty or could not be opened twice, because a phone that was put away gives up on good files too. A video of the same size, length and recording time as one already here is skipped and counted, unless the file here is gone. A download that would leave less than 500 MB free is left out and the smaller ones still come in. A different login ends the import and never sees it. An import is also a [long-running task](../mobile/long-running-tasks.md#the-adapters), and so is the upload queue.

Each accepted picker file and every confirmed edit is journalled under the active account. When Android ends the app behind its picker, the next **Import videos** of the same account takes that pick instead of asking again, for a day. A pick made in Your videos for one climb is not taken back. Those videos are matched by their own film time and never counted to the session that is open by then. Files that had not arrived when the app was closed have to be selected again. Never claim a process-wide picker result under a different login. Originals stay in Photos. A linked video has no file to check.

**Change climb.** Select videos in Your videos to file them under another climb, or use **Change climb** in the ⋯ of the video in the player. It is the same chooser as in the wizard. `move-attempts.ts` moves all of them or none, gives them the next numbers on the new climb in the order they were filmed, and keeps the files, trims and results. Picking a log also links them to it. A video with a public copy stays where it is, because the copy is on that climb, so **Change climb** isn't in either menu for one. Personal storage takes the new climb over on the other phones, once they run an app that knows this change. Until then they show a sync problem for that video and keep the old climb: the file's digest says it is the same recording.

### Import pipeline

`lib/attempts/import-pipeline/` runs one import from the picker to the matched and checked videos, outside React, whatever screen is open. [The wizard](#the-import-wizard) and [one climb's button](#one-climb-through-the-pipeline) start it.

A run goes `picking` → `linking` → `copying` → `fetching-cloud` → `matching`, on iPhone then `checking`, and ends in one of these (`importPipeline.phases` lists the ones this phone has):

- `ready`: every video is sure and was filed (see [Auto-save and Undo](#auto-save-and-undo)).
- `needs-look`: some don't, or did not come in, or the check speaks against the logbook. One broken video never fails the run.
- `waiting`: a question is open, not all of the logbook could be read, or somebody is reading one that is sure right now. Everything that needs no answer is done by then.
- `failed`, `stopped`: what is in stays in.

It adds no second way to do the work. Copies go through `import-job`, links through `link-picked`, iCloud through `CloudDownloads`, matching through `loadMatchInputs` and the matcher, and `sureVideos` alone says what is sure.

**One import at a time.** While a run brings in videos (picking to `fetching-cloud`), a new one can't start (`claimImports`, `isImportBusy`). A run that matches, checks or waits blocks nobody. A new pick takes the place of a run that is being checked. Its videos stay, and whichever were not read wait to be checked. Each start has an `ImportOwner` of its own. The pipeline only follows, stops and tries again the one it started itself.

**Questions.** They hold up nothing else.

- Up to 50 videos without a link are copied without asking, as long as 500 MB stays free. From 51 on none is copied before the climber says so, and the pick stays open for them. `copies` counts what came in as a copy, by reason.
- Without room for copies, or after a no to them, videos that Boardsesh may not open ask for access.
- Videos that are only in iCloud ask about mobile data.

What only React knows (the feed, names of session logs, deletes that can still be undone, wall history) comes through `ImportPipelineRuntime`. A match without it has `isReduced`: it is good to show, nothing in it is `sure`, and the run waits and matches again once the providers are there. A read that fails isn't an empty one either: it is tried again after 1, 3 and 10 seconds, then the run waits for the signal or the app to come back. Offline, logs that were made or deleted on another device can be missing, so a match has `isOffline`: it is shown, nothing in it is `sure`, and the run matches again once the phone is back online.

With `preset: { climb, outcome? }` matching is skipped. Each new video of the run, and each picked one that still waits for an answer, gets that climb. It is written as each video lands (`preset-write.ts`), so a run that is stopped, fails part-way or is cut short leaves none without it. The end of the run and a resume write it again, also for a stored run that is not taken up. A climb or a result that a video has already stays. `outcome` is written only when the caller has one: the Check step reads a written result as the climber's own word, so without it each video is `needLook` and asks Attempt or Send. One with a climb and a result is the climber's own answer, so it is filed ([Auto-save](#auto-save-and-undo)), also when the result comes later. `provenance: 'user'` is about the climb, or on a `left-out` video, about leaving it out.

**The check starts by itself** (`send-check.ts`, iPhone only). Once the match is there, the run goes to `checking` and hands its videos to [the send check](#the-send-check-on-iphone). No screen has to be open.

- **The match doesn't wait.** `match` is filled before the check starts, and gets better while it runs. A logged attempt that looks like a send moves from `sure` to `needLook`. The check never makes a video `sure`. The run ends when nothing is left to read, so `ready` or `needs-look` counts what the check found. Suggested trims stay suggestions.
- **Order.** The take that a logged send most likely shows, then videos without a label, then the rest. A video that the climber answers is skipped, also in the middle of reading it. One they open (`importPipeline.opened`) is read last.
- **Snapshot.** `progress.checking` counts. `check.videos` says `waiting`, `reading`, `checked` or `skipped` for each video, and `check.hints` what was found. `check.hold` says why it stands still: `away` (not in front), `cooling`, `busy` (a player, the camera or Vision), `paused` (by the climber) or `low-power`.
- **When.** Only with the app in front. Otherwise it waits and starts once it is. After heat it tries again every 60 seconds, or when the app comes back. After a stop by Vision it waits 60 seconds, then twice as long. A video that Vision stopped on three times counts as `skipped`, and the check goes on with the next. In Low Power Mode it doesn't start: the run ends without it, and is checked once that mode is off. One that already reads when the mode comes on goes on. After the camera or a player it asks all of this again before it goes on.
- **The system's card** is asked for only when the check starts within 5 seconds of the pick or an answer for that run, with the app in front since. When copying or the logbook takes longer there is no card. A check that starts or goes on by itself later has no card, so leaving the app pauses it until the climber is back.
- **Pause** in the list of tasks holds (`check.hold` is `paused`) until **Resume** there. Coming back to the app or closing the wizard doesn't lift it.
- **Stop.** Stopping the run stops the check. Stopping only the check ends the run with what is known, and that run is not checked again by itself, also not after a restart (`import_run_stopped_checks`). Only a tap lifts it: **Try again** or **Check N more videos** (`endingScan.start('import')`).
- **After the run ended** it keeps hearing what is read about its videos, whoever asked, until another run takes its place. `match`, `check` and the phase follow, so a `ready` run can become `needs-look`.
- **A sure video can stop being sure.** `check.withdrawn` names the waiting videos that the logbook alone makes sure and a reading speaks against. They are in `match.needLook` in the same snapshot. [Auto-save](#auto-save-and-undo) files a video only after its own reading. When a reading comes in later, the filed video stays and is marked as doubted.
- **Not checked:** a run with a `preset`, because the climber already said what the videos show.
- **The wizard's player** has a say while it is open: the check waits while a video plays there (`endingScan.guard`).

**Journal.** `import_runs` holds the last run (login, phase, number picked, session id, preset), and `import_run_videos` one row per video (its id in the archive, the phone's asset id, state, problem, why it is a copy, who decided on its climb and result). `import_filings` has what Undo needs, and `import_run_pass` what they answered, skipped and left out of the questions. A pass that can't be read ends the run there, because without it a video that they left out could be filed. All four are in `attempts.db`, not in the offline-sync database, and additive to version 1. A run and its videos are written in one transaction, then again when the phase changes or a video settles, never on progress. A new pick replaces the run.

**Signing out.** A run belongs to one sign-in, by a random mark on the phone (`login-mark.ts`). The mark is removed the moment the credentials change, and from then on no version of the app takes up that run. Its rows are deleted before the archive closes, and with them Undo. When that fails, or the app ends first, they stay in that account's own archive, unread, until it is opened again, which deletes every run with another mark. [What the check found](#what-a-check-leaves-on-the-phone) goes the same way, just before them. If the phone can neither remove the mark nor delete the rows, and the app ends right then, the run can come back for the same account, never for another one.

**After a restart** the run goes on once the app is in front, when it is under 7 days old and had not ended in `ready`, `failed` or `stopped`. When the climber opens the picker first, it waits, and comes back if they back out.

- Only a video that the journal names belongs to the run. One that landed just before the app ended, with no word of it in the journal, is `lost`: it is in the review all the same, and a new pick recognises it.
- Linking: before the picker's answer is written, everything is `lost`.
- Copying: what landed stays. The rest is copied again by asset id, with full access to Photos. Otherwise it is `lost`.
- Questions: more than 50 copies are asked about again when they can still be copied. Access is asked for again unless they said no or gave access to everything meanwhile. "Not on mobile data" is asked again too.
- iCloud: whatever is still not on the phone is asked for again.
- Matching: worked out again from the logbook. The session's times are not kept, so its own logs decide.
- Checking: only the videos without a finished reading are read, and no card is asked for.

**Answers given elsewhere** reach a run that needs a look too. `catchUp` leaves out what was filed at once, by the logbook as it was. 0.3 seconds after a change to a video that needs a look, `need-look-watch.ts` has it read the logbook again, for a log that settles the others. The run doesn't go back to `matching`. Only a full match counts: offline, or when the read fails, the match from before stays and `catchUp` tries again at the next change. After the last one it is `ready`.

**What the climber sees of it** outside the wizard is one [long-running task](../mobile/long-running-tasks.md#a-whole-import-as-one-row) per run, with the id and start time from the journal. The copies, the iCloud downloads and the check of a run have no rows of their own. When the run ends or needs them while the app is away, one message says so. A tap on either opens [the wizard](#the-import-wizard) on the step it names (`working`, `check` or `done`).

Copying again by asset id needs native work. The iPhone picker doesn't hand over the ids, and nothing opens a video for copying by its id. Until then `reopen` is null in `pipeline.ts`, and copies that had not landed are `lost`. Nothing is copied while the app is closed.

### The import wizard

`/review-videos` shows the wizard (`components/import-wizard/`), which the route loads lazily. What it shares with the rest of the app, like the questions of a run (`components/attempts/use-run-questions.ts`), is outside them. The screens only show what the pipeline knows and pass taps on. What they decide themselves is in `lib/attempts/import-wizard/`, without React.

| Step    | When it shows                                            | What it has                                                                                                      |
| ------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| Pick    | from Import until the picker closes                      | the first time one page about what happens, then the phone's own picker                                          |
| Working | while the run is at work, or waits for something         | a ring on the picture of each video, the phase, one line on whether the app has to stay open                     |
| Check   | the run ended, or they asked for it, and there are cards | one [question](#check-questions) at a time, with the video above it, or beside it from 700 points wide           |
| Done    | there is nothing to ask, or they asked everything        | how many are saved, what was filed and why, Undo, and what to do next: post, log, check more, or see Your videos |

- **`wizardStep` picks the step** from the run, the number of cards and what the climber asked for. A run that goes on in the background never takes a question away, and Undo on Done never throws them back to Check.
- **Closing stops nothing**, so the button is ✕ and not Cancel. Stop is in the page's menu, asks first, and keeps what is in. A second Import opens the run that is at work and says so. One that only waits for an answer makes room for the new one.
- **Whether it keeps going** comes from the tier in the task record, never from the platform.
- **Mobile data, copies and Photos access** are asked in a dialog, one at a time (`use-run-questions.ts`), only while the wizard is the screen in front.
- **An answer** is on screen at once and written behind it: first the video, then `importPipeline.setPass`, so the run looks at both. The writes go one after the other (`answer-queue.ts`). One that fails brings back its own card, and drops the later answers about the same videos, because they were built on it. Nothing of those is written. Opened again, the wizard goes on from the pass that the pipeline has. A second tap within 400 ms does nothing. The run files its own videos. The screen files the answered ones that no run does: those that waited since an earlier import, and those of a run that was stopped.
- **Which videos it is about.** After Import, and from the message or the row of a run, only the videos of that run. From "need a look" in Your videos, everything that waits.
- **Done is honest about the rest.** Videos that never came in are counted there, with Try again when that can help. Videos of an earlier import that the logbook settles are saved only on a tap.
- **The answers are never filled.** The one that we suggest has a dashed outline in the accent colour with its source above it, and the other is a plain button. Without a suggestion both are plain, because a filled one would answer for the climber.
- **Post** opens the [page of saved sends](#posting-saved-sends-together), so a send that was filed without a tap still gets "Check this is your send" there. **Log** adds one send to the logbook for each tap.
- **After a restart** an import that was done has no run. Done then shows what it filed, from `import_filings`, and counts those. It offers no send for the logbook, because only the run knew which ones were logged. With nothing written down it says "No videos saved". Undo there brings the run back to match again, and the page stays. A message about it opens Done for as long as `filedForYou()` has something (7 days, or until the next import), and Your videos after that. Until then Your videos has a **Filed for you (N)** row under the one for videos that need a look.
- **A doubt that comes later** marks the video in the list of Done, also when that is open after a restart: the doubt is written down and then told as a change of the archive. The run stays `ready`, so nothing sends them back to Check.
- **Check N more videos** also calls `endingScan.start('import')`, the only thing that lifts a Stop of the check. In Low Power Mode, Done says that the check waits for it to be off. `importPipeline.checkHold()` knows that without a run too. A check that the climber paused says "Paused" on Working and in the list of tasks, with **Resume** in both.
- **Undo all** asks first. **Undo** answers on the page, and refusals in a dialog. A toast would be behind the cover on an iPhone.

### One climb through the pipeline

A climb's page in Your videos says **Add videos to this climb** and starts a run with `preset: { climb }` and no result (`use-climb-add.ts`). There is no limit of 10: the picker's own limits apply. Videos without a log don't take the board session.

- The videos wait with the climb on them, and each is filed once it has a result. While there are any, the climb page has the **N videos need a look** row: N counts this climb's, and it opens the Check step for those only (`ReviewIntent.hidden` names the others, so videos split there still show). On a climb page opened from a session, that row takes the place of the session's while this climb has videos waiting.
- The page stays usable and the climber can leave; that doesn't stop the run. What the run says is **under** the list (`ImportStatusLines.tsx`), so nothing moves a row from under a finger.
- A question of a run (copies, Photos access, mobile data) shows there only as "N videos are waiting for your answer". **Answer** asks it in a dialog, the one the rest of the app uses, so nothing is copied and no mobile data is used by a stray tap. The wizard asks the same questions in the same dialogs.
- While another import runs, the button says so.
- When a run that the page saw at work is over, it says how many videos were added and still ask Send or Attempt, how many did not come in, what was here already and what is on another climb. Videos the climber chose to leave out don't count as missed: the run keeps that as `provenance: 'user'` on them. Coming back after it ended says nothing.

### The send check on iPhone

On a build with on-device ending detection, an import [checks how its videos end by itself](#import-pipeline). After a Stop, **Check N more videos** on Done or **Try again** on the import's task starts it again. The phone checks local videos one at a time, and keeps [what it found](#what-a-check-leaves-on-the-phone), so the next check only reads the videos that are left. It waits while the camera is open or a video is cut, drawn or joined, and goes on about a second after that, with the app in front. Leaving the app pauses it, unless iOS keeps it running ([with the phone locked](#with-the-phone-locked)). Saving a logged send marked **Check the finish** also keeps a local reminder to look at the video before posting.

Videos linked from Photos get the same check. The scan only opens videos available on this phone. It never requests an iCloud download: the import's `fetching-cloud` phase brings them first.

Even a video that plays can skip a scan. If Photos and the opened movie report lengths up to 50 milliseconds apart, finish replays and cut suggestions stay within the shorter length. A larger difference needs the climber's answer unless the iPhone can verify a slow-motion edit.

For slow motion, the length listed in Photos must match the entire edit to the millisecond. Its picture must play continuously, with only normal or slower sections. Boardsesh adds up the selected pieces at normal speed and checks that the opened file and its picture agree within one millisecond. The replay, trim suggestion and tester timings then use the shorter movie you see in Boardsesh. After a successful scan, saving uses that same length for playback and posting. The Photos version still identifies the original when looking for a missing link. The scan leaves the time used for logbook matching alone.

If iPhone cannot read a video in Photos or in Boardsesh, the check skips it and carries on. Completed scans count, including scans that found no release. The tester timing report excludes skipped videos from completed calls.

Photos keeps the original. Boardsesh closes each video after checking it and releases any temporary file used to read a Photos edit. Replacing a linked video or changing its edit invalidates its suggestions. An edited video without an edit timestamp needs the climber's answer because another edit could have the same length.

Four things can say what a video shows. The first one that applies wins:

1. **Your tap.**
2. **The logbook.** A logged send keeps its label when the check disagrees, with a reminder to check the finish. A logged attempt that looks like a send is asked about, so what may be a send is never filed as an attempt.
3. **A guess from a model** (a slot for later). It suggests and never fills.
4. **The finish check.** It suggests an answer on the [Check card](#check-questions).

A guess or a check never answers for you.

If several unanswered takes match one logged send or flash, the latest take before the log usually gets **Send**. Until the phone checks that take, a reminder to check the finish stays with it. Once the phone has checked both takes, an earlier one can look like a send if the later one didn't reach that score. That suggestion goes once the climber picks the send. The log stays the same.

A **send** hint means the hand movement before a drop resembles a send. A **check the finish** hint flags uncertain finishes and logbook results that need a closer look. When a release is visible, the card's player loops up to five seconds with 3.5 seconds before it where available. Otherwise it plays the full recording.

If you fall out of frame with your hands still up, the iPhone can replay that fall even when the recording continues for another five seconds or more. It looks for a steady climb, two observations of the hips and the same hand dropping together, then an empty frame. It checks for a hand down near the waist on the walk back. Another sustained reach or a long stretch of unclear poses rules out this cue. It can only move an unscored replay.

Walking back to the phone or crouching into a sit start can look like a bigger drop than falling low on the wall. If the iPhone could not score that drop, it checks the same frames for a climb. It looks for a sustained reach and rise followed by a quick drop of the hips and at least one hand. A single clear fall can move the replay earlier, or later if the first drop came before either hand reached up. If the app asked you to check the finish, you still choose the answer. A ranked result or a suggested edit keeps its original timing.

In a longer recording, one hand may already be up as you sit down. If the unscored replay points to that crouch, the phone checks for both hands raised from the lower position, a rise and at least five seconds between paired reaches. It can replay the last two-hand reach before your hands settle. An earlier paired reach, a visible rest or a gap in the scan can rule this out. Review the entire recording if you made more than one try.

On a low climb, you might stand up as you let go. When there is no clear hip drop or the phone picked your setup, it can replay the moment both hands come down to your hips after a sustained reach. It skips this cue if the earlier scan is incomplete, if a break separates two efforts or if it sees another sustained reach afterwards. This changes only the replay. It uses the same frames and leaves your suggested result and edit alone.

In a [review of five-second clips](https://github.com/boardsesh/boardsesh-science/blob/26f010596d69fffe9f11f143fa091df731352a28/evidence/beta-video-finish-detection/replay-visibility.md), some replays showed setup instead of the last move. For a recording up to 19 seconds long, an unscored drop in the first second can move the replay to a later sustained reach. The iPhone looks for both hands coming down or the recording ending with a hand still up. It keeps the original replay if it detects separate efforts or another person. The check uses the existing frames and leaves your label and trim alone.

For an uncertain first score (at least 0.5 and below 0.8), iPhone checks the same ending again with the image flipped left to right. If that score reaches 0.8 and the two release times agree within 250 milliseconds, the clip moves up to **Looks like a send**. A conflicting logbook attempt puts it in **Check the finish** instead. The replay keeps its original orientation and timing. If either ending pass detects multiple people, the video gets no rank or suggested trim. An extra person seen only during the earlier trim scan rules out the trim but keeps the ending result. See the [second-view study](https://github.com/boardsesh/boardsesh-science/blob/4eeab27e399fe1790ccff1a2f293e60c383e9b73/evidence/beta-video-finish-detection/reflection.md) for limitations.

When the climber appears small in the picture, two uncertain scores can also move a clip up to **Looks like a send**. Both views must agree on the drop within 250 milliseconds and show a rise and fall at least as large as the estimated reach. Look for both hands steady overhead together for at least 0.4 seconds, ending within 250 milliseconds of the drop. The phone reuses the same frames and keeps the same replay and trim. The climber still chooses the result. A conflicting logbook attempt stays under **Check the finish**. See the [wider camera study](https://github.com/boardsesh/boardsesh-science/blob/32fd2d408e32ce1e6e540da1d7efc60815aa30ab/evidence/beta-video-finish-detection/wide-finish.md) for limitations.

When a hand disappears in one view, the other must show both hands for the full pause. The partial view must still show the same steady hand throughout. Both views must show two distinct wrists on the same two frames, at least once in the last half-second before the drop or just as the climber lets go. A visible hand moving away from the hold breaks the pause.

On a short climb filmed from further away, you might start too high for the phone to see much upward movement. If both hands stay close together overhead for at least 0.4 seconds before a drop, the phone can take a second look even when the first score is below 0.5. Both views must show distinct wrists in the last two frames of the same pause and agree on the drop within 250 milliseconds. Agreement can flag a **Looks like a send**. A low score with only one clear view stays under **Check the finish**. Either way, you choose the result. The phone cannot tell whether both hands actually touched the hold.

When you match quickly before dropping, the phone can also use the final 1.75 seconds of reaching to move an uncertain replay up to **Looks like a send**. It reuses the same two views. Both must agree on the release within 250 milliseconds, score at least 0.8 with the shorter model and show both hands high together in two consecutive frames near the drop. A last reach with one hand can rule this out. You still choose the result. The replay, logbook checks and trim stay the same. See the [quick match study](https://github.com/boardsesh/boardsesh-science/blob/a438abe07f6272bc6d94e8c9c596d9518e331d92/evidence/beta-video-finish-detection/late-reach.md) for limitations.

If the camera includes a lot of floor or ceiling, a finish can look low in the picture. The iPhone can [estimate where the board sits](https://github.com/boardsesh/boardsesh-science/blob/b817642cd4a950f2bd36f446b30b778b5321ed7d/evidence/beta-video-finish-detection/wall-texture.md) from contrast in three frames it already reads. For an uncertain finish, both views must agree on the release within 250 milliseconds and show both hands high together in the same two consecutive frames. Both adjusted scores must reach 0.5 and one must reach 0.8. That can move an unanswered clip up to **Looks like a send**. A logged attempt still needs your tap. A logged send keeps **Check the finish** before posting. The replay and trim stay the same. The phone discards the measurements after each video.

A brief pause high on the wall can also flag **Check the finish** when the score is low or the phone saw too little to score the drop. The phone looks for both hands overhead near the highest reach and steady hips across at least three frames. This uses the original scan. It can keep a nearby logged attempt from selecting the answer for you. It cannot mark a **Looks like a send**.

When a nearby log suggests **Attempt**, an ordinary replay with a score from 0.3 up to but excluding 0.5 also asks you to **Check the finish**. The climb, replay and any suggested trim stay in place. Without that log, the replay keeps its usual place in the list. The score helps sort videos and does not measure the probability of a send.

If exactly one frame in the original scan shows two people, the phone can still offer a five-second **Check the finish** replay. It needs one person immediately before and after that frame and a second view with no extra people. The second view must see one person at the disputed time and agree on the release within 250 milliseconds. [The private replay study](https://github.com/boardsesh/boardsesh-science/blob/86a221cf3bf3fb2a4d8ec9980c6e9513ce129644/evidence/beta-video-finish-detection/isolated-replay.md) describes the original rule for detections more than 250 milliseconds outside the replay.

Inside the replay, the phone skips the disputed frame and checks for a steady overhead reach on either side, 0.25 to 1.4 seconds before release. The mirrored view must show both hands high and steady across all three samples and agree on hip position. A second person can still be visible. The phone offers only a replay, with no score, trim or prediction of who climbed.

A recovered loop always opens at the checked start, even when advancing from another recording. The climber chooses the result. If either ending pass detects more than one person and cannot verify a replay, **Check the finish** opens the full recording. A logged send keeps its label. A logged attempt does not supply the answer, even on a retry for the same video. A manual choice still wins. A second person seen only in the optional search for an earlier start blocks the trim and leaves the ending result alone.

**Saving doesn't wait for the whole check.** `endingScan.isBeingRead(id)` says whether a video is being read right now, and `endingScan.subscribe` says when that changes. A logged send stays selected whatever the check finds. A logged attempt is asked about when the finish is uncertain or looks like a send. A video without a log always needs a tap. The model cannot supply an answer or change a saved result, logbook entry or posting selection.

[Development evidence and limitations](https://github.com/boardsesh/boardsesh-science/blob/8a602a2ede3ae35bd6b6c373ce0639286b853c23/evidence/beta-video-finish-detection/wrist-checks.md) cover one album. For the initial ranking, Vision samples the final 19 seconds at 8 Hz. If the palm estimate is unreliable, the ranking model can use the visible wrist on that same side in the same frame. A wrist position cannot prove contact with a finish hold. Multiple detected people, insufficient observations and missing releases can prevent a suggestion. The scan only reads the active owner’s local recordings and open Photos selections. It passes a possible release time and a ranking score to the wizard. There is no telemetry or training upload for these signals. On older builds, Android and unsupported recordings the climber answers without it.

If Vision cannot run or the phone needs to cool, checking stops before counting the interrupted video. The same applies when you tap **Stop**, or the iPhone ends background work during a read. Earlier results stay. If the scan pauses before the first score, a logged send keeps its label and gets the finish reminder, which goes with it into Post and Instagram. Videos the scan hasn’t reached keep their original labels.

If Vision becomes unavailable during the second pass, the first replay stays with a finish reminder. A logged send keeps its label and a logged attempt still needs confirmation. **Try again** checks the remaining videos, including the interrupted one unless you already reviewed it yourself. A retry that agrees with the logged send clears the temporary reminder. A damaged recording or invalid image stays for the climber to answer and does not stop the check.

If the first view already needed your answer, a failed second read or a retry on the same video keeps that requirement. A completed retry replaces the old replay with the newly checked timing, or opens the full recording when no release is visible.

### What a check leaves on the phone

What the check found is stored on the phone, next to the videos in the account's own archive database, and never leaves it (owner decision, 2026-12-29). Before that it lived in the app's memory only.

- **What.** One row per video in `review_endings` (`stored-endings.ts`): whether it was read or why not, the hint with its few seconds to replay, the suggested trim, the lengths the check went by, whether somebody else may have been in the picture, and whether the climber took or undid that trim. No frames, no poses, no scores, and no address of a video.
- **When.** Each video is written once its read is done, never per frame, and the check doesn't wait for it. A read that iOS or heat cut off is written as cut off, so a warning it already had stays. A pause that the climber or the app made writes nothing, and that video is read again.
- **After a restart.** The results come back without a new read. The next check reads only the videos without a finished reading: new ones, ones it had to skip, and one that was cut off. With nothing left to read no check begins: no card and no task.
- **How long.** Until the video is filed or removed. An edit in Photos, another video in its place or a copy in Boardsesh drops the reading at once. The version number that is compared (`sourceRevision`) starts over with every launch, so it is never stored. Triggers in the database watch the video's address and version instead, and they also work under an older version of the app. An edit that Photos describes in a way the archive can't store (no length, say) leaves the row as it was, so no trigger sees it. The look at Photos that finds such an edit (`Links.look`) then deletes the reading and gives the video a new `sourceRevision`, so a result in memory and an accepted trim stop counting too. It does that once per edit and launch. Picking such a video again deletes its reading in `applyNews`.
- **Sign-out and account change** delete all readings of that account, while its videos wait for the next sign-in. This happens as the archive closes. Four cases drop nothing: the app is ended in that very moment, the login ran out while the app was closed, the account changes while its archive is still being opened (`ArchiveRuntime.tsx`), and a sign-out in an app from before this table, which doesn't know about it. The readings then stay inside that account's private archive, like its videos, and no other account can open it.
- **Never sent.** They are not in personal storage, not in [the list of linked videos in iCloud](#the-list-of-linked-videos-in-icloud), not in a post, and not in a log or analytics. The archive's folder is left out of the phone's backup.
- **When writing fails** the check goes on in memory, and the app reports once that it could not keep a check, without what SQLite said. A screen that fails on results that were brought back is reported as its own error, and the next check can still start.
- **Schema.** The table is additive to version 1, like the others beside `clips`: an older app ignores it. The table and its triggers are in `endings-schema.ts`. A trigger whose text changed is replaced the next time the archive opens, and nothing is written when all are the same. A stored reading names its format (`FORMAT`). Raise that when the check starts to say something else, and the videos are checked again.

### With the phone locked

On iOS 26 and later the check goes on when the climber locks the phone or goes to another app. iOS shows its card under the clock: "Checking your videos" and "3 of 12 checked", or one card with both lines while videos are posting too ([one card for everything at work](../operations/hosted-beta.md#how-the-phone-keeps-an-upload-going)).

- **When.** Only for a check that starts right after a tap, with the app in front: **Try again**, **Check N more videos**, and an import when its check starts [right after the pick](#import-pipeline). An import that goes on with its check later asks for no card. A cold start only [brings the results back](#what-a-check-leaves-on-the-phone). The search for breaks in a long video is not part of it: it runs in front while they watch.
- **What goes on.** The check runs in `ending-scan-engine.ts`. It keeps going while the app is not in front only as long as iOS keeps the app running for the check (`scan-away.ts`): the check is on the shared card, or its request is still waiting for iOS's answer. A no stops it on leaving the app. The card moves within a video too: the time on the current video over what one took so far (20 seconds before the first), never past 90% of it. With the `long-tasks` flag on the card says "3 of 12" and moves with each whole video ([in the background](../mobile/long-running-tasks.md#in-the-background)). The check still starts only in front. Cancel in the card, or iOS ending it, stops the check, and **Try again** goes on from there. The app doesn't ask iOS again until the climber is back in it. Android has no such check, so nothing changes there.
- **The heat rule is the same.** At critical heat the check pauses before opening the next video, or in the middle of one, exactly as in front. A pause, a Vision interruption or Stop ends the card, because nothing would move on it, and the check waits for **Try again**.
- **One compute policy per video.** Native code chooses once when a read starts on the main thread. In the foreground Vision chooses its own devices. If the app moves to the background during that read, native code discards the partial result and returns `movedAway`. JavaScript retries the whole video only when it also saw the state change and iOS still permits the check. Otherwise the check pauses. A video started in the background keeps its policy when the app returns. The bridge reports the requested policy in `device` (0 for automatic, 1 for CPU, 2 for preferring the Neural Engine). It cannot tell which hardware executed every stage.
- **Background Inference.** The app enables both options in `plugins/with-background-work.js`. [Background GPU Access](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.background-tasks.continued-processing.gpu) lets the task request the GPU for video cuts. [Background Inference](https://developer.apple.com/documentation/bundleresources/entitlements/com.apple.developer.background-tasks.continued-processing.inference) lets `PoseCompute.swift` prefer the Neural Engine for background pose reads on iOS 27. Stages without it use the CPU, as do background scans on iOS 26. If a stage offers neither permitted device, the check pauses. Both capabilities must be in the signed app and its provisioning profile. To restore CPU scans, set `inference: false` in `app.config.ts` and rebuild. This removes the inference entitlement and clears `BoardseshBackgroundInference` without affecting GPU cuts.
- **When it is done** and the climber is in another app or has the phone locked, a notification says "12 videos are checked", with "Check 2 that look like sends" under it when there are any (`scan-done-notice.ts`). Only after a check that went through every video and could read one of them, and only with notifications already on: this never asks for them. A check that paused says nothing. A tap opens the app where it was. After iOS ended the app, the results of every video it finished are still there, and a new check goes on with the rest.
- **What leaves the check.** The card and the notification carry counts only (`scan-run.ts`). Never a picture, a pose, a climb, a time, a file or an account.

#### Phone checks

1. iPhone on iOS 26, notifications on. Import 10 videos, wait for "Checking for sends", then lock the phone. The card counts up, and at the end the notification says how many were checked.
2. Start again on 20 videos, go to another app, and tap Cancel in the card. Back in Boardsesh the import's task says where it stopped. **Try again** goes on. Leave the app again right away: the card comes back only after this new tap.
3. Post a send, then start a check while it goes up. Lock the phone. One card has both lines and ends when both are done.
4. Simulate critical thermal state in a development build during a scan. The check pauses, the card goes, and no notification comes.
5. With the phone connected to a Mac, filter Console.app on `ending read`. Lock the phone halfway through a video. Expect `device=0 moved=true` for the interrupted read. The retry starts from scratch with `device=2` on iOS 27 or `device=1` on iOS 26.
6. Use the private foreground probe to compare ten fixed videos on the same iOS 27 phone with all three policies. Before rollout, check that the Neural Engine preference causes no more crossings of 0.5 or 0.8 relative to Vision’s default than CPU does. Inspect missing scores and changes at 0.3 too.
7. Check the same ten videos using [the background repeat](#comparing-finish-checks-with-the-iphone-locked) on each build. Use a CPU control build (`inference: false`) and one with inference on. Compare the questions, replays and suggested cuts in the actual import too.

### Splitting a shared recording on iPhone

The phone can look through one recording for pauses between climbs and offer the parts. The [import itself does this](#check-questions) on iPhone, and the wizard opens the parts (`ReviewTurns`) from a `split-video` card. That card is the one way in.

The search uses the original timeline. For a Photos link the original must be available locally with a verifiable edit. You can stop at any point.

Photos can list a slightly different length or show part of a video in slow motion. The search accepts a difference of up to 50 milliseconds or a verified slow-motion edit. It uses the full movie at normal speed for previews, manual splits and copies. The scanner must agree with the opened movie to within one millisecond. If the preview opens on a different timeline, tap **Try again** before selecting clips. Boardsesh checks the edit and the opened length again before copying. Without a verified playback length, manual splits still require the movie and listing to agree within one millisecond.

Suggested clips start playing near a detected reach. The first preview starts up to five seconds before its last cue. Later previews usually start 1.5 seconds before the first cue after the break. For a late cue the preview starts earlier to leave five seconds to watch, or plays the whole clip if it's shorter. A manual split or join brings previews back to the start until you reset the breaks. Skipping ahead for playback never changes the copy.

On the page:

1. Tap **Before the break** and **After the break** to check who was climbing. Tap **From start** to see the whole part before selecting it.
2. Tap **Join with next** if a rest interrupted one try. For a missed changeover, pause or drag to where the next try starts and tap **Split here**. Leave at least a second on either side. A split that is too close to an end leaves the video paused where it was.
3. Use **Next clip** and **Select clip** to choose what to keep. Changing a boundary clears the selection for the affected clips.
4. Tap **Add selected clips**. Each selection becomes a private copy with sound. The original keeps waiting for its answer. Stopping keeps completed copies. If you retry here, only outstanding selections are copied.
5. Check the climb and answer **Send** or **Attempt** for each clip you want to save. Logbook times can suggest a climb. The original and copies still need your answer when you come back. An answer you already gave stays in place.

The same recording can include a quiet gap with nobody in view and a rest with someone still in view. For a visible rest, the phone looks for at least five seconds between reaches, including eight consecutive samples with both hands near the hips or lower. Both sides need sustained reaching and vertical hip movement. Missing hands cannot count towards the eight samples. Seeing several people together resets this check.

The phone also looks for a walk-off. This can catch a short first try when the light or camera shifts. It needs six consecutive samples with both hands down, then at least five seconds with nobody detected. A new reach must follow within five seconds of someone returning. Both tries need paired reaches and vertical movement. The suggested split sits halfway through the gap.

If the image changes halfway through a pause, the phone can also use a still stretch earlier or later in it. It needs at least five seconds with nobody detected, seven consecutive still samples on each of two interleaved checks and sustained reaching with vertical movement on both sides. It suggests the middle of the longest still stretch only if that point is at least 2.5 seconds from either person detection.

For a quick retry, the phone looks for the same move twice. One hand stays near the same hold for at least 2.5 seconds while the hips move. Both hands reach up, drop near the hips for four consecutive samples, then return to similar positions on the next try. A missing hand cannot count as a drop. If the other hand was hidden during both setups, the phone needs a longer look at both hands up on each try.

For a quick changeover, the phone can suggest a break when someone walks out of the picture with both hands down and someone comes in from an edge. It needs four or more consecutive samples with nobody detected and less than five seconds between the two sightings. Both sides need sustained reaches and hip movement. The cut stays halfway between the sightings. The same climber can come straight back. Check the whole clip for other people before sharing.

If you put your feet down while keeping a hand on the start, the phone can use your leg position to spot the pause. The search reads knees and ankles alongside wrists and hips from the same four pose samples per second. A small model looks for six consecutive resting samples between two stretches of climbing movement. It suggests the middle of the longest such pause. Missing wrists or hips can interrupt the check. Seeing more than one person resets it.

For a fall followed by another go from the same holds, the phone looks for the hips and hands to drop quickly below the original setup. Both hands must be visible together during the drop and a leg must be visible while the hips are low. It then looks for both hands back in the same places and another upward move. This can catch a sit start even if a wrist stays above the hips on the mat.

When several checks find the same pause, the phone keeps the first suggestion and both previews. It checks the quiet midpoint first, then the visible rest, walk-off, still stretch, repeated move, quick changeover, leg movement and return after a fall. The preview cues stay at least 2.5 seconds from the break, even when the pause is shorter. You can still join clips or add a split yourself.

The phone can miss quick swaps or split a rest. It cannot identify climbers or assign clips to other accounts. There is no automatic recording, posting or training upload. [Development checks and limitations](https://github.com/boardsesh/boardsesh-science/blob/267aa745103564f85fe93c5a62984e46cfc0ef60/evidence/beta-video-finish-detection/capture.md) explain the choice to preserve the entire original.

If you sent a climb and then tried it again, check the earlier clip too. In the [private replay study](https://github.com/boardsesh/boardsesh-science/blob/fd6d539adb6069fadcdca59c26052ec422e93050/evidence/beta-video-finish-detection/edge-sends.md), watching the end of the full recording missed the earlier finish. Reviewing the first clip often brought it back into view. You may still need to trim the clip or label it yourself.

### Suggested trims on iPhone

The send check also suggests where to cut a recording, and keeps that [on the phone](#what-a-check-leaves-on-the-phone). A suggestion is never applied by itself, and no screen offers to apply one today. To trim or crop a video, play it and tap **Trim and crop**. The picture of the video is then the middle of the trim. The posting editor starts from the saved edit, limited to its last 60 seconds.

For a single climb, the phone can suggest a cut anywhere in the recording. There is no three-minute limit on the source. If the usual ending scan finds a scored release with a landing, it samples the earlier footage twice a second to find the start. It can also search that footage for a drop when the ending has no score or scores below 0.5. It checks at most one earlier window of up to 19 seconds at eight frames a second to confirm the release.

If that earlier window yields a full climb trim, the phone uses the same frames to check for a possible send. A score of 0.8 or higher marks the clip as a likely send. An attempt in the logbook keeps it under a finish reminder, as does a missing or lower score. A logged send keeps its label. Otherwise choose Send or Attempt yourself. The score cannot apply a trim, save an answer or start a post.

If the start is unclear and the camera keeps running after you leave, the phone can offer to remove just the empty ending. It keeps everything from the first frame through at least two seconds after release. This needs a strong earlier score, both hands raised together, a landing with hands down and nobody detected in the remaining samples. A return to the wall can rule it out. This suggestion stays under **Check the finish** even with a high score. A logged send keeps its reminder before posting.

The 19-second window limits how much footage the phone checks in detail. A suggested cut can be longer than 19 seconds. The [earlier finish study](https://github.com/boardsesh/boardsesh-science/blob/7ca782e126b94d960540f532aa52291107cdb2db/evidence/beta-video-finish-detection/earlier-priority.md) covers long idle endings and the limits of the test footage.

For a full trim, the scanner looks for a sustained reach, rising hips and a landing. It keeps the original start if setup is unclear. Before a sit start, it can also recognise hands near the waist followed by a crouch and raised hands. A suggested start leaves at least two seconds before the first sustained reach when available. Missing poses alone cannot justify removing the walk-up. See the [sit-start checks](https://github.com/boardsesh/boardsesh-science/blob/090932c7bcaa03fbac71d51b61f7ed8c5625d2f4/evidence/beta-video-finish-detection/approach.md) for examples and limits.

After a sit start you can land standing taller than you started. If the usual landing check misses this, the phone can still suggest a trim when the first view scores at least 0.8, the hips drop and both raised hands settle near the waist for at least a quarter second. A fresh two-handed reach or repeated one-handed reaches after lowering block this extra suggestion. It uses the same eight samples per second and leaves the replay, suggested result and logbook alone.

If you grab the holds before sitting, the phone can measure your rise from the crouch and suggest cutting just the walk back. It keeps the full start. It needs two clear views of the crouch, both hands raised before the drop and both hands down afterwards. A return to the holds can block this suggestion. An earlier fall to check or a verified opening takes precedence.

When the first view scores at least 0.8, the phone can double-check a brief disappearance during the earlier scan. It looks once more about an eighth of a second after a missed reach, up to eight extra frames per recording. Seeing both hands up and the torso close to its previous position can confirm that someone stayed in view. The extra check cannot supply a missing scheduled sample or change the score. A second person rules out the cut.

When hands are hard to see on the walk-up, the phone can use a still opening to find a start. It looks for at least three seconds of still footage followed by movement and two sightings of someone coming into view. It keeps two seconds before that movement. A closer scan that sees someone earlier can rule this out. Camera movement or shifting light can prevent a suggestion.

If the phone finds no earlier drop to check, it can still suggest removing just the wait. It checks the start against the opened movie and keeps everything through the end that both Photos and the movie can play. Both checks use the frames already sampled twice a second. The [opening trim study](https://github.com/boardsesh/boardsesh-science/blob/5e9d2dd7f4cd709eb0008c1fbf1eecee506aebb3/evidence/beta-video-finish-detection/idle-openings.md) covers the first version of this option.

If you leave the camera running and nobody appears in the last 19 seconds, a quick landing can fall between samples. When there’s no replay or cut yet, iPhone can take a closer look at the last reach with both hands up. If it finds a drop there, **Check the finish** lets you replay five seconds and choose the result. This check keeps the full recording and never marks a send.

The scanner checks time saved against the whole recording. Multiple people, separate efforts or a missing landing can leave you with the full video. If someone appears and then goes out of view for five seconds or more before the climb, the scanner can withhold the cut. Empty footage before anyone appears is fine. It does not split sessions into separate climbs.

Longer recordings take more time to check. If the phone gets hot or Vision becomes unavailable during an extra trim scan, the app keeps the ending result and continues without a cut. If iOS reports critical heat while checking an ending or before opening the next recording, the check pauses until the phone cools down. The check resumes with unfinished videos. Completed checks and their suggestions stay with the videos. See the [long recording study](https://github.com/boardsesh/boardsesh-science/blob/ddba7de99df262d6f6c1302c1054d7c4e3afdfdb/evidence/beta-video-finish-detection/long-recordings.md) and [tests with pauses and repeated efforts](https://github.com/boardsesh/boardsesh-science/blob/06eec59b7e08a19c35c0f0716e90f0355caa3294/evidence/beta-video-finish-detection/trim-stress.md) for limitations.

### Posting saved sends together

Open **Choose sends to post** from the session summary or the session in your logbook. The button appears under the session row when you're online, posting is available and the session has a local send without a linked post. A video filed under a different session stays there, even if the recording times overlap.

Boardsesh checks the session again when you open the Post screen. Coming back later starts a fresh review. Opening this screen never starts a Photos import.

Session videos appear in recording order. You can post one video per climb. On a send’s review page, tap **Leave this one out** to see the next newest take of that climb. From **Your videos**, only other eligible sends you selected are available. A replacement always needs your approval, even if the newest file disappeared before review. Your Instagram selection stays separate.

When hosted videos and posting from the archive are enabled, **Post** on the wizard's Done step opens the page of saved sends for the videos that the import filed, one for each climb. Only local sends without a linked post are eligible, and only [full-screen portrait](../operations/hosted-beta.md#full-screen-portrait-only) ones on a build that can't crop.

From Done or **Your videos**, Boardsesh remembers the newest selected take of each climb while you review. If that take disappears, the next available take opens for review. If a trim, crop, linked video or log changes before the automatic check finishes, you also get a chance to review it. If the selection changes while the confirmation is on screen, the old confirmation can’t queue those videos.

**Check this is your send.** A log tells you which climb you sent, but several videos can match it. If you saved a logged send that still had a finish reminder, Post opens that video before asking about the batch. You can watch it, leave it out of a batch or approve it. A skipped scan keeps this reminder beside a logged send, even if Photos could open the video on a previous try. Retry the scan before saving to check that take again. The private label and your log stay as they were.

The importing phone keeps only the video ID in `post_finish_checks` in the private archive. It stays there across restarts until you explicitly mark the result or remove the video. It never enters personal sync or the upload. Other devices and videos saved before this change have no reminder. See the [logbook timing study](https://github.com/boardsesh/boardsesh-science/blob/7dc32b8e2f9666975ad14ce799e2c2ecd79a0d6a/evidence/beta-video-finish-detection/logged-sends.md) for the limits of matching.

**A send only has a page when it needs a look.** `SendCheck` works out the log and the board of each ticked send with the same hook as the page (`use-place-to-post.tsx`). Alongside the finish reminder, `needs-a-look.ts` checks these reasons for opening the video.

- it isn't 9:16 and has no saved crop;
- the part they kept is longer than 60 seconds;
- it was changed in Photos. Photos is asked right then, and an edit that the app took in earlier leaves `isResetByEdit` on the attempt, because that edit put the trim and the crop back to the whole video. Saving a trim or a crop takes the mark off, and so does a yes on its page;
- no log is surely the one of this video. That is the log it is filed under, or else the only send within a day at the same angle and the same way round. With two of those somebody has to pick;
- the phone or the server couldn't say, for example without a signal, or after six seconds. A log is never guessed.

The others are approved as they are. At most four are checked at a time. When none needs a look, **Post 3** leads straight to the question about all of them. Otherwise only those pages show, "1 of 2 to check" with the reason under the bar, and the question after the last one covers all 3. The server names the board of the newest log of a climb, so a send that is filed under an older log needs a look when a board comes with it. The same goes for one of two logs of the same moment. When the server says there is no board, the send goes up without one. **Cancel** in the question leaves a list of the sends with who can watch and the board of each. A tap opens the page of one.

Each page is the [Post screen](../operations/hosted-beta.md#posting-a-video-from-a-climb): the crop, the trim, the sound, and the log and the board. Sound starts off. **Next** is the approval of that video. Going back changes nothing, but changing the trim, the crop, the sound, the log or the board afterwards takes the approval away until Next is tapped there again. **Leave this one out** skips the video and leaves it private. The last page has **Post 3**. Leaving only asks first when a trim, a crop or a log was changed. A page that was looked at is no change, and neither is the sound.

**Check both ends.** A post starts with up to the last 60 seconds of your saved clip. If your clip is longer, the page shows how much the post leaves out at each end, to the nearest tenth of a second. Moving one handle can move the other to keep the post within a minute. If you include footage outside the saved clip, the page flags that instead. Going back to a page keeps your posting edit and still compares it to the private clip. Your saved clip stays the same.

Every video goes on its own log: the one the attempt is filed under, or the one picked or made on its page, as for a single post. **Next** stays off until that log has a name, so the choice is never left to the server. The board starts as the one of the log. The page names it, and the confirmation names it again behind each climb, also for a send that had no page. So a gym only shows when they saw it. A new log is only saved once it is the turn of its video. If that fails, that video is skipped with the reason and the others go on. Trying again uses the same log.

The log also decides who can watch. Each page says who that is, from the log as it is now, and the confirmation names the videos per audience. Nothing is claimed for a log the phone couldn't ask about. When a log was deleted, or the privacy settings changed under a new log, that video needs its page looked at again and the rest can be posted. The same goes for an attempt that was filed under another log after it was approved.

After saving a new log, the phone checks the selection again. If you changed the video, its trim or its result during the save, the log stays in your logbook and that video waits for review. The rest of the batch continues.

**Post 3** asks for the video rules if needed and then a separate confirmation, which names the climbs, the board of each and who can watch. The app checks for existing posts and exports each approved cut in sequence. With the yes all of them are handed over at once (`send-jobs.ts`) and the screen closes. Each is then a job of its own that no screen owns, so leaving loses nothing. An app that is closed before the uploads began goes on with them at the next start. One that can't be posted stays under **What they are posting** with the reason, and the others go on. Its own **Try again** posts it with the same choices. When its log is gone or opens up to more people than the question named, it can't be tried again there: post it anew.

**Post on Wi-Fi** prepares the approved copies now and waits for an unmetered connection to upload them. Open Boardsesh on Wi-Fi to let them finish. The choice survives a retry or restart, even if the app closed before the first cut. **Post now** can use mobile data. **Cancel** leaves the selection in review. Neither posting choice shares anything to Instagram.

The Wi-Fi choice applies to uploads. The phone checks the connection before each cut. A cut made on mobile data keeps its 45 MB limit even if you choose to upload it later on Wi-Fi. A cut made on Wi-Fi can be up to 200 MB. Both keep the upload choice for the batch.

Saving a new log and checking who can watch still need a connection. If an original has moved to iCloud, the app checks the connection before starting each download until you answer the separate mobile data question. That answer covers this batch. A retry or restart asks again for each video that needs mobile data. If Wi-Fi drops during a download that Photos has already started, the transfer can continue on mobile data.

A send that stays in the climber's own photos is cut straight from there (`open-linked-send.ts`), so nothing is copied in full first. The cut is the post. After an edit in Photos that post stops and says why, before the cut and after it. Deleting the video once the cut is there changes nothing. The post form says that it posts a copy.

Replacing a linked video requires a fresh look even when the new recording has the same length and dimensions. The other approved sends can still go up. If the phone replaces a copy kept inside Boardsesh, it also resets approval for that file. Changing the Photos link alone leaves the kept copy intact.

Boardsesh compares the library item in memory. Its address stays out of saved attempt data and upload requests. A kept copy uses the archive revision from when it was installed. This number lives in the local copy metadata and stays the same when you log a result. If a video changes while its post is entering the queue, the replacement does not inherit the post or its log.

If the library is locked when a send is queued, the phone keeps a fingerprint of the approved item and edit for that attempt. It checks the fingerprint before showing the post on the attempt and again before saving the link, even after a restart. The phone drops the pending link once the save succeeds or the video changes.

Where each of them is, is on [the sheet of what they are posting](../operations/hosted-beta.md#posting-a-video-from-a-climb). Once one is up, its page in the player has Share to Instagram. The private original stays in the archive.

### Straight to Instagram

When your saved clip runs longer than a minute, the Instagram editor starts with its last 60 seconds. The note below the preview shows how much of the start or finish the Reel leaves out. Use **Trim and crop** to adjust the selection. Tap **Done** to check the new times. If the Reel includes footage outside your saved trim, the note flags that instead. Sharing a shorter Reel from a clip longer than a minute preserves the longer trim in your archive.

**Share to Instagram** opens [the Instagram screen](../operations/hosted-beta.md#the-copy-for-instagram) for a single send or attempt from **Your videos** or the player's **⋯**. It works even if you can't post on Boardsesh. Instagram gets a copy. The trim and crop you shared stay on the private video for next time as `startMs`, `endMs` and the optional `crop`.

In **Your videos**, select several sends and choose **⋯ → Share to Instagram**. Each opens in the order you tapped it, including separate videos of the same climb. **Skip** moves past a video. **Share** opens just that Reel in Instagram. Back in Boardsesh, copy the caption or tap **Next video**. Closing ends the selection's review. Nothing posts to Boardsesh. The existing sharing event records the Reels destination without identifying the video or climb.

If Instagram opens without your video, return to Boardsesh and tap **Save to Photos**. Pick the saved video in Instagram. It keeps the Reel’s trim, crop, sound and stickers. Use **Copy caption** for the text. Saving leaves you on the same send and only adds a copy when you ask.

Boardsesh checks your saved video again before saving to Photos or opening Instagram, even after you unlock your phone or tap **Open Instagram again**. If the recording, result, climb, trim or crop changed, go back and reopen the video to review it. You can still skip to the next send. A newer edit in your library takes priority over an older Reel.

The phone compares the duration of an archive export with the trim you approved. A difference of more than 100 milliseconds skips that video and leaves the original alone. The other selected sends can still post. A newly exported Reel includes any board intro in this check. When sharing later from the player, the video you’re watching supplies the edit. The player cannot recover a longer trim from an old, shortened upload.

### Choosing a climb

There is one climb picker, `components/which-climb/WhichClimb.tsx`. The wizard and **Change climb**, in Your videos and in the player, open it through `ClimbOfRecordings`, and a video [shared from Photos](instagram-stories-sharing.md#sharing-a-video-to-boardsesh) through `ShareVideoScreen`. Links from Instagram and TikTok keep `/share-beta` and its own list.

The list starts with what the phone worked out, each climb and each log once, in this order (`climb-choices.ts`): the climb it is on now, the suggestion, what was logged or lit around then, the next log, the closest log of that day, the climb of the video before it, this session, and recent climbs. The logbook follows, a page at a time. Recent climbs only show logs while the logbook can't come, so a phone without a signal still has a list. A search looks through the offers, the logbook and every climb on their boards, or the downloaded boards without a signal.

- A question is better than a wrong match. A row that doesn't say how the climb was up on the day of the video opens `AskAngle`. That goes for climbs from the search and recent climbs. For the climber's own recordings it also goes for the logbook, and then the log itself isn't chosen, only its climb.
- A board with one angle and no mirror has nothing to ask, so the climb is chosen at once.
- Back in the bar and Android's Back both leave the angle first, then the picker.
- No request holds a filming time. The logbook is asked for its newest pages, the same for every video.

**Find it by its holds.** The magnifier at the top right is for a climb whose name they forgot (`components/which-climb/holds/`). It shows a still moment of the video with the holds of one of their boards drawn over it, and a scrubber to find a moment when nobody is in the way.

For a single imported or shared video, choose a downloaded board with the right layout, size and hold sets. The phone compares up to four moments and prefers one where it can see enough lights to search. It keeps the grid and lights from the same moment. If the lights are off, it can still line up the holds. With a clear match, **Match the lights** opens on the aligned grid. With less evidence, **Line up** shows a suggestion. Drag any corner that looks off. Scrubbing pins the chosen moment and keeps the editor open. **Line up by hand** stops the search.

If an edge of the wall is outside the video, the phone can try a second model trained on partial boards. On Kilter Original, a row of rings can land on real holds a column or two away from the intended ones. The scanner compares the shapes of the surrounding holds to check for that shift. Recovered grids open in **Line up**. Check the rings against a few distinctive holds before tapping **Scan lights**.

On Kilter Homewall, pale plywood can make the gaps stand out more than the holds. If the first grid looks uncertain, the phone checks the same frame again for darker holds on a light panel. It checks the bolt centres before accepting that second grid automatically. If neither grid lines up clearly, the climber can place the corners.

Videos filmed from one side can take longer to scan. If the rings barely line up, the phone can use the estimated angle to check the hold positions again. The climber sees the grid on the original frame and can move the corners before scanning the lights.

1. **Line up** also works from scratch. The small board map shows the next hold to tap in the video, clockwise from the top left. Pinch to zoom. After four taps the full grid appears and each corner can still move.
   - **I can't see it** is for a corner that the phone cut off. It asks for a hold further along the same side instead, then along the edge, then further in (`corner-holds.ts`).
   - The bottom corners are above the kickboard on the boards whose catalogue says where that is (Kilter Original and Homewall, Tension's original layout). A kickboard hangs at another angle, so its own holds are drawn a bit off. Another board with a kickboard has to be put right by hand.
   - A tap that can't go with the others, such as the same hold twice or left and right swapped, isn't taken.
   - Manually aligned corners stay in memory for the next video of the same shape on that board until the app closes or another account signs in. Automatic suggestions stay with the current recording. **Start over** clears the corners and stops automatic placement.
2. **Mark holds** uses the brushes of the normal hold search, and starts on Any because the colour of a light is hard to tell in a video. The button counts the climbs with all of the marks. On a board that climbs can be mirrored on, a second search has the marks turned around, and what it finds goes on the video as mirrored.

The list then has only climbs with those holds: the offers and logs that are already on the phone first, then the board. A name narrows them down further. The server can't look for holds in a logbook, so a log that isn't loaded yet shows up as a climb of the board. Without a signal only Any can be searched. Nothing of the picture or the line-up leaves the phone, only the hold numbers in the search, and session replay never sees it. The magnifier isn't there when the video is gone or they have no board.

**Scan lights.** Tap **Scan lights** to use the grid as shown. Automatic placement and the [light detector](../../ml/active-holds/README.md) share the same still, up to 1,280 pixels on its longest side. Scrubbing before accepting or editing the grid asks the phone to check only that moment. Afterward, scrubbing preserves the corners and **Scan lights** reads the chosen moment on demand. A different set of holds, wall version or alignment on LEDs instead of hold centres gets a separate grid.

When you review an automatic Kilter Homewall grid, a ring can mark a light hidden by the climber. The phone checks for that light in two other moments with the same hold pattern. Move a corner or scrub to check just the frame on screen.

- **MoonBoard and Mini** use the LED holes below the holds. Empty cells and missing sets keep their spacing but cannot count as picks.
- **Kilter Original and Homewall** use the centres of the marked holds on their own layouts. Homewall also checks faint yellow rims around footholds, including lights slightly offset from the grid on the kickboard. The check leaves the corners where you put them. **So iLL** also uses the centres and checks the light across the face.
- **Tension Original** uses the LED below each hold. **Tension 2 Mirror and Spray** use the LEDs in the holds. The two layouts have different maps. Only Original and Mirror support mirrored climbs.
- **Decoy, Touchstone, Grasshopper, Woods and Quantum** use the LED for the marked hold. Board rollout settings still apply.
- **Spray walls** use the current downloaded hold map. A reset or withdrawal invalidates the old results.

Pinch to zoom and tap to correct the rings. **Look for dim lights** can find faint emitters and can also pick up reflections. Corrections take precedence at either sensitivity. On an unlit wall, use **Mark holds** once the grid is aligned or **Pick on the board map** before lining up. The map works even on a sparse wall with fewer than four holds.

Three selected positions search the downloaded catalogue. Normally, a suggestion can leave out up to two scanned holds. It must match at least two rings and three of the strongest five light signals. The phone shows up to five climbs, with identical sets first. It lists any extra or missing holds. Light strength, climb length and popularity affect the order.

If neither the catalogue nor your recording history has a match in the directions searched, the phone can allow more stray lights. Every ring must have a strong reading, and the climb must use at least five rings, at least half of all rings and three of the five strongest signals. This only applies before you edit the scan.

Before you edit, the phone also checks climbs you logged around filming or on the same local day. If a log or a nearby board display identifies one saved wall, the importer can suggest its size and hold sets. Two clear lights can search this shorter list. These suggestions can leave out up to three rings if at least half still match. A label shows which climbs you logged or which were lit near filming. Tap a third hold to search all climbs. Once you edit, every pick is required. Undoing all edits restores automatic ranking.

On Tension Original, Tension 2 Mirror, Decoy and Woods, **Both** checks each direction automatically. Each climb appears once. Choose **As filmed** or **Mirrored** to search just that direction. The hold numbers always refer to the video. After a correction, **Both** switches to **As filmed** until you undo all edits. Use **Search mirrored** to switch sides while editing. An explicit direction stays selected even if you temporarily drop below three picks.

This search ignores hold roles. Only the visible grid handles touches. Back shows the whole video frame at the same scrubber time with the last confirmed corners and manual filters. An interrupted drag or a drop that collapses one side of the grid restores the previous corner. A climber chooses a result and checks the angle and orientation. Scanning alone never files a video, changes the connected board or logs a tick.

The scan opens a recording locally with network access disabled. The preview and grid stay under the replay mask. The phone removes each temporary PNG after reading. It releases discarded thumbnails immediately and keeps the selected still with the editor until the next seek, a change of video or board, or closing the editor. Neither the frame nor the scan picks enter the manual search or its server count.

There is one log picker too, `components/climb-videos/VideoLogSheet.tsx`: on Post, in a posted video's menu, and as **Change log** in Your videos and in the player's ⋯ (`use-attempt-log.tsx`). For private videos it lists the logs at the videos' own angle and direction, with the log they came from on top. **New log** opens the normal log sheet at the time of the send and puts the videos on what was saved. **Not on a log** takes them off. Videos at two angles can only be taken off.

`vp run mobile:ios-shots -- --story climb-of-videos` and `--story attempt-log` draw them without an account.

### How matching works

The matcher runs on the phone. One account-checked SQLite read covers older ticks and queued offline logs. When online, the ordinary recent log page helps until that logbook is complete. Wall events come from the current login’s in-memory board feed, bounded to 200 displays and the existing seven-day history window. Opening the wizard online can request up to 100 recent entries for the active wall. None of these requests includes recording times, filenames, media or clip IDs. A cold start offline relies on local ticks and downloaded board search. Board access denial removes that wall’s cached choices.

The phone has a climb's name only when its board is downloaded. For a log near a recording that has no name, `use-log-names.ts` asks for the session that log is in: `sessionDetail`, three sessions at a time, the closest first. A log without a session is on the card of its day, `daily:<userId>:<date>`, with the date of the log in UTC. While names are on their way a climb without one is not suggested, because a save files the name with the video. Offline or without an answer, matching goes on and the climb stays unnamed. Names that already arrived stay when the signal drops.

For each recorded interval, consider the last display per wall within five minutes before it and any changes during filming. Include ticks within ten minutes, preferring ticks during or after the recording and adding a one-minute penalty to earlier logs. A tick beyond five minutes is only an alternative. The matcher considers board, climb, layout, angle and direction. Suggesting a log needs a unique best choice with more than 90 seconds of separation from every other one. Several logs of one climb with the same setup and the same result count as one choice. The closest of them is suggested, and one made after filming started goes before one from earlier. The 90 seconds are then counted from the log that is suggested. An attempt and a send of one climb that close together are a question, and so are two climbs. The picker lists those logs first, each with its name, result and time. Conflicting wall activity, unknown orientation on a mirrorable wall or missing wall angle requires a choice or corroborating tick. A display is evidence of what was lit, never who climbed or whether they topped it.

When nearby logs disagree, a climb lit on a single wall at the start can still be offered for the climber to accept. The display must be recent, named, clear about its angle and direction, and consistent throughout the clip. Repeating the same display is fine. A different setup for the same climb still needs a choice. This fallback provides the climb alone. It leaves the log, session and outcome open, even when the ending looks like a send.

A project is often logged once, after the last try. For a recording with no log inside ten minutes, the matcher also names the next climb logged in the same session, up to two hours later. It is offered under that name and never preselected. A wall display of a different climb rules it out. A session runs from 45 minutes before its first log to 45 minutes after its last one, and further when the import was opened from a session with a known earlier start or later end. A log that has no session yet, because it was made offline, is placed by its time. Those times stay in memory.

Without a next log either, the picker offers the log closest to the recording, up to twelve hours before or after it, and a send of that climb before a try. It is never preselected. When that log has no name on the phone, the name is asked for by its session too. If none comes, nothing is offered as the closest, because the log after it isn’t. On a phone without its own copy of the logbook only the newest page can answer, so a recording from before the first log on that page gets neither a next nor a closest one.

**Attempt or send.** `suggest-outcome.ts` proposes a result from the matched log until the climber gives one. Recordings started by the time of a logged attempt are attempts. For a send, the latest recording started by the time of the log gets Send and the earlier ones get Attempt. Earlier recordings of a flash get no proposal, and neither does one started after the log.

If several videos share the latest start time for the same send or flash, they keep their climb and any finish hints. The climber chooses their results. Saving the latest take as Attempt also leaves the next candidate unanswered, even after reopening the inbox. A saved attempt only blocks the Send suggestion if it matches the same log and started between that candidate and the log, including both endpoints. A newer take before the log can still get Send.

When the send is already in Your videos, the app never proposes a second send for that log. The wizard waits for the saved results before offering labels. If that lookup fails, climbers can still choose results themselves.

Missing recordings can lead to the wrong proposal. The send check can withhold a proposal. A tapped answer always wins. `finishReview` files exactly the climbs and results it is given, in one transaction.

Undated videos sort last and have no automatic climb suggestion. They use the import date in the existing library after confirmation. The phone's metadata can reflect a re-export or an incorrect clock. Check the suggested times. Climb matching uses timestamps without reading or uploading frames. It leaves the full tick history available for subsequent matches.

### Auto-save and Undo

An import files a video that is sure into Your videos without a tap (`auto-file.ts`). Nothing is ever logged or posted by itself.

**What and when.** Sure is what `sureVideos` says ([Check questions](#check-questions)), and nothing else. It only counts with all of the logbook: not without the app's providers, not offline, and not after a read that failed. Then each sure video is filed by `finishReview`, one at a time and in its own transaction, so a restart goes on where it stopped and files nothing twice. It looks again when the providers or the signal come, after an answer, and when the check of how videos end finds something. All of that goes through `catchUp`. It reads the whole logbook again, online, before it files anything, and files only what is still sure then: a log can be edited, deleted or added between the match and that moment. Filing some of what is sure never makes another video sure, so the order doesn't matter (`filing-order.test.ts`). A video that was skipped or left out of the questions is not filed, also not after a restart.

**Beside the check of the endings.** On an iPhone a sure video waits for its own reading (`SendCheck.holds`), and the others don't wait for it. When the reading speaks against the logbook, the video is not filed and needs a look. A check that they paused in the list of tasks keeps its videos waiting until they go on, stop it, or start the app again. Nobody waits for a reading that doesn't come: without a check (Android), in Low Power Mode, after a stop, and for a video that the check gave up on, it is filed by the logbook alone.

A video that was filed unread is still checked as soon as that can be done, after the ones that wait for an answer: once Low Power Mode is off, or right after a check that could not begin. That goes for after a restart too, once per video (`import_filings.isChecked`), and without reading the logbook unless a reading speaks against it. It is quiet work: the run keeps its phase, its row in the list of tasks stays as it is or stays cleared, and there is no card and no second message. Only `check` and `filing` tell of it. After a restart a finished import isn't shown at all (`run()` is null) while its videos are read. A reading that comes in after the filing changes neither the video nor its label. It is marked in `filedForYou()` (`doubt`, with `doubtReason`) and counts in `filing.needsLook` until they say what it shows. So a run can be `ready` with a video that needs a look.

**Who decided.** A video that an import filed keeps `filedBy: { climb, label }` in the archive, next to its climb. It travels to personal storage with the video.

| Word | Climb | Result |
| --- | --- | --- |
| `log` | matched to a log | an attempt log says it |
| `auto` | not used | a send log, and only the filming time says which video is the send or came before it |
| `user` | the climber chose it | the climber said it |

Without `filedBy` the climber saved it. An edit of the climb or the result makes that part `user`. So does a post for the result, but only from the page that said **Check this is your send**. A send that is not `user` always gets that page before a post, one video or several, so a wrong guess is never posted unseen. A send counts as confirmed only when its result is `user`. When a later import brings an earlier video of the same log, and the only send on file is one that nobody confirmed, that video is asked about and not filed as an attempt.

**Undo.** `filedForYou()` lists what the last import filed without a tap, with the reason and the time of the log. What the climber answered in full is filed too, but not listed. `undo(videoId)` and `undoAll()` work for 7 days, also after a restart. A new import ends it for the one before, and a sign-out ends it at once.

Undo puts the video back to waiting as it was: climb and result (mostly none), filming time, the session it was imported from and the mark of a separate turn. What a check found comes back too, so it is not read twice. The movie or the link never moves. From then on only the climber settles it (`review_put_back`): no log and no later import files it again until it has a climb and a result from after the Undo. It is asked about like any other.

With personal storage on, the video is up there moments after it was filed. Undo then takes that copy out first, the way a removal from storage does (`PersonalSync.removeRemote`), and lets the video in again for when it is saved.

It refuses with a reason, and changes nothing, when the video was `posted`, `edited` or `deleted`, when a post of it is made ready, waits in the queue or is not yet known to its video (`posting`, also after a restart: the queued post remembers its video until then), or when the copy in personal storage can't be taken out (`stored`): the storage is not connected, it refuses, or it has the only copy. An edit in Photos and a copy that was made since count as `edited`. `not-filed` means that this import never filed it, that it was taken back already, or that it is too late. `undoAll` takes back the rest all the same. A post never goes up of a video that left the library while it was made ready.

**Limits.** An app version from before `filedBy` drops it when it edits a synced video. That video then counts as saved by the climber, so its send gets no **Check this is your send** page before a post.

`snapshot().filing` counts what was filed without a tap (`autoFiled`), was taken back (`undone`), needs a look (`needsLook`, with the doubted ones) and waits for its reading (`beingRead`). There are no events for it.

### Check questions

The Check step of the import wizard ([#9565](https://github.com/boardsesh/boardsesh/issues/9565)) asks about the videos that the machine work could not settle, one question at a time. The logic is in `packages/mobile/src/lib/attempts/check-questions/`, without React and without reading or writing anything.

**Sure.** `sureVideos` is the only definition of a video that needs no card. There are two ways to it.

1. The climber gave both the climb and the result. That stands without a logbook too. Whatever a machine works out goes in the context, never on the video, because what a video carries is taken for the climber's own.
2. A log gives what the climber did not. Its climb is matched to a log (see **How matching works**), and the video is not from before `since`, the first log on hand. The label comes from that log, without `isDisputed`, `needsConfirmation` or a `check` hint from the finish check, and the log has to carry it by itself:
   - An attempt log makes every video of it that started by then an attempt.
   - A send or flash log makes a video the send only when the log never had another one, waiting or filed.
   - A send log makes a video an attempt only when it was filmed before the first send that is filed or that the climber pointed out. A send that was filed by its time alone does not count (`isSendUnconfirmed`).

So several videos of one send log are all asked about until the climber points out the send. That holds in whatever order they are filed, because `filedOutcomes` tells of every video a log ever had. A climb that was only lit is never sure. While `since` is `Infinity` (no logbook to go by) only the first way is left, and when it is not known what was filed no log gives a label. `-Infinity` means the whole logbook is on hand. A video that any question applies to is not sure either, nor is one they skipped or left out, or one that Undo put back and that has no new answer.

**The queue.** `buildQueue` puts every video in exactly one of `cards`, `sure`, `skipped`, `leftOut` (not for this import) and `unasked` (its file is out of reach). Questions about a pile of videos come first and are asked once per pile. The cards go by filming time, except that among the videos of one log the suggested send comes first: that one tap can settle the attempts before it. A video is on one card at a time. `nextQueue` takes an answer and returns what to write to each video, the videos after that, and the queue that is left. It works everything out again, because an answer can settle other cards: with a climb comes its log, and with the log a label. A card that is still there keeps its id. The pass keeps which cards were answered, so give `nextQueue` the newest pass and a second tap on a card does nothing. Skip leaves the videos unanswered and out of the rest of the pass.

| Question | Asked | Answers |
| --- | --- | --- |
| `which-climb` | per pile, when no log settles the climb | the lit climb first, the closest logs, the previous climb, or the picker |
| `split-video` | per video over a minute with several tries found | split it, or keep it as one |
| `send-or-attempt` | per video with a climb, when no log settles the result | attempt or send |

An answer can be suggested by the log, the wall, the finish check or a model. A suggestion is never a label by itself. Only a log or a tap is.

Several tries are found by the import itself, on iPhone only (`import-pipeline/turn-check.ts`). After the check of how videos end, the run reads each waiting video over a minute with the same reader as [the split page](#splitting-a-shared-recording-on-iphone), one at a time, and stays in `checking`. What it finds goes into `run.turns` and the context of the questions. A video that still has to be read isn't filed by its log meanwhile, and one that can't be read is asked about as a single try. It waits while the app is away or something else needs the phone, tries again a minute after the phone was too hot, and doesn't look in Low Power Mode or after the climber stopped the check. Nothing of it is stored, so after a restart the run looks at the videos that still wait again. Videos of an earlier import whose run is gone are not looked at, and have no way to be split.

To add a question, write one file with a `QuestionType` (`types.ts`) and add it to `registry.ts` in the place where it should be asked. It says when it applies, the question and the answers as keys in the `video` namespace, and what an answer writes. The queue and what is sure follow from that. `appliesTo` has to turn false once the answer is written. An answer that leaves nothing on the video returns `remember`, and the pass keeps that it was given. One that takes the video out of the import, such as "Someone else", returns `leave-out`, and it is never filed. An answer that needs a new kind of write gets one in `CheckWrite` and one case in `effectOf` (`queue.ts`), which doesn't compile without it. `queue.test.ts` has an example, a fourth question that asks whether the climber is in the video.

The Check step keeps `pass` in a ref and not in render state. A second tap can come before the next render, and with the pass of the last render it writes twice.


### Timing finish checks on a tester iPhone

1. Open **Settings → Developer → Video links → Time finish checks** on an iPhone with the native Photos scanner. Use **Pick videos for this test**. If Photos asks for permission, grant access and then pick the actual test batch. The test never reuses or saves the Video links list.
2. Start with ten local clips. Choose **Mixed or unknown** for timing alone. Use **All sends** or **All attempts** for a single outcome. To check a mixed session with known results, follow the instructions below before starting the run.
3. For sustained performance, unplug the phone and pick up to 50 similar-length videos. Leave the screen open. **Stop** or leaving the foreground interrupts the run. If the phone needs to cool, wait before restarting. After a complete run with no skips, let it cool and use **Run in reverse order** on the same selection.
4. **Copy test totals** copies the displayed counts, timings, phone model and software versions to the clipboard. Copy before replacing the selection or leaving the screen. The test does not upload anything, request iCloud downloads, import videos, create ticks or submit posts.

The **Software** line identifies the running native runtime and either the embedded app or its active update. Two phones on the same TestFlight build can run different updates. For accuracy tests, match this line and the build number to the planned release before pooling results. Keep reports with **Software · unavailable** for troubleshooting only. The report contains no installation identifier.

**Check a mixed session.** Include every local recording from a new session with one climber and one try per video, keeping the usual mix of sends and attempts. For more than 50 videos, use consecutive batches without overlap. If any result is uncertain, use the timing run. Once every video links, choose **Pick just the sends** and select every send from the same batch in Photos. Check the counts before tapping **Check marked batch**. Every remaining video counts as an attempt. The picks stay in memory. The scanner never sees your marks, logbook or board history.

Only a complete run with no skips gets a comparison. Precision is the fraction of top-priority videos you marked as sends. Recall is the fraction of marked sends that got top priority. Every lower priority, including manual review, counts as a miss on a marked send.

**Check repeatability.** Every reverse run compares each video with its first scan, even without marks. The report counts how often the top priority decision stayed the same. For replays and suggested trims separately, it counts videos with a suggestion on both runs, how many of those moved by more than 250 ms at either end, and how many lost or gained a suggestion. The times stay in memory and only totals appear in the report. A repeatable cut can still miss the finish. Count the batch once. Share only the totals if you choose to. Results depend on your picks and cannot establish performance on other climbers or boards.

**Troubleshoot skipped videos.** Pick the same videos and tap **Mixed or unknown**. The **Skipped** line groups the reasons across selection and scanning. **Download needed** appears only when Photos reports a cloud copy. A video can play even if the scanner cannot confirm its length, verify the edit or read its frames. If nothing links, the reasons appear beside the picker and the previous selection stays in place. Copied totals include no filenames, video identifiers or individual results.

Photos opening time and native scan time are measured separately. Elapsed time includes version checks. A scan that finishes without a suggestion counts as manual. Videos the scanner could not read count as skipped. A multiple-person flag covers the ending only and cannot identify climbers or count turns. The report gives review priorities before matching, not confirmed outcomes or trim accuracy.

Battery change covers the whole phone and appears only for uninterrupted, fully measured batches with valid unplugged readings. The first and last ten calls are compared only for clean runs with at least 20 clips and similar sorted lengths. Format, content and caching can still affect timing.

On compatible builds, **App memory (MiB)** shows the physical footprint of the whole app at the start and end of a complete run without skips, plus its highest sample. The test requests a sample every quarter second during the timed loop. A busy phone may delay readings or miss brief spikes. **New process peak** appears only when the operating system reports a higher lifetime peak during this run. A reverse run starts fresh and never inherits an earlier peak. For a detailed breakdown or a peak below a previous high, use a device profiler.

#### Comparing finish checks with the iPhone locked

1. In **Time finish checks**, choose ten local recordings and run **Mixed or unknown** in front. Keep the phone unplugged. Look for **Repeat in background**. It appears only when the phone supports background work and every selected clip finishes with Vision’s automatic policy.
2. Tap **Repeat in background**, then lock the phone within 15 seconds. Wait for the progress card to finish before unlocking. The test shares the system card with posting and has its own cancellation handle.
3. Check the comparison, then tap **Copy comparison totals** if you want to share them. **Copy test totals** still copies only the original foreground test and its optional reverse run. Count each batch once.

The repeat uses the original picker order. It waits for both the system task and background state before opening a video. Leaving the tester, returning early, cancellation or a failed read prevents a comparison. The app checks each Photos version before and after scanning. The opened lengths must match across both runs. The report requires one background policy for all calls, either CPU or a Neural Engine preference. This identifies the requested policy. It cannot verify hardware execution or distinguish locking from switching apps.

The comparison counts finish reminders added or removed before posting a logged send. A changed reminder can matter even if the video keeps top priority. If you used **Check marked batch**, **All sends** or **All attempts**, it also counts which kinds of decisions changed. A lost send dropped out of top priority. A recovered send moved in. An attempt that moves into top priority adds a false alarm. The final two checks simulate a wrong logbook match on each recording. They count marked sends that would keep an Attempt label and marked attempts that would skip the finish reminder if logged as sends. The arrows run from foreground to background. These totals describe the same recordings twice. Keep them separate from fresh accuracy results.

The comparison uses your marks only after scanning finishes. The phone reads no actual logs and posts nothing. Unmarked **Mixed or unknown** runs omit all outcome comparisons.

Compare the numbers of paired, lost, gained and missing scores before interpreting threshold crossings. Each paired score counts once at every boundary it crosses, in either direction. A score equal to the threshold belongs to the higher band. A change to top priority or a prompt beside a logged attempt can also come from a second view. The test checks what the app would ask without reading the logbook. Replays and trims use the same 250 ms rule as the foreground repeat. Native timing excludes the wait for locking and opening Photos. Caching and heat can affect the second run.

### Bulk import handset checks

1. Select a mix of old MOV and MP4 recordings, an iCloud placeholder and a clip with no timestamp. Check offline retry, ordering, rotation and time zone changes.
2. Try denied picker access, a full disk, cancellation, an interrupted share and Android’s “Don't keep activities”. Verify app cache usage, account changes and restart recovery.
3. With VoiceOver and TalkBack, answer a card, choose a mirrored climb, skip a video and undo from Done. Check large text and small screens.
4. Confirm in a test environment that requests for wall history and logbook pages contain no clip metadata. Inspect replay masking and confirm no hosted media transfer on Ascent.
5. On an iPhone, scan a quick match and a one-handed miss after a two-hand rest. Watch both finishes. Check that a hinted clip still needs an answer. A hint alone must never add a tick or start a post.

### Footage for checking breaks and trims

Film from a fixed position with the mat and both edges of the board in view, with both climbers' permission. The [private changeover comparison](https://github.com/boardsesh/boardsesh-science/blob/8f3113aa7078608a4be398e3ee1f6d75aeac2bfb/evidence/beta-video-finish-detection/changeovers.md) covers the two sampling times.

1. Two climbs with the board empty for six seconds between them; then a short first try and a lighting change in the gap.
2. A quick changeover with the wall empty for two seconds, the same climber returning, and a rest at the edge with one hand high (one climb).
3. Two goes with a hand kept on the start, a fall onto the mat and back to the same holds, and a lower back onto the holds (one effort).
4. A recording over 30 seconds with five empty seconds before someone walks in, and one that moves from the first frame.
5. A finish with a spotter visible throughout where the log says attempt. The check must ask, and must suggest no trim.

## Platform and failure boundaries

- iOS uses [backup exclusion](https://developer.apple.com/documentation/foundation/optimizing-your-app-s-data-for-icloud-backup) on the private directory. iCloud Documents needs an app-specific signed entitlement. Check [ubiquity identity](https://developer.apple.com/documentation/foundation/filemanager/ubiquityidentitytoken), coordinate reads and writes and request a download for placeholders. A local write may still be waiting for iCloud quota or connectivity.
- Android excludes the archive from [backup and transfer](https://developer.android.com/identity/data/autobackup). A [persisted document tree](https://developer.android.com/training/data-storage/shared/documents-files) allows a user-selected writable provider without broad storage permission. Some providers, including some Drive clients, cannot grant a tree. A grant can disappear. Readback proves the provider stored the document, not that it reached another device. Confirm the remote copy before freeing space.
- Provider files are under the user's control, readable by anyone with folder access. Choose a private folder. Disconnect before changing cloud accounts. Foreground sync can resume on return, with no promise of time in the background. Uninstall removes the on-device copy even when OS backup is on.
- Journal intent before moving a camera or picker copy. Finalize after size validation. Recover a completed move after process death, leave unknown database versions intact, and never silently recreate a corrupt database. A partial download cannot replace a good local file. Disallow path components from remote metadata. Use opaque IDs for filenames and keep all media paths out of route parameters.
- Ship native storage, permission text and entitlements through a new binary. JavaScript surfaces depend on native capability even after OTA. Exercise both an old binary without the module and a signed capable build. Roll back the UI with a compatible bundle while preserving the index, media and remote documents. No entitlement changes via OTA.

## Synthetic index measurements

Node 22.22.2, SQLite in memory on a development Mac during a simulator build. Synthetic 30-second videos, 10 per tick, all on one climb. Median and 95th percentile of 30 reads of the newest 50 rows, including JSON validation. One grouped storage query per size. See the catalog test in the mobile attempts library for the fixture. These measure the index only. File checks, decoder startup, scrolling, hardware encoding, thermal pressure and battery use need handset measurements.

| Clips | Page median (ms) | Page p95 (ms) | Storage query (ms) |
| ---: | ---: | ---: | ---: |
| 100 | 0.15 | 0.65 | 0.17 |
| 1,000 | 0.13 | 0.24 | 0.48 |
| 5,000 | 0.12 | 0.18 | 18.07 |

## Before rollout

1. Use a shared phone offline. Record ten clips across a queue change, then attach to one queued tick. Restart, reconnect, drain, edit a second tick and switch accounts during an import. Check that Bluetooth stays connected and the first user's clips are invisible.
2. On an older iPhone and Android device check ten consecutive captures, low free space, a killed import, corrupt media, sign-out during playback, large text, VoiceOver, TalkBack, reduced motion, replay masks and a failed update. Confirm that a database from a newer version survives downgrade.
3. Verify backup exclusions with real backup and device transfer. On two phones of each platform, check quota, locked phone, revoked grant, provider identity switch, a partial upload and restore with different sandbox paths. Inspect a cloud-only clip offline and reopen a pinned clip in airplane mode.
4. Verify split, ghost, alignment, frame controls, repeated trim, delete comparison and delete public copy. Capture requests at the test endpoint. No clip bytes or private metadata should leave for Boardsesh until the final Post action.
5. Compare aggregate usage with file sizes, measure thumbnail latency and temperature after 30 minutes. Compare a 720p take to a 4K picker import. Retain source quality by default. On-device encoding is necessary only when publishing a cut.

## Personal sync operations

iCloud Documents is on in every signed build (`usesIcloudStorage` in `app.config.ts`), with the container `iCloud.com.boardsesh.app`. The simulator apps that our scripts and CI build have entitlements of their own without iCloud, so there it answers that it is unavailable. The TestFlight build stops before the archive when the app's profile doesn't have it. See [Turning iCloud on](#turning-icloud-on). The provider is in the native foundation together with device-only storage and the camera permission descriptions. Android's existing SecureStore backup rules allow only shared preferences, excluding the app file tree. The Android provider must support persistent tree access, readback, create, rename and delete. No client secret or Boardsesh storage token is needed.

Settings → Videos → Storage offers the choice, and it is off until they make it. Consent covers the entire original, audio, trimmed portions and association manifests. Sync starts after selection, on foreground and after edits. The app checks a SHA-256 digest before installing a download. **Get it now** in the player saves a copy that stays until they remove it. Free device space verifies the remote movie and exact manifest again before deleting the device copy. Allow enough extra space for one full verification download. Android users should confirm from another phone that the provider has uploaded it.

Sync reserves a randomly named revision-zero marker in the personal folder. It contains no account or clip data. While recordings are linked, a different folder cannot stand in for the original. Keep this marker when moving the archive. Interrupted removals keep the local movie protected and show a pending transfer. Reconnect the same folder and explicitly retry removing the personal copy. The app never retries a deletion by itself.

When upgrading an archive created before markers, the original persisted provider grant can resume an interrupted first upload even if no file reached the provider. A fresh folder selection must contain every acknowledged movie and its manifest. If only unfinished uploads exist, the app verifies one of those movies against its stored digest before accepting a new grant. Without that evidence the original stays protected and the new folder receives nothing.

A truncated local movie can be repaired from the verified provider copy. The app checks the size and digest before moving the damaged file aside, then retires the temporary file after the new movie is in place. A failed verification leaves the original bytes untouched.

Disconnect pauses the queue and releases the access grant. In-flight provider operations may finish. Reconnect the same location to restore. Removal from personal storage requires a verified local original and excludes that item from future uploads here. Other devices keep their copies. A missing provider file, changed account or conflicting unsynced edit stops that item from replacing another copy. Reconnect the original account and export any conflicting local originals before resolving a disagreement manually. Unknown or incomplete manifests are never proof that a clip can be reclaimed. Older metadata revisions remain with the provider until explicit removal. The provider is trusted with readable private files, so do not choose a shared folder.

## Getting videos from iCloud

`cloud-downloads.ts` keeps one queue per account (`CloudQueue` in `cloud-queue.ts`, plain TypeScript with the phone passed in). No screen owns a download, so it goes on when the climber swipes to another video or leaves the list. Signing out stops all of them.

- **The queue.** `add(ids, { mayUseData, first })`, `cancel(...ids)`, `cancelAll()`, and per video `waiting`, `fetching` with a fraction, `done` or `failed` with a reason. Two at a time, in the order they were asked for, each only once. One that fails holds back nothing, except when the phone is full: then the ones that wait stop too, with one message. The video on screen in a player goes before the others that wait (`first`, `putFirst`).
- **What a page does.** The player and the wizard's card open what is on the phone. For a video in iCloud the button puts it in the queue, and the page opens the video from the phone once it is in. When iOS didn't keep it, the page gets it again itself, never on mobile data without a yes.
- **The line over a list** (`use-cloud-line.ts`, in Your videos) is about every video of the list that is only in iCloud, from two up, with **Get all**. Then it counts along with **Cancel**, also while it waits for Wi-Fi or a signal, and says how many did not come. A number is always about the whole list. Until every video of it was asked about, the line says that some videos are in iCloud, or that they are being fetched, without a number. Each row says how its own video stands. In Your videos that is part of the second line (`CloudVideoRow.tsx`), and while they select it only says **In iCloud**. A posted video also only says that, after its pill and in place of its angle and length, so every row stays at two lines. The library remembers what each list was about while the app is open, so on a later visit the line is there from the first paint. On the first one it comes in when the phone answers.
- **All of a library.** Your videos reads its rows a page at a time, but the line asks the archive for the ids of all linked videos that pass the filter (`Archive.linkedIds`, one local query). By itself it asks the phone about the rows that are loaded, and about later ones only until it knows of two in iCloud. **Get all** (`gather`) queues what is known at once, then asks about the rest one at a time and queues each as it is found. That goes on when they close the screen. It stops on Cancel, when the phone is full, and when the filter changes. A yes to mobile data holds for everything that this one tap finds.
- **How it knows.** The phone doesn't say that a video is only in iCloud until it is opened. So the list opens them one at a time with the network off, rows on screen first, and lets go at once, or after 5 seconds without an answer. It remembers for 10 minutes that a video is on the phone. One that is only in iCloud is asked about again whenever the app comes back to the front. A slow-motion video that was trimmed in Photos is copied for a moment by that. iPhone only: Android has no such links.
- **Mobile data** is one question for all the videos of that tap. The yes belongs to those videos only, until each is in or cancelled: a yes for one never lets the rest of a batch through. When the phone goes over to mobile data in the middle, the queue puts back whatever has no yes and waits for Wi-Fi or a yes. Back in the app it asks the phone which network it is on before anything starts. Nothing of this is stored, so a restart of the app forgets the queue and every yes.
- **No signal** pauses it, and it carries on by itself. What was halfway may start over: Photos decides that.
- **Only in the front.** iOS gives us no time in the background for this. Nothing new starts there. One that broke off while they were away goes back in line. The screen stays on while videos come in, on every screen of the app (`ArchiveRuntime.tsx`).
- **No file of ours.** Get all relies on iOS keeping the download in the Photos library. Boardsesh makes no copy. iOS may clear it out again when the phone runs low on space, and then it is in iCloud once more. If it does that right away, the page gets the video once more, and only once. To have a video on the phone for good, use **Keep a copy in Boardsesh**.

Posting, comparing, exporting and keeping a copy still get their own video, because they hold it open to work on it. The send check never uses the network: an import fetches its videos before it checks them.

`vp run mobile:ios-shots -- --story cloud-line` draws the line in each state, and the `cloud` stories of `your-videos` draw it in the list.

## The list of linked videos in iCloud

`attemptLinksCloud` in `modules/attempt-storage` is the native half of sharing the list between an iPhone and an iPad. No screen uses it yet. It holds no videos and has nothing to do with personal storage: its own folder (`<owner>/links`), its own mark (`.icloud-links-<owner>`), its own on and off. Android and the browser don't have it.

- Each video has one record, `<uuid>.json` of at most 64 KB, that is written over. A removal is a record too. A still, `<uuid>.<digits>.jpg` of at most 200 KB, never changes.
- Two devices can write the same record at the same time. iCloud then [keeps the losing version](https://developer.apple.com/library/archive/technotes/tn2336/_index.html) next to the winning one, because the folder is outside `Documents`. `readRecords` answers all versions or none, `writeRecord` refuses when the record is no longer one of the versions that was read, and `settleRecord` removes only the versions that were read. JavaScript picks the winner.
- A write doesn't wait for the upload. A full iCloud shows in `trouble` of the next `list`.
- A file that is missing from the list was not removed. The climber can empty the app's iCloud storage in Settings, and a new device sees files later.

The optional hosted guard is described in [hosted beta](../operations/hosted-beta.md). Receipt of a submission ID means the post entered the existing queue. The hosted player is authoritative for live availability. A stopped upload, moderation decision or deleted public copy leaves the original in Your videos.

### Turning iCloud on

Once, by somebody with access to the Apple developer account and the GitHub environment. A profile that is older than step 2 can't sign the app any more.

1. Apple developer portal, Identifiers, iCloud Containers: register `iCloud.com.boardsesh.app`.
2. Identifiers, App IDs, `com.boardsesh.app`: turn on iCloud with CloudKit support and assign that container. Every existing profile of the app becomes invalid.
3. Profiles: edit the app's App Store profile, keep its certificate, generate and download it. The profiles of the widgets and the share extension stay as they are.
4. GitHub, environment **Production**: replace `IOS_APP_PROVISIONING_PROFILE_BASE64` with the new file as base64.

The development and preview builds in `packages/mobile/eas.json` use the same App ID with profiles of their own. Those need to be made again too before the next build for a device. Don't let EAS sync capabilities from a branch older than this: it can turn iCloud off for the App ID, and then the App Store profile is invalid again.

## Counted steps

Six PostHog events say how far people get through an import, behind the usual analytics consent. They
carry closed values and buckets only: never a climb, board, file, asset id, length, filming time or
picture, and there is no event per video. Builders: `packages/shared/analytics/src/video-import-events.ts`.

| Event | When | Properties |
|-------|------|------------|
| `Video Import Started` | A tap that leads to the video picker | `surface`: logbook, session (also from Your videos of a session), library, climb |
| `Video Import Picked` | The picker answers with at least one video | `count_bucket`: 1, 2-5, 6-20, 21+; `access`: all, limited, copied |
| `Video Import Step` | A screen of the import shows (once each per visit), the run ends, Undo, or the questions are left with some open | `step`: pick, working, check, done, ended, undo, abandoned. ended: `result` ready, needs-look, failed or stopped, `filed_bucket`, `needs_look_bucket`. undo: `scope` one or all, `count_bucket`, `refused` (the first reason, or none). abandoned: `left_bucket` |
| `Video Hold Search Used` | They pick a climb, clear the marks, search again or leave, after a search by holds | `hold_bucket`; `result_bucket` (also 0, and 0 without a count); `climb_picked` |
| `Video Post Confirmed` | Yes to "Post N videos?", or Post on the page of one video | `count_bucket`; `surface`: saved, library, climb |
| `Video Shared Out` | A video file reached Photos, the share sheet or Reels | `target`: reels, photos, more |

A post is counted once: trying again after a failure adds nothing. A run is counted as ended by the launch that sees it end, so one that goes on after a restart is counted then.
