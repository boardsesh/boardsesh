# Gym arrival

When a climber opens the app at another gym, the app should end up on that gym's
board. This page covers the part that works out where they are. It shows nothing
and changes no board yet: the card, the switch and Undo come next, then position
for boards with no serial.

Code: `packages/mobile/src/lib/gym-arrival/`, mounted as `ArrivalRuntime` in
`src/components/queue-control/QueueRuntimes.tsx`.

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
for 5 seconds or more, still running or ended, and every box heard has been looked
up. Until then it may show the card, and nothing may act on its `switch` or `ask`.
A box heard later unsettles it until the lookup answers, and so does the next
opening. Two cases never settle: a scan cut short before 5 seconds (another scan
took the radio), and a serial in range that nobody looked up and this phone
doesn't know. The lookup asks about the strongest 20, and about none when it fails.

## What counts as being there

`decideArrival` (`arrival-decision.ts`) is a pure function, and each row is a test.

| Evidence | Result |
| --- | --- |
| The active board is heard | `none`, and the scan ends |
| At the active board's gym, or within 150 m of it (a duplicate listing) | `card` at most |
| One board elsewhere, heard by its serial or a box this phone has used | `switch` |
| A box with no serial, and a position within 150 m of a gym (100 m accuracy or better, under a minute old) with one board of that type | `switch` |
| The gym's Wi-Fi, and one board fits | `switch` |
| Several boards fit | `ask` |
| A position alone | `card` |
| A private board's stub, which has no uuid | `none` |

`switch` and `ask` also show the card. They say what happens when the climber
ignores it and presses Climb, or opens Climbs any other way. `card` never leads to
either. Nothing supplies a position or Wi-Fi yet.

A `switch` or `ask` becomes a `card` when:

- the active board and the gym found don't **both** have a position, more than 150 m
  apart. With one missing, the gym found may be a duplicate listing of the one the
  climber is on;
- the climber has no active board, or nobody knows where it is. A cold start reads
  a trimmed copy with no name, gym or position. The climber's own list of boards
  fills it in, and otherwise the app waits for the board's own read;
- the board found is at no gym (a home wall);
- the climber has undone a switch to one of the boards found, at this gym, on any
  earlier visit;
- Climbs is open and its list has been scrolled or tapped.

## Visits

A visit is one stay at a gym. It ends 4 hours after the gym was last detected, or
when another gym is detected. The ✕ on the card, Undo, and a board the climber
picks themselves silence it: no more card and no switch.

An Undo outlasts the visit. That board at that gym gets a card at most from then
on, until the climber picks the board themselves. The phone remembers the last 50.

Both are kept in MMKV (`boardsesh-gym-arrival-v1`), stamped with the account, so
they survive a restart, go at sign-out and are never read for anybody else.

## The store

`arrival-store.ts`. The runtime is its only writer. Readers pass the signed-in
climber's id (`useViewerUserId()`) and get `null` for anybody else's finding.

| For | Call |
| --- | --- |
| Drawing the card | `useArrival(userId)`: `null`, or `{ outcome, board or boards, evidence, place, detectedAt, settled, userId }` |
| Deciding at a tap | `getArrival(userId)`. Switch or ask only when `settled` is true |
| ✕ | `dismissArrival()` |
| Undo after a switch | `noteArrivalUndone({ userId, place, board })`, which the arrival that was switched from fits. Silences the visit too |
| Any screen where the climber picks a board, and Switch on the card | `noteExplicitBoardPick(board)`. Takes back an Undo of that board |
| Whether the climber is at a gym now | `getArrivalVisit(userId)`: the place, and what silenced it |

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
([event sampling](../analytics/event-sampling.md)). Neither carries a serial, a
Bluetooth id, a device name, a raw advertisement, a position, a gym or a board. A
scan the climber starts in the board picker does send Bluetooth evidence.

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
- Whether a MoonBoard box keeps advertising while somebody uses it. If not, a busy
  MoonBoard is missed.
- Launch time, and battery over a day of opening the app often.
