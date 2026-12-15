# Boardsesh for iPhone and iPad

Open [Boardsesh.xcodeproj](Boardsesh.xcodeproj) in Xcode 26 or later. Choose the Boardsesh scheme and an iOS 26 or newer simulator. Run with ⌘R. The app builds from this repository without Metro, JavaScript packages or CocoaPods.

The target uses a separate bundle ID, com.boardsesh.swiftui. Installing it leaves the Expo app and its data in place. To run on a device, select your development team and a bundle ID provisioned for HealthKit. The project uses the production API. Guest browsing works without signing in. Publishing, posting, following and account edits are real operations.

## Try the native flows

- Choose a board on the welcome sheet. The default Kilter Homewall at 35° has three recorded climbs available offline. Change angle, board size or sets in Climbs.
- Tap a climb to play it. Open its board, zoom in, log a tick, or add it to a playlist. The queue below the tabs stays available when you switch screens.
- Start a session in Record. Log a tick from the active climb, pause, resume and finish. Open the saved session to export a climbing workout to Apple Health. Export requests write permission only when confirmed.
- Open Library for device playlists, account playlists, intervals and reps. Open You for the logbook, history, charts and yearly recap.
- Home includes activity, climbers, gyms and shared sessions. Open a room with a boardsesh-native://join/SESSION-ID link. A party queue is separate from your personal queue.

## Implementation

SwiftUI owns the scene, navigation, sheets, controls and board canvas. Swift Charts draws statistics. The queue accessory uses the system tab bar. Interactive controls use native glass button styles and glassEffect. The app reuses the existing Swift board driver and generated placement maps by reference. DriverStorage provides app-local defaults, separate from the production widget group. Pairing and selecting a climb are explicit actions.

Guest and signed-in journals live separately in Application Support. Keychain holds refresh credentials. Signing out switches journals. Device-only data stays on this device. Account import is explicit. Local edits do not automatically reconcile with other devices.

Run the Boardsesh scheme tests with ⌘U. Unit tests cover geometry, frame decoding, board and queue identity, journal persistence, session timing, invitation parsing and party payloads. The UI test uses an isolated guest journal and recorded catalog. It does not publish or change an account.

After updating board constants, regenerate both board resources from the repository root with Node 22.22 or later.

```sh
node packages/apple/scripts/generate-board-geometry.mjs
node packages/apple/scripts/generate-board-catalog.mjs
```

## Migration status

This target is under development. The shipping app remains in packages/mobile. The following work is outstanding before switching the iOS release.

- Verify physical board scanning, pairing, mirrored climbs, disconnects and write recovery. An independent Fable or Astra review is required before merging Bluetooth changes.
- Exercise sign-in, token renewal, live multiplayer, publishing, logbook sync and HealthKit writes with approved test accounts and devices.
- Complete the offline mutation outbox, cross-device synchronization, personal and shared queue handoff, partner workouts, and full feature and settings coverage. The offline discovery snapshot includes 12 climbs across four presets. Woods, Quantum and custom spray walls still need native setup.
- Port widget and Live Activity integration, notification routing, watch handoff and universal links to the new bundle. Sign-in methods and account deletion still link to the web. Beta clips open their source service.
- Finish translations beyond the shared catalog labels, accessibility audits, iPad layout checks, signing and release integration. No store submission or shipping target change is part of this project.
