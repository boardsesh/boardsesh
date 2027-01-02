# Mobile Bluetooth integration

`packages/mobile/src/lib/ble/use-board-bluetooth.ts` owns adapter generations and
transport lifetimes. `packages/mobile/src/providers/bluetooth-provider.tsx`
coordinates board identity, presence, lighting, and native background control.
The device picker and controls are `DevicePickerSheet` and `BleControlSheet`
under `packages/mobile/src/components/ble/`.

iOS uses the native adapter/background writer when the module is present and
supports the board's required write mode. If the module is missing, or the
running binary cannot serve an acknowledged-write board such as Woods,
`createBluetoothAdapter` falls back to `RNBleAdapter` (ble-plx). Android uses
ble-plx. Browser-specific implementations follow the platform forks. The app does not use
the retired Next.js Web Bluetooth provider or Capacitor device dialog.

## Connection ownership

A connection handle captures its board configuration and adapter generation.
Delayed board resolution may attach a saved board ID only to that live generation;
a stale callback cannot release or configure a replacement link. Initial writes
can fail before the connected UI appears and still end that transport lifetime.
See [board connection holder](../../boards/board-connection-holder.md) for driving,
reconnection memory, explicit hang-up, and wall confirmation.

On iOS the foreground app can retry the selected controller once without
reopening the picker. On builds with `connectPreparedBoardFirstAttempt`, the
first attempt gets four seconds for CoreBluetooth to report a link when a
retry is available. That clock starts at the native connect, after selection
and any previous cancellation. Once the link arrives, service and write
characteristic discovery share the original eight seconds from connect.
Retries and calls without a retry keep the full eight seconds.

If the selected link drops before it can write, the native manager fails the
pending request immediately. This terminal callback already closed the link,
so the manager skips a second cancellation and the usual connected-board
disconnect event. A silent timeout still waits for cancellation to settle
before CoreBluetooth can start a retry on the same controller.

Swift consumes the preparation token on failure. For a timeout or setup drop
the retry stages the same board configuration with a fresh token. It must
start within 12 seconds of the first request. A new preparation or adoption,
a different active board, sign-out or disconnect prevents the retry. It never
repeats a climb selection or LED write. Older prepared-connection builds
retry only the original timeout. Builds without preparation keep one attempt.

**Browser connection errors:** Expo web uses the rendered Material guidance
dialog for failed connections; React Native's `Alert` does not render on web.
Blocked permissions and disabled Web Bluetooth (including Brave) show browser
settings guidance with selectable text. Brave users can enable Web Bluetooth at
`brave://flags/#brave-web-bluetooth-api` and restart the browser. Missing adapters,
services and other failures show their own guidance. Close the dialog and tap
connect again after resolving the problem; the dialog does not start another
connection automatically. The transport still retries eligible GATT handshake
failures once. Only an explicit picker cancellation stays silent.

Chromium uses `NotFoundError` for both cancellation and disabled APIs, denied
scan permission, missing adapters and missing services. The shared classifier
checks the message as well as the name: blocked access is `permission_denied`
(warning-level connection failure), not a `Bluetooth Connection Cancelled` event.

## Picker identity and reconnect

A resolved controller also carries its saved board UUID. Two known,
nonempty UUIDs must agree even when the board type, layout, size and normalized
hold sets are identical (#5430). Missing or anonymous UUIDs retain the existing
configuration-only comparison. A different saved board opens the existing choice
instead of selecting the device immediately, with copy explaining which board's
wall feed receives the climbs; a saved board's name is used when available.
Cancel leaves the picker open, Connect anyway remains an explicit override, and
Switch selects the resolved board before reconnecting to the chosen serial.
Recorded mappings are fetched through `GetBoard`, and the returned canonical UUID
and configuration control the hop. Reconnect waits for that UUID, board type,
layout, size and normalized hold sets to reach the provider, including a change
that affects only the UUID or hold sets. The one-shot still expires and fires once.

Two brands can use the same serial number. The picker checks the advertised
board type before showing a saved name or preview. On selection it retries a
conflicting lookup with the chosen controller's type. A controller advertising
another type cannot reconnect automatically, even with a matching serial or
remembered device ID. If the lookup times out or no record exists, the picker
still asks before connecting to a different type. Only Cancel and Connect
anyway are available without a known setup to switch to.

Connecting to a known board sorts each controller into one of three groups
(`classifyPickerDevice`). **Target**: its serial resolves to that exact board
UUID, or nothing on record names its board and it is the box this phone
remembers for that board by BLE device id (`PickerBoardTarget.rememberedDeviceId`:
a MoonBoard or a serial-less Kilter-built box, unless a hang-up's 10 minutes
ran out). **Other**: its serial resolves to a different board, or its advertised
board type is not the target's, since Kilter and Tension serial numbers can
overlap. **Unknown**: nothing says either way, which covers every stock
MoonBoard and every bare-name Kilter or Tension box this phone doesn't remember
(they advertise no serial), a serial nobody has recorded, and a recording that
names no board.

The picker immediately lists every discovered controller, even during a
saved-board search. The saved board comes first, followed by unidentified
controllers and then other boards. Each group sorts by signal strength.
Without a saved target, the whole list sorts by signal strength. Serial
lookups can move rows between groups without hiding or selecting them.

That sorting stops 1.5 s after the first row shows (`SCAN_ORDER_SETTLE_MS` in
`use-steady-scan-order.ts`), so rows don't swap under a finger (#9475). From
then on a row keeps its place whatever its signal does: only its bars move. A
controller heard later joins the end of the list. One move is left: when a
lookup names a box as the saved board, that row goes to the top. A list that
empties, or leaves the screen, sorts afresh. The timer pairing sheet follows the
same rule. Hearing one more controller starts a new serial lookup; the names
already found stay up until it answers (`useResolvedBleDeviceBoards`).

A foreground reconnect can automatically pick the remembered serial or
device ID for up to 10 seconds. Tapping any row ends automatic selection
before the serial lookup or confirmation starts. A late match stays available
to pick alongside the other rows, including after cancelling a warning.
"Your selected board was not found" shows only once the scan finishes and
every controller heard belongs to another board. That is
distinct from an empty scan, so it does not trigger location-permission or
no-lights advice. `BLE Picker Devices Resolved` counts the three groups as
`targetMatchedDevices`, `targetUnknownDevices` and `targetOtherDevices`. It
counts by serial resolution alone, so a box the sheet lists in the target group
because this phone remembers it by id still counts where its serial puts it.

**Tips while the scan runs.** "Don't see your board?" and its tips come in 5 s
into the scan (`SCAN_TIPS_DELAY_MS` in `lib/ble/scan-tips.ts`), while the scan
goes on, instead of after the 30 s scan ends empty. They show when the scan
hears nothing or hears only controllers known to belong to other boards.
An unknown box may be the climber's. A MoonBoard or a
Kilter-built box has nothing but its BLE id to tell it apart, a serial is
recorded only on a connect (so the first Boardsesh connect at a board lists its
box as unknown), and a box whose serial lookup is still out is unknown until the
reply lands. A same-type neighbour with an unrecorded serial therefore keeps the
tips off too; that is the rarer case. They stay once the scan ends and go as
soon as a possible match appears. During automatic reconnect, the list fills immediately and the tips wait
until auto-selection ends. Each tip gets one line in this order, starting with
power, followed by distance, Bluetooth and another phone. On a MoonBoard (the target's
board, or the active board) another phone comes second, in its own wording: an
older box can keep the first phone until it is switched off and on. The Android
location hints replace the tips from the same 5 s, but only when nothing at all
was heard; once location is sorted their copy asks for a fresh connect, so Scan
again comes with it while the scan still runs. "Browse for now" comes with
the tips: above them when nothing is listed, so it shows without dragging the
sheet up, and under them at the foot of a list. It closes the picker without
connecting, so the climber keeps picking climbs as previews. It is not "This wall
has no lights", which still shows only after an empty scan and takes the wall
with no Bluetooth. `BLE Picker Devices
Resolved` carries `tipsShownAtMs` and `browsedForNow`. The sheet opens at a
medium detent, so the hints never sit pinned under the rest: with boards listed
they are the list's footer, and with none the state above them ("No boards
found" or the spinner) sits at the top of the sheet and scrolls with them. Never
centre that state: Android lays the body out for the full sheet even at half
height, which put the spinner below the fold (#9015). The `/boards` Bluetooth
quickstart sheet showed the same tips until the picker's In range slot replaced
it in 2026-11. The picker shows no tips: a scan that heard nothing draws nothing
at the top (no "No boards in range" line and no Scan again; the next shelf leads),
except where Android is plausibly withholding the results
(`useAndroidScanLocationHint`): a binary built before the manifest
change gets the location grant, and Android 6 to 11 with Location off gets the
switch, each rescanning once it works. A radio the scan could not read
(`unknown`) says "Couldn't reach Bluetooth" with Scan again, never "Turn on
Bluetooth".

**Android 12 and newer without location.** Until early 2027 the app promised
Android (`neverForLocation` on `BLUETOOTH_SCAN`) that no scan tells where the
phone is. Android then needs no location for a scan, and drops every beacon
before the app sees it. `plugins/with-android-bluetooth-feature.js` takes the
promise off, with `tools:remove` because react-native-ble-plx declares it in its
own manifest. A build without it may scan only with precise location allowed and
Location switched on; ble-plx fails the scan at once otherwise. So there are
three ways to a board (`lib/ble/android-scan-access.ts`):

1. Precise location allowed and Location on: scan, as everywhere else.
2. Not allowed to scan, but this phone connected to the board before: connect to
   its address with no scan (`known-device-addresses-store.ts`, recorded on every
   Android connect, cleared on sign-out). A box that doesn't answer in 6 s, or
   changed its address, opens the third way without another tap. The bulb in the
   notification has no third way, so there the address gets the usual 12 s. A
   serial-less box whose name was never kept skips this: the name carries the LED
   encoding. MoonBoards don't need one.
3. Otherwise the picker says why Android wants location and offers Allow location
   or Android's own device list (`modules/companion-pairing`, over
   `CompanionDeviceManager`). The system scans for that list, so it needs no
   location permission, but it does need Location switched on. Saying no to
   location, or allowing only the approximate one, opens the list. A pick there
   joins the picker and counts as a tap on its row, wrong-board check included.
   A pick in the board picker's In range slot only says which board the climber is
   at, so for 10 minutes the next connect lists that box
   (`recent-system-list-pick.ts`) and a tap there connects it. Closing the picker
   calls off a list Android has yet to open (up to 20 s on Android 12). Each pick
   leaves a companion device on the phone; the next pick removes all but the
   boxes the app remembers.

Nothing asks for location before a tap, and no scan that starts by itself runs
while Android wants it (`SilentScanPermission` `needs_location`). The bulb in the
session notification goes to a known address even when a scan is allowed, because
"While using the app" doesn't reach a scan with the app off screen. Quantum, the
rest timer and Spraywall lights take the same three ways. The rest timer and a
lit climb connect by themselves, so they only ever use a known address and never
ask. The bug report's list of nearby advertisements stays empty.

Which build is running comes from `isScanNeverForLocation()`, a native read of
the installed app's manifest. It is null on iOS, on Android 11 and older, and in
a binary without the module, and those scan as they always have. On Android 12
and newer with the module, a read that fails counts as needing location.

**Bluetooth off or not allowed in the picker.** Over 60 days 333 climbers reached
the picker with the radio off and 67 with the permission blocked, so the off line
leads with the fix (`bluetooth-radio.ts`). On Android it says "Bluetooth is off."
with Turn on Bluetooth, which opens the system's own enable dialog
(`ACTION_REQUEST_ENABLE` through `Linking.sendIntent`, JS only). If that can't open
it tries the Bluetooth settings page, then the app's settings page. A radio
already on just scans. When the app comes back from the dialog it reads the radio
once and scans if it is on, whatever the auto-scan switch says. iOS has no way to
turn the radio on, so the line points at Control Center and keeps Scan again.
While the line shows and auto-scan is on, the radio being on (a report, or one
read right after subscribing) starts one scan by itself (`watchBluetoothPoweredOn`),
reported as `trigger = 'picker_tap'` because the trigger type lives in
`lib/ble/use-board-scan.ts`. Never after a pick until the next tap, and a start
held for the app is dropped once the radio came on over 60 s ago. The Continue
card that asks for the permission has Not now. After it the card is one line,
"Boardsesh needs Bluetooth to light climbs on the wall." with Allow Bluetooth, for
good (`pickerBluetoothNotNow`, per device): it never goes away, because a board
can't be lit without Bluetooth. An Android "Don't allow" shows that same line
until the picker closes. The second one, after which Android shows no more
dialogs, goes straight to "Allow Bluetooth in Settings" with Open Settings:
`requestBleRuntimePermissionStatus` reads whether the climber had refused before
(`shouldShowRequestPermissionRationale`) right before it asks.

**A serial nobody saved.** The unknown-setup row keeps, per board type, every
heard serial no saved board answers for and the count of bare-name boxes of that
type. "It's my own board" hands the builder a serial (`/boards/create?serial=`)
only when the lookup has answered every serial heard, exactly one box of the type
was heard (one unsaved serial, no bare-name box) and the scan listened at least
5 s (`builderSerialForRow`). The builder fills the field only when the picker just
offered that serial for that same `presetBoardType` (`heard-serial-offer.ts`, 10
minutes), so a link naming a serial by itself opens with the field empty. The
form says "Serial 751737, from the box in front of you." above the fold, with
Change opening More options, and moving the board type off the one it was heard
as clears it. The builder's own foreign-serial and serial-reuse checks run on a
filled serial as on a typed one. MoonBoards and bare-name boxes advertise no
serial and keep the 10-minute box hold (`pending-board-recognition.ts`).

What the scan hears leads the picker's top only 3 s after it first hears
anything (or once it ends; the permission prompt and a start waiting on the
radio don't count), and only once the serial lookup has named everything heard
so far. What it led with then stays until its results leave the screen (a new
scan, or a phone that links to a board): one gym never gives way to another,
At {gym} never turns back into a hero, and walls heard or listed later join the
end of At {gym} instead of moving the rows above them. A hero has one way out:
At {its own gym}, once a second wall there is named, however many walls another
gym has (`use-steady-picker-top.ts`, `decisionAtDrawnTop`). The hero says "In
front of you" while no box is heard louder, "Nearby" otherwise, from what the
scan hears now.

**A friend's private board in range.** The In range slot's serial lookup asks
for request cards (`GetObservedBoardSerialMatchesWithRequestCards`, `requestCards`
on `useBoardsBySerialNumbers`); the device picker and every other caller use the
lookup without them, so they spend none of the climber's caps. A signed-in
climber at an Invite-only home board they can't open, shown to friends, whose
owner they follow and who follows them back (the board is in their Friends'
boards), gets
the same anonymous stub as before plus a card, which `fetchBoardsForObservedSerials`
puts on that stub (`requestCard`, read with `requestCardOf` in
`src/lib/boards/in-range-request-card.ts`). A card on a board with a uuid, or of
another board type, is ignored. The hero then reads "Sam's board is here"
(`mobile.inRange.friendBoardHere`, or "A climber's board is here" with no name),
the board and its angle under it, and Ask to climb, or Requested once they asked,
in place of Climb here. The card's name is the board type, never the board's own
name, so the hero titles it by its owner. Nothing is drawn over the art. The tap is not a pick: the
scan goes on, nothing is bound, and `useFriendBoardAction` opens the same sheet
as the Friends' boards shelf. After an ask or a cancel the serial lookup is read
again, so the button follows the server. A backend without the cards (this
bundle shipped first, or it was rolled back) rejects the document with
`GRAPHQL_VALIDATION_FAILED`; the lookup then asks once more without them, so In
range keeps finding own and gym boards. Over the caps (10 boards an hour, 15 a
UTC day, 40 in 30 days), while the server's Redis is down, for an account under
7 days old or without a verified email, for a climber who is not the owner's
friend (a one-way follow either way), signed out, or on an Unlisted or Only me
board, the stub draws exactly as before. A friend can open a Followers board, so
it shows as itself and never as a card. What
the server reveals and why is in
[privacy](../../product/privacy.md#what-a-serial-tells-a-climber-nearby). The scan
itself is unchanged.

**The scan on app open.** When the app opens or returns, a signed-in climber's
phone listens for up to 15 s and works out which gym they are at
([gym-arrival](../../product/gym-arrival.md)). Nothing on screen shows it. It is
`useBoardScan` with the trigger `app_open`, which never asks for Bluetooth
(`read-silent-scan-permission.ts`) and never says Bluetooth is off. On Android it
listens in balanced mode, a quarter of the time, where a scan somebody waits on
listens all of it (`scan-options.ts`).

**Who gets the radio** (`ble-scan-slot.ts`). ble-plx runs one scan at a time, and
the slot says whose it is:

| Scan | Takes the radio from |
| --- | --- |
| Android connect, Quantum connect (`quantum-scan-ownership.ts`) | everything |
| iOS connect (`native-ios-adapter.ts`, on a radio stack of its own) | the picker and the app-open scan; it runs beside the rest |
| Rest timer, WLED, recon | the picker and the app-open scan; fails as busy behind the others |
| Board picker's In range slot | the app-open scan only |
| App open | nothing |

The picker and the app-open scan share one 30 s cooldown (`recent-board-scan.ts`),
under Android's 5 scan starts per 30 s. The app-open scan waits out both. The
picker waits out only its own: opened within 30 s of an app-open scan that heard
a board and listened at least 5 s, it shows that scan's boards as if its own scan had just ended;
otherwise it scans as on any open.

**Remembered boards.** A connect remembers the box for the board in view: by
serial for Aurora boxes, by BLE device id for a MoonBoard or a serial-less
Kilter-built box named for that board type (`Kilter Board`, `isKilterBuiltBox`).
The next tap on the bulb searches for it while listing every nearby board. A drop, a config switch and Disconnect Bluetooth when
driving ends keep it with no limit. A hang-up keeps it for 10 minutes, then it
is forgotten, the iOS native pairing included, unless the Lock Screen bulb
already reconnected it: that link is kept and the board is remembered again.
That pairing, which lets the Lock Screen bulb reconnect, goes sooner when the
route moves to another board.
A hang-up after a wrong-box connect, and a sign-out, forget it at once. The rules and their reasons are in
`docs/boards/board-connection-holder.md`.

The `device-picker--first-connection`, `device-picker--all-boards` and
`device-picker--target-missing` stories cover the first connection,
a reconnect and a missing Kilter respectively. They use a stronger Tension
signal to verify that every row remains visible in the expected order. In
`device-picker--crossing-signals` five boards' signals cross every 1.5 s while the
list is open: the bars move and the rows must not.

On iOS, adopting a connection restored outside JavaScript waits until reconnect
memory finishes loading, including a failed read (#5429). A named controller's
serial must agree with each known identity: memory for the active board UUID key
and the active saved board's roster serial. A contradictory roster serial rejects
even a previously poisoned matching memory record; unrelated-key memory does not
identify the current wall. Rejection happens before adapter creation, native
configuration, connection callbacks or persistence. Nameless reconnects retain
the existing current-config memory requirement. Explicit connect/disconnect intent
wins over a delayed storage read, so it cannot overwrite a new pairing or restore
a forgotten one. Identity readiness and roster-serial changes refresh the native
subscription/query, and superseded results cannot adopt a connection.

## Frame sending

`sendFramesToBoard` builds a protocol-specific packet and writes through the current adapter:

**Aurora boards:**

1. If `frames` is empty string, sends a clear-all-LEDs packet (no placement data needed).
2. If `mirrored` and board supports mirroring: `convertToMirroredFramesString` maps each hold ID to its `mirroredHoldId` via `holdsData`.
3. Loads LED placement positions via dynamic import of `@boardsesh/board-constants/led-placements` (cached after first load).
4. Calls `getAuroraBluetoothPacket(frames, placementPositions, boardName, apiLevel, ledColorOverrides)`.
5. Handles skipped placements:
   - All placements skipped: shows error feedback "This climb is for a different board configuration", returns `false`.
   - Partial skip: shows warning feedback with count, sends remaining holds.
   - Captures Sentry warnings for both cases with context (climbUuid, layoutId, sizeId, setIds, skip counts).
6. Writes packet via `adapter.write(packet, signal)`.

**MoonBoard:**

1. Empty frames send MoonBoard's clear-all `l##` frame (deliberate clear only — verified against the ArduinoMoonBoardLED community firmware, which clears every LED on each incoming frame; unverified on official Moon controllers, where it is at worst a no-op). An all-placements-skipped climb still refuses to write rather than fall through to this clear.
2. `getMoonboardBluetoothPacket(frames)` produces the packet.
3. If all placements are skipped, shows error feedback and returns `false`.
4. Partial skips are logged to Sentry.
5. User colour overrides are not sent to MoonBoard controllers because the protocol does not carry arbitrary RGB colours; they still affect in-app rendering.

**Mobile accessibility colour overrides:**

- Mobile stores hold-role colour overrides in `useHoldColorOverrides()` for STARTING, HAND, FINISH, and FOOT.
- Default mode stores no value, so Aurora-family packets use the canonical board colours.
- User mode stores RGB colours as hex strings, passes them to `getAuroraBluetoothPacket()`, and pushes the same map through native iOS `configureBoard()` so widget/background sends match the app.
- The auto-sender includes the colour override signature in its dedupe key so changing a colour repaints the currently loaded climb even when the frames did not change.

**Error handling:**

- `AbortError` (from unmount-mid-write) is swallowed silently -- the AutoSender's drain loop handles this.
- Other errors are logged and return `false`.

## Controls

`BleControlSheet` owns the existing lighting and disconnect controls. Hold-role
colours use the app's accessibility settings and native configuration so foreground
and background sends agree. Protocol limitations remain board-specific; a rendered
colour override does not imply the controller can receive arbitrary RGB.

For WLED-equipped spray walls, use [WLED Bluetooth](../../boards/wled-bluetooth.md), which has
its own protocol and per-operation connection lifetime.

## Disconnect handling

**User-initiated disconnect (`disconnect` callback):**

- Updates state synchronously for immediate UI feedback.
- Consumes the active adapter generation exactly once, unsubscribes the adapter disconnect listener, and nulls the adapter ref.
- Fires `Bluetooth Disconnected` analytics with `reason: 'user'`, a low-cardinality `disconnectTrigger` (`explicit_user`, `driving_ended`, `config_switch`, or `connection_replacement`), and `connectionDurationSec`.
- A hang-up (`explicit_user`) keeps the board remembered, and on iOS its native pairing, for 10 minutes. After a wrong-box connect it forgets both at once. `driving_ended` keeps both with no limit; `config_switch` keeps the JS memory and forgets the native pairing.
- Uses the board config and analytics session state captured when that generation started. Its board ID is attached only through the matching generation's guarded resolve, including cached identities for already-bound reconnects, so every holder is released while a config switch still releases the old wall, never the newly rendered route.
- Calls session wall-disconnect cleanup unconditionally against the current queue session (a no-op in solo). This safely handles a connection that opened solo and joined later, or moved from one session to another; the snapshotted session boolean remains analytics-only.

**Unexpected disconnect (`handleDisconnection` callback):**

- Android's pinned `react-native-ble-plx` patch preserves native disconnect errors independently of the already-resolved connect promise. Connection status codes (including 8: timeout and 19: peer termination) reach `disconnectAndroidCode`; genuine ATT operation errors keep their original mapping. Deliberate cancellation and unavailable platform statuses remain unclassified. The patch also preserves setup/MTU timeout errors and safely serializes quoted error descriptions. This requires a new native Android build; older binaries still report null errors. See #5279, whose intermittent disconnect cause remains unconfirmed.

- Fires when native iOS or ble-plx reports a link drop, or when a write failure tears down the connection.
- Consumes only when both adapter identity and generation match, so duplicate or stale callbacks cannot end a replacement link.
- Fires analytics with `reason: 'unexpected'`, `disconnectTrigger: 'link_drop'`, the available platform-specific `disconnect*` fields, and the same `connectionDurationSec` lifetime property. Platform fields and `disconnectCategory` are absent from deliberate disconnects.
- An established link ending with ble-plx `201` and Android status `5` is classified as `authentication_failed` and shows one recovery notice. The same numeric status on an ATT write is a different error domain and does not establish a link authentication failure. A drop during setup uses the existing connection-failed notice instead. Duplicate and stale callbacks stay silent, and the remembered board remains available for a deliberate reconnect.
- Failed writes retain the numeric ble-plx, Android, iOS and ATT codes even when the adapter confirms the link is dead and normalizes the error. `attErrorCode` remains separate from `androidErrorCode`; the normalized error retains no native message or peripheral identifier. This is diagnostic evidence, not proof that a board requires a PIN or that saved pairing is broken.
- Connection diagnostics may finish after the link has ended. The connection flow rechecks the exact adapter generation after that await before emitting success or returning `true`.

**Unmount cleanup:**

- Rejects any pending picker promise.
- Silently consumes the generation, unsubscribes the adapter disconnect listener, aborts pending writes, and calls `adapter.disconnect()`.
- Does not emit `Bluetooth Disconnected` for component teardown; tracked mobile disconnects remain `user` or `unexpected`.

**Status store (`bluetooth-status-store.ts`):**

- Module-level store registers active BLE connections via `registerBluetoothConnection(disconnect)`.
- Allows consumers outside the `BluetoothProvider` tree (root tab bar, board switch guard) to observe connection state and trigger disconnect.
