# SwiftUI-hosted React Native size reporting

The `@expo/ui` 58.1.0 patch defers `AnimatedSizeReporter` delivery until the current
SwiftUI layout or animation callback has returned. This addresses the native sizing
cycle seen in [BOARDSESH-15A](https://boardsesh.sentry.io/issues/BOARDSESH-15A) and
[BOARDSESH-11N](https://boardsesh.sentry.io/issues/BOARDSESH-11N).

An adjustable sheet can resize its hosted React Native content when the keyboard
closes or its detent changes. Upstream `animatableData` reports that size directly
through `ShadowNodeProxy.setViewSize`. Expo Modules Core uses Fabric's immediate
state-update mode, which can mount another SwiftUI layout inside the active
SwiftUI update and abort in AttributeGraph.

## Delivery and lifetime

- The animation setter still reports interpolated sizes. A per-background
  coordinator keeps the latest pending size and weak proxy, then publishes once
  through the main queue.
- A lock protects pending, delivered and appearance state because `Animatable`
  is nonisolated. Dequeue and delivery-state recording use one critical section;
  the native callback runs after releasing the lock.
- Duplicate suppression happens against the latest pending value, including a
  return to the previously delivered size before the queue drains.
- Appearance starts a generation. Disappearance stops reports, clears delivery
  state and invalidates queued work. The geometry background owns the coordinator,
  so a new conditional branch does not reactivate an old branch's reporter.

The separate matched-content geometry reporter and Expo's global Fabric update
policy are unchanged. The existing touch-handler lease and sheet-dismissal patches
remain in the same package patch. Both Expo UI and Expo Modules Core must compile
from source, as enforced by `check:mobile-patches`.

This is compiled native code. An OTA can change a triggering screen, but cannot
replace this implementation in an installed binary. Keep it in the coordinated
native release batch.

## Regression checks

`vp exec tsx scripts/check-swiftui-size-native.ts` compiles a probe from the actual
installed reporter setter, lifecycle callbacks, report method and coordinator.
Its original-source control compiles and fails when the animation setter publishes
inline. The installed patched source must defer delivery, preserve the latest size,
handle reentrant/background reports and stop stale work after disappearance.

The probe substitutes the Fabric-facing proxy. It does not reproduce the complete
SwiftUI AttributeGraph or prove UIKit mounting behavior. The iOS native CI lane
runs it and compiles the complete Release application. Changes to its source,
fixture or tests force that native lane even when the runtime fingerprint is unchanged.

## Release QA

Use a fresh Release build: Expo has distinct development and production virtual
view implementations. Test on an adjustable sheet, which uses the animated fill
reporter; a fit-to-content sheet exercises a different geometry path.

1. Open End Session and enter a multiline recap with the keyboard visible.
2. Confirm ending; the app stays open and the summary retains the recap.
3. Reopen a sheet, drag between detents, dismiss mid-resize, then reopen it.
4. Scroll through custom settings rows and verify their controls still respond.
5. Check the original app process survived and no native crash was recorded.

For local QA, use synthetic session data behind loopback-only services. Successful
note transport to that service proves the UI contract, not production persistence.
Store/TestFlight distribution and physical-device validation remain separate gates.
