# Gym arrival

When a climber opens the app at another gym, the app should end up on that gym's
board. It works out where they are, says so on a card at the top of Home, and if they
go on to their climbs without answering, changes the board on the way in and offers
Undo.

Code: `packages/mobile/src/lib/gym-arrival/`, mounted as `ArrivalRuntime` in
`src/components/queue-control/QueueRuntimes.tsx`, and the card and the Undo bar in
`src/components/gym-arrival/`. The stories are `dev/stories/gym-arrival--*`.

## What the climber sees

**The card** stands right under Home's bar, above the crew rings: "You're at {gym}",
the board and its angle, **Switch** and ✕. While it is there Home's [other
notices](../mobile/screens/02-home.md#notices-one-at-a-time) wait, and Climb is less
filled, so Switch is the one filled button. When several boards fit it has each of
them to tap instead of Switch.

- It comes a few seconds after the app opened and moves Home down. So it comes and
  goes only with no finger on the screen, and its buttons do nothing for its first
  500 ms: a tap then was meant for what it moved.
- **Switch** changes the board at the angle this phone last had it, and counts as a pick.
- **✕** is a no for the whole [visit](#visits): no more card and no switch.

**Ignoring it** and going on to Climbs is what `switch` and `ask` are about:

| Way in | `switch` | `ask` |
| --- | --- | --- |
| Home's Climb | The board changes first, then Climbs opens, so the old list never shows | The [board picker](../mobile/screens/04-board-selection.md#a-gyms-boards-first) opens on Home as "Which board?", with the boards that fit first in its top row, the best fit in front. A pick goes on to Climbs |
| The Climbs tab, a tablet's rail, a link in the app, starting on Climbs | The board changes as the list comes to the front | The same picker, on Climbs |
| Climbs is open already when the finding settles | The board changes if the list is untouched. Otherwise the card, above the list | The card, above the list |

- **Nobody waits for it.** A tap on Climb while the finding isn't settled opens Climbs at
  once, and the last row of the table covers the answer.
- **Untouched** means no scroll, tap, search or filter since they came to Climbs, and
  nothing opened over it. A climb link, a page inside Climbs and the player all count as
  using it. Five minutes in the background starts it over.
- **With a screen reader on**, a late answer always gives the card: a list being read out
  is in use, and the app can't tell.
- The card comes above the list only while that rests at its top.
- "Which board?" is the ordinary board picker with another title, so it has every other board
  too, and any pick in it settles the visit. `ArrivalPickerHost` opens it. Home and Climbs each
  have one, as the picker opens from the screen in front.
- It is asked for as long as that picker is open, also under the gym map or under what a link
  opened. A pick on the map over it is a pick like any other. Closed without one, and back on the
  screen that asked, is a no for the visit, like ✕. Ending up on any other screen, as when a
  link takes the picker's place, is no answer. Neither is a picker whose boards never came on
  screen.
- The no is to the gym it asked about (`dismissAskedArrival`). When another gym was found
  meanwhile, that finding and its visit stay as they are, and no event goes.
- Each question has an id, in the picker's params (`picker-question.ts`), so a question whose
  picker never opened can't be answered by closing a later one.
- Without a signal the picker lists only the boards on this phone, so it isn't opened: Climbs
  opens at once, as it is, with the card above the list. The card has its boards already.
- A climb link that opens the player, and a screen where they just picked a board, are
  left alone.

**Undo.** After a switch a bar says "Switched to {board} at {gym}", for 8 seconds, or 80
with a screen reader, which is moved onto Undo. It waits while the player or another
cover lies over the page, with its time stopped. Undo puts back the board and the angle
it had, and the app leaves them alone for the [visit](#visits). If that board can't be
had any more, a toast says so. The bar goes when a session starts, a board connects, they
pick a board, this one included, or two minutes have passed since the switch, whatever
covered it (`ARRIVAL_UNDO_MAX_MS`).

**Never moved** in a session, while a stored one may still come back, or with a board
connected or connecting. That is asked when the finding is made, again right before the
write, and once more before the new board shows (`apply-arrival.ts`). Nothing waits for a
turn either: a pick or a session join that is on its way, or starts meanwhile, wins.

**The setting** is Settings › Board › "Switch boards when I'm at another gym", on by
default (`switchBoardsAtGyms`). Off, the board never changes by itself and no picker
opens. The card stays.

A board the app switched them to by itself is not followed for them
(`use-active-board-follow-heal.ts`) and not recorded as opened (`BoardOpenRecorder`), so it
doesn't move up in Your boards: nobody chose it. That holds until they pick a board
themselves. **Switch** on the card is such a pick, so it is recorded at once, and followed
as after a pick in the picker, without a message, once Undo is over. Followed any sooner, Undo would leave it behind in
Your boards.

## When it listens

Once each time the app opens or returns from the background, after the first
paint, for at most 15 seconds. All of these must hold, and are read again right
before the radio starts:

- signed in and known who as, launch finished, feature flags resolved, and neither
  `gym-arrival-kill` nor `picker-auto-scan-kill` on;
- Bluetooth **already allowed**;
- no session, and no stored one that may still come back. `sessionId` is null for
  a moment at launch and stays null offline, so `sessionAuthorityReady` decides;
- no board connected or connecting: Quantum, and a spray wall's WLED lights over
  Wi-Fi or Bluetooth, included;
- the app is on screen. iOS `inactive` (Control Center) holds a start but doesn't
  end a scan;
- 30 seconds since the last scan nobody asked for, the board picker's included. A
  quick hop out of the app and back reads the last scan again instead, unless the
  climber signed out or in since;

**It never prompts.** iOS is read with `readBluetoothAuthorization()`, which
creates no Bluetooth manager, and Android with `PermissionsAndroid.check`. Never
asked, denied, a failed read, and an old iOS binary that can't read it all mean no
scan. With Bluetooth off it ends without a word or an event from the app. On iOS the
radio is read first, from the manager the app already has at launch
(`boardBleNative.isAvailable()`), and ble-plx isn't touched when it is off or the
read fails. That should keep iOS's own "Turn On Bluetooth" alert away, and is still
[to be checked on a phone](#what-only-a-real-phone-can-show).

Every other scan takes the radio from it; see "Who gets the radio" in
[12-bluetooth](../mobile/screens/12-bluetooth.md). It ends when it hears the
climber's own board, usually before any lookup.

What it hears is looked up with `fetchBoardsForObservedSerials`: one request for a
burst of boxes, at most 20 serials, only boxes whose name says their board type,
and never with request cards. Without signal, a box this phone has connected to
before is still named. The first answer waits 2 seconds after the first box, so
the strongest isn't simply the first.

That first answer is a guess. A finding is **settled** once the scan has listened
for 5 seconds or more, still running or ended, every box heard has been looked up,
and no [position](#boards-with-no-serial) is being read for a box with no serial.
Until then it may show the card, and nothing may act on its `switch` or `ask`. A box
heard later unsettles it until the lookup answers, and so does the next opening. Two
cases never settle: a scan cut short before 5 seconds (another scan took the radio),
and a serial in range that nobody looked up and this phone doesn't know. The lookup asks
about the strongest 20, and about none when it fails.

## Boards with no serial

An ordinary MoonBoard, and a box that says only its make, can't be looked up. Their
gym can, by position (`use-arrival-gps.ts`, `arrival-gyms.ts`).

**It never prompts.** The position is read with `requestIfAllowed()`, which reads the
permission and stops unless location is already allowed. Android has a second dialog,
"turn on location accuracy", that an app *with* the permission can set off; this read
turns it off (`mayShowSettingsDialog: false`) and fails instead. The last-known
position is never used.

When it is read, at most once a scan:

- **A box with no serial** was heard that this phone doesn't know, once the first
  answer is due (2 seconds). If the climber's own board has answered by then, nothing
  is read.
- **No board was named** by a scan of 5 seconds or more. This gives a card at most.

What is then asked of the server, only for a position good to 100 m and under a
minute old:

1. `searchBoards`, 150 m around it.
2. `gymBoards` for each gym it names, the nearest four at most. The search leaves out
   boards whose own place is hidden, and a gym's list doesn't.

A list counts as whole when it was read and holds every board the search found there.
Otherwise nothing is "the only one of its type", and the result is a card. The same
goes when the box may be another board of that type:

- a wall in reach that is at no gym;
- **one of the climber's own or followed boards that isn't at a gym in reach, unless its
  position says it is more than 150 m away.** No position says nothing, and a [rounded
  pin](#rounded-pins) must be more than 950 m away. Without this rule a climber with a
  MoonBoard at home, next to a gym that lists one, would be switched to the gym's. So for
  anybody with an own or followed MoonBoard that has no position, a MoonBoard box means a
  card at every gym, never a switch;
- a board at the gym that a feature flag hides. It is counted, and never offered.

It is also a card when only a [rounded pin](#rounded-pins) puts the gym in reach: that
may be a stranger's home wall, streets away. One exact pin in reach, the gym's or any
board's there, is enough to say the climber is at the gym.

**What nobody can check:** a gym's private or unlisted boards. `gymBoards` gives them
to the gym's staff only, and doesn't say that there are any. So a second board of the
type that the climber can't see goes unnoticed, and the one they can see is taken for
the only one. On 2027-01-02 that was 16 of the 4,632 pairs of a listed gym and a board
type with one listed board.

With no box heard, the server gets **one search a visit**. An answer is kept in memory
and used again within 75 m of where it was asked, for 4 hours, also when it found no
gym. Where a visit already runs, nothing is asked and the visit carries on. So after
the app was closed and opened again during a visit, a position alone brings no card
back.

What a serial found is published without waiting for a position, and when every box
heard has a serial it settles without one too. With a box that has none beside it, the
finding stays unsettled until the position has its answer: if that box is at the same
gym, the `switch` becomes an `ask`.

So both steps have a limit: **8 seconds** for the phone to say whether location is
allowed and give a position, then 8 for the server. After either, it is as if there
were no position, and the next scan tries again. What comes in late is ignored. Other
screens that ask for a position have no limit. A session, a connect, a kill switch or
sign-out calls it off.

### Rounded pins

The server shows a home wall's position to two decimals, and the wall can be up to 800 m
from that pin. The app isn't told which pins those are, so every pin with two decimals or
fewer on both coordinates is read as one. It can put a place on the card. It never
proves that the climber is there, and it proves that two places are more than 150 m apart
only when the pins are 950 m apart, or 1,750 m when both are rounded.

A few real gyms have such a pin too: ones a climber listed with no street address, and
ones whose source gave two decimals. A box with no serial gets the card there, not the
switch. On 2027-01-02 that was about 57 of the 3,114 pairs of a listed gym with a
position and a board type it has one listed board of. Three climbers or more had logged
a climb at 5 of them, and at 483 of all the pairs.

## What counts as being there

`decideArrival` (`arrival-decision.ts`) is a pure function, and each row is a test.

| Evidence | Result |
| --- | --- |
| The active board is heard | `none`, and the scan ends |
| At the active board's gym, or within 150 m of it (a duplicate listing) | `card` at most |
| One board elsewhere, heard by its serial or a box this phone has used | `switch` |
| A box with no serial, and a position within 150 m of a gym (100 m accuracy or better, under a minute old), with one board of that type in reach | `switch` |
| The same, but a gym's list isn't known in full, or the box may be another board of that type (a wall at no gym, a board of the climber's own or followed that nothing places elsewhere, one a flag hides), or only a rounded pin puts a gym with that type in reach | `card` |
| The gym's Wi-Fi, and one board fits | `switch` |
| Several boards fit | `ask` |
| A position alone, one gym within 150 m | `card` |
| A position alone, several gyms | `none` |
| A position alone, within 150 m of the active board or its gym | `none` |
| A private board's stub, which has no uuid | `none` |

`switch` and `ask` also show the card. They say what happens when the climber
[ignores it](#what-the-climber-sees). `card` never leads to either. Nothing supplies Wi-Fi yet.

A `switch` or `ask` becomes a `card` when:

- the active board and the gym found don't **both** have a position, surely more than
  150 m apart ([rounded pins](#rounded-pins) need more), whatever was heard. Otherwise
  the gym found may be a duplicate listing of the one the climber is on;
- the position is within 150 m of the active board or its gym, whatever was heard;
- the climber has no active board, or nobody knows where it is. A cold start reads
  a trimmed copy with no name, gym or position. The climber's own list of boards
  fills it in, and otherwise the app waits for the board's own read;
- the board found is at no gym (a home wall);
- the climber has undone a switch to one of the boards found, at this gym, on any
  earlier visit.

## Visits

A visit is one stay at a gym. It ends 4 hours after the gym was last detected, or
when another gym is detected. The ✕ on the card, Undo, and a board the climber
picks themselves silence it: no more card and no switch.

An Undo outlasts the visit. That board at that gym gets a card at most from then
on, until the climber picks the board themselves. The phone remembers the last 50.

Both are kept in MMKV (`boardsesh-gym-arrival-v1`), with the id of the board a switch
last put them on, stamped with the account. So they survive a restart, go at sign-out
and are never read for anybody else.

## The store

`arrival-store.ts`. The runtime is its only writer. Readers pass the signed-in
climber's id (`useViewerUserId()`) and get `null` for anybody else's finding.

| For | Call |
| --- | --- |
| Drawing the card | `useArrival(userId)`: `null`, or `{ outcome, board or boards, evidence, place, detectedAt, settled, userId }` |
| Deciding at a tap | `getArrival(userId)`. Switch or ask only when `settled` is true |
| ✕ | `dismissArrival()` |
| Right before the app switches by itself | `markBoundByArrival({ userId, board })`. `isBoundByArrival(userId, uuid)` then says that nobody chose this board. Call what it returns if nothing came of it |
| Undo after a switch | `noteArrivalUndone({ userId, place, board, boundBefore })`. Silences the visit too |
| Any screen where the climber picks a board, and Switch on the card | `noteExplicitBoardPick(board)`. Takes back an Undo of that board, and ends the Undo on screen. Use `usePickActiveBoard()` in place of `useSetActiveBoard()`, which calls it before the write |
| Whether the climber is at a gym now | `getArrivalVisit(userId)`: the place, and what silenced it |

Acting on a finding is the runtime's (`use-arrival-actions.ts`), and goes through
`arrival-actions.ts`: `actOnArrival('home')` before Climbs opens, which gives `null` when
there is nothing to do, and `takeArrivalBoard(arrival, board)` for Switch.

What is not a pick: a session join, a new angle or name, and the board Home works out by
itself. Connecting to another board than the active one asks first, and a yes to switching
is a pick.

A finding goes when a board connects, a session starts, the active board becomes
the one found, or a later scan listens for 5 seconds and finds nothing. It goes
when the runtime unmounts: sign-out, another account, a kill switch. And nobody is
given one over 5 minutes old, counted from the scan.

`clearArrival()` at sign-out also closes the store, because a scan can still be
finishing, or starting, until the sign-out is done. It opens again when the runtime
mounts, or, if the runtime never went away, with the first scan that starts after a
new sign-in.

## Privacy and analytics

What a lookup tells the phone, and what the phone keeps, is in
[privacy](privacy.md#what-a-serial-tells-a-climber-nearby).

`Gym Arrival Found { evidence, outcome }` goes once per visit and finding. The scan
itself reports as `Board Quickstart Scan Finished` with `trigger: 'app_open'`, how
it ended and three counts, for 10% of sessions
([event sampling](../analytics/event-sampling.md)). What came of it:

| Event | When |
| --- | --- |
| `Gym Arrival Card Shown { evidence, outcome, surface }` | The card stood there for half a second with its screen in front. Once an app opening, on Home and above the climbs each |
| `Gym Arrival Switched { evidence, surface }` | Switch, or a board that fits picked on the card or in the picker (`surface: 'sheet'`) |
| `Gym Arrival Dismissed { evidence, surface }` | ✕, or the picker closed without a pick (`surface: 'sheet'`) |
| `Gym Arrival Auto Switched { evidence }` | The board changed on the way into Climbs |
| `Gym Arrival Asked { evidence }` | The picker opened on the way into Climbs |
| `Gym Arrival Undone { evidence, automatic }` | Undo. `automatic` is false after Switch on the card |

**The number to watch** is `Gym Arrival Undone` with `automatic` over `Gym Arrival Auto
Switched`. Above 1 in 10, automatic switching goes off and the card stays.

None of them carries a serial, a Bluetooth id, a device name, a raw advertisement, a
position, a gym or a board. A scan the climber starts in the board picker does send
Bluetooth evidence.

The position goes to the server in `searchBoards`, as it does when the climber looks
for gyms near them, and nowhere else. It is never stored, logged or reported, and is
kept out of React Query, whose keys outlive the read. An error report names the
request that failed, not what it carried.

## What only a real phone can show

- No system dialog on open with Bluetooth never asked or denied.
- **iOS with Bluetooth off: untested.** iOS has a "Turn On Bluetooth" alert of its
  own, which it may show when an app creates a Bluetooth manager with the radio
  off. An app opts out with `CBCentralManagerOptionShowPowerAlertKey`, and neither
  of ours sets it. One manager is created at every launch already, once Bluetooth
  has been allowed or denied: `BoardBleModule`'s `OnCreate` touches
  `BoardBleManager.shared`, which needs it for state restoration. So an alert at
  launch is not new. The scan must not add a second one: it asks that first manager
  whether the radio is on, and creates ble-plx's only then. But a radio that hasn't
  reported yet, or is resetting, reads as on, so right after launch the scan may
  still create ble-plx's manager with Bluetooth off. Check a cold start and a
  return to the app, both with Bluetooth off.
- A tap on the lightbulb in the middle of the scan, on both platforms. On iOS the
  connect uses a second Bluetooth manager beside ble-plx's.
- No dialog on open with location never asked, denied, allowed once, approximate only
  (iOS 14 and Android 12 up), or allowed with the phone's location switched off. The
  last one on Android is the accuracy dialog.
- How good and how quick a position is indoors. Worse than 100 m finds nothing.
- Whether a MoonBoard box keeps advertising while somebody uses it. If not, a busy
  MoonBoard is missed.
- Launch time, and battery over a day of opening the app often.
