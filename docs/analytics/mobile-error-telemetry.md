# Mobile error telemetry (Sentry)

The RN app (`packages/mobile`) reports errors and crashes to **Sentry** — the same
`boardsesh` project as web (`@sentry/nextjs`) and backend (`@sentry/node`). PostHog
stays in the app for **product analytics + session replay only**; it no longer
captures errors. Two reasons Sentry owns crashes:

- **Native crashes.** PostHog's RN SDK sees JS only. Sentry's native crash handler
  catches iOS/Android native faults — the board-renderer, live-activity, and BLE
  native modules, plus any Expo native module — persists them across the crash, and
  uploads on the next launch. That coverage gap is why Sentry is here.
- **Symbolicated stacks.** The CI build uploads JS source maps and, on iOS, the
  archive's dSYMs, so both JS and native frames resolve to real file/line instead of
  minified offsets and bare symbol names.

The Expo plugin starts native Sentry before React in release binaries; Debug
builds remain silent. `src/lib/sentry.ts` initializes the JS SDK (gated
`!!dsn && !__DEV__`) and leaves native initialization to the existing privacy
initializer with `autoInitializeNativeSdk: false`. The `MobileDiagnostics`
capability adds startup correlation without starting a second SDK. The JS module
owns the global `ErrorUtils` handler and exposes `captureToSentry` and
`wrapWithSentry`. `src/application-root.tsx` imports it before application
side effects and wraps the root with `wrapWithSentry`.

## Privacy and release boundary

Product analytics, session replay and publishing install attribution require a current Allow
choice. Self-hosted Observe provides first-party performance/error diagnostics independently of
that choice, controlled by its existing dispatch and sampling flags. SDK installation/session
identifiers support update health; the app assigns no account identity to Observe. Anonymous launch health reports are described in `docs/operations/mobile-ota-updates.md`.
Sentry crash, app-hang and ANR reporting continues with `sendDefaultPii: false`: JavaScript error
and transaction hooks remove `user` and persistent device IDs. The app-owned Expo plugin
`packages/mobile/plugins/with-sentry-native-privacy.js` initializes the native SDK through the
public React Native Sentry startup APIs, removing native event users and device IDs
without patching Sentry. Android has separate error and transaction callbacks; the Apple
`beforeSend` callback covers both. No account identity is assigned to Sentry.
Neither Sentry nor Observe gets the contents of a failed request, see
[What a report says about a failed request](#what-a-report-says-about-a-failed-request).

There is no iOS `beforeSendTransaction` to add, and none is missing. sentry-cocoa has no such
option: `SentryOptions` exposes `beforeSend`, `beforeSendSpan` and `beforeSendLog`, and
`SentryClient.prepareEvent` runs `beforeSend` on every event except user feedback, transactions
included. Checked against sentry-cocoa 9.24.0, the version `@sentry/react-native` 8.24.0 pins
(`sentry_cocoa_version` in its `RNSentry.podspec`): the call is guarded only by
`eventIsNotUserFeedback`. So the generated iOS block's `beforeSend`, which clears `event.user` and
`context.device.id`, already scrubs native transactions the way Android's
`setBeforeSendTransaction` does. When bumping the React Native SDK, re-check that guard in
`Sources/Sentry/SentryClient.m`; if Cocoa ever stops routing transactions through `beforeSend`, the
iOS block needs its own transaction hook.

The two platforms start differently on purpose. Android calls `RNSentrySDK.init`, which starts
from the callback alone when the app has no `sentry.options.json`. iOS builds its options in code
with `RNSentryStart` (`createOptions`, React defaults, our callbacks, React finals, `start`) and
must never call `RNSentrySDK.start(configureOptions:)`: that entry point takes the DSN from a
bundled `sentry.options.json`, we ship none, and without it the callback receives nil options.
The first write to them segfaulted every launch of TestFlight 2.6.0 (15), 100 ms in and before
any crash handler existed, so nothing reached Sentry. If the DSN fails to parse, the iOS block
logs and the app launches without native Sentry.

That block is compiled only into Release builds (`#if !DEBUG`). On native-input PRs, iOS CI
builds an ad-hoc-signed Release simulator app, checks its embedded framework ABI, then cold-launches
that same app and watches its original PID for 20 seconds. Process death or a fresh crash report
for that launch fails the job; stdout, stderr and diagnostics are saved in the Release launch
artifact. Diagnostics (`launchctl list`, `log show`) run after that verdict: one that fails or
passes its 60 s limit adds a warning to the summary and the step output but does not change the
result. Each command's `durationMs` is in `commands.jsonl`. The CI DSN points at localhost so native Sentry starts without contacting Sentry.
Dev clients, navigation smokes and screenshot captures remain Debug. This launch check proves
native process survival, not sign-in, rendered content, or delivery of a published OTA update.

JavaScript sets `autoInitializeNativeSdk: false` so it cannot replace those native callbacks.
Native startup uses the configured DSN and a fixed production environment, keeps crash/ANR/app-hang
handling, and lets Sentry detect release/dist. The preview environment remains a JS-only input so
preview OTAs share the store binary's fingerprint. The supported scope bridge supplies the current bundle's
`boardsesh_environment` tag so native events from a preview OTA retain the preview environment.
Pre-JavaScript events use the native build environment. Development builds and builds without a
DSN do not initialize Sentry natively.

This redaction applies to errors and transactions, not every envelope item. Native release-health
sessions keep the SDK's existing defaults and can contain an installation identifier. Already
serialized cached envelopes may bypass event callbacks; this change does not rewrite or delete
legacy caches. `sendDefaultPii: false` alone does not remove the native installation identifiers.
See Sentry's [native initialization guide](https://docs.sentry.io/platforms/react-native/manual-setup/native-init/)
and [app-start configuration guide](https://docs.sentry.io/platforms/react-native/manual-setup/app-start-error-capture/).

The website's browser SDK, which reports to the same project, sends no sessions
(`packages/web/instrumentation-client.ts`).

These native changes ship in the next store release from `main`. The current store binary cannot
receive this change as an OTA; there is no backport. Before release, compile both native targets
and inspect denied/granted/withdrawn traffic on devices, including queued replay uploads and a
cold-start crash upload. The 30-day legacy-client grace period starts when that release is available
in the stores. Disabling Sentry organization IP storage and enabling the legacy PostHog drop
transformation are later operational changes requiring explicit confirmation. Historical PostHog
person deletion is separate P2 work.

## What's automatic

Native startup installs the crash handler before module loading; `Sentry.init`
installs the JS integrations (**uncaught exceptions** and **unhandled promise
rejections**). The Expo Router `ErrorBoundary` (`app/_layout.tsx`) reports through
`reportError`. Crashes and render errors land in Sentry with no extra work.

Uncaught errors pass a stack of `ErrorUtils` handlers. Importing `expo-observe` puts
Observe's own on top of Sentry's and of `global-error-capture.ts`, and it sends the
message as it is. So `observe-bootstrap.ts` ends with `keepRequestsOutOfUncaughtErrors()`,
which has to stay the top one.

**App hangs / ANRs.** `enableAppHangTracking` (iOS) reports a main-thread freeze
longer than `appHangTimeoutInterval` (2s) as an App Hang; Android ANR detection (5s
main-thread block) is on by default in the native `sentry-android` layer. Both attach
a JS stack pinned to the blocked frame — that's how the in-the-wild device freezes
(e.g. Galaxy S24 / Pixel 10) surface with the exact culprit, rather than via emulator
repro.

## What you must do: report _handled_ errors

The blind spot is errors the app **catches** and turns into a toast, inline
message, degraded state, or silent `console.warn`. Those never reach autocapture.
Rule of thumb: **every catch that handles a user-affecting failure reports it.**

Use the helpers in `src/lib/error-reporting.ts` (they route to `captureToSentry`):

- `reportHandledError(error, { tags: { source, ... }, extra })` — the default.
  Drops cancellations (`AbortError` / TanStack `CancelledError`) and leaves
  breadcrumbs for offline/network failures. Board discovery `searchBoards`
  throttling also leaves one breadcrumb per error object, containing only the
  operation, retry delay, and source. Request variables and coordinates stay out
  of that breadcrumb. Other `RATE_LIMITED` operations remain warnings. Use it in
  catch blocks, GraphQL-WS handlers, and the React Query caches.
- `reportError(error, { level, tags, extra })` — no filters. Use only when
  the caller already owns the severity (e.g. auth: a 401 is an `error`, a network
  blip is a `warning`).

Pass the error as you caught it. Both helpers take the request out of it, and they
do that last, because the filters read the server's answer. Don't put a request's
variables into `tags` or `extra`: nothing can tell those from what you meant to send.

`level` maps to the Sentry severity, `tags` become Sentry tags (string-coerced), and
`extra` becomes scope extras. Always pass a `tags.source` (and an `op` where it helps)
so events group in Sentry: `react-query`, `native-auth`, `queue-mutation`,
`queue-sync`, `auth-refresh`, `ble-send`, `ble-connect`, `playlist`, `wall-control`, etc.

### Where it's already wired

- **React Query** (`providers/query-provider.tsx`) — `QueryCache` / `MutationCache`
  `onError` report every query/mutation failure once `retry` is exhausted. This is
  the chokepoint for API / GraphQL-HTTP / REST failures; don't re-report at
  individual `useQuery`/`useMutation` call sites. A query that keeps failing re-fires
  `onError` on every refetch (focus / reconnect / remount), and Sentry puts those
  into one issue per operation and code. `extra.queryKey` and `extra.mutationKey` hold
  the key's name and the shape of the rest: `["searchClimbs",{"text":"<string>"}]`.
  Only the name of a board and a missing value (`null`) are said as they are. The
  query's hash is left out, because React Query makes it of the whole key.
- Direct **GraphQL-WS** ops (`@boardsesh/queue-react`, `@boardsesh/playlists-react`)
  bypass React Query, so their catch sites report explicitly.

### What a report says about a failed request

graphql-request writes the whole request into the message of its error: the document,
every variable, and the server's answer. That message is the title in Sentry and the
whole record in Observe. So what both get is a different error, made in
`lib/graphql/without-request.ts`:

| | In the report |
| --- | --- |
| The operation's name | Yes, from the document (`GraphQL SaveTick failed: …`) |
| The server's code, or the HTTP status without one | Yes: `BAD_USER_INPUT`, `status 502` |
| The server's own words | No. A refusal often repeats what it refused, and nothing marks the ones that don't |
| The words of `GRAPHQL_VALIDATION_FAILED` | Yes. They are about the document, which is a constant of ours, and name a field of the schema |
| The same words over the websocket, where they have no code | Yes, recognised by how graphql-js writes them: `GraphQL AddQueueItem failed: Cannot query field "x" on type "Y".` |
| A variable of the wrong shape | The variable, the place in it and the field: `Variable "$input" got an invalid value: Field "extra" is not defined by type "ReportInput"`. Not the value |
| The document, the variables, the answer | No |

A resolver error that has to be told apart in the app's reports needs a code. Without
one it says `status 200`, together with every other refusal of that operation. That is
common: about 250 places in the server's resolvers throw a plain `Error`, most of them
with a fixed sentence. The server does not log or report such a refusal, unless it stops
a subscription part way
([which errors it does](../backend/logging.md#dedup-and-db-error-masking)). So log it in
the resolver when its words are needed.

**Grouping.** Every failed request throws from the same line of the client, so Sentry's
own grouping made catch-alls of them. They carry a fingerprint now:
`graphql-request-failed`, the operation, the code or status. A caller's own fingerprint
wins, and `GRAPHQL_VALIDATION_FAILED` keeps the one it had. The stack of a reported one
starts at the code that reported it, because the one from the client has no frame of
ours in it.

**What counts as the same report.** The SDK drops an event that is the same as the one
before it. It compares the words, the group and the stack, and two failures of one
request differed only by their variables. So for a failed request our `integrations`
option makes it compare the tags and the extras as well. The same failure on another
board is sent. One that says nothing new (another climb on that board, right after the
first) is not, so the number of events in an issue is a lower bound. An error that is
reported twice, by a screen and by React Query or as an unhandled rejection too, is one
event, as before.

**Where it's done.** The rule is one function, at every way out:

| What | Where |
| --- | --- |
| `reportHandledError`, `reportError`, shared code that gets them injected | `reportError`, for Sentry and Observe alike |
| Uncaught errors, in Observe and in React Native's own handler | `keepRequestsOutOfUncaughtErrors()` |
| Uncaught errors, unhandled rejections and direct `captureToSentry` calls, in Sentry | `beforeSend` (`lib/sentry-before-send.ts`) |
| Breadcrumbs, console lines among them | `beforeBreadcrumb` (same file) |
| Texts of errors in product analytics | `before_send` (`lib/posthog-client.ts`), and `errorTextForAnalytics` where the text is cut |
| Session replay | `captureLog: false` (same file): on Android the phone's log holds every `console.error` |

It follows `cause` and the `errors` of an `AggregateError`, and also reads the
websocket's `GraphQLOperationError`. Over HTTP it finds the message anywhere in a text
that was built from it, because the JSON marks the spot. The server's words on their own,
which is all that a websocket error has, are found when the text is only that or ends
with it after a colon and a space, and when the failed request is the reported error, its
cause or one of its `errors`.

Cleaning never throws. An error or an extra that can't be read, because a getter throws for
instance, goes out as `Error report could not be cleaned`. The checks that run before it
read the message as well. When `message` itself throws, `reportError` throws that at its
caller, and nothing is sent.

**What JavaScript can't reach.** A render error that no boundary catches goes from React
straight to React Native's fatal handler. The JavaScript event is clean, the text of the
native crash after it is not, in Sentry as in Observe. An error made of nothing but the
server's words, with no failed request next to it, looks like any other error. So do those
words in the middle of a sentence of ours, and a websocket error inside a rejected list or
object. Nothing in the app does either: attach the error as the `cause`. Reports
that were already waiting on the phone, and phones on an older bundle, send what they
had.

### What NOT to report (avoid noise)

- Cancellations and expected-empty paths (e.g. a parser returning `null` for a URL
  that isn't a deep link).
- Best-effort key/value store reads/writes whose failure is invisible and
  self-recovering — search filters, recents, image cache, preferences
  (`last-search-store`, `recent-filter-store`, `session-store`, …). Exception: a
  store write that loses a **pending user action** is reported — the deep-link /
  share-target stashes, where a dropped `AsyncStorage.setItem` silently loses a
  tapped invite link or a shared video after login.
- Rate-limit responses — that's expected user pacing, not a bug.
- `__DEV__`-only diagnostics (keep the `console.warn`; report only if the failure
  is user-affecting in production too).

## Source maps / symbolication (CI)

### Android unwinder dependency floor

Sentry React Native 8.37.0 includes Android SDK 8.66.0 and Cocoa SDK 9.36.0.
The Android SDK is above the audited 8.63.0 floor for native unwinder fixes.
The native SDK catches allocation failures while unwinding a crash and initializes
the handler thread's exception state before crash handling. Earlier versions could
abort inside the reporter and replace the original crash with an unwinder failure.
The upstream fix is [sentry-native #2239](https://github.com/getsentry/sentry-native/pull/2239).

`check:mobile-native-deps` checks the installed React Native SDK against its exact
mobile pin and reads its Android Gradle dependency declaration. Android SDK 8.63.0
is the minimum audited release containing the native fix (0.17.6). This source
check does not replace qualification of the final Gradle dependency graph or device
crash delivery. Keep the historical uploader SDK allowlists: frozen release builds
still use those versions.

These native changes require a new store binary. An OTA cannot replace the native
crash handler on an installed binary. The unwinder fix preserves the original
failure; it does not resolve an application's underlying out-of-memory condition.

Worklets 0.14.2 pairs with Reanimated 4.8.1; both published compatibility maps
support React Native 0.88.2. They retain the existing exclusions from Expo's exact
0.13.3 and 4.7.1 recommendations. Keep the isolated browser runtime on Reanimated
4.8.1 as well, and rebuild both native binaries before distributing this runtime.
The earlier 0.13.1 patch only updated Jest resolution; these upgrades do not claim
to fix an application's out-of-memory condition.

### Symbol uploads

Store builds and trusted OTA publication require `SENTRY_AUTH_TOKEN`. The
isolated PR preview workflow keeps this credential out of branch code.
Missing credentials, absent maps,
Debug ID mismatches, missing owned native DWARF, or rejected uploads fail the job
before store submission or OTA publication. RN SDK **8.37.0** and CLI **3.8.2** are
pinned; anchored release backports retain the separately audited SDK **7.11.0**
uploader contract.

- JS bundles/maps are checked as pairs and uploaded with CLI `--wait --strict`.
  Hermes bundles use their Debug ID references. The explicit gate compensates
  for upstream wrappers that can skip incomplete groups or exit before processing.
- iOS app and extension executable UUIDs must match their dSYMs, with DWARF
  present. Static pod symbols live in the app dSYM.
- Android owns `libboard_renderer_jni.so`, Rust
  `libboard_renderer_ffi.so`, and tester `libboardsesh_diagnostics.so`. Release builds retain private unstripped ELF files;
  packaged library build IDs must match files containing DWARF. Third-party
  stripped AAR libraries cannot be treated as owned source symbols.
- Native symbol uploads validate local identity and DWARF, then run
  `debug-files upload --wait --id` for each owned Debug ID. Each scan must
  find a match and finish successfully. CLI 3.8.2 checks `--require-all`
  against newly processed files and can reject files Sentry already stores.
  Recovery uses the trusted workflow's uploader after packaging the stamped binary.

- Android R8 mappings retain the release branch's manifest UUID and upload
  under that same UUID. The Sentry Android Gradle plugin stays unapplied;
  explicit upload avoids its incompatible Gradle integration. AGP embeds the
  same mapping in the AAB for Google Play; the existing obfuscation check still
  asserts byte identity. This mapping covers Java/Kotlin, separately from ELF
  symbols. Android profiling remains off; its asset-based build ID is outside
  crash qualification.

## Operation and report correlation

`src/lib/mobile-diagnostics.ts` is the shared pure recorder. It tracks BLE, auth,
data, foreground rendering, and navigation operations using begin/step/finish,
parent operation IDs, durations, and explicit success/failure/cancellation/
supersession. Concurrent operations remain separate; late callbacks cannot
replace a newer result. Limits are **16 active operations**, **100 breadcrumbs**,
one latest completion per flow, and **32 KB UTF-8 context**. Overflow is counted
without evicting live operations. Attributes are scalar allowlisted fields;
credentials, query variables, renderer JSON, peripheral addresses, and packets
are excluded. BLE writes and sync record phase boundaries rather than every
chunk/progress callback. Background thumbnail work does not create JS render
operations. Recorder sink/identity failures cannot change app behavior or error
severity, and do not create duplicate captured exceptions.

Native diagnostics decorates the existing privacy initializer: one SDK start,
with the same release guard and redaction callbacks. JavaScript leaves native
initialization disabled so it cannot replace those callbacks. The diagnostic
identity reader supplies PostHog IDs only for explicit feedback while analytics
consent is granted. EAS installation identity is read only for explicit feedback
or consent-bound analytics; persistent launch context, Sentry snapshots and native
abort snapshots exclude all three identity fields.

Every JS runtime gets a `launchId`. Every new native process gets a
`nativeStartupId` before React starts; OTA reloads retain that process ID. The
previous runtime ID is stored privately. `previousLaunchCrashed` is populated
only from the SDK's confirmed result when the stored runtime belongs to the
exact preceding native process. A process crashing before JS cannot cause an
older saved runtime to be labeled crashed;
missing storage or a same-process OTA reload leaves it unknown. Current running
OTA fields are read from `expo-updates`, not stale analytics super properties.
PostHog events carry `launch_id`, `native_startup_id`, `eas_client_id`, and running
OTA metadata. Observe uses the same EAS client ID. Sentry retains native-synced
operation context under `mobile_diagnostics` and queryable `launch_id` tags.

Feedback takes a diagnostics snapshot and creates one `reportId` per submission
attempt. Retries preserve the report and launch IDs. Each dispatch checks the
current analytics identity and strips revoked or changed identifiers. A server
that rejects the optional diagnostics field during input validation receives
one retry without that field. Resolver errors cannot trigger this retry.
Backend validation discards malformed optional fields.
Diagnostics are nullable typed JSONB, without a database migration. Private
admin feedback includes copyable IDs and a Sentry launch query. The public
GitHub mirror uses an explicit allowlist and excludes diagnostics.
**Deploy the backend SDL before mobile/admin clients request the new fields.**

## Verifying

Local Metro sends nothing. Native changes require a fresh release binary; OTA
alone cannot add the startup handler, native module, or symbols. In the tester
Sentry screen, **Native abort** invokes owned C/C++ `abort()`; the Java exception
and uncaught-JS tests are separate. Each test receives a run ID before crashing.
An unsupported/older binary reports the missing native capability instead of
pretending its Java exception tested native signal capture.

Qualification requires received events, not just successful upload commands:

1. On Android 12+ crash, relaunch, and check signal, crashing thread, tombstone,
   debug images, owned source frames, run ID, and prior launch/OTA context.
2. Repeat on Android below 12 to check the NDK fallback, and on iOS for dSYMs.
3. Crash offline, restore connectivity, and confirm the next launch uploads it.
4. Reload to a different OTA and confirm the old crash keeps its original IDs
   and metadata rather than inheriting the current runtime context.
5. Save private Sentry event JSON and run `vp run mobile:diagnostics-audit --
   <event.json> android --require-tombstone` for the Android 12+ tombstone case.

For attachment checks, the private audit JSON can contain `{ "event": ...,
"attachments": [...] }` from the event and its attachment metadata endpoint.
Bind qualification to recorded IDs with `--test-run-id`, `--launch-id`,
`--update-id`, and `--embedded true|false`. These checks catch a crash inheriting
the new runtime's metadata. Startup markers flush once before native SDK init;
observable persistence failures leave prior crash attribution unknown. They do
not guarantee attribution through total storage failure or OS power loss.

The audit is read-only. It cannot prove a release works without actual received
events. Keep the PR draft until device qualification and the required Astra/Fable
BLE review are complete. On this change, Linux can validate prebuild output,
TypeScript, tests, bundles, and pipeline contracts; iOS compilation and native
crash receipt remain device/release checks.

The owned abort requires `nativeAbortVersion >= 2`, independently of early
`nativeInitVersion`. The confirmation run ID and current diagnostic snapshot go
through one synchronous Expo call. Native code validates a 32 KB UTF-8 limit
before updating scope. Cocoa stamps tags and the dedicated
`contexts.mobile_diagnostics_native_abort` snapshot synchronously into SentryCrash.
Android executes direct runtime NativeScope JNI tags, the JSON snapshot in
`extra.mobile_diagnostics_native_abort`, and libc abort together on Sentry's single-thread
executor, after earlier scope observers. This avoids React Native's async
setters and Android's queued NDK observers. A pending job times out after five
seconds and cannot crash later; once the atomic action starts, the call cannot
report unavailable while that action still runs. Missing SDK/NDK support or
preparation failure removes partial test attribution and reports unavailable,
without a fallback crash. Older binaries
with only abort capability v1 cannot run this qualification test.
