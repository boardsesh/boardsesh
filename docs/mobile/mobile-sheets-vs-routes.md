# Mobile: sheets vs. routes — which surface to use

Guidance for `packages/mobile`. Every secondary surface in the app belongs to either the **sheet
family** or an **expo-router route**. Browser sheets can present as centered dialogs. This doc is
the decision tree for picking the family, plus the
hard rules that explain _why_ — most of them learned the expensive way (see the scars at the
bottom). When you add a new drawer, picker, menu, or full-screen flow, start here.

For native keyboard and detent resize safety, see [SwiftUI size reporting](swiftui-size-reporting.md).

## The one-line rule

> **Default to a bottom sheet. Reach for a route only when the surface is a _destination_,
> must _cover the tab bar_, must _host its own sub-sheets_, or needs _board gestures_.**

Most things are sheets. Routes are the exception, and each route variant earns its place.

## The two families

### Sheet surfaces (app-owned facade)

Use `src/components/sheet-presentation.tsx` (`.web.tsx` on the browser) for sheet hosts and
scroll/input primitives. The facade forwards to `@expo/ui/community/bottom-sheet` on native and
the browser adapter on web, with shared `surfaceSize`, `accessibilityLabel`, and `onRequestClose`
props. Native forwards children directly, without an added width cap or layout wrapper. Keep platform and input decisions in the central
policy rather than adding device flags to each screen. The presentation coordinator still owns
opening, replacement, explicit child sheets, and terminal dismissal.

Two wrappers supply common chrome and JS-side keyboard avoidance for the `header` / `footer` column:

**Background rule.** On iOS with the Apple variant, leave the sheet's native
`backgroundStyle` unset. The system
then draws the appropriate sheet appearance for the OS. Explicit Material 3 and
Reduce Transparency use an opaque `theme.sheetSurface` instead. Android and web
always paint `theme.sheetSurface`: left unset, the
Android sheet takes its colour from the phone wallpaper (Material You), or
stock M3 purple before Android 12. Raw `BottomSheet`/`BottomSheetModal` users
pass `useSheetBackgroundStyle()` (`src/components/use-sheet-background-style.ts`)
as `backgroundStyle` to get the same rule; never pass the bare
`useIosSheetBackgroundStyle()` value, which is `undefined` off iOS
(`sheet-background-discipline.test.ts` fails on it). `BoardSheet` and
`LogbookEntryChooserSheet` build their own opaque Android colour. For a
`modal` page route, leave presentation chrome native and use semantic backgrounds
on content such as a form or list when needed for readability.

| Wrapper                                            | Backing            | Opened by                                                                          | Use when                                                                                                                          |
| -------------------------------------------------- | ------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **`ModalSheet`** (`src/components/ModalSheet.tsx`) | `BottomSheetModal` | imperatively via ref — `present()` / `dismiss()`, or the controlled `visible` prop | A button/handler opens it. Presents **above root chrome** (the queue bar / tab bar) for free. The default for an on-demand sheet. |
| **`Sheet`** (`src/components/Sheet.tsx`)           | `BottomSheet`      | declaratively — its presence in the tree shows it                                  | Its lifetime is tied to parent state.                                                                                             |

Examples: `QueueSheet`, `BoardSheet`, `LogAscentSheet`, `AngleSelectorSheet`,
`AddToPlaylistSheet`, `AddBetaVideoSheet` (sheet surfaces), `HoldRoleSheet` (a declarative `Sheet`).

**Expo web implementation exception.** The facade reaches the isolated
`src/web-shims/bottom-sheet.tsx` adapter on web. Expo's Vaul implementation does not meet the app's
existing gesture-lock, virtualized-scroll, keyboard, and post-animation dismissal contracts, so the
adapter retains Gorhom. Keep Gorhom outside the native dependency graph because of the Android
freeze fixed in #3167. Only the facade and platform adapter should depend directly on the underlying
sheet module; custom Queue, Board, Filters, and picker hosts use the same app-owned contract.

**Browser presentation.** Below 700 CSS px at opening, use the compact bottom sheet. At 700px or
wider, a mouse or keyboard opener gets a centered dialog; touch or pen gets a bottom sheet capped
at 640px. Dialog forms cap at 560px, lists at 672px, with 24px viewport gutters.
`src/lib/sheet-presentation-policy.ts` owns the rules, and `src/lib/opening-input.web.ts` tracks the
opening input on hybrid devices. Presentation is latched for each opening. Dialogs follow the visible
viewport's size and position; touch sheets update horizontal bounds while Gorhom retains ownership
of their vertical detents and keyboard behavior. Do not remount content when bounds change. Native iPad and Android keep their system sheet sizing;
these browser input rules do not apply to native. See
[large-screen presentation](../design/mobile-large-screen-layout.md#secondary-surfaces-on-web-and-tablets)
for the platform matrix and official guidance.

A browser dialog uses a React Native Web `Modal` shell, with a non-modal Gorhom sheet inside it to
retain the existing scrollable and input contexts. It has one fixed-height viewport, no detents or
pan-to-resize requirement, a fixed header/actions, and one scroll owner. Height is
`max(0, min(720, visibleViewportHeight - 48))`. The desktop tick form shows all fields without an
expand gesture, reading `supportsDetents` from `src/components/sheet-presentation-context.tsx`
rather than checking the platform or input. A local Paper `Portal.Host` keeps menus inside the dialog's modal surface, and
confirmation prompts use their own React Native modal so they remain above it. Labels, keyboard
focus containment, Escape, backdrop/close requests, and focus restoration belong to the adapter;
close requests still pass through the current form's unsaved-edit guard.

The adapter forwards a missing closed-index event before terminal dismissal, so the coordinator
can reopen a queue after a backdrop close; duplicate close events are ignored. Web QA covers long
queues, row reorder without sheet movement, touch detents, input focus, mouse/keyboard dialog
navigation, hybrid input, resize without draft loss, and exactly-once dismissal. Soft-keyboard
behaviour remains a real-device browser check.

Prefer the controlled `visible` prop over an imperative ref + a local `isPresentedRef`: the
coordinator reconciles present/dismiss from `visible`, and `onClose` fires only when the sheet is
genuinely going away out from under the parent — a user pan-down / backdrop, or a displacement by
another sheet in the group — never for a close the parent itself drove, so parent state can't be
cleared behind your back. `AddToPlaylistSheet` is the reference.

**Climb menus.** `ClimbActionsMenu` shares the core action definitions for row long-press,
list ellipsis and player ellipsis. On the main iOS climb list, both row triggers open
`ClimbListRowMenu`: the same opaque, rounded row above a dimmed list and a scrollable
action menu. Public iOS context-menu APIs cannot present the preview from a tap, so
these two triggers use one controlled `FullWindowOverlay`. The source body is replaced
with a placeholder while lifted; the row content is mounted only once. Recycled rows,
account changes and window-size changes retire the menu. Commands run after the overlay
unmounts, preserving the normal sheet presenter for add-to-playlist and other actions.
Closing does not depend on a successful animation: cancellation finishes dismissal too,
and a 500 ms JavaScript fallback retires the overlay if no completion arrives. The close
finishes once; cleanup cancels the fallback, and stale callbacks cannot affect a later
menu or run an action after its target/account changes. This protects the full-window
touch blocker from an interrupted animation, but cannot recover a stalled JavaScript thread.
Other surfaces retain SwiftUI ContextMenu/Menu on iOS, Compose dropdowns on Android,
and Paper on Expo web. `getClimbActions` resolves a snapshot without opening anything.
The old `ClimbReactionMenu` overlay and its embedded sheets are removed.

A hold menu never remounts the row it wraps when its target changes (a recycled
cell, a crew edit): it retires only the drawn menu. Android and web close it; iOS
re-keys the context-menu items. On iOS the row must live inside the SwiftUI Host
for the system to lift it. On Android the row stays a plain React Native view (a
Compose `RNHostView` row can draw blank, #6500), and the dropdown's Compose host
mounts on the first hold, anchored to a strip along the row's bottom edge. The ⋮
on Android and web is a plain button that opens that same menu. Only a menu opened
inside `/play` (its target carries the route's `dismissPlayerAndWait`) sends Tick,
Playlist, Beta and Report to the player's own sheets; every other menu presents
from the root.

Rows read the queue through `ClimbMenusProvider`'s store, one boolean each (on the
wall, replayable slot, on the stored board), so a crew queue edit re-renders only
the rows whose menu changed.
Native iOS captures: [before](images/climb-menu-before.png),
[long press](images/climb-menu-after.png), [ellipsis](images/climb-menu-ellipsis.png).

A row's long-press body excludes drag handles and sibling controls, preserving
queue reorder and swipe actions. Screen readers get direct enabled commands and the
separately focusable ellipsis when visible.

**Stacking above everything:** custom non-sheet overlays may use `FullWindowOverlay`, but
native `@expo/ui` sheets present from their own view controller. A native sheet must be
physically mounted under the view controller it presents from: inside a modal route, or inside
another sheet's native content. The Queue's Tick host uses the latter, with an explicit child
presenter group and `parentId`. `HoldRoleSheet` presents inside the New climb editor's modal
route. `Sheet` has no `fullWindowOverlay` prop.

**Inline body instead of a nested sheet:** when a second native sheet cannot stack,
extract a presentation-independent body with injected input controls. `InlinePlaylistPicker`
is the body used by `AddToPlaylistSheet`; feedback belongs inside its sheet.

**In-tree openers — a menu opening a sheet over a route.** `useClimbActions` falls back to
**root-level** openers (`useDrawerHost().openAddBetaVideo` / `openLogAscent` / `openReportClimb` →
the sheets in `DrawerHostProvider`). A sheet opened that way presents off the root, so from the
`/play` modal it lands **under** the player and flashes open and vanishes (rule 1; #3505 was this,
#3294 the playlist variant). The player's ⋯ is `PlayDrawerActionsMenu`, a native menu inside
`PlayCore` (top row, see "Play drawer section controls" below). It hands `useClimbActions` the
player's **own** opener for every row that opens a sheet: `onTick`, `onAddBetaVideo`,
`onReportClimb`, `onSelectPlaylist` (the player's own `AddToPlaylistSheet` host), `onOpenQueue` and
`onOpenViewOptions` (the sections sheet). Each drives a sheet mounted in `PlayCoreSheetHosts`, which
presents inside the modal, above it. The props are **required** on `PlayDrawerActionsMenu`, so
one can't be left off by accident and silently take the root fallback; nothing in the types
stops a root opener being passed in their place, so `play-drawer-cross-board.test.tsx` opens
each sheet through the player and checks it is the player's own. The Climb later row
runs the bar bookmark's own tap (`onToggleClimbLater`), so the two never disagree. Off the player, native climb menus use the root presenter or dismiss their source sheet
through its coordinator before presenting the next surface. The moderation feed is a root `modal`
too, so it mounts its own `AddToPlaylistSheet` and hands its card menus `openPlaylistInRoute`
(`ClimbActionsTarget`); its Tick, Beta and Report still use the root openers. **Any new ⋯ row that opens
a native sheet needs an in-tree opener**, or it re-hits the bug.

**Every native sheet must go through the presentation coordinator.** Sibling `@expo/ui`
sheet hosts share a presenter, and the library does no serialization — overlapping a present with another sheet's dismiss
deadlocks UIKit and freezes the whole app (renders, but ignores every tap). The
`ModalSheet`/`Sheet` wrappers route through `SheetPresentationProvider`
(`src/providers/sheet-presentation-provider.tsx`) automatically. A surface with
custom chrome that renders the raw `BottomSheetModal`/`BottomSheet` directly must
drive present/dismiss with `useManagedSheet` (see `QueueSheet`, `BoardSheet`,
`ClimbFilterSheet`). `LogAscentSheet` used to be one of these; it is a `ModalSheet` now. The coordinator serializes transitions per **presenter group**
(default `'root'`) and auto-sequences a sheet-over-sheet open as
dismiss(A) → settle → present(B). **A displaced sheet is closed, not suspended**:
the coordinator clears its desired-open flag and fires `onDisplaced`, which
`useManagedSheet` delivers as the sheet's `onClose` (same contract as a user
pan-down), so the parent clears the state that drove `open`. Never design a flow
that expects a displaced sheet to come back by itself when the displacer closes —
that implicit resume was the phantom-tick-sheet bug (PR #3595). Native climb menus are
not sheets; each command uses the appropriate sheet presenter and dismissal waiter.

**Explicit native children:** Queue history logging mounts its `LogAscentSheet` inside Queue's
native content, gives it a separate group, and passes Queue's managed `sheetId` as `parentId`.
`waitForPresentation()` waits for the parent's existing presentation settle without closing it.
The coordinator permits children only while their ancestors are presented and desired open;
closing or displacing a parent cancels pending child opens, then settles descendants before
dismissing the parent. Removed presenters and their empty groups are pruned after native teardown.
Changing a group name without physically nesting the host does not create a native presenter.
On web, only the explicit child opts into modal `push`; ordinary siblings retain `replace`.
The Queue's Tick target stays pinned through dismissal, with a new native host per opening and
request-guarded callbacks. iPad layout-only queue folding waits until Tick finishes, preserving
its note through rotation. The `/play` side panel uses a Tick host inside the player route.

**Native sheet resolution.** Metro selects the `expo-source` export for
`@expo/ui/community/bottom-sheet` on iOS and Android. Both sheet fixes below live in
`src/community/bottom-sheet`. The default compiled entry lacks them (#9062).
The sheet and its context come from source together. The SwiftUI and Compose hosts
still come from `build/` so they share contexts with other Expo controls.
`metro-sheet-resolution.test.ts` follows those imports with the installed Metro resolver.

**How a dismiss "settles."** The coordinator needs to know when a dismiss animation has
really finished before it starts the next transition. On **iOS** that's the accurate native
signal: our `@expo/ui` patch (`patches/@expo__ui@58.2.0.patch` — the version is baked into the
filename, so it moves on every bump) forwards SwiftUI's
post-animation `.sheet(onDismiss:)` out of the community wrapper as `onFullyDismissed`, which
`useManagedSheet` routes into `coordinator.notifyFullyDismissed`. So a surface that renders the
raw `BottomSheetModal`/`BottomSheet` must pass `onFullyDismissed={managed.onFullyDismissed}` (the
`Sheet`/`ModalSheet` wrappers already do) — otherwise its handoffs fall back to the ceiling timer
and wait the full delay. A fixed per-platform timer (`IOS_SHEET_SETTLE_MS` / `ANDROID_SHEET_SETTLE_MS`)
is the fallback: it's the only settle signal on **Android** (Compose has no post-animation event),
and on iOS it's the ceiling for the rare case the native event never arrives (a Host torn down
mid-animation). A `__DEV__` warning fires only when the ceiling beats a native signal that was
expected (an iOS dismiss of a still-registered sheet).

After such a ceiling settle, waiters and `onFullyDismissed` go on at once, but the next **present** in the group
waits up to `LATE_DISMISS_HOLD_MS` more (`providers/sheet-settle.ts`) for the native signal. UIKit drops a present that
starts during a dismiss. SwiftUI then counts that sheet as up, so a second tap does nothing and it never shows.

Call `managed.dismissAndWait()` when the next step must not begin until that settle point. It
uses the coordinator's existing native-dismiss-or-ceiling lifecycle rather than starting a
second timer, and it also waits when `present()` is still in flight. Concurrent callers for the
same sheet share the outcome. The promise resolves with `{ status: 'dismissed' }` after a normal
settle (or the platform ceiling), and `{ status: 'aborted' }` if the sheet unregisters during the
handoff. Stop the follow-up action on `aborted`; the owning surface has gone away.

A page that opens from outside, over whatever is on the screen, calls `dismissAllAndWait()` of
`useSheetPresentation()` first: a push about a comment opens the video player, and that would present
under a sheet, where nobody sees it. It closes every sheet that is up, waits until they are gone, and tells
their owners through `onDisplaced`, or they would open again later.

The BLE device picker keeps its session mounted with `closing: true` after both
manual and automatic selection. `DevicePickerSheet` waits for dismissal before
calling `handleClosed` to remove that session. Clearing the session on a device
tap instead tears down the native presentation host and can briefly blank the
play drawer underneath. Late close callbacks are scoped to their picker session.

The same patch also guards the **Android** re-snap path: `snapToIndex` on an already-open
multi-detent sheet fires `expand()` / `partialExpand()` fire-and-forget on the native
`ModalBottomSheetView`. A store binary whose native `@expo/ui` predates one of those
AsyncFunctions rejects the call ("No handler registered for AsyncFunction …"), which — being
unawaited — surfaces as a crash-reported unhandled rejection (#3478). The patch attaches a
`.catch` so it no-ops on those binaries and never reaches a native build that has the method.
This is the OTA-ahead-of-native invariant in `docs/operations/mobile-ota-updates.md`: OTA JS must not call
native `@expo/ui` methods newer than the min shipped binary without a guard.

**iOS sizing — the single-flex-child contract.** Hand the native `@expo/ui` sheet exactly ONE
flex child; multiple direct children make it size to content and collapse a `flex: 1` scroll body.
And on iOS the SwiftUI host can propose an **unbounded** height to that child, so a `flex: 1`
column sizes to its content instead of the detent and anything past the detent (a pinned footer)
lands off-screen (#3330). The `Sheet` / `ModalSheet` wrappers pin that single flex child to the
active detent's height on iOS via `useSheetColumnStyle` (`src/components/use-sheet-column-style.ts`);
Android bounds it natively and keeps `flex: 1`. A raw-`BottomSheet` surface with a scroll body
(`ClimbFilterSheet`) must apply the same hook itself. Anything else hands the native sheet its
single flex child by going through `Sheet` / `ModalSheet` (the picker sheets do). `LogAscentSheet` is a `ModalSheet` now
and gets it from the wrapper.

**iOS sheet touch ownership (#6340).** SwiftUI can briefly mount two `RNHostView`
owners for the same React Native child during sheet presentation. The Expo UI patch
shares the child's `RCTSurfaceTouchHandler` through ownership leases: acquiring an
existing owned handler adds a lease, and cleanup detaches it only after the last
owner releases it. Without this, the retiring owner removes the sole recognizer and
React Native controls ignore taps, including filter stars and Logbook Advanced.
Keep `BottomSheetScrollView` and the bounded column; changing the scroll adapter
cannot restore a missing touch handler. This patch requires a new native build.

**Android sizing — only two real states.** `@expo/ui`'s Android sheet is a plain Material 3
`ModalBottomSheet`: it never reads the requested `%` snap-point _values_, only the detent count
and which index is requested — it has a fixed ~50% "partial" state and a content-fitting
"expanded" state, nothing in between (see `androidSafeSnapPoints` in
`src/components/sheet-snap-points.ts`). A sheet whose detents are tuned against iOS's real first
fraction (e.g. `65%`/`80%`, sized so a pinned footer fits under the form) can be TALLER than
Android's ~50% partial state, stranding that footer below the fold (#4723). But its "expanded"
state only actually fits content when `@expo/ui`'s content-fitting path is on — `enableDynamicSizing`
with **no** snap points, so the shim sets `fitToContents` and hosts the RN tree in an
`RNHostView matchContents` that forces the Compose node to the RN child's measured height. A
single near-full detent (`['92%']`) does NOT take that path — the sheet fills the screen and a
short form floats in ~310 dp of void above the footer (#4720).

For a multi-detent form with a pinned footer, pass `androidContentSized` to `Sheet` / `ModalSheet`
(`LogAscentSheet` and `LogbookEditSheet` opt in). On Android it drops the `%` detents and takes
the content-fitting path; iOS / web keep the exact detents and the `useSheetColumnStyle` bound.
Two things make it safe for a scroll body — the case `androidSafeSnapPoints`'s old comment warned
content-fitting would collapse:

- The single flex child (the chrome column) takes a **`maxHeight`** of
  `window − topInset − chrome`, not `flex: 1` — under a `matchContents` host a `flex: 1` child
  resolves to zero. At rest it measures to the form; a keyboard-up long note pushes it into the
  ceiling.
- The scroll body takes **`flexShrink: 1`**, not `flex: 1` — content height at rest (this is what
  closes the void), and it shrinks-and-scrolls once the column hits its ceiling so the footer
  stays pinned above the keyboard instead of the note clipping.
- The Android tick sheet's Details row (Angle and Date folded into one line) grows this
  content-fitted sheet in place when tapped or when the form is swiped up. It changes neither
  the detents nor the `maxHeight`. The swipe is a JS `PanResponder` that fires past a threshold,
  because the native sheet reports only dismissal, never a drag between its states.

**Keyboard: pad the column, never a `KeyboardAvoidingView`.** RN 0.86's KAV computes its overlap
from its own `onLayout` frame, which inside a native sheet is relative to the sheet's content
view, not the window. It under-pads by the sheet's distance from the top of the screen, which left
the log-ascent Attempt / Save bar half under the keyboard. The wrappers instead pad the chrome
column by `useSheetKeyboardInset` (`src/components/sheet-keyboard-inset.ts`):

- iOS measures the column's bottom and the host's height in the same sheet-local space.
  SwiftUI shrinks the host to the keyboard top; an absolute-fill sibling reports that height
  through `onLayout`. Padding is `max(0, columnY + columnHeight - hostHeight)`. This includes
  Expo's 16-point column offset and needs no screen-origin estimate. Host layout changes update
  clearance even without a new keyboard event. A lifted iPad sheet whose column fits gets 0;
  narrow floating keyboards are ignored. iPad reads only the keyboard did-event.
- iPad also clears host overflow at rest. Its floating form's fraction detents use a smaller
  maximum than the window-based column estimate: a measured column bottom of 656 in a
  325-point host needs 331 points of padding before the keyboard opens. The resting safe-area
  inset is preserved, including with a floating keyboard. This keeps the note reachable so
  focusing it can raise the sheet normally.
- Android pads by keyboard + window inset (RN reports the IME without the nav bar).
- While the keyboard covers the sheet the footer's resting window inset is swapped out, not added,
  so the bar rests `spacing[3]` above the keyboard. On iOS the change rides the keyboard's animation.
- When the keyboard comes up the sheet rises to its last (keyboard) detent without the drag
  haptic: at a short detent such as FeedbackSheet's 44% the keyboard leaves the body no room.
- It listens only while the sheet has a header or footer and is open, and seeds from
  `Keyboard.metrics()` when a sheet opens over a keyboard that is already up.
- A keyboard frame with `screenY` 0 pads nothing. iOS reports that frame when Prefer Cross-Fade
  Transitions is on, and React Native's KAV ignores it for the same reason; read as a real frame it
  would pad the column by its whole height. It still counts as the keyboard being up, so the sheet
  rises to its keyboard detent and re-measures after the detent change; only a real hide (a frame
  below the window, or no height) clears that.

A raw-sheet surface with a text field (`ClimbFilterSheet`) uses the same hook.

**Measured on iOS 26.5 (#5964).** On an iPhone 13 mini, the keyboard top was 468,
the sheet-local column bottom was 660, and the host shrank to 418 points.
The old screen-coordinate subtraction applied 192 points; the host-height calculation applies
242, clearing the 50-point sheet origin that left the tick buttons under the keyboard.
Fabric's `measureInWindow` stops at the sheet's `RNHostView` layout root, so its result must
not be compared directly with the keyboard's screen coordinates.

Turn on the
`sheet-keyboard-calibration` QA flag (Settings › Developer › Feature Flags, iOS) and every sheet with a
header or footer draws a readout of the raw numbers, keyboard down and up, along with the padding each
design would apply. It also logs them under `[sheet-keyboard #5964]`. The readout only measures:
nothing it reads reaches the padding.
Its SwiftUI `Host` sits inside a non-collapsible React Native `View`: only that `View`
exposes `measureInWindow`. Dev stories `sheet-keyboard--tick`, `sheet-keyboard--title`, and `sheet-keyboard--comment`
open the real forms without saving anything; add `?calibration=0` for clean screenshots.

`skipPartiallyExpanded` still comes for free (the shim sets it whenever `fitToContents` or a
single detent), so the ~50% partial trap of #4723 stays closed — the sheet can only rest at its
one content-fitted state or Hidden, no imperative re-snap in the mix.

The bound isn't optional the moment a surface gains a scroll body: without it the scroll view
never gains an overflow, so nothing scrolls **and** the footer is off-screen. `LogAscentSheet`
went years on a plain `flex: 1` column safely — it had no scroll body and no pinned footer, so
neither failure mode had anything to bite. Adding either one makes the hook load-bearing. A sheet
with more than one detent should also pass `activeIndex` from the native `onChange`, so the bound
tracks the resting detent instead of leaving dead space under the footer at the taller one.

**Feedback forms on Android (#7310).** `FeedbackSheet` (including its rating mode)
and `QaVerdictSheet` use `androidContentSized`. With fixed detents, focusing the description left only
a clipped input above a large blank area; the screenshot picker could not be reached.
The existing content-fitting column and shrinking scroll body keep the picker
reachable while typing. Native QA must start from a fresh sheet presentation:
hot-swapping the sizing mode on an already-open sheet retains stale native geometry.
Android API 36 captures: [before](images/feedback-keyboard-before.png),
[after](images/feedback-keyboard-after.png). With the corrected sizing, selecting
an image and cancelling another selection both retain the description and attachment.
The verdict form has the same regression: [before](images/qa-verdict-keyboard-before.png),
[after](images/qa-verdict-keyboard-after.png). These verdict captures exercise the actual
form through a temporary local opener on a dev client; they do not verify OTA entry,
verdict submission, or returning to the previous update track.

**Android gesture roots inside native dialogs.** Expo's Material 3 sheet hosts React Native
content in a separate dialog window. The app-level `GestureHandlerRootView` does not cover
that window. A sheet containing RNGH gestures must put a local `GestureHandlerRootView`
**inside** the native sheet, around its content, with `flex: 1` for bounded sheet content.
`QueueSheet` (#5923) and `BoardSheet` do this on Android only; iOS and web retain their existing
hierarchy.
Keep row gesture composition and refs intact rather than changing tap/hold arbitration.

For #5923, native pointer traces on Android API 36 showed holds entering the Expo dialog
without reaching the row recognizers. With the local root, the tap failed after 300 ms and
the 400 ms long press opened actions exactly once for upcoming and history rows. Native QA
also covered ordinary taps, horizontal swipe actions, edit selection, scrolling and history
ticks. The focused Maestro regression can run against each queue entry point.

**Existing Android reorder limitation.** Expo's community wrapper accepts
`enableContentPanningGesture` and `enableHandlePanningGesture` but does not implement them on
Android. The Material sheet may therefore pan instead of handing drag-handle movement to
the queue. On the same API 36 cached development binary, native drag attempts failed both
before and after the local-root correction. The local root restores row recognition; it does
not implement the native sheet's missing gesture-lock contract. Reorder needs separate host
work and native QA before claiming that contract works on Android.

### Dialogs and toasts from inside a sheet

A native sheet draws in its own window, above everything in the app's React root. On Android a
Paper `Portal` mounts in that root, so whatever it holds paints behind the sheet (#4811).

- **Questions:** call `useConfirm()` or `useChoose()`. Both are safe from sheet content on every
  platform. On Android Material, `DialogProvider` hosts the dialog in a React Native `Modal`, a
  window above the sheet. Android Back and a tap outside answer with Cancel.
- **Don't** open your own Paper `Dialog`, `Portal` or `Snackbar` from sheet content.
- **Toasts:** the toast overlay is a view in the app's root, so it is hidden too. Call `showToast`
  only after the sheet has fully closed. While it is open, show the message inside the sheet.

### Routes (`expo-router` `Stack.Screen`)

| `presentation`         | Looks like                                           | Use when                                                                                                                                 | Examples                                                                                                       |
| ---------------------- | ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| _(none — pushed)_      | Full-screen, slides in from the side, back-navigable | A deep destination, **or** a full-screen interactive board (pan/pinch) where a modal's pan would fight the gestures                      | session detail; `holds` / `zone` / `setters` filters                                                           |
| **`modal`**            | pageSheet card with a top gap, dimmed parent behind  | A self-contained flow launched from a tab; a card is fine                                                                                | `boards`, `share-beta`, `join`; **New climb**, **`post-video`** and **`share-video`** on a regular-width iPad and on Android (see the worked example), except a **`post-video`** on Android that opens the photo picker itself |
| **`transparentModal`** | Transparent — the live screen behind stays visible   | A drawer-as-route that should show the screen behind it, **or** a full-screen cover that must NOT disturb the screen behind (see rule 2) | the **player**, **`onboarding`**, **`compare`**, **`video`**, and **New climb**, **`post-video`** and **`share-video`** on a phone (each with an opaque backing to read as full-screen). A **`post-video`** that opens the photo picker itself is one on Android too, and paints its backing once the picker covers it |
| **`fullScreenModal`**  | Opaque full-screen cover                             | An immersive full-screen flow that is **not** presented over the iOS 26 native tab bar                                                   | no tab-root editing flow; nothing on a phone (`onboarding` moved to `transparentModal` in #5654) |
| **`formSheet`** with detents | A native sheet over the live screen, half high at first | A route that is usually a modal, when it is opened as a quick switch from the screen under it. iOS, in a window the size of an iPhone's | `boards`, from Home's board pill and for "Which board?" ([below](#the-half-height-board-picker)) |

#### The half-height board picker

From Home's pill, and when the app asks "Which board?" on Home or Climbs
([gym arrival](../product/gym-arrival.md)), the board picker is a `formSheet` that opens at 57% and drags up to the full
height (`src/lib/boards/board-picker-sheet.ts`). It is the same route as everywhere else, with its
own stack, and the screens pushed in it ("See all") stay in the sheet. Every other way in, every wider
window and every other platform gets the modal.

- **The opener asks for it in a module variable, not in a route param.** `/boards` is a nested
  stack, and the router puts a push's params on the screen inside it. The route that is presented is
  the root's, which gets empty ones (`resolveNavigationDestination` in expo-router), and its `options`
  can't see nested state. Params for the screen itself (`returnTo`, the gym's row, the title) are ordinary route
  params.
- **The request lives as long as the push.** `useOpenHalfPicker` takes it back when the opener loses
  focus or unmounts, and it runs out after a second. So a push that goes nowhere can't turn the next
  picker, from Session or Discover, into the sheet. Use the hook; don't push `/boards` next to
  `requestHalfPicker` yourself.
- **Nothing tells the opener that the picker closed.** expo-router has no `beforeRemove`. An opener that
  has to know looks for its picker in the root stack (`useRootNavigationState` and `picker-question.ts`, as
  in `ArrivalPickerHost`). Which route is in front doesn't say it: the gym map is a root route over the picker.
- **One tap, one picker.** While a push waits for its picker a second tap does nothing, on every
  platform and for the modal too. A tap on the opener while the picker slides over it, when the opener
  no longer has focus, does nothing either.
- **Each picker keeps what it came up as.** A screen can't change its presentation while it is up, so
  the answer is kept by route key until the picker unmounts (`usePickerSheet`). The root's `options` run
  during render, so they read the route they are given, never `navigation.getState()`.
- **A form or an editor holds the sheet at full height.** The picker's stack also has the add and edit
  board forms, the Spraywall editors and the gym map, where a drag up or down is meant for the screen and
  would move the sheet. While one of them is on top, `usePickerSheet` sets the detents to `[1]`, hides the
  grabber and gives the sheet an opaque ground. Back on a list it puts all three back. Any screen it
  doesn't name is held, so a new one is safe. react-native-screens changes the detents of a
  presented sheet without an animation (`RNSScreen.mm`), so the height jumps while the screen slides in. A swipe down from the
  top still closes the sheet, as it does the modal.
- **The ground is transparent only with real Liquid Glass** (`useNativeGlass`), where UIKit draws the
  glass. On iOS 18, with Reduce Transparency, and in the Material look it is the page's own background.
- **Not in a wide window:** a full-screen iPad or an open iPhone Duo. A form sheet there is a small card
  in the middle, and half of that has no room for a list. The window decides
  (`currentCreateClimbPresentation`), at the moment of the tap, so an iPad in a narrow split does get the
  half-height sheet.

### Play drawer section controls

Settings → Climbs & grades → Climb view and the player's ⋯ → View options use the same eight visibility
switches, listed in the climber's order. View options opens the **View options** sheet (`PlayDrawerSectionsSheet`)
as a managed `ModalSheet` mounted inside the player, above `/play`. ⋯ is a native menu
(SwiftUI `Menu` on iOS, Compose dropdown on Android, Paper menu on web) in the top row:
`[⌄] ━━━ [rest timer][⋯]`, in the route and the tablet-shell pane alike. The top
row sits outside the commit bar, so ⋯ (and View options) stays in reach while browsing in
commit mode. On another board's climb every ⋯ row is live (#8510): writes go to that
climb's board, and Play next and Queue meet the queue's cross-board prompt. The sheet's bulk actions remain outside the list scroll. On iOS with the Apple variant, the header controls and
list leave their backgrounds unset so the native sheet material stays visible around
the inset switch group. Only the grouped rows use an opaque semantic content surface;
Material, Reduce Transparency, Android and web keep their grouped content background.
Show all and Hide all
stay together above the grouped switches, with 44-point targets and disabled states
when every section already matches the action. Choices apply immediately; the close
button dismisses the sheet without a save step. There is no eye button in the action bar
any more. The anonymous web reader (`viewer="anonymous"`, the read-only climb view), who
has no ⋯ and no Settings, ignores the stored choices and gets the default sections,
ready at once (no read to wait for), so a member's Hide all left in the same browser
can't strand them with nothing below the board. Every other viewer, a guest without an
account included, keeps the stored choices, because ⋯ → View options and Settings →
Climbs & grades → Climb view both write them. These device-local choices use AsyncStorage (IndexedDB in
the browser) and keep each section's existing expansion preference.

The climber also orders the eight sections below the fold. Each sheet row carries ↑/↓
arrows (44-point buttons named "Move Logbook up" and so on, disabled at the ends; a move
announces the new place), drawn by the shared `SectionLayoutList`. A hidden section keeps
its place, so showing it again puts it back. Restore defaults, under the list, brings back
today's switches and order together. Settings lists the switches in the saved order and
has Restore defaults too, but the order only changes in View options: Settings stays on
the native form. Order and switches share the `playDrawerSections` record,
`{ version: 1, sections, order }`. `order` came later under the same version, so an older
bundle still reads the switches; if it writes the record, the order goes back to the
default and the switches survive. `order` is left out while it matches the default, and so
is every switch left at its default, so a later release's default order or a new default
switch still reaches climbers who never touched it. Writes keep
fields, switches and ordered ids this bundle does not know (an unknown id goes back after
the id it followed), so a newer bundle's sections survive an OTA rollback and an edit.
Every section with a switch is below the fold and ordered (`BELOW_FOLD_SECTION_IDS`). The
pure rules live in `src/lib/section-layout.ts` (a section the stored
order lacks slots in after the one it follows in the defaults);
`src/lib/section-layout-store.ts` keeps the same layout in the synchronous settings store
for surfaces that must know it before the first frame: one store per key, the only writer of
that key, re-reading it on every settings change, and storing `null` for the defaults unless
a later release's ids still need a home.

Any section can be the peek at the fold, so each says something while collapsed: Active
holds the climb's holds by role, Logbook your ticks at this angle (plus crew and other angles), Climbers how many others logged it,
Setter's notes their first line, Beta Videos a count or "None yet", Boardsesh grade its
grade, Community the angle with the most sends, Similar climbs the closest match by name
(or that the board needs downloading). `CollapsibleSection`'s `summary` also takes a React
node for a line that draws itself. Only the on-screen peek may ask for what its line needs,
once the climb has settled; a section further down shows a line only from what is cached
and asks for nothing until the climber scrolls to it. The Climbers card asks for nothing
before that either.

The sheet has two tabs, **Below the climb** (these sections) and **Buttons** (the player's buttons, Previous and
next, and whether the controls sit below or above the board). The buttons, their layout rule, storage and the ⋯
stand-ins are described in [climb-view-options.md](../product/climb-view-options.md).

**Active holds** (`activeHolds`, #6290) is MoonBoard only: other boards are too dense for a
list of holds to help. `visiblePlayDrawerSections` makes it eligible only when the climb on
screen is drawn on a MoonBoard, so on any other board it never mounts, never peeks and takes
no slot, whatever the stored switch says. View options and Settings → Climbs & grades →
Climb view list its switch only while the active board is a MoonBoard
(`useActiveBoardIsMoonboard`, the same gate as Board look's MoonBoard grid labels). Show all
and Hide all touch only the listed switches, and an arrow steps past an unlisted section. It
leads the default order and starts switched off, so the default drawer is unchanged; a
record saved before it existed has no key for it and reads as off, and an order saved before
it slots it in first. Switched on, on a MoonBoard climb, it is the peek at the fold.
Collapsed, its header is just its line (`ActiveHoldsLine`, a summary node drawn in the
title's place through `CollapsibleSection`'s `hideTitleWhenCollapsed`): each role's marker
followed by its wall coordinates, bottom to top (`B5`), across the row up to the chevron.
Expanded (`ActiveHoldsSection`), it is titled and lists a row a role.

The line measures each of its readings off screen and draws the richest one that fits the
row at the climber's text size (`chooseActiveHoldsLine` in `active-holds-line.ts`): every
coordinate; then only Hand cut short, never below its first coordinate and never collapsing
under its chip; then Hand as a count; then the section's title instead of a line. Start and
Finish are never cut. Widths are cached by a reading's words with every digit as 0 (the line
draws tabular figures) at module scope, with the room it last had and the reading it last
drew, which stands in until a new climb is measured; so a swipe, a playback frame or folding
the section open and shut never flashes another reading. The header's
`summaryAccessibilityLabel` reads the title and every hold ("Active holds. Start: B5. Hand:
F8, K8. Finish: J18.") on the collapsed header, whatever the line shows.

Each role's marker matches the board: its colour and the climber's override through
`resolveHoldStateMarker` (the helper the renderer's hold-state map uses), and its glyph from
the board's look (`useBoardRenderMode` in `src/hooks/use-board-render-look.ts`): classic
draws the climber's marker shape, Aura a dot, or the role glyph (━ ┃ ✕ ○) when role glyphs
are on. Each marker sits on a chip in the board's dark field colour (`BOARD_FIELD_COLORS.dark`)
in both themes, or the light field for a colour that is under 3:1 on the dark one, so every
marker clears 3:1 on a light or a dark sheet. The summary is `summarizeActiveHolds` in
`@boardsesh/play-view`. It reads frames only: no queries, no Bluetooth, nothing to wait for,
so it draws as the peek at once. On an animated climb the playback frame reaches it through
`PlaybackFrameContext`, which only Active holds reads and which stays `null` while it is not
shown, so a playback frame never re-renders the other sections.

The first eligible visible section supplies the header preview at the fold; its header
mounts before deferred content so hiding Logbook never strands the remaining sections.
The preview's bottom clears the bottom safe-area inset plus its section margin, keeping
the header above the home indicator and Android's gesture-navigation area.
With no eligible sections, the board and controls fill the viewport including safe-area
clearance, and vertical scrolling is disabled. Native scrolling uses its normal
activation distance, with iOS directional locking to reduce diagonal drift.
The carousel and scroll-intent observer run simultaneously with the scroll;
neither makes the native scroll wait for a gesture to fail. Scroll intent and
the start of a drag request deferred content when the header alone cannot scroll.
Pinch, zoomed panning, and downward dismissal retain their own gesture handling.
Browser touch, wheel, trackpad, and keyboard scrolling retain native browser behavior.
While a visible section awaits content, the drawer gets one pixel of initial
overflow so those inputs can open the content gate. Hide all removes that overflow.

### Home section controls

Home's **Customize Home** sheet (`HomeCustomizeSheet`) follows the play drawer's pattern: a
managed `ModalSheet` mounted on the Home tab on first open, Show all and Focused at the head
of the list (they scroll with it), Restore defaults under it. Both sheets are built from the
pieces in `src/components/section-layout/SectionLayoutSheet.tsx` (frame, intro, footer,
sheet list). Settings › Home is the native form with one exception (#6480, Marco's ask on
#6546): the movable sections, with switches and arrows, are the same `SectionLayoutList`
rows hosted in one full-bleed `custom` row, because the form has no reorderable row. The
"Open the app on" row, the feed's switch and Show all / Focused / Restore defaults stay native.
Android's Compose form drew no hosted row on a real phone, so there each section is a native
switch with native ↑/↓ buttons (the toggle row's Android-only `actions`). Its layout lives in `homeSectionsStore`
(`homeSectionsV2`, via `settingsLayoutStorage`); see `docs/mobile/screens/02-home.md`.

## The decision tree

```
Is it a secondary surface OVER the current screen, or its own full surface?

├─ Secondary surface ─────────────────────────► BOTTOM SHEET
│    ├─ Opened imperatively (button → present)?  → ModalSheet
│    ├─ Tied to parent state (declarative)?      → Sheet
│    └─ Must float above everything (CUSTOM overlay,   → FullWindowOverlay
│        not a native sheet)?                            (native sheets present off the key
│                                                         window — a wrapper can't lift them)
│
└─ Its own full surface ──────────────────────► ROUTE
     ├─ Deep destination (back / URL)?            → pushed route
     ├─ Full-screen interactive board (pan/pinch)?→ pushed route  (NOT a modal — rule 3)
     │    (a modal TASK with a board, like New climb → transparentModal + opaque backing, gestureEnabled: false)
     ├─ Self-contained card flow from a tab?      → modal (pageSheet)
     │    (the board picker as a quick switch on an iPhone → formSheet with detents)
     ├─ Drawer that shows the live screen behind? → transparentModal
     └─ Immersive cover hosting many sub-sheets?  → transparentModal + opaque backing
                                                    (NOT fullScreenModal over NativeTabs — rule 2)
```

## The four hard rules (the _why_)

1. **Sibling sheet hosts do not form a native stack.** A surface with several independently
   opened sub-sheets (the player's beta / queue / share / angle / tick / climb-actions) uses a
   modal route, with its sheet hosts inside that route. A small nested flow can instead mount
   its child Host inside the parent's native content and declare the managed parent/child
   relationship, as Queue history Tick does. It requires native retention and dismissal QA;
   a sibling Host with an invented presenter group remains unsafe.
   **If a sheet only needs to hand off to ONE sub-surface at a time**
   (not stack several), it can stay a sheet and instead **suspend → push a route → re-present**:
   set its controlled `open` to `false` (a coordinator self-dismiss, so it doesn't unmount and
   its local state survives), `router.push` the sub-route, and flip `open` back to `true` on a
   `useFocusEffect` when the screen re-focuses (covers the back chevron _and_ swipe-back). The
   sub-route hands its result back through a tiny pub/sub handoff. This is how `ClimbFilterSheet`
   opens the `setters` / `holds` / `zone` filters and restores its scroll position on return.
   Climb filters commit as their controls change; the sheet's X and swipe only close it after
   the native slide-down. Returned picker selections join the live filters while suspension
   preserves the sheet's position. The setters route's "Show N climbs" button remains a shortcut
   to results: its `apply: true` handoff updates the selection and closes the suspended sheet,
   which has no native close to wait for.

2. **Never `fullScreenModal` over the iOS 26 `NativeTabs`.** A `fullScreenModal` snapshots the
   presenting tab view controller for its transition; the native bottom-accessory glass platter
   then lingers stacked under the live one (doubled climb name), and the alternative —
   unmounting the accessory — churns the native tab-bar height and shoves the docked Climbs
   search field. Use **`transparentModal` + an opaque backing** instead: the tabs screen stays
   live behind it (never snapshotted), so the accessory stays mounted and stable. The player
   paints its own opaque `View` under its `GlassSurface` so the live tabs screen doesn't show
   through. See `isTabsChromeRoute` in `src/lib/route-segments.ts`.

   The rule also reaches iPad: `NativeTabs.sidebarAdaptable` owns the adaptive
   tab sidebar at every window size. Editing routes use native cards, and board
   editors fit their measured card host rather than the full window. Never
   switch to `fullScreenModal` based solely on `Platform.isPad`.

   A **pushed route** under `NativeTabs` keeps the native tab bar — and therefore keeps the
   `NativeTabs.BottomAccessory` **host mounted**. The accessory is a child of the bar, so a
   detach re-lays-out the bar; on iOS 26 that leaves the docked `role="search"` Climbs item on
   a stale frame, drawn wrong and hit-testing to nowhere until the app is force-quit (#5055 —
   the same failure `126538345` hit on the player route). The invariant: **the host mounts
   exactly when the bar is up** (`isAccessoryHostRoute`, which is `isTabsChromeRoute` under
   another name), and unmounts only on a root push/modal where the whole tab VC leaves and the
   accessory co-detaches with the bar. **Mounted is not presented**: UIKit still stops drawing
   the platter once you push (device-checked on the playlist route), so keeping the host open
   changes nothing the climber sees — it only stops *us* calling `setBottomAccessory:nil`
   under a live bar. Everything about visible chrome — the bottom-chrome reserve, the JS
   queue toolbar (Android / iOS < 26) — therefore keeps using the narrower
   `isAccessorySurfaceRoute` (#3253), which is now a presentation gate only. Keying the
   reserve on the mount gate instead reserves accessory height for a platter that is not on
   screen, which is #3776's dead gap.

   A pushed route's bottom layout must trust the UIKit safe-area inset for the chrome that is
   actually present — `NativeTabContentInsetProbe` stays mounted across the push and republishes
   it — and must not add the tab-bar height a second time.

   **Bottom-chrome geometry contract.** "The UIKit inset" is ambiguous — there are two
   sampling points with different semantics, and conflating them is the recurring bug class
   behind #3967/#3973/#4089 and the Start-capsule regression:
   - The **root** `SafeAreaProvider` (what `BottomChromeMetricsProvider` in `app/_layout.tsx`
     samples) reports the _window_ inset: home indicator only. UIKit tab-bar chrome never
     reaches it.
   - Each tab's content sits inside a **nested per-tab `SafeAreaProvider`** (expo-router's
     `NativeTabsView` wraps every tab in one); _that_ inset folds in the tab bar, the
     BottomAccessory, and the live minimize state. `NativeTabContentInsetProbe` (mounted in
     every phone tab `_layout`, focus-gated) publishes it through
     `src/lib/native-tab-content-inset-store.ts` so root-level consumers position with the
     measurement instead of a reconstruction.

   Rules: position against the inset measured at the surface you're positioning in, or consume
   the published measurement via `useBottomChromeMetrics()` — `scrollBottomPadding` for
   list/scroll content, `floatingControlBottom` for absolute overlays, `fixedFooterBottom` for
   docked footers, `preSessionFooterBottom` / `inSessionListBottom` for the session surfaces.

   **Bottom-docked native sheets are the inverse case**: a sheet presents over the tab bar, so
   the only chrome its content must clear is the **window's** bottom inset (home indicator /
   gesture bar) — never its mount point's. A sheet mounted inside a tab inherits the per-tab
   provider, whose 139pt inset floated the filter sheet's Apply button ~105pt up into the sheet
   (#3776's "dead gap"). Every sheet footer/body bottom pad goes through
   `useWindowBottomInset()` (`src/hooks/use-window-bottom-inset.ts`, fed by
   `WindowInsetPublisher` in the root layout); the shared `Sheet` / `ModalSheet` wrappers
   already do. Sheets mounted at the app root get the same value either way — the hook makes
   the mount point irrelevant.
   Never hardcode what UIKit "must" have folded into an inset; constants are fallbacks for the
   pre-measurement frames only, and test fixtures carry DEVICE_VERIFIED / INFERRED provenance
   labels (`src/hooks/__tests__/bottom-chrome-metrics.test.ts` — extend its matrix when adding
   a chrome state). On-device verification without a rebuild: Settings → Developer → "Bottom
   chrome diagnostics" overlays the live values (dev, preview builds, and `pr-<N>` OTA
   channels).

3. **Board gestures and modal/sheet pan don't mix.** A full-screen board you pan/pinch (the
   `holds` and `zone` filters) is a **pushed** route, not a modal — a modal/sheet's own pan
   gesture competes with the board's. The one way to put a board in a modal is to switch that
   pan off: `gestureEnabled: false`, with an X as the way out. New climb does this, because it
   is a modal task (a draft you finish or leave), not a destination to push.

4. **`ModalSheet` (imperative) vs `Sheet` (declarative) is about _how it opens_**, not how it
   looks: a ref you `.present()` (or its controlled `visible` prop) vs a component whose presence
   in the tree shows it. Pick `ModalSheet` for on-demand surfaces (the common case); `Sheet` when
   the sheet's lifetime is bound to parent state.

5. **Sheet content must clear the bottom safe area itself — the native `@expo/ui` sheet does
   not.** The sheet draws under the system bottom inset on **both** platforms: the Android
   edge-to-edge nav bar (~48dp 3-button bar / gesture pill) and the iOS home indicator (~34pt).
   A control at the bottom of a sheet needs the **window** bottom inset added to its padding, or
   it sits under the bar (Kilter/Tension users on Android 3-button nav hit this on the board
   sheet). Read it from `useWindowBottomInset()`, never `useSafeAreaInsets().bottom`: inside a
   tab, the local inset includes the tab bar (up to 139pt) that the sheet covers, which is the
   dead gap in rule 2. The shared `Sheet`/`ModalSheet` wrappers add it to their pinned `footer`
   and, for a **footerless** body, automatically via `withSheetBottomInset` (composed on top of
   your `contentContainerStyle`). A sheet built on the raw native primitive (its own
   `BottomSheetModal` + `BottomSheetFlatList`, e.g. the board sheet / queue list) owns this
   itself: add `useWindowBottomInset() + spacing[N]`. Apply on both platforms. The inset is 0
   when there's nothing to clear, so there's no double inset.

6. **Actions go in the top bar.** See "Where actions go" below.

## Where actions go

The app supports two places for a sheet's or screen's actions, and only two.

1. **The top bar: the default for every sheet, modal route and flow step.** The way out (Close,
   Cancel, Not now, Back) goes in the leading slot, the one primary action (Done, Save, Connect,
   Join, Try again) in the trailing slot, `prominent` when it commits. A sheet passes `SheetTopBar`
   through its `header`; a `headerShown: false` modal route renders `SheetTopBar` at the top of its
   body; a route with a native header calls `useHeaderActions`. Nothing that dismisses or commits
   sits in the body, where a short text leaves it floating halfway down a tall sheet. Secondary and
   destructive actions (Unlink, Leave preview) become rows in an `InsetGroupedList` at the end of
   the content (`InsetGroupedActionRow`). Apple's [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets)
   page puts Cancel on the leading edge and Done on the trailing edge, and
   [Toolbars](https://developer.apple.com/design/human-interface-guidelines/toolbars) asks for one
   primary action on the trailing side. A top bar never moves with the keyboard, the bottom inset or
   error text, so this also removes the bottom-button yank (buttons jumping after a sheet opens, or
   when the keyboard opens or closes).
2. **A bottom action bar: `BottomActionBar`.** Large buttons pinned in thumb reach, for two kinds of
   surface only. A **decision screen** is a full-screen question with two (at most three) answers
   of equal standing and nothing to edit, like the analytics consent: equal weight, stacked,
   `placement="screen"`, above the home indicator. A **quick repeated commit** that must stay under
   the thumb, like logging an ascent: the last action emphasised, side by side, `placement="sheet"`
   in the sheet's `footer`. The bar is safe-area aware, keyboard-aware as an option, and takes the
   platform's button look (Liquid Glass on iOS 26, Material 3 on Android and in the browser app).

   One screen has a single action there: the end of a video import, with **Post N sends** under a grid of every video
   (owner decision). Its way out is still in the top bar.

   One flow has it for a single button: looking at videos before posting them (`PostSendView`, then `SendDetails`).
   The same tap goes on from video to video there, as in the editors of Reels and TikTok, so it stays under the thumb.
   This is a decision for that flow, not a pattern for other steps.

   An answer marked `suggested` is our guess, waiting for a tap: a dashed outline and no fill, whatever `emphasis`
   says, with "suggested" added to its screen reader label. It keeps its slot's size. React Native draws it
   (`SuggestedActionButton`) because neither SwiftUI's nor Compose's button can dash its outline.

Two guards hold this. `no-bottom-footers.test.ts` fails on a new sheet `footer=` and on any file
outside its allowlist that uses `BottomActionBar`, so each new bottom bar is a reviewed choice.
`sheet-actions-in-top-bar.test.ts` fails on a body `Button` labelled Done, Cancel, Close, Save,
Continue, Connect, Not now, Got it or Try again in a file that renders a sheet or a modal route; its
shrink-only allowlist names each exception (an inline retry under a load error, a card on a
scrolling page) and why.

**Climb filters apply live.** `ClimbFilterSheet` commits filter selections as controls change,
including Reset and returned setter, hold and zone selections. Its pinned header is X / Filters /
Reset: the short secondary Reset stays trailing, with no confirm action. X, swipe and other dismiss
paths only close the sheet; they keep the latest selections. The matching climb count is a
single secondary subtitle in the existing `SheetTopBar`, not an action or a separate body row.
The body starts with Climb name, without an introductory explanation block. No Search, Show or
Done button is needed to commit the filters.

**Android Filters uses one native Compose tree.** Its Material modal sheet contains
its own pinned header, grouped form and horizontal grade rail. It opens partially
expanded and lets Compose hand vertical scroll gestures to the sheet. Do not wrap
this form in the community sheet's React Native host: that separates the native
scroll owners. The shared filter model and live-selection handlers remain in
`ClimbFilterSheet`; iOS and browser presentation stay unchanged.

The Android Filters sheet disables Material's automatic content insets (#8446).
Its offset-dependent top padding can change a tall sheet's measured height and
expanded anchor during a handle drag, causing repeated bouncing. Keep the safe-area
padding inside the fixed-height Compose column instead, reserving the default
48dp handle and the top safe area when bounding its height. Fixed top padding on the
sheet also protects the handle when keyboard constraints shrink the native modal
without changing React Native's window height. The sheet's `imePadding`
modifier still clears the keyboard; explicit content insets alone disable Material's
default keyboard padding. This uses existing native APIs and needs no new binary.

The Expo UI lazy-list bridge patch supplies scroll snapshots, initial position
restoration and native centering. Picker navigation snapshots the form's section
key and the grade rail position before suspension, then restores them on return.
Grade tap/range rules are shared with the React Native rail; Android uses its
system long-press timing. Centering stops when the user touches the rail. These
native bridge additions require a matching app binary; an old cached client cannot
verify them. Android SDK 58 matches source-build patterns against Gradle
project names: keep both `@expo/ui` (iOS) and `expo-ui` (Android) in
`expo.autolinking.buildFromSource`. The Expo UI Android patch guard checks this;
a valid native build selects the source dependency and runs
`:expo-ui:compileDebugKotlin` in its APK assemble graph.

Filters alone opts into the Expo UI `recoverSettledTouches` patch. Foundation
1.12.1 can retain its animation flag after an anchor changes during a drag,
causing the sheet to consume later taps. After an established visible detent
changes, the patch waits for released pointers and checks that the sheet is
settled at its target with no explicit command running. It then enters that
same detent through Material3's public API once. Initial presentation, Hidden
and same-detent releases do not trigger this recovery.

An actual native cancellation during a pressed gesture, such as rotation,
instead returns Filters to the visible detent captured on the first DOWN.
The nonconsuming observer uses `PointerInputModifierNode.onCancelPointerInput`;
ordinary UP and fling never request this rollback. A new gesture, explicit
command, reset or detach invalidates it. Rollback runs once while the same
observer and sheet remain attached, pointers are released and no command is
active; it skips a starting anchor that is no longer available and gives native
Back or scrim dismissal priority. It does not
wait for an animation flag or override a newer interaction. Both recovery paths
use public Material3 methods, with no timed reset or private state; other sheets
retain Expo's default behavior. Native QA must cover repeated expand/collapse,
taps after each drag, fast reversal at an anchor, rotation during a held drag,
keyboard expansion, swipe dismissal and picker suspension/return.

Native drags do not report their detent to the coordinator. Picker return preserves
the scroll offset but may reopen halfway after a dragged expansion.

**Filter sheet parts are shared.** The sheet is built from the parts in
`src/components/filter-sheet/`: `FilterSheetSection` (headline group), `FilterLabelRow` (muted
sub-label with an optional pin and description; the iOS SwiftUI Filters form has no pins, and which
chips show, in what order, lives in Settings › Climbs & grades › Quick filters), `FilterChip` /
`FilterChipGroup`, `FilterNameField`,
`FilterTappableRow` and `filterSheetStyles` for the gaps between them. A second filter sheet
uses the same parts, so the two read and space the same. Ranges use `RangeRail`
(`src/components/grade/RangeRail.tsx`) through `GradeRangeRail` or `AngleRangeRail`. A filter
sheet that pushes a picker route (setters, holds, zone) suspends and re-presents through
`useSheetSubRoute` (`src/hooks/use-sheet-sub-route.ts`): call `suspend()` right before
`router.push`, key the native host with `presentEpoch`, pass `open: !suspended` to the
coordinator, and wire `scrollRef` / `onScroll` / `onContentSizeChange` to the scroll body so the
offset comes back. A setter picker route renders `SetterPickerList` and feeds it its own query.

**The playlist screen is `ClimbFilterSheet`'s second consumer** (#6651). It does not copy the
sheet; it opens the Climbs one through optional props, and the Climbs tab passes none of them, so
its sheet is unchanged. `useClimbFilterSession` (`src/hooks/use-climb-filter-session.tsx`) builds
every prop the playlist passes:

- `sections` hides rows. A playlist hides Recent, the Collection's My drafts option, Other angles,
  and the Setters, Hold types and Board region rows. With no active board it also hides Your
  progress, Climb later, Following and Beta videos, whose filters pass only active-board climbs.
  A hidden option still shows while it is the value in force, so it can be undone.
  With all three picker rows hidden, the sheet also skips the hold prewarm and the setter /
  hold / zone handoff listeners.
  The Setters, Hold types and Board region rows are on in a playlist (see "The picker seam"
  below); a smart list and a setter page hide the rows that do not apply to them.
- `liveCount` turns the catalogue count query off and shows the playlist's own match count, the
  `totalCount` of the request on screen.
- `defaultFilters` is the Reset target and what "anything to reset" is measured against (a
  playlist starts with both climb types on). `onReset` hands Reset to the list, which also owns
  the sort, the name and "Fits my board".
- `sortControl` swaps the Climbs sort chips for the list's own keys and spells each direction out
  ("Easiest first" / "Hardest first"); the playlist's own order has no direction, and Random
  shows Shuffle again instead.
- `boardFit` adds the "Fits my board" switch under The climb. `pins` points the pin toggles at the
  playlist's own store (`pinnedPlaylistChips`); a kind the playlist cannot pin shows no pin.
- `gradeBoardName` and `namePlaceholder` cover a playlist with no active board, where the sheet
  has no `boardConfig` to read grades from.

**The picker seam.** `ClimbFilterSheet` takes `pickers?: ClimbFilterSheetPickers`:
`{ stack: 'climbs', heatmap }` or `{ stack: 'discover', heatmap, setterList }`. The Setters, Hold
types and Board region rows push onto the stack the list lives in, from the `PICKER_PATHS` table
in `ClimbFilterSheet.tsx`:

| Stack | Setters | Hold types | Board region |
| --- | --- | --- | --- |
| Climbs | `/(tabs)/climbs/setters` | `/(tabs)/climbs/holds` | `/(tabs)/climbs/zone` |
| Discover | `/(tabs)/discover/playlist-setters` | `/(tabs)/discover/holds` | `/(tabs)/discover/zone` |

`discover/holds.tsx` and `discover/zone.tsx` are one-line re-exports of the Climbs screens.
`discover/playlist-setters.tsx` is its own screen: it lists the setters of one playlist or smart
list (`usePlaylistSetters` in `@boardsesh/playlists-react`), and is registered in
`app/(tabs)/discover/_layout.tsx` with opaque headers. Its trailing button is "Show climbs".
Why an explicit `pickers.stack` and not `useScopedRouter`: that hook only rewrites `/settings*`
and `/users/*`, and only two stacks open these pickers.

- **Handoff ids.** Every picker handoff (`src/lib/{setter,hold,zone}-filter-handoff.ts`) is
  addressed. Each mounted sheet mints one id (`createFilterPickerHandoffId()` in
  `src/lib/filter-picker-handoff-id.ts`; the Logbook uses the same counter), every push carries
  `handoffId`, and `subscribe(handoffId, listener)` only receives picks addressed to it. A route
  opened without an id hands its picks to nobody. The reason: the Climbs tab's sheet stays mounted
  (suspended) under a setter page pushed from the setter picker. That setter page has its own
  sheet, and before ids both sheets took the Hold types picks.
- **Heatmap.** `heatmap: false` makes the sheet send `heatmap: 'off'` (and no `heatmapSearch`) to
  Hold types, which then hides the flame toggle. The heatmap counts the board's catalogue, not a
  playlist.
- **Accessory.** `isAccessoryHiddenRoute` (`src/lib/route-segments.ts`) hides the bottom platter
  on `climbs/holds|zone` and on `discover/holds|zone`.

The playlist's ≡ filter button sits in the native header. Like any screen that sets `headerRight`
itself, `PlaylistDetailView` wraps it in `ownHeaderRight()`.

- **Sheets.** Pass `<SheetTopBar>` (`src/components/SheetTopBar.tsx`) through the `header` prop of
  `ModalSheet` / `Sheet`. The header sits above the body and outside its scroll. Trailing is the
  confirm. Mark it `prominent` for the sheet's main action, `disabled` until the form is valid,
  and `loading` while it saves. The spinner takes the label's place without changing the width.
  `trailingAccessory` (a "?" help button, say) sits before it. The title yields when room runs
  short: it goes off-centre, then truncates. The actions never truncate.
- **Leading: xmark or Cancel.** Use `close` (an xmark, as the iOS 26 system sheets do) when leaving
  loses nothing: pickers, detail and filter sheets. Use `cancel` (the word) when leaving would
  throw away an edit: forms and reports. Use `back` for step two onward of a multi-step sheet.
  Bug-report, rating and QA-verdict sheets use a leading `close`.
  Bug-report and rating sheets keep their unsaved-change guard; QA-verdict sheets dismiss directly.
  Climb-report and wall-report sheets keep the form-default dismissal controls.
- **How the confirm looks.** One spec, in `docs/design/mobile-chrome.md`, "Top-bar buttons". Name the
  trailing action's `kind`: `confirm` when it saves or commits the climber's own edit (Save, Add, a Done
  that commits a value), `send` when it sends or reports to someone else (Submit, Report, Claim),
  `forward` when it moves on, applies, or closes a confirmation (Next, Apply, a post-submit Done). On
  iOS 26 a confirm is a ✓ in a brand circle the size of the leading X; its label is the spoken name. A
  destructive commit is red text, never a red ✓. Send and prominent forward actions are a brand capsule
  in a sheet. On Material all of them are brand text with no fill. A Done with nothing to commit is no
  confirm action: give the surface a leading X instead. A live filter sheet can keep its short
  secondary Reset in the trailing slot. In a native header on iOS 26,
  `useHeaderActions` renders the trailing side as native bar items (see the guidelines for the loading
  and accessory cases). A screen that sets `headerRight` itself with `setOptions` wraps it in
  `ownHeaderRight()` so a native item never hides it. A leading action takes `disabled` too, with the
  same dimmed look.
  Bug-report, rating, QA-verdict, climb-report and wall-report submits are a compact presentation
  exception: use `kind: 'confirm'` with the localized Send label. Liquid Glass shows the ✓ circle;
  Material shows Send as brand text. Send remains the spoken label in both variants.
- **Pushed or modal screens.** Call `useHeaderActions({ leading, trailing })`
  (`src/hooks/use-header-actions.ts`). It takes the same shape and sets the native stack's
  `headerLeft` / `headerRight`. On iOS 26 those render as Liquid Glass bar items, and on Material
  as top app bar actions. The hook only writes the slots you pass and never clears one (a form
  that can be swapped for a not-found state while the route stays passes `clearOnUnmount`), so leave
  out `leading` (or pass `null`) to keep what the layout sets, such as the spray flow's
  leave-guarded X. Don't pass `leading: back` on a pushed stack screen: the native back chevron
  keeps its long-press history menu, and ours would not.
- **Multi-step flows** (the spray wizard). Step 1 shows an X as leading. From step 2 on, show a
  back chevron instead (disabled while a request runs), and blank the title: the body's step
  counter says where you are, and a German forward label plus the X would not fit at 375 pt. The
  one exception is a settings-style form step ("Name your wall"), which is named in the bar the way
  Settings pages are. Leaving from there is a swipe down through the leave guard, or back to step
  1's X; Android Back steps back like the chevron. Trailing is the step's forward action: "Next",
  and "Save" on the last counted step. Pass a
  leading action on every step: the hook never clears, so a step that leaves it out keeps the
  last step's chevron.
- **Secondary content actions** ("Reset", "Reset corners", "Choose from your photos") sit inline
  next to the content they act on, the way Photos puts Reset over the crop. The live climb filter
  sheet keeps its short Reset pinned alongside Close, with no confirm action. Never stack secondary
  actions under a primary button.
- **Errors** go in a slot that is already there: `SheetTopBar`'s `error` with `reserveErrorSlot`,
  or a reserved line under the field. Showing an error never moves a control.
- **What stays at the bottom.** Composers (`CommentSheet`'s input and Send, Messages style, and the one under a video's comments), bottom
  tool palettes (`SprayEditorBottomBar`) and FABs. They are tools, not form actions. The sign-in
  screens keep their submit under the fields for now (to be decided separately). Delete account's
  confirm is the header's trailing action, in red.
- **The bottom action bar's users** are the analytics consent (a decision screen) and
  `LogAscentSheet`, whose Attempt / Save stay at the bottom for thumb reach while logging an
  ascent. In a sheet the bar's buttons are `BottomActionButton`: on iOS React Native owns the
  touch, so the focused note field in the same sheet never takes the tap.

## Comments over a playing video

The comments in the video player (`src/components/video-comments/`) are a panel that belongs to the player, not a
`@expo/ui` bottom sheet. The video has to stay in sight, get smaller with the finger and keep playing, and the
sheet can't do that on either platform (read in the version we have, SDK 58):

- **Android** draws a Material `ModalBottomSheet` in a window of its own. It dims what is behind it, takes the
  touches, and hides the player from TalkBack. The wrapper passes nothing on to switch that off.
- **iOS** could leave the back undimmed with a `presentationBackgroundInteraction` modifier. But the sheet only tells
  us where it came to rest, so the video can't follow the finger, and on an iPad it is a card in the middle, over the
  video.

This is for something that plays or moves behind it. Any other list of comments stays in `CommentSheet`. A panel like
this has to do by itself what a sheet gets for free: Android's Back, the keyboard, the escape gesture and the first
focus of a screen reader. `CommentsPanel.tsx` has all four, and `use-video-comments.tsx` sends a screen
reader back to the button afterwards. Sheets that open from it (a report, the rules) are ordinary ones.

The rules sheet is not rendered in the panel but beside the page (`sheet` of `useVideoComments`). The panel can go at any
moment, with the video, and then the sheet has to get `visible={false}` and slide away. When the tree around an open
sheet unmounts, nothing tells the native sheet to close.

## A map inside a sheet

A wizard step inside the Boards sheet never draws its own draggable panel. A panel with a grabber, a
rounded top and a shadow under a map, inside a pageSheet, is a sheet on a sheet: two grabbers, and a
drag that fights the sheet's own swipe down. Put the map in a card at the top of the step's list
instead (`MapCardList`, `src/components/gym-directory/`): the list is the one vertical gesture, the
card's frame ends where the rows begin so Apple's Maps / Legal link stays visible, and the step's
pinned controls start below a transparent bar. The card is not inside the scroll view: on Android
a ScrollView takes every vertical pan and pinch that starts on a child, and Google Maps never asks it
not to, so the list keeps an empty spacer and the card floats over it, moved by the scroll offset on
the UI thread. "Which gym?" (`GymStep`) is the example, and so is the Boards copy of the gym map
(`/boards/gyms`, `GymFinderCardScreen`). The full-bleed map with one draggable panel stays the shape
for the root `/gyms` (`GymFinderMapScreen`), a full-screen route of its own. Both shells share one
hook, `useGymFinder`, and the browse rows (`GymBrowseRow`); only the frame differs.

A step whose map is the point of it, like Add your gym (`NewGymStep`, where the climber moves the
map under a dot), passes `cardPinned`: the card sits above the list and never scrolls, so focusing
a field can't take the map away. While a field whose content is in the rows is in use it passes
`cardCompact` too: the card clips to the map's middle band, leaving the rows 120 pt above the
keyboard, and folds only where an 88 pt band won't fit. It clips and moves the map by layout instead
of resizing it, because a resized map reports a camera move nobody made.

The same goes for a searchable list: the builders' gym row (Edit board, Set up, a spray wall's
details) pushes `/boards/gym-picker`, the gym step in pick mode, and takes the answer back through
an addressed handoff (`gym-pick-handoff.ts`). It used to be a list in a sheet on the Boards sheet.

## Pushing a route from INSIDE a modal route (the cross-navigator trap)

The in-tree-opener rule above is about sheets. Routes have their own version of it, and it
bites the other way round.

`/play` is a `transparentModal` in the **root** stack. New climb used to be
`/(tabs)/climbs/create`, a `modal` in the **climbs-tab** stack — a different navigator, mounted
_beneath_ the root modal. A `router.push('/(tabs)/climbs/create')` fired from inside the player
pushed create into a navigator that was already covered: create stacked **under** the still-live
player. (When create was a bottom-sheet drawer, it also stranded a scrim over the search list
once you navigated away.) New climb is a root route now (`/create-climb`, and the old path
redirects to it), but two root modals still stack in push order, so the player must be gone
before create is pushed.

**The fix: finish each live surface in order, then push.** An edit/remix action claims a
one-action guard synchronously, before closing its custom overlay. It then awaits the source
managed sheet (Board or Queue), awaits the player route's close transition when the player is a
modal, and only then pushes create:

```text
claim action → dismiss source sheet → settle → dismiss /play → closing transitionEnd → push create
```

`dismissAndWait()` can return `aborted` when its source-sheet owner unmounts; that aborts the
rest of the handoff. The `/play` route has one deliberate exception: after its own callback has
called `router.dismiss()`, route teardown is the expected close path, so its bounded native-stack
ceiling remains alive when `transitionEnd` cannot arrive from the unmounted screen. A stale player
callback invoked _after_ the player already disappeared still returns `aborted` without calling
`router.dismiss()` again. Repeated taps join neither a second dismiss nor a second push because
the action guard is set before the first asynchronous boundary.

`handleSwitchBoardFromDrawer` (`use-drawer-board-switch.ts`) does the same
`router.dismiss()` → `router.push('/boards')` when the player's Switch to {board} (#8510)
routes to the board picker, and takes the videos under the player along (next section) —
but copy the shape, not the code: it is **ungated**, so in a
pane (the JS tablet shell or the iPhone Duo's split, where there is no `/play` route) it pops
whatever is focused instead. The gated
version is `useCreateClimbNavigation`
(`src/components/create-climb/use-create-climb-navigation.ts`), and both remix/edit entry
points (`useClimbActions`, behind both the native row menu and the player's ⋯) go through
it.

Two things that are easy to get wrong:

- **Let the route own its close waiter.** The actual `/play` route subscribes to its native
  stack's `transitionEnd` before calling `router.dismiss()`, ignores events where `closing` is
  false, and uses its bounded ceiling if that dismissal unmounts the route before the native event
  can reach JS. If the route was already gone before the callback starts, it returns `aborted`
  instead of popping the now-visible route underneath. On web there is no native transition to
  await, so dismissal completes immediately. Thread this callback down through the in-tree opener;
  a hook mounted in a sibling root provider cannot safely subscribe to the `/play` navigator.
- **Omit the player callback when there is no player route.** The same menu opens from the
  climbs list and BoardSheet, and on the **JS tablet shell at regular width (Android tablets,
  Expo web, an iPad on Material) and the iPhone Duo's split the player is an inline pane**. Those
  entry points must not call `router.dismiss()` or they can pop an unrelated route. The native
  iPad has no pane: its player is the `/play` route, as on iPhone. The callback's presence is the gate; do not infer it from root-level segments.

The rule of thumb: **before pushing a route, ask which navigator it lands in.** Same navigator
is fine. A navigator _below_ the modal you're standing in needs the dismiss first.

## The player over a video (`/play` on `/video`)

A tap on the climb of a video with no `/play` under it opens the player **over** the video:
the stack is `…, video, play`, both root `transparentModal`s, so the drawer presents above the
video and the video stays mounted, paused, under it (`use-open-climb.ts`). Closing the
drawer pops one route and the video is in front again. With a `/play` already under the video
the video closes first instead: `router.navigate('/play')` reuses only the route in front, so
it would make a second `/play`, and both read the one `playTarget`.

Three things follow, and each is handled in one place:

- **A way out to a page takes the videos along.** Every `/play` exit that dismisses and then
  pushes goes through `dismissPlayerAndWait`, built from `usePlayerDismissAndWait(leaves)` in
  `app/play.tsx`. `leaves` counts `/play` plus every `video` directly under it
  (`videosUnderPlayer` in `lib/climb-videos/drawer-over-video.ts`), and one `router.dismiss(n)`
  takes them all before the push. A video left there would cover the page. A new exit must use
  that callback, not its own `router.dismiss()`.
- **A close takes them along once the climber has used the climb.** `usePlaySwipeDismiss` asks
  `closes` from `useWayBackToVideo` right before it dismisses: one route while the way back
  holds, all of them once something ended it. For a video under the drawer only a commit ends
  it (queued, lit, logged, a Bluetooth write: the `forgetWayBack` / `endsWayBack` callers).
  Blur, time away and another climb call `forgetVideoToOpen`, which spares it.
- **A video opened from that drawer never stacks on it.** `openVideo` / `openOwnVideos` ask
  `drawerOverVideo()` (registered by `/play`) first: back to the video underneath when it is
  the same one, or leave the drawer and the videos under it, then push. The caller's
  `leaveClimb` does the leaving, or the drawer's own `leave` when there is none (a notice).
  The push after it does not ask again, so a drawer that is somehow still there can't loop.

The video route closes itself with `routesFrom` (it and whatever lies over it), because
`router.back()` would pop the drawer in front of it instead, as after signing out. Its light
`SystemBars` entry is only mounted while it has focus, so the drawer over it gets the app's
bars. Product rules: [video-swiping.md](../product/video-swiping.md#over-the-video).

## Same-navigator modal inheritance (a root route pushed over a root modal)

The opposite case also goes wrong, quietly. The board picker (`/boards`) is a root `modal`.
Pushing a root route that has **no `presentation`** from inside it (`/gyms`, `/gyms/edit`,
`/gyms/analytics`, `/auth/login`) does not push a card: expo-router presents it as **another
modal**, because a modal sits under it. On iOS that is a second page sheet on the first, with
its own rounded top; on `/gyms` it also carried the gym map's draggable panel, three rounded
tops in a row.

expo-router 58 (`build/react-navigation/native-stack/utils/getModalRoutesKeys.js`) decides it
here, walking the root stack's routes in order:

```js
if (acc.length && !presentation || presentation === 'modal' || /* …every other modal kind */) {
  acc.push(route.key);
}
```

Once one route is a modal (`acc.length`), every later route with no `presentation` joins it.
`NativeStackView` then renders it with `presentation = 'modal'`, and in development it warns:
_"Route … has no presentation option, so it is shown as a modal because a modal screen is below
it."_ Giving the root route `presentation: 'card'` is no fix either: on iOS a card above a modal
is pushed behind the modal (the next warning in the same file).

**The rule: a screen the picker opens is registered in the picker's own stack.** Add a one-line
re-export under `app/boards/` and register it in `app/boards/_layout.tsx`:

```tsx
// app/boards/gyms/edit.tsx
export { default } from '../../gyms/edit';
```

The gym screens all have one: `app/boards/gym/[gym].tsx`, `app/boards/gyms.tsx`,
`app/boards/gyms/edit.tsx` and `app/boards/gyms/analytics.tsx`, and so does Edit board's Manage
access (`app/boards/privacy-access.tsx`). The gym map's two files each name their own shell
(`GymFinderMapScreen` at the root, `GymFinderCardScreen` in the picker) instead of re-exporting
one screen. A screen registered in both stacks pushes into the one it stands in: the builders in
`src/components/gym-page/gym-page-route.ts` (`gymPageHref`, `gymMapHref`, `gymEditHref`,
`gymAnalyticsHref`) take a stack, and `useGymRouteStack()` reads it from
`GymRouteStackContext`, which `app/boards/_layout.tsx` provides as `boards` around its `<Stack>`
(the default is `root`).

**Never read the stack from `useSegments()`.** Segments are the FOCUSED route, not the one a
screen is mounted in: the root gym map under a Boards modal would read `boards`, swap its shell
and remount its map, and the picker's copy would read `root` the moment anything above it has
focus. The context is fixed by where the screen is registered.

A screen that can only ever be inside the picker (`addBoardRoute('gym_map')`) names the `boards`
copy directly.

The moderation pages are root modals without a stack of their own, so the queue of reported climbers
opens a profile through `app/moderation/climber/[userId].tsx`: a root `modal` of its own around the
same profile, with Close in front (`modalClose` in `ModerationHeader.tsx`). `/users/[userId]` pushed
there would be a page sheet too, but with no button to leave it. The queue of reported comments does the
same for a session and a gym, and the queue of reported gym notices for a gym (`app/moderation/session/[sessionId].tsx` and `app/moderation/gym/[gym].tsx`).

Sign-in has no copy: from inside the picker `openSignIn(router, stack)`
(`src/lib/routing/open-sign-in.ts`) calls `router.dismissTo('/auth/login')`, which pops the picker
and puts sign-in in its place (StackRouter's `POP_TO` with no `auth` below), so it opens as the
full-screen card it is from the tabs. The root `auth` screen keeps no `presentation`:
`transparentModal` there would change every sign-in in the app for a path no native climber
reaches today (AuthProvider replaces the whole app with a redirect to sign-in while signed out).

Inside the picker the iPad spray screens are plain pushes too. A `modal` presentation there was a
card on the Boards card, not the full-screen cover the old comments promised.

Left as they are, by design: short confirm sheets over the picker (ExistingWallsSheet,
WallNotListedConfirmSheet, the duplicate and serial prompts, board details, share and report) and
ClaimGymSheet on the gym page. Each is one decision, not a screen to move around in.

## A latency footgun (any route)

### Player swipe dismissal

The player's scroll container uses RNGH 3's `LegacyScrollView`, because its
dismiss, carousel, pinch and zoom-pan gestures still use the builder API.
RNGH 3's default `ScrollView` uses the hook API; relations cannot cross those
APIs, so the native scroll cancels the dismiss gesture (#6901). Keep the scroll
container and its related gestures on the same API when migrating them. Main's
preview runtime still uses RNGH 2, where that same legacy handler is named
`ScrollView`, so select `LegacyScrollView` only when the module exports it and
otherwise keep `ScrollView`.

The player keeps its native opening and chevron-close transitions. A downward
swipe instead owns one Reanimated translation for the entire route surface,
including its opaque backing and glass. `use-drawer-dismiss-gesture` continues
that transform on release with the downward velocity and a clamped spring. It
does not wait for JavaScript to start a second native animation from the dragged
position: that handoff caused a visible pause just after release.

`use-play-swipe-dismiss` removes the route only after the spring finishes. It
sets `animation: 'none'`, then yields two animation frames before dismissal so
the option update and removal are separate native mounting transactions. Those
frames happen with the player already offscreen. The closing latch survives
gesture finalization, blocks repeat touches and chevron taps, and releases on
animation cancellation. A completion after unmount is ignored; if another modal
has taken focus, the player restores itself underneath it instead of dismissing
the newer modal. The route's existing programmatic close waiter stays native.

Every opening advances a motion revision. Touch-down captures it; updates,
release and finalization reject a different revision. Release carries that
ownership through the JavaScript completion and both removal frames. A fresh opening
cancels pending motion; callbacks from the previous revision cannot close it.
Native removal attempts have separate identities: an aborted attempt can restore
itself, but cannot restore a later removal. Restoration also retires old motion.

After native removal has been requested, the departing route stops consuming
targets. Its cleanup retires only the nonce it actually served, including that
nonce's board override. The host retries an explicitly requested navigation once
after unmount when a newer target is still pending. This retry preserves the
nonce and checks the credential generation; it excludes pane opens,
superseded targets, and targets another route already consumed.

The tablet-shell and phone-split panes do not receive this route-owned animation. Keep the modal's
live-behind presentation and accessory-host mount rules above when changing it.

### Opening a heavy route

A modal route's present animation starts after React commits its first frame.
The player mounts its board and gesture core in that commit, using exact cached
artwork and geometry when available. Defer optional details and observers rather
than adding a frame before the board: that delay previously exposed a blank
player during presentation. See `app/play.tsx` and `PlayCore.tsx`. Don't use
`InteractionManager` for this: it
waits out the whole transition and is disabled in screenshot mode.

The board and carousel mount immediately with positive dimensions from the exact layout
cache or an initial contain-fit estimate. Viewport, title, Logbook, and image measurements
refine that geometry without gating the board's mount. Give both the image and zoom
wrapper explicit dimensions: a cached image painted at an implicit size can visibly grow
when layout corrects it during the native slide. Ordinary resizing and climb changes
reuse the carousel and its pager. This first-commit behavior also applies in screenshot
mode.

`PlayCore` keeps the ordered angle, wall-latch, mirror, and relay effects together. Its
navigation model, layout measurements, selection handlers, favorite actions, and sheet
hosts live in separate modules. The sheet host stays mounted beneath the existing root
View; visibility does not control its lifetime. Composer credential keys are distinct
per sheet so an account change resets each draft.

## Worked examples

- **Queue / Board / LogAscent / Angle / ClimbActions / AddBetaVideo** — secondary, opened on
  demand → `ModalSheet`. The bread and butter.
- **Report climb** — `ReportClimbSheet`, a `ModalSheet` opened from the climb actions menu; from
  the player it runs through the in-tree opener override (`onReportClimb`, same shape as
  `onAddBetaVideo`), so `PlayDrawer` mounts its own copy and the root `DrawerHostProvider` mounts
  the other.
- **Moderation feed** (`app/moderation.tsx`) — root-stack `modal` card, so it presents above the
  player as well as from Settings and from a proposal notification in either tab. It lived in
  both tab stacks first, and that was wrong: the play drawer's Community section links into it, and
  `/play` is itself a root `transparentModal`, so a tab-stack push landed *beneath* the player (the
  rule-1 trap above). The deep-link param is `proposalUuid`, plus `climbUuid` / `boardType` when the
  caller has them.
- **New climb** (`/create-climb`, root stack; `/(tabs)/climbs/create` redirects there) — a
  focused modal task, like Mail's compose or a new reminder (HIG "Modality"). On an iPhone it
  is a full-screen **`transparentModal`** with an opaque backing, the same shape as the player:
  a `modal` pageSheet left the climbs list showing behind a card, and `fullScreenModal` is
  banned over `NativeTabs` (rule 2). A regular-width iPad and the iPhone Duo's inner display
  keep the native editing **`modal`** card, decided by size class when the route is pushed
  (`create-climb-presentation.ts`). Android keeps its M3 full-screen dialog
  (`animation: 'slide_from_bottom'`, a `modal` route). `CreateDrawer` measures its root's width
  and height and fits the board to whatever it got; it pads for the status bar everywhere
  except inside the iPad card. Five decisions carry it:
  - **Two steps, one route.** Step 1 is the board and its tools under a top bar (X, the name with
    the save status as its subtitle, ⋯ in its own glass circle, a brand Next capsule). Under the
    brush chips sits the player's full-width **Put on board** button (`CreateWallButton`, the
    model is `resolveCreateWallControl`): a tap connects if needed, saves a climb the account
    hasn't seen yet, and puts it on the wall; Disconnect board once it is up, a hold for the
    board sheet. It replaced the tool row's bulb and its unlabelled queue glyph. Next
    opens Details (name, description, rules, one Save) laid over step 1, which stays mounted, so
    Back finds the same board and zoom. Android's back on Details steps back to the board. Save
    opens the content-sized **Save climb** sheet (`ModalSheet`, rows Public / Ask for feedback /
    Draft); a row tap saves at once, and the save runs after the sheet has gone
    (`onFullyDismissed`), never while it is still sliding.
  - **Swipe-down is off** (`gestureEnabled: false`). Painting and pinching the board are drags,
    and a modal's dismiss pan would fight them (rule 3). HIG allows switching interactive
    dismissal off when it conflicts with the content's own gestures.
  - **An X leads the top bar** (`SheetTopBarLeadingButton kind="close"`), not Cancel: leaving
    loses nothing. Signed in, the climb is autosaved to the account as a draft; otherwise the
    phone keeps it. After the pop, a toast with an Open action says which ("Saved to your
    drafts" opens My climbs on its Drafts side; "Kept on this phone" reopens the editor). The
    toast fires after the pop because the toast overlay draws behind a native modal. Android's
    back does the same close (a focus-gated `BackHandler`). While the hold-role sheet is up,
    back closes that sheet (it is a native dialog that takes back itself; the editor's handler
    also checks).
  - **The top bar is pinned above the scroll**, so the X and Next never move. The keyboard is
    handled by Details' own scroll: `automaticallyAdjustKeyboardInsets` on iOS, and on Android
    padding by `useKeyboardHeight()`. On Android a `modal` route is an ordinary fragment in the
    activity window (react-native-screens `ScreenStack.adapt`), not a dialog, but the app is
    edge-to-edge (`decorFitsSystemWindows(false)`), so `adjustResize` resizes nothing on any
    route and the keyboard draws over the scroll. RN reports the IME inset minus the nav bar,
    and the scroll's pad already carries the window inset, so the two add up to the keyboard's
    full height.
  - **Opening a draft or starting a new climb calls `router.setParams`**, never
    `router.replace`: a replace drops the modal and presents a new one, so the screen would
    slide away and back. The editor is keyed on those params, so it still remounts cleanly.

  - **Drafts open from step 1 inline, not from a sheet.** A collapsed "My climbs" row sits under
    the tools (its closed height is in the board's budget, so step 1 still fits without a scroll)
    and expands in place into the five most recent drafts from every board plus "See all in My
    climbs". The page scrolls only while it is open. A draft tap settles the climb on screen the
    way the X does, then swaps the editor with `router.setParams`; "See all" leaves the editor
    and opens My climbs on its Drafts side (or just goes back, when the creator was opened from
    My climbs). Where the closed row would push the board onto its 200 pt floor (a route on an
    iPhone SE), nothing is reserved for it and "My climbs · N" takes the action bar's status line
    instead; a tap opens the shelf and scrolls to it. The route re-checks an archived spray wall
    on every swap, so a draft on one is refused as a fresh open would be.

  `HoldRoleSheet` and the Save sheet present above the route, like the player's sub-sheets, and
  the BLE device picker is hosted inside the route (`DevicePickerSheetHost registerExternal`).
- **Gym page** (`/gyms/[gym]`) — a destination (notifications and the claim approval open it)
  that hosts its own sheets (claim, report) → pushed route. Registered twice: on the root stack,
  and as a one-line re-export at `app/boards/gym/[gym].tsx` so the board picker pushes it inside
  its own modal stack. `gymPageHref(gymUuid, stack)` picks the copy. The board detail sheet's
  "At {gym}" row suspends, pushes the picker's copy and re-presents on return (rule 1). The gym
  map, the gym editor and the gym's insights follow the same two-copy pattern
  (`gymMapHref`, `gymEditHref`, `gymAnalyticsHref`; "Same-navigator modal inheritance").
- **Player (now-playing)** — immersive full-screen, hosts 5–6 sub-sheets that must stack above
  it → `transparentModal` + opaque backing route. The exception that proves rule 1.
- **Boards picker / share-beta / join** — self-contained flows from a tab → `modal` card.
- **Setters / hold / zone filters** — opened from the climb filter sheet, which suspends and
  pushes them (rule 1, the suspend→push→re-present pattern). Return restores the sheet's scroll
  position and applies the picker selection live; the setters route's "Show N climbs" shortcut
  returns directly to results. Hold/zone are full-screen interactive boards → pushed routes
  (rule 3); setters is a searchable list route.
- **Logbook setter picker** (`/users/[userId]/logbook-setters`) — the same suspend → push →
  re-present round trip from the Logbook filter sheet, and a direct push from the Logbook's Setter
  capsule. The Logbook lives on your own You tab and on anyone's profile in any tab, so the route
  sits beside the public profile in the root stack and is mirrored into every tab's `users/[userId]`
  folder; `useScopedRouter` resolves the push into the stack the Logbook is in. Its picks come back
  through `logbook-setter-handoff.ts`, addressed by a per-Logbook `handoffId`, because two Logbooks
  can be mounted at once. "Show climbs" hands them back with `apply` and the suspended sheet closes.
- **Logbook screen** (`/users/[userId]/logbook`, #8682) — a full list with its own search in the
  bar, so an ordinary push, never a sheet or a `fullScreenModal` (rule 2). It sits beside the public profile in
  the root stack and is mirrored into every tab's `users/[userId]` folder, so the tab bar stays and
  back returns to the tab that pushed it. Its filter sheet and setter picker work as on the Profile
  tab's Logbook.
- **Onboarding** (the walkthrough, replayed from Settings) — an immersive cover presented
  over the live tabs, so `transparentModal` + an opaque backing, like the player (rule 2). It was a
  `fullScreenModal` until #5654. Like the player it counts as a tabs-chrome route
  (`isTabsChromeRoute`), so the bottom accessory stays mounted under it rather than detaching
  while the bar is still up.
- **First-board picker** (#5654) — what the launch gate opens for a new account with no board. Not
  a new surface: the existing `boards` `modal` card with `?source=onboarding&firstBoard=1`, which
  swaps Your boards and Near you for "Where do you climb?" under the In range slot. A card over
  the tabs, so rule 2 is not in play.
- **Board picker** (`/boards`) — the top (At {gym}, or what the Bluetooth scan heard), Your
  boards and Near you are sections of the one scrolling route, and the ways to add a board are a native menu off the + in
  its top bar (`AddBoardMenu`), never a sheet. With the `add-board-wizard` flag the + is one
  button that pushes the add-a-board wizard (`/boards/add`, pushed routes in the boards stack, the
  multi-step chrome above), and Set up's long Layout or Size lists are a pushed checklist
  (`/boards/add/setup-option`), not a sheet over the form. The Bluetooth quickstart sheet that the slot
  replaced was the one sheet the picker presented besides the board details sheet.
- **Crowdsourced-QA verdict sheet** (`QaVerdictSheet`) — opened from a user-drawer row, so it
  follows the same root-hosting rule as `FeedbackSheet`: mounted at the `UserDrawerProvider` root,
  **never** inside the `user-drawer` transparentModal route, and presented only through the route's
  `close(after)` once that route's view controller is gone (#3211). Its two QA screens
  (`app/qa/pick`, `app/qa/brief`) are plain `modal` cards — self-contained flows, so rule 1 applies
  unchanged.
- **Settings** (`app/settings/`) — a pushed ROOT destination with its own `_layout`, covering the
  tab bar like `about` / `changelog`. It lived at `(tabs)/profile/more`, and that was
  the bug: opening it from the user drawer switched to the You tab and left `more` on that tab's
  stack, so the next tap on You reopened Settings instead of the profile. A tab's stack is the
  tab's own history — put a surface there only if it is genuinely part of that tab. Two
  consequences worth knowing before you add a row: the first screen of a root group still shows a
  back chevron (the root stack hands its `HeaderBackContext` down), and a `router.push` aimed at a
  TAB route from inside Settings stacks a SECOND `(tabs)` instance over it — use `router.dismissTo`
  for those (the "Notifications" and "Playlists" rows both do), which pops back to the tabs already
  below and drops Settings on the way. Same rule for a root route Settings pushes that exits to a
  tab: `onboarding`'s replay exits `dismissTo` rather than `replace` for exactly this reason, and
  `dismissTo` is the verb to reach for because it also behaves on a cold deep link — it replaces
  the current screen when the route it names isn't in the stack to pop back to.
- **Board look** (`app/settings/board-look/{index,custom,accessibility}`) — a settings parent
  and two leaves, all **pushed routes registered flat in the settings stack**, with no nested
  `_layout` of their own. The parent asks one question (which look?) over a rail of renders of your
  own board; each leaf holds what you can tune about the answer. Flat rather than nested because a
  nested navigator costs you the back-swipe and the inherited header for nothing — the depth is
  already expressed by the route names. Reach for the same shape for any settings screen that grows
  sub-pages.
- **Spray-wall flows on iPad** (`/boards/spray/new`, `/holds`) are plain pushes inside
  the Boards sheet, as on a phone: a `modal` there was a card on the Boards card
  ("Same-navigator modal inheritance"). The hold editor and scan step choose their
  phone/tablet layout from the window and fit the photo to the sheet. The back chevron
  leaves through the leave guard, and the home indicator fades.
  `fullScreenModal` would snapshot the native tab container (rule 2).
- **Account** (`/account`) is the native iOS avatar sheet. Settings and Edit profile
  push inside its own stack; Back returns to the account menu. Android and the
  browser retain the side drawer. Its opener ignores taps while either menu is
  already in the active root stack and uses queued `router.navigate`, so rapid
  avatar taps reuse one route before it mounts (#7124). User search, connections, profiles and Settings
  opened directly from a tab resolve into that tab's stack, preserving the tab bar.
  My playlists closes the menu first, then uses `router.navigate` to reach Discover's
  playlist list. Expo Router 58.1.1 also supports `dismissTo` across tabs. Its tab
  navigator now handles the `POP_TO` action that failed in #6508.
  Support opens the in-app browser while the iOS Account sheet stays mounted.
  React unmount plus one frame does not mean native modal dismissal has finished;
  opening the browser during that dismissal can immediately close it again. A
  pending browser blocks repeat taps until it closes or fails, then allows retry.
- **Native iPad pickers** use an anchored `AnchoredPopover` at regular width; compact
  windows retain the phone sheet. `AppMenu` already anchors native UIKit menus.
  The angle toolbar picker keeps its diagram and slider in the popover.
- **Canonical climb URLs** (`app/[board_name]/[layout_id]/[size_id]/[set_ids]/[angle]/{list,view,play}`
  and `app/b/[board_slug]/...`) — a third category the decision tree above doesn't cover:
  **redirectors**, not surfaces. They exist so the browser build serves the same URLs the Next.js
  app does; each one resolves the URL to a board, adopts it as active, hands off to the Climbs tab
  or the play drawer, and replaces itself. They render only a spinner or a not-found, own no sheet
  of their own, and are the one case where a route is _not_ a destination. Don't hang new UI off
  them — put it on the surface they hand off to.

## Full-screen tablet modes (not a tab)

The iPad used to carry a sixth, iPad-only "On the Wall" tab. It overflowed the portrait top tab
bar, and the HIG asks for five tabs or fewer, so it became the **Wall display**: a full-screen
mode, not a destination. Follow its shape for any surface that should take over the whole screen
on a tablet (`app/wall-display/`):

- A **root route** registered in `app/_layout.tsx` with `presentation: 'transparentModal'` and an
  opaque background of its own, the same as `/play`. Never `fullScreenModal` (rule 2): it covers
  the sidebar, the tab bar and the bottom accessory while they stay live behind it.
- Add its segment to `isTabsChromeRoute` (`src/lib/route-segments.ts`) so the accessory host
  stays mounted under it (#5055), and keep it out of `isAccessorySurfaceRoute` so the JS queue
  bar does not draw over it.
- Give it its own `Stack` and register it in `scoped-navigation.ts` if it can open Settings or a
  profile, with a mirror of `app/settings/` (guarded by `route-mirrors.test.ts`). Its stack paints
  an opaque `contentStyle`, or the tabs show through every pushed page.
- Host anything that presents a native sheet from inside the route: the Wall display mounts
  `<DevicePickerSheetHost registerExternal />`, as `/play` does, or Connect would present the
  app-root picker underneath the modal.
- Tell the shell the mode is up from its layout (`markWallDisplayMounted`), not from the focused
  segments: with a page pushed over it the segments name that page, and the shell would remount
  its pane behind the kiosk. Leave it out of the bottom-chrome reserve (`insideTabs`).
- No `BoardArtVisibilityProvider`: the route is not a tab. The tabs behind it report hidden and
  release their board art while it is up.
- Entry points are actions, not tabs: a row in a menu or a sheet, gated on `isTablet`, so the
  phone keeps its UI. Any controls over the content hide after a few seconds and come back on a
  touch (`useAutoHidingChrome`). They stay in the accessibility tree while hidden, stay up while
  an assistive technology the app can detect runs, and a hardware keyboard gets Esc / ⌘W.
- Redirect any link to the old tab in `app/+native-intent.ts`.

## Bumping `react-native-screens` (the bottom-accessory patch)

`patches/react-native-screens@4.26.2.patch` carries the iOS 26 bottom-accessory fix: UIKit lays
an accessory in for free when it's set during the tab controller's initial setup, but not when
it's attached after the tab bar has appeared — which is exactly our case, since the accessory
only mounts once a current climb exists. The patch nudges a layout pass on that attach, **and on
the detach**: `[_controller.tabBar setNeedsLayout]` before the pass, because a docked
`role="search"` item's frame comes out of `-[UITabBar layoutSubviews]` and nothing else
invalidates it — that asymmetry left the Climbs search item shoved and unhittable until a
force-quit (#5055). The nudge fires on the accessory-**identity** edge (so attach→attach with a
new wrapper counts), and an edge arriving while a pass is in flight is queued in
`_rnscreens_bottomAccessoryRelayoutNeedsRepeat` rather than dropped. Only
`applyBottomAccessoryVisibility` may set that flag and it is cleared before re-arming, so the
layout pass can never schedule itself — that termination property is what BOARDSESH-9K lacked.

**The nudge must never run synchronously.** `applyBottomAccessoryVisibility` is called from
`updateContainer`, inside a React Native mounting transaction. The first version of the patch
called `-layoutIfNeeded` right there, and that layout got pulled into a feedback loop between a
presenting/dismissing `UISheetPresentationController` and the tab bar's minimize machinery
(our layout → `-[UITabBar layoutSubviews]` → `_minimizeBehavior` → a sheet alongside-animation
property set → `_sheetLayoutInfoLayout` → tab bar again). On iOS 27 that trips an AnimationKit
assertion (`Missing animationAndComposerGetter`): 42 events across 6 users, every one of them on
iOS 27.0 and on a pre-fix release (Sentry BOARDSESH-9K, fixed in #4198 / 2.3.1). The shipped shape hops out of the transaction with one
coalesced `dispatch_async`, and hands the work to the transition coordinator's completion block
if a transition is in flight.

pnpm keys patches by exact version, so a bump means re-keying. The runbook:

1. `vp exec pnpm patch react-native-screens@<version>` against the new version, re-apply the hunks, run
   `vp exec pnpm patch-commit <patch-directory>`, and check that
   upstream still hasn't added its own relayout to `applyBottomAccessoryVisibility` (4.27.0 has
   none — the patch is still required).
2. Confirm `patchedDependencies` in `pnpm-workspace.yaml` points to the re-keyed file under
   `patches/`, and **delete the old file** — pnpm ignores unreferenced patches without a word.
3. Update `patchedKey` on both `react-native-screens` rules in `scripts/mobile-patches-check.ts`,
   and the `overrides` pin in `pnpm-workspace.yaml`.
4. `vp run check:mobile-patches`.

That check is the backstop, and it asserts shape, not just symbols. Guarding both directions:
back into the crash — the deferral sentinels (`rnscreens_layoutBottomAccessoryOutsideTransition`,
`_rnscreens_bottomAccessoryRelayoutScheduled`, `animateAlongsideTransition`) plus a negative
assertion that no synchronous layout sits inside `applyBottomAccessoryVisibility`; and back into
#5055 — the `[_controller.tabBar setNeedsLayout];` line, the repeat/identity ivars, an
`orderedSentinels` triple proving the schedule call sits AFTER both branches rather than nested in
the attach one, plus negative assertions on the old attach-only method name and on the layout pass
arming its own repeat. A re-keyed patch that kept the entry-point symbol but restored either
regression would otherwise pass green. If it reports it can't locate the anchor method,
upstream reshaped it — re-verify the patch by hand and update the rule. Don't delete the
assertion to get green.

A `react-native-screens` bump is a native-fingerprint change. It lands on `main` and triggers new
store builds, temporarily pausing OTA delivery to older binaries until users install the release
(see `docs/operations/mobile-ota-updates.md`).

## Player open from the tab accessory

The mini-player in the tab accessory opens `/play` with the same `openPlayDrawer` call and the same
slide as a climb row. There is no zoom.

It used to open with Router's `Link.AppleZoom` into a `Link.AppleZoomTarget` on `/play` (#7733).
That zoom was removed in #8126 for two reasons:

- A tap or swipe while UIKit was still running the zoom's close could leave the player frozen
  half-way, so the climber had to force-quit the app.
- The zoom also had to bypass the player's own swipe close, and it hid the player from VoiceOver
  (#7082).

Don't bring the zoom back unless a device test shows UIKit can survive a re-open and a close during
the zoom transition.

## See also

- `docs/mobile/contributing-to-screens.md` — how to propose and ship a change to an existing screen.
- `docs/mobile/react-native-performance.md` — list/provider/gesture performance rules.
- `docs/operations/mobile-ota-updates.md` — JS-only vs native-change distribution (a presentation change is
  JS-only and rides OTA; a new native module needs a build).

**Unsaved form dismissal:** playlist, feedback, climb/wall reports, and beta links use
`useUnsavedSheetGuard`. The native wrapper cannot veto a gesture after UIKit starts
dismissing, so dirty or submitting forms disable pan/backdrop dismissal. Cancel
asks Discard changes / Keep editing while preserving the visible form; submissions
bypass that guard after success. A late confirmation cannot dismiss a reopened
form or a different record. On Android, `DialogProvider` hosts the Paper dialog
directly inside a transparent React Native `Modal`: a root Paper `Portal` renders
below Expo’s separate native sheet window and makes the discard prompt unreachable.
Do not put that Portal inside the modal; it still renders back at the app root.
Android Back and the dialog scrim cancel only the current queued prompt. Browser confirmations
also use a React Native modal above the active sheet or dialog; Paper menus stay in the local
surface's Portal host. iOS keeps its native alerts/action sheets. Native Android API 36
QA at 1080×1920 and 130% text shows the difference after Close:
[unreachable prompt](images/feedback-discard-before.png),
[visible warning](images/feedback-discard-after.png). Keep editing, Android Back,
and tapping outside retain the draft; Discard closes the sheet and reopening is empty.
Opening the warning directly while the keyboard is visible also works.
Coordinator displacement remains a separate host
notification, so it never attempts to reopen a sheet during native handoff.

**Submit failures stay in their sheet:** use an uncapped, wrapping error row inside the
scroll body, or beside a composer. Preserve typed text and attachments on failure, and clear
the error on retry. Root toasts appear behind native sheets and cannot explain
why a form remains open. Logbook editing already follows this contract.

**Focused inputs follow the visible body.** `AccessibleBottomSheetTextInput` uses the
scrollable wrapper's reveal context automatically: focus raises the sheet and reveals the
field, body resizing keeps it visible, and blur releases it. Fields with adjacent validation
can pass a `sheetRevealTargetRef` for the containing view, so the message stays visible too.
Pinned composer fields and inputs outside a scrollable sheet keep their existing behavior.
Do not add keyboard insets to a sheet scroll view on top of the wrapper's keyboard padding.

**A picker owns one bounded scroll viewport.** Put its fixed preview in the sheet's header
and let its virtualized list or inline create form fill the remaining body. Content-sized
overlay and popover hosts provide a height cap; subtract the measured picker header without
forcing a minimum scroll height that exceeds that cap. Do not wrap the playlist list in a
second scroll view.


**Row swipe actions:** climb, queue, and logbook rows share an 88-point reveal,
a 44-point reveal threshold, and a 192-point full-swipe release threshold. A short
swipe reveals a labelled button; a full swipe commits once and closes, including
when Reduce Motion settles the opening animation before the JS release callback.
Keep native climb-menu long-press and screen-reader commands available.

**Wall capsule:** the Climbs header uses the player's shared connection and
presence-freshness rules. With no live link it reads “Last on the wall” for an
hour from the lighting timestamp, then hides; a live link keeps the current
presentation regardless of age. Inside those rules it always shows, whatever the
queue, the link or the layout (owner decision, 2026-11-02). The × at its trailing
end, a left swipe, or the Hide action in VoiceOver and TalkBack hides only this
device's header capsule, without changing the wall or queue. The choice survives
navigation and app restarts until a different climb goes up on that board; a
re-report of the same climb (a reconnect, another device taking the board, a mirror
flip, an angle change) keeps it hidden. Climb, status and dismissal scope settle
together while the player covers the native header.

The current-climb capsule while you hold an LED board uses the same holds-based
background as the play drawer's driving button, including your hold colours and
mirror setting. It reads cached geometry without starting a board-art fetch. When
that climb is the one on the wall it hides the same way: a left swipe or the Hide
action, no × (#7281). Its tap lets go of the board, so a touch that swiped is
never a tap. A hidden climb does not come back in this capsule when the presence
feed drops or the lights are turned off.

The native story gallery shows the live and recent-history treatments side by side:
[Liquid Glass dark](images/wall-capsule-glass-dark.png),
[Liquid Glass light](images/wall-capsule-glass-light.png) and
[Material](images/wall-capsule-material-light.png).

Queue removal uses the queue's scoped live-merge Undo. Logbook deletion keeps its
confirmation, then hides the entry and offers eight seconds to Undo before sending
DELETE_TICK. The root LogbookDeleteProvider owns that deadline across route changes.
An account, board, or session change cancels unsent deletions with visible feedback.
Capture that scope before awaiting confirmation; a delayed answer cannot delete
an old entry under a new identity. Never recreate a deleted Aurora tick for Undo.


**Standard detents:** percentage-based sheets use the shared 50% medium and 90%
large presets. QR share sheets and forms scroll at medium; large retains the
keyboard expansion path and pinned footers. The create-tick sheet keeps tries and quality first and measures the entire
compact form, including grade and audience, plus its header and compact pinned footer.
Date/time appears only in the expanded form on iOS; Android retains it in its
single content-fitting state. There the Details row grows the sheet in place, without
changing detents or `maxHeight`, and the note stays at its 64pt rest height because compact is
a fixed 44pt with no growth path and Android has no large detent. Expanded body and footer measurements never grow
the compact detent; returning to compact remeasures without resetting field state. On iOS only, its opening detent
grows above medium when the compact form needs more space, capped one point below
large; both detents remain present during measurement updates because changing
their count can dismiss Expo's native modal. The expanded note never sets the
opening height. Measurements are invalidated for width, text size and locale;
viewport and window inset changes recompute the bounds immediately. At the large
ceiling the body still scrolls. Tick sheets keep Android's measured
content-fitting path. Create's full-height 90%/100% editor and genuinely measured
content are separate layout contracts. The production source guard follows multiline JSX
`snapPoints` expressions and aliases; no legacy percentage allowlist remains.

## Climb list display settings

Settings → Climbs & grades → Climb list opens `/settings/climb-list`; the Climbs tab has no shortcut of its own (#6397). This is a persistent preferences screen with several grouped switches, a staged row preview and preset chips; use a route, following Custom look. Like the rest of Settings, it has mirrors in each tab and the account navigator, and the root Settings stack registers the same route for its main navigation row. See [Climb list rows](../product/climb-list-rows.md).

### Android settings previews

On Android, each screen with a `custom` row renders `MoreFormRN` itself, chosen once per
screen (Board look, Custom look, Climb view, Climb list, Watch pairing, Spray look). `MoreForm.android`
throws in dev if it is handed a custom row. Their RN carousel and
live preview stay in the RN view tree: a Compose `RNHostView` custom row can
report the expected height while drawing blank on Android. iOS keeps its native form.
The RN form owns the screen's single scroll surface. Select rows use standalone
native menus so the eight Bluetooth timeout choices remain reachable; disabled
select rows expose their current value without an interactive menu.

Android's player opens upward and closes downward with a 200 ms UI-thread
transition, respecting the system reduced-motion setting. Its native route
animation stays disabled so a second transition cannot run after it leaves
the screen. Hardware Back follows the same close while the player is focused.
iOS retains its native slide; swipe-down retains its existing spring.
