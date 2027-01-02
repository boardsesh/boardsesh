# Rest timer

The mobile rest timer (#5378) counts a climber's rest between climbs and, when they ask for it,
moves the wall to the next climb when the rest runs out. This page covers the three seams every
timer feature plugs into: what the timer is paced by, how it tells the climber the rest is ending,
and which phone may move the wall. The workout stages that pace it are in
`docs/product/workout-stages.md`.

## Where the code lives

| Piece | File |
| --- | --- |
| Runtime state (armed, anchor, cycle id). Module store, nothing persisted | `packages/mobile/src/lib/rest-timer-store.ts` |
| Deadline maths, the stale-deadline guard | `packages/mobile/src/lib/rest-timer-auto-advance.ts` |
| The one `setTimeout` that fires the advance | `packages/mobile/src/components/queue-control/RestTimerAutoAdvanceScheduler.tsx` |
| The pill, the hero clock and their 1 Hz ticker | `packages/mobile/src/components/queue-control/RestTimerPill.tsx` |
| The options sheet and the Record tab's arm row | `RestTimerSheet.tsx`, `session-screen/RestTimerArmRow.tsx` |
| Effective pacing | `packages/mobile/src/lib/rest-timer-pacing.ts`, `src/hooks/use-effective-rest-pacing.ts` |
| Workout stage pacing: the sync, the arm at Start, "Set by your workout" | `src/components/queue-control/RestTimerPacingSync.tsx`, `src/lib/rest-timer-effective.ts`, `RestTimerWorkoutPacingRow.tsx` |
| Which queue item a tick counts for | `packages/mobile/src/lib/tick-attribution.ts`, read by `play-drawer/use-tick-saver.ts` |
| Cues | `packages/mobile/src/lib/rest-timer-cues.ts`, `src/lib/sounds.ts` |
| Wall-driver rule | `packages/mobile/src/lib/session-timer/driver-rule.ts`, `src/hooks/use-session-timer-driver.ts` |
| Session timer: snapshot, commands, command queue, tick bus | `packages/mobile/src/lib/session-timer/` |
| Rogue gym timer: connection, scan slot, the sink | `packages/mobile/src/providers/rogue-timer-provider.tsx`, `rogue-timer-context.ts` |

The durable preferences (rest length, cadence, auto-advance, sound, countdown cues) live in
`packages/mobile/src/settings`. Arming never survives a cold start, with one exception: a live crew
clock comes back from the session's seed, whoever set it (see "The crew's clock" under "Which phone moves the wall").

## Personal rests and manual controls

Open the timer on the Session tab or in the player. The timer stays accessible
while it waits for the first climb, including after a paused reset. The Session
tab still hides the duplicate Start workout button for a prepared workout.

- **Start** counts from now without logging a climb. With a rest length set it
  counts down. With the length off it counts up.
- **Pause** freezes the clock. **Resume** continues from that time.
- **Reset** restarts a running rest or clears a paused one for the next Start.
  It clears the tick that could advance a workout. A late session read cannot
  undo a manual action with a climb logged before that action.

By default these controls operate on the shared clock in a session. Choose
**Only my climbs** on the Session tab, in the sheet or in Settings › Timers
to keep your own clock. You can set it before turning the timer on. The choice
survives a restart. Turning the timer on remains a separate action.

Personal rests count from your most recent logged attempt, send or flash.
The saved rest length and cues apply. Fixed windows and auto-advance are set
aside until you switch back. Timed workout stages still set the pace for the
climber doing that workout. In a crew, a personal timer cannot move the wall
or drive a paired gym clock. If the board holder wants the shared timer to
advance the queue, they must switch back or hand over control.

`changePersonalRestTimer` switches clocks. The publisher drops queued controls
and sends no personal actions, including when a session starts or reconnects.
Session events and mutation replies still update the last known crew clock and
its revision. Turning the option off rejoins that clock without overwriting it.
If the crew has no clock, switching back with an active timer starts a new
shared one. If the first session update is still pending, the phone waits for
it before starting a shared clock. Only the latest change for this session is retained.

## Zero and short workout rests

Workout after-tick rests have no forced ten-second changeover. `null` remains
Off; a literal zero on an eligible stage tick/send clock is immediately due.
Zero rest between reps on the same climb does not move the wall. On-the-minute
intervals keep their existing minimum.

A fresh successful foreground tick save, including a durable offline enqueue,
earns a qualifying acceptance instant. TICK carries its age when logged as
well as actual elapsed time; older clients retain the existing age behavior.
The claim deadline is the later of the original rest deadline and acceptance.
An already-elapsed short rest therefore advances once when accepted, while a
future rest retains its requested duration. The existing five-second claim
window, queue identity, foreground cycle, driver and revision fences remain.
FIRE consumes eligibility; pause, reset, clear and manual advancement invalidate
it. Hydration, resume and offline outbox replay never create fresh eligibility.
Each new TICK also carries an opaque `tickAcceptanceId`, echoed on its
accepted clock. The receiving phone rejects its own IDs from an invalidated
foreground or local-control generation, including a subscription update arriving before the
mutation reply. This prevents an in-flight request from renewing eligibility
after backgrounding or a pause/reset/manual queue change. A pending FIRE
also captures foreground/control generations, session, queue visit and driver
identity; stale replies may not navigate, retry or use the solo fallback.
Queued positive rests retain their original deadline even after a slow ARM;
only an already-expired stage claim loses its immediate-advance eligibility.
A cold/rejoin snapshot retains the authoritative clock and future deadlines,
but an expired snapshot cannot create a new tick-backed advance.
Backend support must deploy before the compatible mobile bundle.

## Effective pacing

A workout prepared on the Workout tab does not take over pacing until **Start
workout** is tapped. Its saved pending marker gates stage sync and automatic arming
when adding a block. The pill shows Start workout even with the timer off, and the
workout card provides the same action on iPad. A timed launch uses an explicit
fresh-stage transition through the effective-pacing helper, which also consumes
the crew-start boundary: on the minute starts a full interval, and after-tick
pacing waits for a tick. See `docs/product/workout-stages.md`, "Building a workout".

The timer runs on an `EffectiveRestPacing`: a rest length, a cadence (`afterTick` or
`onTheMinute`), an auto-advance switch, an advance rule and the source it came from.
`resolveEffectiveRestPacing` picks the source, highest first:

1. `crew`: the session's shared clock (#5382).
2. `stage`: the workout stage the current climb belongs to (#5380, #6231). A stage
   auto-advances, except a 4x4 set with reps still to log: its rests never move the wall, and
   saying so is also what keeps the crew clock, which counts no reps, from firing mid-set. The
   set rest after the last rep goes to the crew clock as a once-only advance
   (`stageAdvancesOnce`), so the crew moves on once per set even if this phone then sleeps.
   A solo fallback spends that advance for every cadence, including a set rest a crewmate
   changed to on the minute; keeping the minute beat does not earn another wall move.
   The phone turns off its own held clock's auto-advance before publishing that change,
   so a failed CONFIGURE cannot leave a second offline move armed.
3. `settings`: the climber's own preferences. These never carry an advance rule, so they run on
   the deadline, as the timer always has.

`useEffectiveRestPacing()` (and `getEffectiveRestPacing()` outside React) is the only way to read
it. The scheduler, the pill and hero clock, `RestTimerSessionSync`, the arm row and the Lock Screen
countdown (which hands it to the session-timer snapshot it is built from) read through it today;
the tick path, the workout runner and the crew publisher join as they land. A new source changes `rest-timer-pacing.ts` and the hook, never those readers. The
sheet's controls keep writing the settings directly: they edit the climber's preferences, not the
effective value.

All three are wired. With no crew clock and no workout stage on the wall the hook returns exactly the
three settings with `advanceOn: 'deadline'` and `source: 'settings'`. The stage input is the
`stagePacing` that `RestTimerPacingSync` keeps in the store for the climb on the wall (see
"Pacing" in `docs/product/workout-stages.md`). The crew input is the clock this phone follows, held
in the store's `crew` field (see "The crew's clock" under "Which phone moves the wall").

The advance rule:

| Rule | A finished rest moves the wall when | After the move, an `afterTick` rest |
| --- | --- | --- |
| `deadline` | always | starts again at the fire |
| `tick` | a tick was logged on the climb on the wall | waits for the next tick |
| `send` | that tick was a flash or a send | waits for the next tick |

`onTheMinute` keeps its beat whatever the rule (`anchorAfterFire`). `restAdvanceAllowed` is the
pure check; it only lets a tick count when it was logged against the queue item on the wall, so a
tick on the previous climb, or one from a list, never lights the next. A 4x4 set adds one more
condition to `tick`: every rep of the set is logged on the climb on the wall (the stage pacing's
`reps`, counted from the run's tick log). Until then a rest between reps runs out with the
reached cue and the climb stays up for the next rep; with no rest between reps nothing counts
down at all.

The scheduler asks `restAdvanceAllowed` when it schedules and again when the timeout fires, with the
store's `lastTick`. A tick that counts for no queue item leaves `lastTick` as it was, so it never
cancels an advance the climb on the wall already earned. Nor does a late tick on another queue item:
a save started on the previous climb that finishes after the advance never replaces a tick the climb
on the wall (`stagePacing.queueItemUuid`) already has. A refilled queue under a tick rule also waits
for the next tick and forgets the last one, as the fire does (`clearRestTimerQueueEnded` with
`anchorAfterFire`): that tick's rest already ran out at the dead end.

The tick that moved the wall is spent. The store remembers the climb the timer last moved the wall
off (`advancedFromQueueItemUuid`, set by `noteRestTimerAdvancedFrom` just before `nextClimb`, on
the local path and on an applied crew FIRE), and `restAdvanceAllowed` never lets a last tick on
that climb move the wall again. A fresh tick logged on this phone on that climb clears it: the
climber went again, and that go earns its own rest. Found in simulator QA during a backend deploy
(#5380): the set rest's FIRE got no answer, so the solo phone moved the wall itself; that move
never reached the server, the rejoin put the old climb back, and the session seed brought back
the crew clock with the set's last rep on that climb. Without the guard the scheduler restarted
the rest that had run out and moved the wall a second time. Arm and disarm forget it.

A tick never starts a rest earlier than the rest already running or the last advance, and never
in the future (`noteRestTimerTick`'s floor:
`min(now, max(tick, anchor, lastFiredDeadlineMs))`). The `afterTick` deadline is the anchor plus
the rest, so without the floor a send saved 2 s after an advance but dated 55 s back would move
the wall again 7 s later and skip the climb it just lit. The one
change a climber sees: a back-dated tick (the tick sheet's date picker, or a slow save of the
previous climb) can no longer shorten a running rest. It still shows as the last tick. On the
minute keeps its beat; a tick only fills a missing anchor, with the same floor.

The floor is for a slow save, not for history. A tick dated more than
`AUTO_ADVANCE_MAX_BACKDATE_MS` (60 s) before it was logged, judged on its own `climbedAt`
(`isTickFreshEnoughToArm`), is history: yesterday's session logged with the date picker. It
never replaces `lastTick`, so it never moves the wall under a tick or send rule, and the tick
path keeps it out of the workout's tick log by the same test, so it is never a 4x4 rep either
(`use-tick-saver.ts`). Both tests are made at the instant the climber logged the tick, which the
tick path hands `noteRestTimerTick` as `loggedAtMs`, so one go is judged the same way twice: a
rep whose save lands 90 s later (an offline queue, the gym's wifi) still counts, still becomes
`lastTick`, and the set rest after it still moves the wall. The landing time only caps the
anchor. A tick with no log instant (one read back from the session) is judged on landing. Under a
crew clock's tick or send rule the phone judges on landing too, because the server judges the
TICK by its `elapsedMs` and would refuse every beat the phone fired for a tick it read as
history. On a running
rest it goes through the floor, so it never rewinds it. A paused rest stays paused. With no
anchor it anchors at its own time, as every tick did before the floor, so its deadline is
usually long gone and nothing is scheduled. Floored there instead, it would start a rest at the
last advance: after a workout advance, yesterday's send on the climb just lit would read as fresh
and walk the wall on after the rest with that climb never climbed. A cold start still picks the
rest up from the session's last tick, however old.

One guard backs both up, whatever set the anchor (`getAfterTickRestFloorMs`). A running
`afterTick` rest whose anchor is more than 3 s before the last advance counts from 3 s before
that advance instead, so the next advance waits a whole rest from it, less 3 s
(`AUTO_ADVANCE_REST_FLOOR_SLACK_MS`). Two paths reach such an anchor without a fresh tick, and
each used to move the wall again seconds after the last advance:

- History on a long rest. With no anchor (after a tick or send rule's advance onto a climb outside
  the workout, or after an on-the-minute stage hands over), a send from 85 s ago on a 1:30 rest
  anchors at its own time and runs out 7 s after the advance. Now it moves the wall 87 s after it.
- A longer rest set over history. A send from 5 min ago is long gone on 1:30; set the rest to
  5:10 and it runs out 12 s after the advance. Now it moves the wall 5:07 after it.

The guard only delays. A rest that has already run out stays run out, so it never gives yesterday's
send a live deadline. Set to 5:00 instead of 5:10, that send ran out 2 s after the advance and
moves nothing. The deadline uses the rule directly, and the scheduler writes the moved anchor into
the store the first time the rule applies
(`floorRestTimerAnchorAtLastAdvance`), so the pill reaches 0:00 as the wall moves, a pause freezes
that rest, and the rest never flips back once its own anchor's end goes by. Re-arming clears the
last advance, so a new arm counts from its own ticks. The 3 s slack leaves alone a rest that
starts just before an advance for an ordinary reason: a fire that reads the clock a moment before
its deadline, and a crew clock's whole-second pause rounding and early FIRE.

## Cues

The scheduler names a moment and `playRestTimerCue` decides what it feels and sounds like:

| Cue | When | Haptic | Sound |
| --- | --- | --- | --- |
| `countdownTick` | each second of the final countdown | selection | tick |
| `warning` | once, where the countdown would start, when per-second cues are off | light | tick |
| `advance` | the scheduler called `nextClimb()` | medium | final |
| `reached` | the rest ran out and the wall did not move | success | final |

`warning`, `advance` and `reached` are the timer's original three haptics, unchanged.
`countdownTick` is the countdown's (#5396); see `## Countdown` for when each plays.

Rules the scheduler keeps:

- One terminal cue per deadline: `advance` when `nextClimb()` ran, `reached` when the rest ran
  out and the wall did not move, including at a dead end (the end of the queue or the list), where
  the toast says why.
- Countdown ticks and the single `warning` never both play for one rest.
- `playRestTimerCue` never throws. The haptic always plays. The sound plays only when
  `isRestTimerSoundAvailable()` and the `restTimerSound` setting are both true, and the player is
  built on the first cue that wants it and kept while it works. One that throws is dropped, so
  the next cue builds a fresh one.

## Sound (native train)

The cues beep through `expo-audio` (57.0.5), a native module, so the sound ships with the store
binary built from `release/next` (#5395) and never by OTA. Until the merge-back, only the
`[native-train]` PR edits this section and `packages/mobile/src/lib/sounds.ts`.

What a binary without the module does. The same JavaScript reaches every store binary built
before this train, older dev clients and the Expo web app, and importing `expo-audio` throws on
all of them. `sounds.ts` touches nothing native when it loads. On the first cue that wants a
sound, `isSoundSupported()` asks `requireOptionalNativeModule('ExpoAudio')` (iOS and Android
only, answered once per app run), and only a yes leads to `require('expo-audio')`. A no means
every cue is the haptic alone and the Sound row stays hidden.

The climber's music:

- The audio mode is set once, before the first beep: `playsInSilentMode: true`,
  `interruptionMode: 'duckOthers'`, `shouldPlayInBackground: false`, `allowsRecording: false`.
  Their music dips under the beep and keeps playing. iOS only ducks from the `.playback`
  category, which is what `playsInSilentMode` selects, so the beep also plays through the silent
  switch. If the mode cannot be set, that beep is skipped: the default session would stop the
  music.
- Both players are made with `keepAudioSessionActive`. On iOS a countdown keeps the session from
  its first tick to its final tone, so the music dips once, not once a second. 1.2 s after the
  last beep (`SOUND_SESSION_IDLE_MS`), `setIsAudioActiveAsync(false)` hands the session back and
  the music returns to full volume. Leaving the foreground hands it back at once.
- Android is different. expo-audio 57.0.5 takes `keepAudioSessionActive` and never uses it, and
  gives up audio focus as soon as no player is playing. So on Android the music dips under each
  beep and comes back between ticks: a countdown makes it pump once a second. That is expected,
  not a bug.
- Coming back to the foreground hands the session back once more, 1.2 s later, when the last
  hand-back happened while the app was away: in the background, or inactive through a phone call.
  iOS expo-audio turns the session back on by itself at those moments. It resumes the rest of a
  tone it paused on the way out, and it reactivates the session when a call ends. Without this
  the music would stay dipped until the next rest's beeps.
- After a hand-back, the next beep calls `setIsAudioActiveAsync(true)` first. Android refuses
  every play until audio is turned back on; on iOS `play()` reactivates the session anyway.
- Native calls run one at a time, in order, and each gets 1 s to answer
  (`SOUND_NATIVE_CALL_DEADLINE_MS`), so one stuck call costs one beep, not every beep after it.
  Each failing step (`create`, `play`, `release`) reports once per app run, as a warning.
- A player that cannot be built throws (after its report) instead of returning null, so the cue
  module builds a fresh one on the next cue. If the tick player was built and the final one
  failed, the tick player is removed first. Each build first removes the previous build's two
  native players and replaces its `AppState` listener, so rebuilds never pile up either.
- Foreground only. A beep starts only while `AppState` is `active`, checked when the cue asks for
  it and again just before it plays, so one queued as the app leaves is dropped. `inactive`
  counts as away (a phone call, Control Center, the app switcher). The missing `audio` background
  mode is not enough on its own: iOS keeps running the JavaScript timers that fire the cues for a
  while after the app leaves (the simulator played a tick and a final tone 7 to 15 s after another
  app came forward), and expo-audio 57.0.5's `play()` turns the session on without checking. The
  rest of the cue (the haptic call, the wall advancing) is unchanged. A locked-phone alert is
  #6530's local notification.

The config plugin entry in `app.config.ts` turns off background playback and background
recording (their defaults add the `audio` UIBackgroundMode and the Android media-playback
foreground service) and does not ask for `RECORD_AUDIO`. It leaves `microphonePermission` unset on
purpose: the binary already carries `NSMicrophoneUsageDescription` from `expo-image-picker`,
`expo-audio` links the recording APIs that App Store processing checks for it (ITMS-90683), and
`false` would delete the string whenever this plugin's Info.plist step runs after the image
picker's. Nothing records. Android gains `MODIFY_AUDIO_SETTINGS`, a normal permission with no
prompt.

The sounds are two generated sine tones in `packages/mobile/assets/sounds/`, 16-bit PCM mono
WAV at 44,100 Hz, with raised-cosine fades so they start and stop without a click:

| File | Cue | Tone | Length | Peak | Fade in / out |
| --- | --- | --- | --- | --- | --- |
| `rest-timer-tick.wav` | `countdownTick`, `warning` | 880 Hz | 100 ms | -6 dBFS | 5 ms / 30 ms |
| `rest-timer-final.wav` | `advance`, `reached` | 1,320 Hz, a fifth above the tick | 450 ms | -3 dBFS | 5 ms / 120 ms |

To change one, regenerate it with the same parameters and check the length still fits under
`SOUND_SESSION_IDLE_MS`.

Testing: the iOS simulator plays the beeps through the Mac's speakers, but its screen recordings
are silent. These can only be checked on a phone:

- Ducking another app's music, and the music coming back about a second after the final tone.
- Android: the music pumps once per tick through a countdown. Expected.
- Locking the phone during the final tone, then unlocking: the music is back to full volume about
  a second later.
- A phone call during a countdown: after hanging up, the music is back to full volume.
- The silent switch, and Bluetooth headphones.

The beep is on by default and plays through the silent switch, so the Sound switch on
Settings › Timers is the only way to mute it. The `[native-train]` PR therefore merges into
`release/next` only after the Timers page is on `main` and the Release Train Sync has brought it
into the train.

## Which phone moves the wall

`deriveSessionTimerDriver` is the one rule, read through `useSessionTimerDriver()`:

| Role | When | May advance the queue |
| --- | --- | --- |
| `solo` | no crew in the session | yes, with or without a board connected |
| `holder` | a crew, and this phone holds the wall | yes |
| `passenger` | a crew, and a crewmate holds the wall | no, `blockedReason: 'crewPassenger'`, `pacerDisplayName` names the holder |
| `unheld` | a crew, and nobody holds the wall | no, `blockedReason: 'crewPassenger'` |

The scheduler fires only where `canAdvanceQueue` is true, and the sheet's auto-advance switch is
disabled with the reason everywhere else, so the two can never disagree.

**The crew's clock (#5382).** In a session the backend keeps one rest clock members
follow by default (wire and reducer: "Crew rest clock" in `docs/backend/websocket-implementation.md`). A phone
follows it once it arms the timer, or once another member does: the pill appears on every phone
in the crew.

| Piece | File |
| --- | --- |
| Taking a change: revision floor, adoption rule, inputs, the FIRE plan | `packages/mobile/src/lib/crew-rest-cadence.ts` |
| The server clock offset | `packages/mobile/src/lib/server-clock.ts` |
| Sending this phone's actions | `src/lib/crew-rest-publisher.ts`, `RestTimerCrewPublisher.tsx` |
| "Sam is pacing the wall", the crew notes | `RestTimerPacerCaption.tsx`, `RestTimerCrewNote.tsx` |

- **Who moves the wall.** Still only `holder`, and `solo`, by the table above. With a crew clock
  the scheduler asks the server to take the beat first (FIRE, compare-and-set) and moves the
  wall only when it did, so two phones that both think they hold the board can never both move
  it. A phone alone in its session moves the wall itself only when the server cannot be reached.
- **A beat nobody claimed.** On the minute, a beat the holder lets go (no answer, refused, too
  late, or slept through) is marked spent on that phone (`crewBeatSkippedMs`), so the next beat is
  claimed as usual. It is never recorded as an advance: the tick and rest floors read only the
  beats the server took, so a rest after a switch to after-tick starts where the crew's does.
  After a tick, a deadline nobody can claim any more (more than 5 s gone) is restarted by the
  phone pacing it: back from the background, after a FIRE that failed or came back refused or
  late, and when a phone takes the board over with the deadline already past.
- **A beat the server would never take.** The server refuses a beat too close to the last one it
  took (#6754): after a tick, closer than one rest less 3 s; on the minute, closer than 12 s. The
  phone checks that against the crew clock before it sends a FIRE, and lets such a beat go as a
  refused one, with no FIRE and no retry (`crewBeatFenced`).
- **Who changes it.** Anyone in the session (Marco, 2026-10-25). While a crew clock runs, the
  sheet's and the Record tab's length, cadence and auto-advance controls show the crew's values,
  not the climber's own, and an edit changes the crew clock: `editCrewRestPacing` sends a
  CONFIGURE with the crew's config and only that change, at once. Its advance rule stays; its
  source becomes `settings`. A change of cadence starts the beat now on the minute and waits for
  the next tick after a tick, as a stage boundary does. The controls show the edit
  (`crewPacingDraft`) until the server answers, so a second tap steps on from the first; the
  timer keeps running on the crew's config meanwhile. The climber's settings take the crew's
  values with the change too, so the length they picked is theirs after the session. The sheet
  says so ("Changes here go to everyone"). "Set by your workout" stays only while the crew clock
  runs a workout's pacing. In a crew, a settings edit pushes nothing: Settings › Timers changes
  the climber's own defaults only. Alone in a session, a Settings › Timers edit still moves the
  running timer. Auto-advance becomes the crew's setting: a passenger can switch it, and its
  line names whose phone moves the wall.
- **A workout started over a crewmate's clock.** Start and "Add a block" arm nothing when the
  timer is on. They mark the workout's paced climbs instead, and the first of them to reach the
  wall is a stage boundary: on the minute the beat starts then, a tick or send rule waits for
  that climb's tick. Stage changes under a crewmate's clock are planned from that clock, so the
  workout's pacing wins from its first climb (`rest-timer-effective.ts`).
- **What a passenger sees.** The crew's rest, counted from the crew's anchor, with "Sam is
  pacing the wall" under the digits (one capped line on the pill; under the sheet's clock it
  grows with Dynamic Type and wraps). If the holder's phone sleeps the rest runs past zero and
  nothing moves; the holder's phone restarts it when it comes back.
- **The clock offset.** Every crew instant is converted to the phone's clock when the change is
  taken. A later sample, even one on a change too old to take (a FIRE's reply), that moves the
  offset by more than 250 ms converts the held clock again, unless this phone has an action of its
  own waiting for its echo.
- **A tick under a tick or send rule** counts only on the climb on the wall, on every phone: a
  late tick on the previous climb, or one from a list, neither replaces the wall climb's tick nor
  moves the rest, and never reaches the server.
- **A cold start** takes the crew's live clock back from the session's seed (Marco,
  2026-10-25): one another member set, and one this phone set, so the setter keeps pacing the
  wall. Not a clock the climber turned off on this phone since launch, and never from an echo of
  this phone's own ARM, so turning the timer off sticks.
- **An unknown mode or rule** (a newer app set it) is held but never fired on, and the sheet asks
  for an update. A cadence or settings change on that phone never re-arms or configures the
  session, so it cannot replace the crew's clock. The hold goes with the session.

### Crew workouts across stage changes

A stage change and a crewmate’s tick can reach the holder in either order.
The builder’s debounced `CONFIGURE CLEAR` names the incoming item in
`tickQueueItemUuid` and the previous visit’s spent receipt in `tickAcceptanceId`.
Each server write attempt checks the current clock. A tagged, accepted tick
for the incoming item with a different ID keeps its rest. A holder leaving a
climb spends that visit’s tick, even without the workout on that phone. Next
then Previous cancels pending advances and retries until a fresh go. A new,
live tagged tick from a crewmate can earn an advance on that climb again.

For `CONFIGURE KEEP`, the same fields identify the live tick the builder saw.
Either a KEEP or a CLEAR that preserved the incoming tick can shorten a
running rest. If its old deadline is still ahead and its new deadline is more
than five seconds behind, the server opens one five-second claim window for
that receipt. It keeps the elapsed rest and the usual
revision and beat-spacing checks. A paused clock, a settings change, or an
untagged tick cannot open this window. Legacy requests retain their existing
CLEAR and KEEP behavior. Deploy the backend before the mobile update.

Stories: `rest-timer-crew--crew-passenger` (also `--crew-holder`, `--crew-unheld`,
`--sheet-crew-passenger` and `--sheet-crew-holder`) fake a crew and Sam's clock on one simulator.

"A crew" is `useIsCrewSession()`: someone else is on the session roster, past the arming dwell.
It is the same roster rule as `useIsSharedSession()` without the `shared-session-browse` flag.
That flag decides how gestures behave in a crew. It never decides who may move the wall: with the
flag off, every armed phone in a crew used to be able to advance it.

A local board Bluetooth link lets this phone drive the paired Rogue timer. On a board set to
**Lit by a wall device**, any signed-in climber with access can use the timer while the server
confirms they hold that wall. A failed Bluetooth scan or a virtual take on an ordinary board
gives no timer access. Personal rests in a crew never drive the gym timer.

## Countdown

The last seconds of a rest count down on screen and in cues (#5396), so the climber is on the holds
when the rest runs out. The lead scales with the rest (`getRestTimerCountdownLeadSeconds`):

| Rest | Countdown |
| --- | --- |
| up to 1:00 | 3 s |
| 1:01 to 2:59 | 4 s |
| 3:00 and longer | 5 s |

It is never longer than the rest minus one second, and there is none with no rest set.

On screen, the pill, the Record tab's clock and the sheet's hero go to the `final` phase for the
lead through 0:00: the brand tint (`systemColors.accent`, at least 4.5:1 on every opaque surface
they draw on, in both schemes and under Increase Contrast), the same semibold digits, and nothing
animates, so Reduce Motion has nothing to turn off. Past 0:00 the digits go red as before. The
readout is never a live region. The 1 Hz ticker waits to the anchor's next whole second, not a
flat 1000 ms, so the digits flip on the instants the cues land on.

A pause freezes the readout at the pause instant (`getRestTimerCycleElapsedSeconds`). The store
keeps the seconds since the anchor (`pausedElapsedSeconds`), and so does the crew clock's
`PAUSE`. On the minute the readout takes that total within its window, as the running clock
does: paused 3:50 into a 1:00 cadence reads 0:10 left, never -2:50. Resume rebases the anchor on
the total, so it counts on from the same 0:10 and the next beat is 10 s away.

The cues, from the scheduler:

- `restTimerCountdownCues` on (the default): one `countdownTick` per second of the lead, then
  the terminal cue.
- Off: one `warning` where the countdown would start, then the terminal cue.
- The choice is made by the first cue that lands for a rest and kept for that rest, so a toggle
  mid-countdown never plays ticks and the warning together. A change before the countdown starts
  applies to that rest. Resume counts on from a new anchor, so a change made while paused applies
  to the seconds left.
- The countdown plays before `reached` too: auto-advance off, a crew passenger, a dead end. On the
  minute with nothing moving the wall, every beat counts down and buzzes. The latch is the instant
  that was cued, and a beat an advance fired on counts as cued, so a beat never gets `advance` and
  `reached`. After a dead end, no further beat counts down until the queue moves again.
- The `reached` latch belongs to one rest, and a rest is its anchor: a re-arm (the cadence switch
  is one), a Reset, a new tick, an `afterTick` advance and a Resume each start a new one, so
  nothing an earlier rest cued silences the next, whichever way the phone's clock moved. A rest
  starts handled through the moment the scheduler first saw its anchor, so a mark that went by
  before then never plays: the mark a paused rest already passed (Resume rebases the anchor on the
  paused elapsed), one the last mount played before a disarm and re-arm brought the same tick
  back, or one behind a back-dated tick (the advance never fires for those either).
- A countdown tick or the warning that lands more than 750 ms late (`REST_TIMER_CUE_LATE_MS`)
  says nothing. That is a timeout flushed on a resume from the background, for a second the
  climber never saw.
- The terminal cue keeps the advance's 5 s grace (`AUTO_ADVANCE_OVERDUE_GRACE_MS`,
  `isRestTimerReachedCueLate`). A rest end that lands up to 5 s late, from a JS stall or a dead
  end the deadline found late, still gets `advance` or `reached`. Past that it gets neither.
- One rest holds at most six timeouts: five cues and the advance (or the `reached`).

The wake lock (one `rest-timer` tag, in the scheduler): `scheduled || (reached cue pending &&
pacing.source !== 'settings')`. A pending advance keeps the screen up, as it always did. A rest
a workout stage or the crew paces also keeps it up until its `reached` cue, so limit
bouldering's "go" after a fall lands on a lit screen. A climber's own rest with auto-advance off
never held the screen and still does not.

One case still plays no terminal cue inside an awake app: a dead end found more than 5 s after
the rest ran out, which only happens when the beat waited that long for the next page of a list
and that page ended the list. The toast is the signal there.

The sound half needs nothing here: once the native train's `sounds.ts` reports a player, every
cue above is audible, behind the `restTimerSound` switch.

Story: `rest-timer-pill--final-countdown` (also `--running` and `--over`) draws every readout
against the live timer; shoot it with the clock frozen for a still.

## Settings

| Key | Default | Read by |
| --- | --- | --- |
| `restTimerTargetSeconds` | Off | effective pacing |
| `restTimerMode` | `afterTick` | effective pacing |
| `restTimerPersonal` | off | clock sharing, pacing and wall controls |
| `restTimerAutoAdvance` | off | effective pacing |
| `restTimerSound` | on | `playRestTimerCue`, on a binary that can play sound |
| `restTimerCountdownCues` | on | the countdown buzz; a switch in Settings › Timers |

## Settings › Timers

Settings › Timers (`/settings/timers`, the last page of the climbing group) holds the rest timer's
saved defaults and its cues, over the same settings the in-session sheet writes, so the two always
agree. The root row shows the rest length (or Off).

| Section | Rows |
| --- | --- |
| Rest | Rest length (a menu: Off, 0:30 to 10:00 in 30 s rungs, plus a saved length that sits between rungs), Only my climbs, cadence and auto-advance when sharing |
| Cues | Countdown (`restTimerCountdownCues`), Sound (only when `isRestTimerSoundAvailable()`), Lock Screen (`restTimerShowOnLockScreen`, only when `sessionPresenceSupportsRestTimer`; the sheet's switch is the same setting) |
| Gym timer | One row per board the climber owns, with its paired Rogue timer (under the board's name past text size 1.3); Remove under a paired one. Signed out: no section |

- A cadence change goes through `changeRestTimerMode` (`lib/rest-timer-mode-change.ts`), the one
  re-arm rule the sheet's cadence control uses too: choosing the saved cadence does nothing, and a
  running timer is re-armed on the new one.
- Auto-advance is disabled with the reason when a crewmate drives the wall (`useSessionTimerDriver`)
  or no rest length is set, crew first. This is the sheet's rule.
- The Sound row is absent on a binary that cannot play sound, so the mute lives here and the native
  train needs no UI edit.
- `keepScreenAwake` was deleted: nothing read it. The rest timer and the play drawer keep the screen
  awake through `useKeepAwakeWhile`.
- Copy lives in `common.json` under `mobile.settings.timers`, the settings-page convention, not in
  `settings.json` as #5398 first said.
- Gym timer pairing is covered under "Rogue gym timer" below.

## Session timer

`packages/mobile/src/lib/session-timer/` turns the rest timer into one value a display can follow
(#5397). Pure, apart from the tick bus.

| Module | What it does |
| --- | --- |
| `snapshot.ts` | `buildSessionTimerSnapshot`: `off`, `waiting`, `paused`, or a live clock (`running`, `countUp`, `queueEnded`) with its cycle start, deadline and fixed-window period, plus `lastAdvanceMs` and `lastTickAt`. Same phase order as the pill; the Lock Screen payload is built from it. `getSessionTimerWakeMs` is the one moment it changes with no store write: a fixed window's end |
| `commands.ts` | `deriveSessionTimerCommands(prev, next, nowMs)` diffs two snapshots into `restartCountUp` or `reset`; `deriveSessionTimerTickCommand` covers a tick with the rest timer off |
| `command-queue.ts` | `createLatestWinsQueue`: one command at a time, the newest waiting one wins, and a command the one in flight already delivers is dropped |
| `tick-events.ts` | `noteSessionTimerTick`: the tick saver tells the sinks about a committed tick, just before the rest timer hears of it, with the timestamp the rest timer stores as `lastTickAt`. Never from outbox replay |

The command rules:

- A sink that just connected sends nothing. Connecting is never a reason to restart a clock.
- The timer going off (disarmed, or armed for a session this phone left) sends `reset`, once.
- A new rest sends `restartCountUp`: the live clock's cycle start or the last auto-advance moved
  forward, and that instant is fresh. One rule covers a tick, Reset, an auto-advance (also when a
  tick or send rule clears the anchor), a fixed-window beat, a refilled queue and a rest restarted
  after the background.
- Fresh depends on what moved it, because the gym timer can only count from 0 now. A climb this
  phone just saved (a new `lastTickAt` the tick bus stamped) or an auto-advance (a new
  `lastAdvanceMs`) may be up to 60 s old: a tick is dated when it was submitted and lands when the
  save returns. Anything else (Reset, arming, a
  refilled queue, a fixed-window beat) must be at most 5 s old (`AUTO_ADVANCE_OVERDUE_GRACE_MS`). An
  older one was seen late, like a beat whose wake was held while the phone was locked or a window
  re-cut by a new rest length, so the clock waits for the next beat instead of starting off the
  window. A tick never moves a running fixed window, so it never excuses a late beat. The one tick
  that counts in a fixed window is the one that starts it: with the timer waiting for a tick (a
  stage change, or a tick or send rule's advance, left no anchor) the store anchors the window on
  it, so it gets the 60 s allowance while that is still the current window. One backdated past the
  window it would have started waits for the next beat.
- A new `lastTickAt` the tick bus did not stamp was read back, not logged now: the session's last
  tick that `RestTimerSessionSync` hands the rest timer when it is switched on or after a cold
  start. It restarts nothing, however fresh. The gym clock already counted that climb (with the
  rest timer off its own tick restarted it) or never heard of it (logged on another device). The
  sink stamps a tick only when the rest timer is on for it, and keeps the stamp until a snapshot
  shows the rest timer storing it, or off.
- Pause and resume send nothing. A resume carries at least a second of rest already counted. A tick
  logged while paused is told apart by its new `lastTickAt`, however long its save took, and starts
  a new rest.
- A tick with the rest timer off restarts the count-up from now, unless it is backdated by more
  than a minute. "Off" is `isArmedForThisPhone`, the snapshot's own rule, read from the store as
  the tick lands: the sink's last snapshot is rebuilt in an effect after React renders a store
  write, so a tick right after arming would still read it as off.

What changed for the gym timer, which used to restart on every logged climb:

- An auto-advance and every fixed-window beat restart it.
- In a fixed window a logged climb no longer restarts it: the window holds, as the pill does.
- A climb backdated by more than a minute, or a tick read back from the session on a cold start or
  when the rest timer is switched on, no longer restarts it.

The pill stays on `useRestTimerDisplay`. The Lock Screen countdown reads the snapshot too:
`buildRestTimerLiveActivityPayload` maps the snapshot onto the native payload, adding only the
frozen signed number, the Android captions and the Lock Screen's own gates (the "Show on Lock
Screen" switch, and no payload without a session).

## Rogue gym timer

- The owner keeps the saved pairing in `UserBoard.timerName`. When another climber takes the wall,
  the previous phone disconnects. The signed-in holder can use the same timer through
  `boardWallTimerName(boardId, boardUuid)`. The server checks board access, both identifiers,
  the wall-device flag and the current writer. Spray walls are excluded.
- This grants temporary control only. Pairing, unpairing, board editing and serial number access
  keep their existing rules. The temporary name stays in memory for the current take and is
  discarded on handoff or socket loss. An older server that lacks the query still supports the
  owner's saved pairing. Two phones signed into the same account can still compete if both take
  the wall.
- For a virtual take, this phone must hold the selected wall locally and have an accepted climb
  report for this take. The active board, live presence feed and signed-in holder must agree.
  `useBoardConnectionHolder` checks the current holder independently of the cached display name.
  Losing the socket, going offline or backgrounding the app suspends virtual control until a
  fresh holder event or read confirms the same account. Direct board Bluetooth still works offline.
- Releasing the wall or losing confirmation cancels pending timer scans, connection attempts
  and queued key presses. A late connection for a cancelled attempt cannot claim the timer.
- `RogueSessionTimerSink` is a null-render leaf, mounted only while connected. It rebuilds the
  snapshot on rest-timer store writes and pacing changes, plus one wake per fixed window (no
  per-second work), and pushes commands into a latest-wins queue around `pressButton`.
  `restartCountUp` is STOPWATCH, 180 ms, RESET, 180 ms, OK. `reset` is RESET.
- OK is an unconfirmed start/stop toggle, so two restarts must never interleave. A restart whose OK
  has not gone out yet absorbs any restart asked for meanwhile: a tick and an auto-advance 100 ms
  apart press one STOPWATCH, RESET, OK, and a double tick within 0.3 s still ends counting.
- Pause leaves the gym timer running: stopping it would mean pressing OK blind. Countdown
  programming and a stop are unverified on the hardware (`docs/boards/ROGUE_TIMER_BLE_SPEC.md` §6, §7), so
  the timer only ever counts up.
- Key presses are at least 180 ms apart across commands too: a reset queued behind a restart waits
  out the gap after the restart's OK.
- The radio has one scan slot. `schedulePairingScan` waits for any reconnect in flight. A reconnect
  held back during pairing runs when the scan stops or the sheet closes. `TimerPairingSheet` asks
  for the slot whenever it renders inside the provider.
- One connect at a time on the provider's controller. A connect asked for while another is still
  scanning or connecting (the paired timer changed, say) waits for it to settle: the first one's
  scan stop and its cancelled-path disconnect would otherwise end the second's scan or link.
- `TimerPairingSheet` checks permission and the radio itself before it scans, because the scan
  says nothing when either is missing. It shows "Turn on Bluetooth to scan", the Android "allow
  permissions" copy, or the blocked state with Open Settings, and hands the scan slot back. A scan
  that ends without its stop callback (an error, most often the radio switched off) is given up 3 s
  after its 30 s window, so the sheet never spins with the slot held.
- Pairing lives in Settings › Timers under "Gym timer", one row per board the climber owns, never
  a spray wall. Owned is `ownerId` equal to the climber's id, the rule the server uses before it
  sends `UserBoard.timerName`. There is no `isOwned` fallback: the server sends a followed board with a
  private owner as `ownerId: null, isOwned: true`. The section walks every page of `myBoards`
  (`fetchAllMyBoards`), since one page mixes followed boards in. It stays in the board form too. A
  pair or a remove saves `timerName` through `updateBoard`, then re-saves the stored active board
  when it is that board: `updateBoard` never refreshes the stored copy the provider connects from.
- The BLE controller releases its own scan and connection when the driver changes. The Rogue
  commands and their wire format stay the same.

Checks only a phone and a Rogue Echo can do: a tick restarts it, an auto-advance restarts it, a
fixed-window beat restarts it, switching the rest timer off shows 0:00, pause leaves it running, a
double tick within 0.3 s still ends counting, and a passenger's phone never touches it. Also: a
timer that drops and reconnects is not restarted by the reconnect; the link holds while the pairing
sheet scans, and a link that dropped meanwhile reconnects when it closes; a phone locked through a
fixed-window beat does not restart it late on unlock, and the next beat does; a climb dated more
than a minute back does not restart it; and whether RESET on a running stopwatch stops it as well as
zeroing it, which decides whether switching off really shows a still 0:00.

## Who edits what

Several PRs change these files at once, so each owns its region:

| File or section | Owner |
| --- | --- |
| `rest-timer-pacing.ts`, `use-effective-rest-pacing.ts` | the seam PR; the workout pacing PR adds the stage input, the crew PR the crew input |
| `rest-timer-cues.ts`, `driver-rule.ts` and their hooks | the seam PR |
| `sounds.ts` and the `## Sound (native train)` section | the native train PR only, until the merge-back |
| Scheduler: the pacing and driver reads, the cue calls | the seam PR |
| Scheduler: the fire's anchor and the advance-rule check | the workout pacing PR |
| Scheduler: the warning, reached and keep-awake region | the countdown PR |
| Scheduler: the fire's crew compare-and-set, the AppState effect | the crew PR |
| `RestTimerSheet.tsx` lines the release train changed | nobody on `main` until the merge-back |
| A `## Countdown` section, directly above `## Settings` | the countdown PR |
| `## Settings`, and a Timers page section directly after it | the Timers page PR |
| The session timer and Rogue sections, directly above `## Who edits what` | the Rogue timer PR |

New sections go at those anchors, never at the end of the file and never against
`## Sound (native train)`. The Release Train Sync merges `main` into `release/next` on every push
to `main` and hourly, and git reads a `main` edit that touches the train's lines, or sits directly
against them, as a conflict. One untouched line between the two edits is enough for a clean merge.
