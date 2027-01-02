# Gym beacons

A gym's staff register Bluetooth devices that never leave the gym: a cheap beacon by each board and one at reception, or
something already on the wall, such as a TV. The app then knows which gym and which board a climber is at, without a QR
code.

So far there is the backend (the table, the API for staff and the public file phones match against) and the setup screen.
The recognition on opening comes in its own PR, and the help pages for gyms wait until we have tested a beacon.

## Which devices

| Kind | Known by | For |
|---|---|---|
| `EDDYSTONE` | Its Eddystone-UID: 32 hex characters, a namespace of 20 and an instance of 12 | A beacon |
| `NAME` | The name it broadcasts, 3 to 64 characters | A TV, a smart plug, anything else |

**Not iBeacon.** iPhones hide iBeacon data from an app's own Bluetooth scan.

`parseBeaconIdentity` in `@boardsesh/gym-beacons` writes an identity the one way the server and the phones compare it.

## Unique or common

Every "[TV] Samsung 7 Series (55)" broadcasts the same name, so hearing one doesn't say where you are. Such a device is
**common**: it only counts with a second sign.

Only two things count alone:

- **An ID of ours.** The app gives a new beacon one (`createBoardseshBeaconUid`): our namespace and 6 random bytes. An
  instance that was counted or typed by hand doesn't count, and neither does any other namespace.
- **A name that ends in the device's own address,** as in `ShellyPlug-a8032abe54dc`: a separator and 12 hex characters,
  letters and digits. Nothing shorter, because "TCL 55C825" is a model.

Everything else is common (`needsSecondSign`), and so is a device that two gyms in the public file registered. When the
other gym leaves the file, it counts alone again. A wrong "unique" would move a climber to the wrong gym. A wrong "common"
only asks for a second sign. So in doubt it is common.

What the app has to do with that:

- **The second sign** is a fresh location near the gym, or a device of the same gym that is not common itself. Two common
  TVs are in many a block of flats, so they don't vouch for each other.
- **A fresh location far from the gym beats every device,** also a unique one.
- **One key can have several entries,** one per gym. Never keep just one of them.

## Who can register one

Whoever can edit a gym that its own staff run (`requireGymEditAccess`, listing state `RUN_BY_GYM`).

| Code | When |
|---|---|
| `GYM_BEACONS_CLOSED` | The flag is off for this person |
| `GYM_HAS_NO_STAFF` | The gym is unclaimed, or a climber listed it |
| `GYM_CLAIM_PROBATION` | The first 14 days after a claim approved itself ([probation](gym-claims.md#probation)). `endsAt` says when it opens |
| `GYM_BEACON_LIMIT` | The gym has 20 already |
| `GYM_BEACON_EXISTS` | The gym has this one already |
| `BAD_USER_INPUT` | No phone could match the identity, or climbers can't see that board at this gym |

- Adding and moving happen under the gym's lock (`lockGymSettings`), so two people can't pass the limit together.
- Removing is open to whoever can edit the gym, also in probation and with the flag off. Taking a device away is safe.
- To anybody else a device that exists and one that is gone look the same.
- Names and IDs are never logged, also not when the write fails.

## The setup screen

Gym page → **Beacons and devices** (`GymBeaconsScreen`, `gyms/beacons`). The row is there when the app's flag is on and the
server says yes (`Gym.viewerCanManageGymBeacons`).

- **Picking, not typing.** Add shows what the phone hears, closest first. That rules out typos and proves that a phone can
  hear the device. Then staff say where it stands: reception, or one of the boards climbers can see.
- **The list** (`HeardDevices`) leaves out climbing boards, which say which one they are by themselves, and things people
  carry, such as phones, watches and headphones. Two that broadcast the same are one row, as no phone can tell them apart.
- **Only the name in the packet counts** (`localName`). Phones also remember names from before, and other phones don't have
  those.
- **Listening** (`useDeviceListening`) takes 30 seconds and the one scan slot (`ble-scan-slot.ts`). It stops in the
  background. It never starts by itself on the list, only in the Add sheet or after a tap.
- **What it hears stays on the phone** until staff add something. It is in no event, no log and no screen recording.
- **Set up a new beacon** gives an ID of ours to paste into the beacon maker's app.
- **The check** listens once for all saved devices and says "Heard now". "Not heard" only comes after the whole 30 seconds.
- **Android 12 and newer** drop beacons before a build that promises not to work out a location from Bluetooth sees them
  (`androidHidesBeacons`). The sheet says so. Names, such as a TV's, still come through.

## The public file

`GET https://ws.boardsesh.com/gyms/map/beacons-v1.json` holds every device that counts. Phones download it and match what
they hear on the phone. **Nothing a phone hears is sent to us**, and knowing the gym works with no signal. Opening a board
the phone has never had still needs one: the file only has its uuid.

```json
{
  "v": 1,
  "generatedAt": "2027-01-02T10:00:00.000Z",
  "gyms": [{ "uuid": "…", "name": "…", "lat": 51.50746, "lng": -0.12776, "soloBoard": "uuid or null" }],
  "beacons": [["0123456789abcdef", 0, "board uuid or null", 0]]
}
```

- A device is `[key, index in gyms, board or null for reception, 1 when common]`. The key is the first 16 hex characters of
  the SHA-256 of `kind:identity`. That keeps names out of the file, but it is no secret: anybody can hash a name they guess.
- **Gyms:** public, listed, live, and run by their own staff.
- **Boards:** only ones a signed-out climber sees at that gym.
- **`soloBoard`** lets a device at reception settle the board. It is the gym's only board, counting the ones climbers can't
  see, and only when it belongs to the gym's staff or came from a sync. Any climber can list their own board at a gym, and
  nobody should be sent to it.
- **A device whose board left the gym is skipped.** It is not turned into a reception device. Staff see it without a board
  until they move or remove it.
- The type is `GymBeaconFileV1`. Installed apps read it for months, so a field never changes meaning. That is a v2.

It is served and cached like the [gym map](../data/gym-map-snapshot.md): built at most every 5 minutes, and a change shows
within about 25. Both use `lib/cached-json-file.ts` and `handlers/public-json-file.ts`. The path sits under `/gyms/map/` so
that Cloudflare's rule for the map caches it too.

## When a gym or a board changes

| What happens | The devices |
|---|---|
| Two gyms are merged | Move to the gym that is left. A device both had stays once, where that gym says it is |
| Two boards are merged | Move to the board that is left |
| The gym gets another owner | Stay. They are still on the wall |
| A claim is reverted, or our team takes the gym back | Deleted. Nobody is left to look after them |
| The gym is deleted | Out of the file at once. The rows stay with the soft-deleted gym, in case it comes back |
| Whoever added one deletes their account | Stay, without that person |

## The flag

`gym-beacons`, off for everyone. There are two with that name, and both fail closed:

- **The backend's**, per person (`packages/backend/src/services/gym-beacons-flag.ts`): who can see, add and move devices.
- **The app's** (`feature-flag-catalog.ts`): whether a phone shows the setup and listens at all.

The public file doesn't ask the flag. It is empty until somebody registers a device, and testers need it.

## Where it lives

| | |
|---|---|
| Table | `packages/db/src/schema/app/gym-beacons.ts`, migration 0419 |
| Identities, common or unique, the file's type | `packages/shared/gym-beacons` |
| API | `packages/backend/src/graphql/resolvers/social/gym-beacons/` |
| File | `packages/backend/src/lib/gym-beacon-file/`, `handlers/gym-beacon-file.ts` |
| Setup screen | `packages/mobile/src/components/gym-beacons/`, `packages/mobile/src/lib/gym-beacons/` |
| Merges | `packages/db/src/queries/gyms/merge-gym-beacons.ts`, `queries/boards/merge-boards.ts` |
