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

- signed in, launch finished, feature flags resolved, and neither
  `gym-arrival-kill` nor `picker-auto-scan-kill` on;
- Bluetooth **already allowed**;
- no session, and no stored one that may still come back. `sessionId` is null for
  a moment at launch and stays null offline, so `sessionAuthorityReady` decides;
- no board connected or connecting, Quantum included;
- the app is on screen. iOS `inactive` (Control Center) holds a start but doesn't
  end a scan;
- 30 seconds since the last scan nobody asked for, the board picker's included. A
  quick hop out of the app and back reads the last scan again instead.

**It never prompts.** iOS is read with `readBluetoothAuthorization()`, which
creates no Bluetooth manager, and Android with `PermissionsAndroid.check`. Never
asked, denied, a failed read, and an old iOS binary that can't read it all mean no
scan. With Bluetooth off it ends without a word or an event.

Every other scan takes the radio from it; see "Who gets the radio" in
[12-bluetooth](../mobile/screens/12-bluetooth.md). It ends when it hears the
climber's own board, usually before any lookup.

What it hears is looked up with `fetchBoardsForObservedSerials`: one request for a
burst of boxes, at most 20 serials, only boxes whose name says their board type,
and never with request cards. Without signal, a box this phone has connected to
before is still named. The first answer waits 2 seconds after the first box, so
the strongest isn't simply the first.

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

- the climber has no active board, or nobody knows where it is. A cold start reads
  a trimmed copy with no name, gym or position. The climber's own list of boards
  fills it in, and otherwise the app waits for the board's own read;
- the board is at no gym (a home wall);
- Climbs is open and its list has been scrolled or tapped.

Two gyms with no position on either listing count as two gyms.

## Visits

A visit is one stay at a gym. It ends 4 hours after the gym was last detected, or
when another gym is detected. The ✕ on the card, Undo, and a board the climber
picks themselves silence it: no more card and no switch. It is kept in MMKV
(`boardsesh-gym-arrival-v1`), so it survives a restart, and goes at sign-out.

## The store

`arrival-store.ts`. The runtime is its only writer.

| For | Call |
| --- | --- |
| Drawing the card | `useArrival()`: `null`, or `{ outcome, board or boards, evidence, place, detectedAt }` |
| Deciding at a tap | `getArrival()` |
| ✕ and Undo | `dismissArrival()` |
| Any screen where the climber picks a board, and Switch on the card | `noteExplicitBoardPick()` |
| Whether the climber is at a gym now | `getArrivalVisit()`: the place, and what silenced it |

A finding goes when a board connects, a session starts, the active board becomes
the one found, or a later scan listens for 5 seconds and finds nothing. It also
goes on the next opening once it is over 5 minutes old.

## Privacy and analytics

What a lookup tells the phone, and what the phone keeps, is in
[privacy](privacy.md#what-a-serial-tells-a-climber-nearby).

`Gym Arrival Found { evidence, outcome }` goes once per visit and finding. The scan
itself reports as `Board Quickstart Scan Finished` with `trigger: 'app_open'`.
Neither carries a serial, a Bluetooth id, a position, a gym or a board.

## What only a real phone can show

- No system dialog on open with Bluetooth never asked, denied, or off. iOS has an
  alert of its own for "Bluetooth is off", which ble-plx is not set to show.
- A tap on the lightbulb in the middle of the scan, on both platforms. On iOS the
  connect uses a second Bluetooth manager beside ble-plx's.
- Whether a MoonBoard box keeps advertising while somebody uses it. If not, a busy
  MoonBoard is missed.
- Launch time, and battery over a day of opening the app often.
