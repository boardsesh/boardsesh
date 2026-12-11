/// <reference types="node" />

/**
 * Guards against a silently-dropped patch on a native module.
 *
 * `patchedDependencies` in pnpm-workspace.yaml keys each patch by an EXACT
 * version string (e.g. "react-native-screens@4.25.2"). The moment the resolved
 * version drifts off that key — an Expo SDK bump, `pnpm update`, or a transitive
 * floor raise from expo-router — the dependency installs UNPATCHED and only
 * emits a warning. The app still installs, typechecks, and bundles; the only
 * symptom is a missing NATIVE behavior at runtime that no JS check can see.
 *
 * For react-native-screens specifically, the patch adds a
 * `-[UIViewController contentScrollViewForEdge:]` fallback (the
 * `rnscreens_contentScrollViewForEdge` swizzle +
 * `findContentScrollViewInManagedSubtreeFrom` bounded search) so the iOS 26
 * tab-bar minimize tracks the climbs FlashList. Drop the patch and the tab bar
 * just stops minimizing — invisible to typecheck, the Metro bundle, and every
 * existing test, all the way into TestFlight.
 *
 * For @expo/ui, the patch adds the Android `expand()`/`partialExpand()`
 * rejection guard (#3478), the same guard on the `hide()` dismiss path (#4108),
 * and the iOS `onFullyDismissed` post-animation callback. All of it is plain TS
 * that a dropped patch loses just as silently: the Android guards are pure runtime (a
 * dropped patch turns a harmless re-snap into an unhandled rejection on older
 * store binaries, and leaves a dismissed sheet stuck open in JS state) and the
 * iOS wiring is what makes `onFullyDismissed` ever fire. None of it shows up in
 * a bundle.
 *
 * For @expo/fingerprint, the patch makes isolated-linker package roots
 * hashable and gives their files stable logical ids. Without it, Expo mistakes
 * every autolinked native module for a nested node_modules directory and hashes
 * the source as null; peer-resolution store suffixes also leak into hash ids.
 *
 * For expo-image, the patch keeps filesystem-backed board art out of
 * `UIImage(named:)`, avoiding a synchronous bundle-directory scan on every
 * reload before SDWebImage handles the file URL.
 *
 * For expo-sqlite, async operations keep their connection alive through
 * statement finalization. Native statements are marked finalized even when
 * sqlite3_finalize returns an error; otherwise cleanup can reuse a freed pointer.
 *
 * For expo-updates, the patch makes a binary's embedded `commitTime` HEAD's
 * committer date instead of the moment the build bundled, so update ordering
 * follows commit order (#5021). A dropped patch is invisible everywhere: the
 * manifest still has a plausible timestamp, the bundle is byte-identical, and
 * the only symptom is an OTA published mid-build silently losing to the binary
 * forever — months later, on devices, with a green publish in the log.
 *
 * This check resolves the COPY packages/mobile actually uses (the same one
 * CocoaPods compiles) and asserts the patch's sentinel symbols are present in
 * the installed source. It fails the PR on a cheap Linux runner the instant a
 * patch stops applying — no Xcode required.
 *
 * A patched node_modules is not a patched binary, though. Expo's precompiled
 * modules (on by default) link a prebuilt xcframework in place of a pod's
 * source, so an `ios/` patch on a precompiled pod applies cleanly here and
 * never reaches the app — exactly how the #5296 Exception.swift patch first
 * went green while ExpoModulesCore shipped as a prebuild. So every rule that
 * edits an `ios/` file must also name a package that builds from source: listed
 * in `expo.autolinking.buildFromSource`, or depending (through its installed
 * spm.config.json `externalDependencies`) on one that is, which is the cascade
 * precompiled_modules.rb applies as `dependency_unavailable`. See
 * {@link checkIosPatchesBuildFromSource}. SDK 58 also ships prebuilt Android AARs;
 * {@link checkExpoUiAndroidPatchesBuildFromSource} checks their Gradle project names
 * for the Filters Expo UI patch separately, because `@expo/ui` does not match `expo-ui`.
 *
 * Usage: vp run check:mobile-patches
 */

import { createRequire } from 'node:module';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve, dirname, basename } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';

/**
 * A substring that must NOT appear inside one specific Objective-C method body.
 *
 * Sentinels prove a patch's symbols survived. This proves its SHAPE survived: a
 * re-keyed patch can keep every sentinel name and still restore the exact line
 * that caused the crash the patch was written for.
 */
export interface ForbiddenInMethod {
  /** Method to anchor on, e.g. `applyBottomAccessoryVisibility`. */
  method: string;
  /** Substrings that must not appear in that method's body (comments stripped). */
  substrings: readonly string[];
  /** Why they're forbidden — printed verbatim in the failure message. */
  why: string;
}

export interface PatchRule {
  /** The patched package — must be resolvable from the owning workspace. */
  package: string;
  /** Path, within the installed package, to the source file the patch edits. */
  file: string;
  /** Symbols the patch introduces; ALL must be present in the installed file. */
  sentinels: readonly string[];
  /** Source fragments that must all be present in this exact order. */
  orderedSentinels?: readonly string[];
  /** The exact `patchedDependencies` key expected in pnpm-workspace.yaml. */
  patchedKey: string;
  /** Optional negative assertions scoped to a single method body. */
  forbiddenInMethod?: readonly ForbiddenInMethod[];
  /** Source fragments that must not occur anywhere in this patched file. */
  forbiddenSubstrings?: readonly string[];
}

/**
 * Rules are maintained by hand — one per patched file whose absence no other
 * check would catch. Add a rule when you `pnpm patch` a package and the effect
 * is native-only or runtime-only; a patch whose loss breaks a TYPE is already
 * caught by `typecheck:mobile`, so it doesn't need one.
 *
 * Every rule's package must be a DIRECT dependency of packages/mobile, because
 * {@link createNodeEnv} resolves from packages/mobile/package.json. A patched
 * package that cannot be guarded for that reason must be listed in
 * {@link UNGUARDED_PATCHES} — {@link checkPatchInventory} fails on any patched
 * package that has neither a rule nor an allowlist entry.
 */
export const RULES: readonly PatchRule[] = [
  {
    package: 'expo-share-intent',
    file: 'plugin/build/ios/ShareExtensionViewController.swift',
    sentinels: [
      'await collectMediaAttachments(mediaAttachments)',
      'boardsesh-share-',
      'application/x-boardsesh-share-overflow',
      'fileSize > 95 * 1024 * 1024',
    ],
    orderedSentinels: [
      'private func collectMediaAttachments',
      'for (index, attachment) in attachments.enumerated()',
      'let item = try await attachment.loadItem',
      'let copied = await Task.detached',
      '}.value',
      'sharedMedia = collectedMedia',
      'redirectToHostApp(type: .media)',
    ],
    forbiddenSubstrings: ['await handleImages(', 'await handleVideos('],
    patchedKey: 'expo-share-intent@9.0.0',
  },
  {
    package: 'expo-share-intent',
    file: 'android/src/main/java/expo/modules/shareintent/ExpoShareIntentModule.kt',
    sentinels: [
      'mediaShareMutex.withLock',
      'backgroundCoroutineScope.launch',
      'copyContentUriForShare(uri)',
      'uris.take(4)',
      'application/x-boardsesh-share-overflow',
      'boardsesh-share-${UUID.randomUUID()}',
      '95L * 1024L * 1024L',
      'nameColumn >= 0',
      'sizeColumn >= 0',
    ],
    forbiddenSubstrings: [
      'arrayOf(getFileInfo(uri),',
      'resolver.query(uri, null, null, null, null)!!',
      'getAbsolutePath(',
    ],
    patchedKey: 'expo-share-intent@9.0.0',
  },
  {
    package: 'expo-modules-core',
    file: 'ios/Core/AppContext.swift',
    sentinels: [
      'private var hasPostedAppContextDestroys = false',
      'private func postAppContextDestroysOnce()',
      'postAppContextDestroysOnce()\n    _runtime = nil',
      'if isModuleRegistryInitialized {\n      for module in moduleRegistry {',
    ],
    orderedSentinels: [
      'guard !hasPostedAppContextDestroys else',
      'hasPostedAppContextDestroys = true',
      'moduleRegistry.post(event: .appContextDestroys)',
    ],
    patchedKey: 'expo-modules-core@58.2.1',
  },
  {
    package: 'expo-modules-core',
    file: 'ios/Core/Functions/AsyncFunctionDefinition.swift',
    // The existential pattern cast crashes Swift 6.4.2 SILGen when consuming
    // FunctionCallResult. Match upstream's inferred Exception binding while
    // preserving ownership and rejecting the same error through the promise.
    sentinels: [
      'switch consume result {',
      'case .success(let value):\n          promise.resolve(value)',
      'case .failure(let error):\n          promise.reject(error)',
    ],
    forbiddenSubstrings: ['case .failure(let error as any Error):'],
    patchedKey: 'expo-modules-core@58.2.1',
  },
  // #7737: Expo's Android view managers drop Fabric view commands. The Aura
  // overlay receives each wall-swap frame as a command from a UI-thread worklet.
  {
    package: 'expo-modules-core',
    file: 'android/src/main/java/expo/modules/kotlin/views/ExpoViewCommandReceiver.kt',
    sentinels: [
      'interface ExpoViewCommandReceiver {',
      'fun receiveViewCommand(commandId: String, args: List<Any?>): Boolean',
    ],
    patchedKey: 'expo-modules-core@58.2.1',
  },
  ...(
    [
      ['SimpleViewManagerWrapper.kt', 'View'],
      ['GroupViewManagerWrapper.kt', 'ViewGroup'],
    ] as const
  ).map(([wrapperFile, viewType]) => ({
    package: 'expo-modules-core',
    file: `android/src/main/java/expo/modules/kotlin/views/${wrapperFile}`,
    sentinels: [
      `override fun receiveCommand(view: ${viewType}, commandId: String, args: ReadableArray?) {`,
      'receiver.receiveViewCommand(commandId, args?.toArrayList() ?: emptyList())',
      'super.receiveCommand(view, commandId, args)',
    ],
    patchedKey: 'expo-modules-core@58.2.1',
  })),
  // Pin the callable source and both distributed JS entrypoints: exporting a
  // type alone cannot stop recording in a compiled native replay SDK.
  ...(['src/index.tsx', 'lib/module/index.js', 'lib/commonjs/index.js'] as const).map((file) => ({
    package: 'posthog-react-native-session-replay',
    file,
    sentinels: [
      'return PosthogReactNativeSessionReplay.setOptOut(optedOut, projectToken);',
      file === 'lib/commonjs/index.js' ? 'exports.setOptOut = setOptOut;' : 'export function setOptOut(',
      file === 'lib/commonjs/index.js' ? 'exports.reset = identify;' : 'export const reset = identify;',
    ],
    patchedKey: 'posthog-react-native-session-replay@1.6.0',
  })),
  {
    package: 'posthog-react-native-session-replay',
    file: 'ios/PosthogReactNativeSessionReplay.mm',
    sentinels: ['RCT_EXTERN_METHOD(setOptOut:(BOOL)optedOut', 'withProjectToken:(NSString)projectToken'],
    patchedKey: 'posthog-react-native-session-replay@1.6.0',
  },
  {
    package: 'posthog-react-native-session-replay',
    file: 'ios/PosthogReactNativeSessionReplay.swift',
    sentinels: [
      'private var consentAllowed = false',
      'private var nativeInitialized = false',
      'self.storageToken = publicToken + "-boardsesh-replay-" + UUID().uuidString',
      'let config = PostHogConfig(projectToken: nextTransport.storageToken, host: host)',
      'configuration.urlSessionConfiguration = transport?.configuration()',
      'configuration.protocolClasses = [ReplayConsentURLProtocol.self]',
      'private var forwardingTask: URLSessionDataTask?',
      'forwardingTask = pending',
      'forwardingTask?.cancel()',
      'request.url?.scheme == "https" || request.url?.scheme == "http"',
      `guard let identifier = request.value(forHTTPHeaderField: ReplayConsentTransport.header),
              let transport = ReplayConsentTransport.find(identifier) else {`,
      'if request.httpMethod == "POST" { throw URLError(.cannotDecodeContentData) }',
      'if transport.add(pending, identifier: taskId) { pending.resume() }',
      'guard !sealed else { return false }',
      'sealed = true',
      'pending.forEach { $0.cancel() }',
      `transport?.retire()
            PostHogSDK.shared.optOut()
            PostHogSDK.shared.stopSessionRecording()
            PostHogSDK.shared.close()
            nativeInitialized = false
            config = nil`,
      `transport?.retire()
        PostHogSDK.shared.close()
        nativeInitialized = false
        self.config = nil
        PostHogSessionManager.shared.setSessionId(sessionIdStr)
        transport = nextTransport`,
      `guard let storageManager = self.config?.storageManager else {
            transport?.retire()
            transport = nil
            self.config = nil`,
      `do { try purgeCache(projectToken) }
        catch {
            transport?.retire()
            transport = nil`,
      `nativeInitialized = true
        setIdentify(storageManager, distinctId: distinctId, anonymousId: anonymousId)`,
      'if !nativeInitialized {',
      'guard consentAllowed, nativeInitialized else { resolve(nil); return }',
      'if manager.fileExists(atPath: project.path) { try manager.removeItem(at: project) }',
      'folder.lastPathComponent.hasPrefix(token + "-boardsesh-replay-") { try manager.removeItem(at: folder) }',
      'if manager.fileExists(atPath: location.path) { try manager.removeItem(at: location) }',
      '"posthog.queueFolder", "posthog.queue.plist"',
      'guard consentAllowed, !(sdkOptions["optOut"] as? Bool ?? true) else',
      'guard consentAllowed, let storageManager = config?.storageManager else',
      'guard consentAllowed, !publicProjectToken.isEmpty else',
    ],
    forbiddenSubstrings: ['.isEnabled'],
    patchedKey: 'posthog-react-native-session-replay@1.6.0',
  },
  {
    package: 'posthog-react-native-session-replay',
    file: 'android/src/main/java/com/posthogreactnativesessionreplay/PosthogReactNativeSessionReplayModule.kt',
    sentinels: [
      '@Volatile private var consentAllowed = false',
      'if (changed) consentGeneration.incrementAndGet()',
      'retiredPermission?.set(false)',
      'activeTransport?.dispatcher?.cancelAll()',
      `UiThreadUtil.runOnUiThread(Runnable {
      try {
        synchronized(consentLock) {`,
      `if (!permission.get() || !consentAllowed) throw IOException("Replay consent withdrawn")
        chain.proceed(compressed)`,
      '"boardsesh-consent-replay/${UUID.randomUUID()}"',
      'config.storagePrefix = File(generationRoot, "events").absolutePath',
      'config.replayStoragePrefix = File(generationRoot, "snapshots").absolutePath',
      'config.addBeforeSend { event -> if (permission.get() && consentAllowed) event else null }',
      'if (!consentAllowed || initializationGeneration != consentGeneration.get()) return@Runnable',
      'if (!consentAllowed || recordingGeneration != consentGeneration.get()) return@Runnable',
      'if (consentAllowed) setIdentify(savedConfig?.cachePreferences, distinctId, anonymousId)',
      `if (!consentAllowed) return
    cachePreferences?.let { preferences ->`,
      'savedConfig = savedConfig?.let { copyReplayConfig(it) }',
      'File(context.cacheDir, "boardsesh-consent-replay")',
      'if (location.exists() && !location.deleteRecursively()) throw IOException("Replay cache purge failed")',
      `PostHog.close()
            nativeInitialized = false
            purgeCache(if (apiKey.isEmpty()) savedConfig?.apiKey ?: "" else apiKey)`,
      'context.getSharedPreferences("posthog-android-$apiKey", 0).edit().clear().commit()',
    ],
    patchedKey: 'posthog-react-native-session-replay@1.6.0',
  },
  ...(['src/SQLiteDatabase.ts', 'build/SQLiteDatabase.js'] as const).map((file) => ({
    package: 'expo-sqlite',
    file,
    sentinels: [
      'beginAsyncOperation',
      'pendingAsyncOperations',
      'closePromise',
      'finalizeStatementWithErrorPreservation',
    ],
    patchedKey: 'expo-sqlite@58.0.18',
  })),
  // SDK 58 moved statements into their own native classes and fixes finalization
  // upstream. Keep asserting finalized-before-throw so an upgrade cannot lose it.
  {
    package: 'expo-sqlite',
    file: 'android/src/main/java/expo/modules/sqlite/NativeStatement.kt',
    sentinels: [
      'synchronized(connection.statementLifecycleLock)',
      `val ret = ref.sqlite3_finalize()
        val error = if (ret != NativeDatabaseBinding.SQLITE_OK) {
          ref.getLastErrorMessage()
        } else {
          null
        }
        // SQLite destroys the statement even when returning an earlier execution error.
        isFinalized = true
        connection.statements.removeAll { it === this }
        if (releasedByJavaScript) {
          ref.close()
        }
        if (error != null) {
          throw SQLiteErrorException(error)`,
    ],
    patchedKey: 'expo-sqlite@58.0.18',
  },
  {
    package: 'expo-sqlite',
    file: 'ios/NativeStatement.swift',
    sentinels: [
      'database.statementLifecycleLock.lock()',
      `let result = sqliteResult(for: database.pointer) { exsqlite3_finalize(pointer) }
      // SQLite destroys the statement even when returning an earlier execution error.
      isFinalized = true
      pointer = nil
      database.statements.removeAll { $0 === self }
      if let message = result.message {
        throw SQLiteErrorException(message)`,
    ],
    patchedKey: 'expo-sqlite@58.0.18',
  },
  {
    package: 'expo-sqlite',
    file: 'ios/SQLiteModule.swift',
    sentinels: [
      'private let moduleQueue: DispatchQueue',
      'OnAppContextDestroys {\n      closeAllDatabases()',
      'public override func willDestroy() {\n    closeAllDatabases()',
      'DispatchQueue.getSpecific(key: moduleQueueKey)',
      'moduleQueue.async(flags: .barrier, execute: closeDatabases)',
      'moduleQueue.sync(flags: .barrier, execute: closeDatabases)',
      'UInt(bitPattern: ObjectIdentifier($0)) < UInt(bitPattern: ObjectIdentifier($1))',
      'databases.reversed().forEach { $0.statementLifecycleLock.unlock() }',
    ],
    patchedKey: 'expo-sqlite@58.0.18',
  },
  {
    package: 'expo-sqlite',
    file: 'ios/NativeDatabase.swift',
    sentinels: [
      'private func exec(source: String) throws {\n    // Serialize connection lifetime with close;',
      'statementLifecycleLock.lock()',
      'defer { statementLifecycleLock.unlock() }',
    ],
    patchedKey: 'expo-sqlite@58.0.18',
  },
  {
    package: 'expo-sqlite',
    file: 'ios/NativeSession.swift',
    sentinels: [
      'private func attach(database: NativeDatabase, table: String?) throws {\n    database.statementLifecycleLock.lock()',
      'private func close(database: NativeDatabase) throws {\n    database.statementLifecycleLock.lock()',
      'defer { database.statementLifecycleLock.unlock() }',
    ],
    patchedKey: 'expo-sqlite@58.0.18',
  },
  {
    package: 'react-native',
    file: 'ReactCommon/react/renderer/scheduler/Scheduler.h',
    sentinels: ['std::shared_ptr<std::atomic<bool>> delegateInvalidated_;'],
    patchedKey: 'react-native@0.88.1',
  },
  {
    package: 'react-native',
    file: 'ReactCommon/react/renderer/scheduler/Scheduler.cpp',
    sentinels: [
      'Scheduler::~Scheduler() {\n  // Boardsesh #5293:',
      '*delegateInvalidated_ = true;',
      'delegateInvalidated_ = std::make_shared<std::atomic<bool>>(false);',
      'invalidated = delegateInvalidated_',
      'if (*invalidated) {\n              return;',
      'if (*invalidated) {\n            return;',
    ],
    patchedKey: 'react-native@0.88.1',
  },
  {
    package: 'react-native',
    file: 'ReactCommon/react/utils/SimpleThreadSafeCache.h',
    sentinels: [
      '// Boardsesh #8426:',
      '// mutex. Concurrent misses may generate twice; the first insertion wins.',
      '// Copy while locked so a concurrent eviction cannot invalidate an iterator.',
      'auto generatedValue = generator();\n    std::lock_guard<std::mutex> lock(mutex_);\n    if (auto it = map_.find(key); it != map_.end())',
      'list_.emplace_front(key, std::move(generatedValue));',
    ],
    patchedKey: 'react-native@0.88.1',
  },
  {
    package: 'react-native-ble-plx',
    file: 'android/src/main/java/com/bleplx/adapter/BleModule.java',
    sentinels: ['AtomicReference<BleError> disconnectError', 'ConnectionState.DISCONNECTED, disconnectError.get()'],
    orderedSentinels: ['disconnectError.set(errorConverter.toError(error))', '.doFinally(() -> {'],
    patchedKey: 'react-native-ble-plx@3.5.1',
  },
  {
    package: 'react-native-ble-plx',
    file: 'android/src/main/java/com/bleplx/BlePlxModule.java',
    sentinels: ['OnConnectionStateChangeCallback', 'event.pushString(errorConverter.toJs(disconnectError))'],
    patchedKey: 'react-native-ble-plx@3.5.1',
  },
  {
    package: 'react-native-ble-plx',
    file: 'android/src/main/java/com/bleplx/converter/BleErrorToJsObjectConverter.java',
    sentinels: [
      'error.errorCode == BleErrorCode.DeviceDisconnected',
      '!isDisconnect && error.androidCode < 0x80',
      'JSONObject.quote(value)',
    ],
    patchedKey: 'react-native-ble-plx@3.5.1',
  },
  {
    package: '@expo/fingerprint',
    file: 'build/utils/Path.js',
    sentinels: ['normalizeIsolatedStoreModulePath', 'ISOLATED_STORE_MODULE_ROOT_REGEX'],
    patchedKey: '@expo/fingerprint@0.22.0',
  },
  {
    package: '@expo/fingerprint',
    file: 'build/hash/Hash.js',
    sentinels: ['normalizeIsolatedStoreModulePath'],
    patchedKey: '@expo/fingerprint@0.22.0',
  },
  {
    package: 'react-native-screens',
    file: 'ios/helpers/scroll-view/RNSScrollViewFinder.mm',
    sentinels: [
      'rnscreens_contentScrollViewForEdge',
      'rnscreens_contentScrollViewFallbackInstalled',
      'findContentScrollViewInManagedSubtreeFrom',
      'RNSManagedContentScrollViewSearchMaxDepth',
    ],
    patchedKey: 'react-native-screens@4.30.1',
  },
  // `scrollEdgeEffects` on a native-stack screen reaches a FlashList only through
  // this fallback: upstream walks first children, which stops at any leading
  // sibling. Drop it and iOS 26 draws its top edge blur over full-bleed heroes
  // again (the playlist hero band, #6525). The second sentinel keeps the search
  // out of nested screens, so an outer screen can't overwrite an inner one.
  {
    package: 'react-native-screens',
    file: 'ios/RNSScreen.mm',
    sentinels: [
      'scrollView = rnscreens_findOwnEdgeEffectScrollView(self, self, RNSEdgeEffectScrollViewSearchMaxDepth);',
      'if (view != screen && [view isKindOfClass:RNSScreenView.class]) {',
    ],
    patchedKey: 'react-native-screens@4.30.1',
  },
  // The bottom-accessory relayout nudge. No single sentinel is enough, because
  // this hunk has TWO regressions to guard, in opposite directions.
  //
  // Backwards into a crash: the pre-#4198 version also defined a relayout helper,
  // it just laid out synchronously inside the RN mounting transaction, which
  // re-entered UITabBar/_minimizeBehavior under a sheet animation (BOARDSESH-9K).
  // So the deferral machinery is asserted directly — the coalescing ivar, the
  // out-of-transition helper, the transition-coordinator hand-off — plus a
  // negative assertion that no synchronous layout crept back into the
  // mounting-transaction path.
  //
  // Backwards into #5055: the pre-#5055 version scheduled on ATTACH ONLY and left
  // `-[UITabBar layoutSubviews]` uninvalidated on detach, which stranded the
  // docked `role="search"` Climbs item on a stale frame until a process restart.
  // Three things pin that: the tab-bar invalidation line itself, the queued-repeat
  // ivar, and an ordered check proving the schedule call sits AFTER both branches
  // of `applyBottomAccessoryVisibility` rather than nested back inside the attach
  // one — which `forbiddenInMethod` cannot express.
  {
    package: 'react-native-screens',
    file: 'ios/tabs/host/RNSTabsHostComponentView.mm',
    sentinels: [
      'rnscreens_scheduleBottomAccessoryRelayoutAfterVisibilityChange',
      'rnscreens_layoutBottomAccessoryOutsideTransition',
      '_rnscreens_bottomAccessoryRelayoutScheduled',
      '_rnscreens_bottomAccessoryRelayoutNeedsRepeat',
      '_rnscreens_lastAppliedBottomAccessoryView',
      'animateAlongsideTransition',
      // The one line that fixes #5055. A re-keyed patch could keep every other
      // symbol and quietly drop this, leaving the search item shoved again.
      '[_controller.tabBar setNeedsLayout];',
    ],
    orderedSentinels: [
      '[[UITabAccessory alloc] initWithContentView:',
      '[_controller setBottomAccessory:nil animated:YES];',
      '[self rnscreens_scheduleBottomAccessoryRelayoutAfterVisibilityChange];',
    ],
    patchedKey: 'react-native-screens@4.30.1',
    forbiddenInMethod: [
      {
        method: 'applyBottomAccessoryVisibility',
        substrings: ['layoutIfNeeded', 'layoutBelowIfNeeded', 'layoutSubviews]', 'CATransaction flush'],
        why:
          'synchronous layout inside the RN mounting transaction re-enters UITabBar/_minimizeBehavior under a ' +
          'UISheetPresentationController animation — BOARDSESH-9K. Lay out from ' +
          'rnscreens_layoutBottomAccessoryOutsideTransition instead.',
      },
      {
        method: 'applyBottomAccessoryVisibility',
        substrings: ['rnscreens_relayoutBottomAccessoryIfAttachedAfterAppearance'],
        why:
          'that is the ATTACH-ONLY nudge. A detach then left -[UITabBar layoutSubviews] uninvalidated and the ' +
          'docked role="search" Climbs item shoved and unhittable until a process restart (#5055). Schedule from ' +
          'both branches via rnscreens_scheduleBottomAccessoryRelayoutAfterVisibilityChange.',
      },
      {
        method: 'rnscreens_layoutBottomAccessoryOutsideTransition',
        substrings: ['_rnscreens_bottomAccessoryRelayoutNeedsRepeat = YES'],
        why:
          'the layout pass must never arm its own repeat — that turns the coalescing drain into a ' +
          'self-sustaining layout loop, the shape BOARDSESH-9K crashed on. Only an accessory-identity change in ' +
          'applyBottomAccessoryVisibility may set it.',
      },
    ],
  },
  // The MiniPlayer width cap (#7083). A dropped hunk only shows on an iPad or the
  // open iPhone Duo: the glass fills the whole content column again instead of
  // Music's 689 pt capsule. A portrait iPhone is always narrower than the cap, so
  // the cap applies on every device; the forbidden idiom check stops a pad-only
  // gate from coming back and leaving the open Duo with a full-width bar. The
  // other forbidden reads keep the answer derived from the proposed size:
  // answering from the view's own bounds or super's default brings back the stale
  // width after a sidebar hide or rotation (react-native-screens #4728).
  {
    package: 'react-native-screens',
    file: 'ios/tabs/bottom-accessory/RNSTabsBottomAccessoryWrapperView.mm',
    sentinels: [
      'static const CGFloat RNSTabsBottomAccessoryMaxWidth = 689.0;',
      'return CGSizeMake(MIN(size.width, RNSTabsBottomAccessoryMaxWidth), size.height);',
    ],
    patchedKey: 'react-native-screens@4.30.1',
    forbiddenInMethod: [
      {
        method: 'sizeThatFits',
        substrings: ['self.bounds', 'self.frame', 'super sizeThatFits'],
        why:
          'the answer must derive from the proposed size on every query. The view keeps its old bounds after a ' +
          'sidebar hide or rotation, so answering from them strands the accessory at a stale width ' +
          '(react-native-screens #4728).',
      },
      {
        method: 'sizeThatFits',
        substrings: ['userInterfaceIdiom', 'return size;'],
        why:
          'the 689 pt cap must apply on every device. A pad-only gate, or an early full-size return, leaves the ' +
          'open iPhone Duo with a full-width bar instead of the centred capsule (#7083).',
      },
    ],
  },
  // The Android sheet guards are the one hunk NOTHING else can see: they only
  // swallow a native AsyncFunction rejection at runtime when Compose content is
  // unavailable or the native ExpoUI layer predates expand()/partialExpand()/hide().
  // Types are unchanged, so typecheck and the Metro bundle stay green without them.
  //
  // Pin both independently-losable halves: the #3478 expand()/partialExpand()
  // guards, and the complete #4108 dismiss path. The multi-line sentinel ties
  // `.catch(swallowMissingNativeHandler)` to the normalized hide promise inside
  // the helper rather than accepting one of the expand catches as proof. The
  // final two sentinels prove snapToIndex(-1) and close()/forceClose()/dismiss()
  // still funnel through that helper.
  {
    package: '@expo/ui',
    file: 'src/community/bottom-sheet/BottomSheet.android.tsx',
    sentinels: [
      'function swallowMissingNativeHandler(error: unknown): void',
      'sheetRef.current?.expand()?.catch(swallowMissingNativeHandler)',
      'sheetRef.current?.partialExpand()?.catch(swallowMissingNativeHandler)',
      `const hideSwallowingMissingNativeHandler = () => {
      const hidePromise = sheetRef.current?.hide();
      void Promise.resolve(hidePromise)
        .catch(swallowMissingNativeHandler)`,
      'hideSwallowingMissingNativeHandler();',
      'const close = hideSwallowingMissingNativeHandler;',
    ],
    patchedKey: '@expo/ui@58.1.0',
  },
  // Native Android filters keep the sheet and both scroll axes in one Compose
  // tree. Without these hooks an upgrade silently loses picker restoration,
  // rail centering or cancellation underneath a user's finger (#7312).
  {
    package: '@expo/ui',
    file: 'android/src/main/java/expo/modules/ui/LazyListScrollController.kt',
    sentinels: [
      'private const val LAZY_LIST_LAYOUT_TIMEOUT_MS = 2000L',
      'request.requestId <= latestRequestId',
      'touchGeneration != desired.touchGeneration',
      'desiredRequest = desired',
      'desired != null && pendingScroll == null && !touching',
      'if (completed && desiredRequest === desired) desiredRequest = null',
      'request.index.coerceIn(0, measured.totalItemsCount - 1)',
      'current.scope.launch(start = CoroutineStart.LAZY)',
      'target.offset + target.size / 2f - viewportCenter',
      'awaitFirstDown(requireUnconsumed = false, pass = PointerEventPass.Initial)',
      'pendingScroll?.cancel()',
      'current?.firstVisibleItemScrollOffset?.toDouble()?.div(densityScale) ?: initialPosition?.offsetDp',
      'request.alignment == "center" && userInteracted && !request.allowAfterInteraction',
      'userInteracted = true',
      'initialOffsetDp * densityScale',
      'retainedState?.let { return it }',
      'controller.obtainState(initialPosition, density)',
    ],
    patchedKey: '@expo/ui@58.1.0',
  },
  ...['LazyColumn', 'LazyRow'].map((kind): PatchRule => ({
    package: '@expo/ui',
    file: `android/src/main/java/expo/modules/ui/${kind}View.kt`,
    sentinels: [
      'rememberControlledLazyListState(scrollController, props.initialScrollPosition.value)',
      'state = listState',
      '.then(scrollController.cancelScrollOnTouch())',
    ],
    patchedKey: '@expo/ui@58.1.0',
  })),
  {
    package: '@expo/ui',
    file: 'android/src/main/java/expo/modules/ui/ExpoUIModule.kt',
    sentinels: [
      'AsyncFunction("getScrollPosition") Coroutine { view: LazyColumnView ->',
      'AsyncFunction("getScrollPosition") Coroutine { view: LazyRowView ->',
      'AsyncFunction("scrollToItem") Coroutine { view: LazyColumnView, request: LazyListScrollRequest ->',
      'AsyncFunction("scrollToItem") Coroutine { view: LazyRowView, request: LazyListScrollRequest ->',
      'OnViewDestroys { view: LazyRowView ->',
      'OnViewDestroys { view: LazyColumnView ->',
    ],
    patchedKey: '@expo/ui@58.1.0',
  },
  {
    package: '@expo/ui',
    file: 'android/src/main/java/expo/modules/ui/ModifierRegistry.kt',
    sentinels: ['val isSelected = params.selected', 'isSelected?.let { selected = it }'],
    patchedKey: '@expo/ui@58.1.0',
  },
  {
    package: '@expo/ui',
    file: 'android/src/main/java/expo/modules/ui/SemanticsModifier.kt',
    sentinels: ['@Field val selected: Boolean? = null'],
    patchedKey: '@expo/ui@58.1.0',
  },
  // Opt in only the Filters sheet: Foundation 1.12.1 can retain its animation
  // flag after a settled drag, which makes the parent consume every touch down.
  // Recover changed visible settlements, or roll back a genuinely canceled
  // active gesture. Normal UP/fling and newer interactions keep control.
  {
    package: '@expo/ui',
    file: 'android/src/main/java/expo/modules/ui/ModalBottomSheetView.kt',
    sentinels: [
      'val recoverSettledTouches: Boolean = false',
      'props.recoverSettledTouches && props.sheetGesturesEnabled',
      'LaunchedEffect(sheetState, enabled)',
      'if (!enabled) return@LaunchedEffect',
      'RecoverSettledSheetTouches(sheetState, touchRecovery, recoverSettledTouches)',
      'RecoverCancelledSheetGesture(sheetState, touchRecovery, recoverSettledTouches)',
      'val touchRecovery = remember(sheetState) { SheetTouchRecoveryState() }',
      ') : Modifier.Node(), PointerInputModifierNode',
      `override fun onAttach() {
    recovery.attach(this)`,
      'attachedObserver = observer',
      `override fun onPointerEvent(pointerEvent: PointerEvent, pass: PointerEventPass, bounds: IntSize) {
    if (pass == PointerEventPass.Initial) {
      recovery.pointersChanged(this, sheetState, pointerEvent.changes.any { it.pressed })`,
      `override fun onCancelPointerInput() {
    recovery.cancelGesture(this)`,
      `override fun onReset() {
    recovery.reset(this)`,
      `override fun onDetach() {
    recovery.reset(this, detached = true)`,
      `private fun invalidateGesture() {
    generation += 1
    gesture = null
    cancelledGesture = null`,
      `if (pressed && !touching) {
      invalidateGesture()`,
      'touching = pressed',
      `val wasTouching = touching
    touching = false
    gesture = null`,
      `if (attachedObserver !== observer) return
    invalidateGesture()
    touching = false
    if (detached) attachedObserver = null`,
      'gesture = SheetGestureCapture(observer, sheetState, generation, startDetent)',
      'if (startDetent != SheetValue.Hidden)',
      'if (!pressed) gesture = null',
      'if (!wasTouching || captured == null || captured.generation != generation || activeCommands != 0) return',
      'cancelledGesture = CancelledSheetGesture(cancellationEpoch, captured)',
      'cancelledGesture === request && request.gesture.generation == generation',
      'request.gesture.sheetState === sheetState && attachedObserver === request.gesture.observer',
      'request.gesture.observer.isAttached && !touching && activeCommands == 0',
      `suspend fun runCommand(command: suspend () -> Unit) {
    invalidateGesture()`,
      `activeCommands += 1
    try {
      command()
    } finally {
      activeCommands -= 1`,
      `recovering = true
    try {
      command()
    } finally {
      recovering = false`,
      `withContext(scope.coroutineContext) {
        touchRecovery.runCommand { sheetState.hide() }`,
      `withContext(scope.coroutineContext) {
        touchRecovery.runCommand { sheetState.expand() }`,
      `withContext(scope.coroutineContext) {
        touchRecovery.runCommand { sheetState.partialExpand() }`,
      `if (props.initialFullyExpanded && !props.skipPartiallyExpanded) {
      try {
        touchRecovery.runCommand { sheetState.expand() }`,
      'Modifier.trackSheetRecoveryPointers(touchRecovery, sheetState) else Modifier',
      'SheetValue.Expanded -> sheetState.hasExpandedState',
      'SheetValue.PartiallyExpanded -> sheetState.hasPartiallyExpandedState',
      'SheetValue.Hidden -> false',
      `when (startDetent) {
          SheetValue.Expanded -> sheetState.expand()
          SheetValue.PartiallyExpanded -> sheetState.partialExpand()
          SheetValue.Hidden -> Unit`,
      `when (settled) {
          SheetValue.Expanded -> sheetState.expand()
          SheetValue.PartiallyExpanded -> sheetState.partialExpand()
          SheetValue.Hidden -> Unit`,
    ],
    orderedSentinels: [
      'snapshotFlow { recovery.cancelledGesture }.collectLatest { request ->',
      'if (request == null || request.epoch <= consumedEpoch) return@collectLatest',
      'snapshotFlow { !recovery.touching && !recovery.recovering }.first { it }',
      'if (!recovery.owns(request, sheetState)) return@collectLatest',
      'if (!anchorAvailable) return@collectLatest',
      'consumedEpoch = request.epoch',
      'if (!sheetState.isVisible || sheetState.targetValue == SheetValue.Hidden) return@collectLatest',
      `recovery.runRecovery {
        when (startDetent) {`,
      'snapshotFlow { sheetState.currentValue }.collectLatest { settled ->',
      'previousSettled = settled',
      'if (previous == settled || previous == SheetValue.Hidden || settled == SheetValue.Hidden)',
      'snapshotFlow { recovery.touching }.first { touching -> !touching }',
      'if (sheetState.currentValue != settled || sheetState.targetValue != settled ||',
      '!sheetState.isAnimationRunning || recovery.activeCommands != 0 || recovery.recovering',
      `recovery.runRecovery {
        when (settled) {`,
    ],
    forbiddenSubstrings: [
      'Filters7312',
      '.consume(',
      'delay(',
      'Thread.sleep(',
      'getDeclaredField(',
      'sheetGesturesEnabled = false',
    ],
    patchedKey: '@expo/ui@58.1.0',
  },
  ...(
    ['src/jetpack-compose/ModalBottomSheet/index.tsx', 'build/jetpack-compose/ModalBottomSheet/index.js'] as const
  ).map((file): PatchRule => ({
    package: '@expo/ui',
    file,
    sentinels: ['recoverSettledTouches: props.recoverSettledTouches ?? false'],
    patchedKey: '@expo/ui@58.1.0',
  })),
  // The iOS half wires the native post-animation dismiss signal through to the
  // `onFullyDismissed` prop. Drop it and the prop still TYPE-checks (the types
  // hunk lives in the same patch) but silently never fires — LogAscentSheet,
  // ClimbFilterSheet, AddToPlaylistSheet and AddBetaVideoSheet all rely on it.
  {
    package: '@expo/ui',
    file: 'src/community/bottom-sheet/BottomSheet.ios.tsx',
    sentinels: ['onFullyDismissedRef', 'onDismiss={fireCloseCallbacks}', 'coordinator must observe index -1'],
    orderedSentinels: ['onChangeRef.current?.(-1);', 'onFullyDismissedRef.current?.();'],
    patchedKey: '@expo/ui@58.1.0',
  },
  // SwiftUI RNHostView owners can overlap for the same hosted React view.
  // The shared native handler must survive until every owner releases its lease;
  // JS typechecks and bundles cannot detect a missing native touch recognizer.
  {
    package: '@expo/ui',
    file: 'ios/ExpoUITouchHandlerHelper.mm',
    sentinels: [
      'static char ExpoUITouchHandlerLeaseCountKey;',
      'if (leaseCount == nil) {\n        return nil;\n      }',
      '@(leaseCount.unsignedIntegerValue + 1), OBJC_ASSOCIATION_RETAIN_NONATOMIC);\n      return recognizer;',
      'objc_setAssociatedObject(touchHandler, &ExpoUITouchHandlerLeaseCountKey, @1, OBJC_ASSOCIATION_RETAIN_NONATOMIC);',
      'if (![touchHandler isKindOfClass:[RCTSurfaceTouchHandler class]] || touchHandler.view != view)',
      'if (leaseCount == nil) {\n    return;\n  }',
      'if (leaseCount.unsignedIntegerValue > 1)',
      '@(leaseCount.unsignedIntegerValue - 1), OBJC_ASSOCIATION_RETAIN_NONATOMIC);\n    return;',
      'objc_setAssociatedObject(touchHandler, &ExpoUITouchHandlerLeaseCountKey, nil, OBJC_ASSOCIATION_RETAIN_NONATOMIC);',
    ],
    orderedSentinels: [
      'touchHandler.view != view',
      'if (leaseCount.unsignedIntegerValue > 1)',
      '[(RCTSurfaceTouchHandler *)touchHandler detachFromView:view];',
    ],
    patchedKey: '@expo/ui@58.1.0',
  },
  // ExpoModulesCore uses relative file URLs for xcasset names, so
  // `localAssetName` must keep those while rejecting absolute/hosted file URLs
  // before the leading slash is stripped and `UIImage(named:)` synchronously
  // enumerates the bundle for a guaranteed board-art miss (#3928). Silently
  // dropping this patch on the next expo-image bump wouldn't fail typecheck or
  // the bundle — board art would just resume the per-reload main-thread stall.
  {
    package: 'expo-image',
    file: 'ios/ImageView.swift',
    sentinels: [
      'boardsesh/boardsesh#3928',
      'let hasFileHost = url.scheme == "file" && !(url.host?.isEmpty ?? true)',
      'let hasAbsoluteFilePath = url.scheme == "file" && path.hasPrefix("/")',
      'if hasFileHost || hasAbsoluteFilePath',
      'Images/MyIcon',
    ],
    patchedKey: 'expo-image@58.0.19',
  },
  // The embedded bundle's commitTime. `expo-updates` launches whichever update
  // has the newest one, and upstream stamps BUILD time — so a long native build
  // outranks an OTA published mid-build from a later commit under the same
  // fingerprint (#5021). Nothing else can see this: the manifest is generated at
  // build time on a machine no test runs on, and a wrong value is a valid one.
  //
  // The last sentinel is the load-bearing one. A patch re-keyed for an SDK bump
  // could keep the helper, its comment and every other symbol, fail to re-apply
  // the one-line call site, and stamp `new Date().getTime()` again. `--format=%ct`
  // is pinned for the same reason: `%at` (author date) survives a rebase from the
  // original write and would order a backport ahead of work it contains.
  {
    package: 'expo-updates',
    file: 'utils/build/createManifestForBuildAsync.js',
    sentinels: [
      'boardsesh/boardsesh#5021',
      'function resolveEmbeddedCommitTime(projectRoot, now = Date.now())',
      "['log', '-1', '--format=%ct', 'HEAD']",
      'Math.min(committerTime, now)',
      'commitTime: resolveEmbeddedCommitTime(projectRoot),',
    ],
    patchedKey: 'expo-updates@58.0.23',
  },
];

/**
 * `patchedDependencies` keys that deliberately have NO rule in {@link RULES},
 * each with the reason. {@link checkPatchInventory} fails on any patched
 * package that is in neither list, so adding a patch forces a decision instead
 * of quietly landing unguarded.
 */
export const UNGUARDED_PATCHES: Readonly<Record<string, string>> = {
  'expo-dev-launcher@58.1.0':
    'raises the iOS dev-launcher request timeout from 10s to 120s. Under an isolated linker the package is ' +
    'only reachable through expo-dev-client, so createNodeEnv cannot resolve it from packages/mobile — pnpm does ' +
    "put it in node_modules/.pnpm/node_modules, but that directory is not on packages/mobile's resolution path. " +
    'dev-client-only — it never ships in a store binary.',
};

/**
 * Server and web patches stay outside patches/, which is a native fingerprint input.
 * Postgres is guarded by the backend's ESM/CJS disconnect regression tests;
 * MUI is checked below and by the mixed-React compiler regression fixture.
 * Next is guarded by the installed response and proxy close-lifecycle tests.
 * Only these exact keys and paths may bypass the native patch directory.
 */
export const NON_NATIVE_PATCHES: Readonly<Record<string, string>> = {
  'postgres@3.4.9': 'packages/db/patches/postgres@3.4.9.patch',
  '@mui/material@7.3.11': 'packages/web/patches/@mui__material@7.3.11.patch',
  'next@16.4.6': 'packages/web/patches/next@16.4.6.patch',
};

/** Resolve these files from web, whose React declarations the patch must use. */
export const WEB_RULES: readonly PatchRule[] = ['internal/index.d.ts', 'esm/internal/index.d.ts'].map((file) => ({
  package: '@mui/material',
  file,
  sentinels: ["import type * as React from 'react';"],
  patchedKey: '@mui/material@7.3.11',
}));

/**
 * Strip `//` line comments and block comments from Objective-C++ source.
 *
 * The RNSTabsHostComponentView patch documents the crash in prose that quotes
 * `-layoutIfNeeded`, so a negative assertion has to read code only.
 */
function stripObjCComments(source: string): string {
  let out = '';
  let index = 0;
  while (index < source.length) {
    const two = source.slice(index, index + 2);
    if (two === '//') {
      const end = source.indexOf('\n', index);
      index = end === -1 ? source.length : end;
    } else if (two === '/*') {
      const end = source.indexOf('*/', index + 2);
      index = end === -1 ? source.length : end + 2;
    } else {
      out += source[index];
      index += 1;
    }
  }
  return out;
}

/**
 * Return the body of Objective-C method `methodName`, comments stripped, or
 * `null` when the method can't be found.
 *
 * Anchors on the `- (…)methodName` / `+ (…)methodName` declaration and then
 * balances braces from the first `{`, so trailing prose after the closing brace
 * (or a following method) is never included. This is a slicer, not a parser:
 * an upstream reformat that breaks the anchor is meant to fail the check loudly
 * so a human re-verifies the patch.
 *
 * A forward declaration — the same signature terminated by `;` inside a class
 * extension, which `RNSTabsHostComponentView.mm` already has two of — is
 * skipped rather than matched. Matching one would slice from the *next* `{` in
 * the file (the `@implementation` ivar block) and quietly scan the wrong text,
 * which for a negative assertion means a silent pass. That is the exact failure
 * this guard exists to prevent, so it must not be possible inside the guard.
 */
export function extractObjCMethodBody(source: string, methodName: string): string | null {
  const stripped = stripObjCComments(source);
  const escaped = methodName.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
  const declarations = new RegExp(String.raw`^[-+]\s*\([^)]*\)\s*${escaped}\b`, 'gm');

  let declaration = declarations.exec(stripped);
  while (declaration !== null) {
    const openBrace = stripped.indexOf('{', declaration.index);
    // Everything between the signature and its body is attributes/whitespace. A
    // `;` in there means this match was a forward declaration, not a definition.
    if (openBrace !== -1 && !stripped.slice(declaration.index, openBrace).includes(';')) {
      let depth = 0;
      for (let index = openBrace; index < stripped.length; index += 1) {
        const character = stripped[index];
        if (character === '{') depth += 1;
        else if (character === '}') {
          depth -= 1;
          if (depth === 0) return stripped.slice(openBrace + 1, index);
        }
      }
      return null;
    }
    declaration = declarations.exec(stripped);
  }
  return null;
}

export interface PatchInventoryInput {
  /** The pnpm-workspace.yaml `patchedDependencies` map (key -> `patches/<file>`). */
  patchedDependencies: Record<string, string>;
  /** Filenames present in patches/ (basenames, not paths). */
  patchFilenames: readonly string[];
  /** Existing repo-relative non-native patch paths; only NON_NATIVE_PATCHES may use these. */
  nonNativePatchPaths?: readonly string[];
  /** `patchedKey` of every entry in {@link RULES}. */
  guardedKeys: readonly string[];
  /** Keys deliberately left unguarded, mapped to the reason. */
  allowUnguarded: Readonly<Record<string, string>>;
}

/**
 * Cross-check `patchedDependencies` against the patches/ directory and RULES.
 *
 * Catches the three things pnpm and the per-rule check do not both cover:
 * a key pointing at a file that isn't there, a patch file left orphaned by a
 * re-key (pnpm never mentions unreferenced files), and a newly patched package
 * that nobody guarded.
 */
export function checkPatchInventory(input: PatchInventoryInput): string[] {
  const errors: string[] = [];
  const present = new Set(input.patchFilenames);
  const referenced = new Set<string>();
  const guarded = new Set(input.guardedKeys);

  for (const [patchedKey, patchPath] of Object.entries(input.patchedDependencies)) {
    if (Object.prototype.hasOwnProperty.call(NON_NATIVE_PATCHES, patchedKey)) {
      const expectedPath = NON_NATIVE_PATCHES[patchedKey];
      if (patchPath !== expectedPath) {
        errors.push(`${patchedKey}: non-native patch must stay at ${expectedPath}, outside native fingerprint inputs.`);
      } else if (!input.nonNativePatchPaths?.includes(patchPath)) {
        errors.push(`${patchedKey}: non-native patch ${patchPath} is missing.`);
      }
      continue;
    }
    const filename = basename(patchPath);
    referenced.add(filename);
    if (patchPath !== `patches/${filename}` || !present.has(filename)) {
      errors.push(
        `${patchedKey}: "patchedDependencies" points at ${patchPath}, but that file is not in patches/. ` +
          `pnpm cannot apply a patch it can't read — restore the file or drop the key.`,
      );
    }
    if (!guarded.has(patchedKey) && !Object.prototype.hasOwnProperty.call(input.allowUnguarded, patchedKey)) {
      errors.push(
        `${patchedKey}: patched but unguarded — add a rule to RULES in scripts/mobile-patches-check.ts so a ` +
          `dropped patch fails CI, or add the key to UNGUARDED_PATCHES with the reason it can't be guarded.`,
      );
    }
  }

  for (const filename of input.patchFilenames) {
    if (!referenced.has(filename)) {
      errors.push(
        `patches/${filename}: orphaned — no "patchedDependencies" key references it, so nothing applies it. ` +
          `This is what a re-key leaves behind; delete the stale file or wire it up.`,
      );
    }
  }

  return errors;
}

/** The slice of an installed package's spm.config.json the precompile resolver reads. */
export interface SpmConfig {
  products?: readonly { name?: string; externalDependencies?: readonly unknown[] }[];
}

export interface BuildFromSourceInput {
  rules: readonly PatchRule[];
  /** `expo.autolinking.buildFromSource` from packages/mobile/package.json. */
  buildFromSource: readonly string[];
  /** The installed package's spm.config.json, or null when it has none or can't be resolved. */
  readSpmConfig(pkg: string): SpmConfig | null;
}

/**
 * Map an spm.config.json `externalDependencies` entry to its npm package, the
 * same split precompiled_modules.rb's `prebuilt_dependency_pods` does:
 * `pkg/Product` and `@scope/pkg/Product`. A bare product name ("React",
 * "RNWorklets") names no package, so it can't carry the cascade here.
 */
export function packageFromExternalDependency(dependency: string): string | null {
  const parts = dependency.split('/');
  if (parts[0].startsWith('@')) return parts.length >= 3 ? `${parts[0]}/${parts[1]}` : null;
  return parts.length >= 2 ? parts[0] : null;
}

/**
 * Why `pkg` builds from source, as a chain ("expo-image → expo-modules-core
 * (buildFromSource)"), or null when nothing forces it off its prebuild.
 *
 * Mirrors `resolve_prebuilt_status` in expo-modules-autolinking's
 * precompiled_modules.rb: patterns are anchored regexes (`^p$`), and a pod whose
 * dependency builds from source falls back to source (`dependency_unavailable`).
 * The reverse direction (`dependent_unavailable`) is deliberately not modelled —
 * it is only ever an extra reason, so leaving it out can fail a safe config but
 * never pass an unsafe one.
 */
export function sourceBuildChain(
  pkg: string,
  input: Pick<BuildFromSourceInput, 'buildFromSource' | 'readSpmConfig'>,
  visiting: ReadonlySet<string> = new Set(),
): string | null {
  const listed = input.buildFromSource.some((pattern) => {
    try {
      return new RegExp(`^${pattern}$`).test(pkg);
    } catch {
      return pattern === pkg;
    }
  });
  if (listed) return `${pkg} (buildFromSource)`;
  if (visiting.has(pkg)) return null;

  const nextVisiting = new Set(visiting).add(pkg);
  for (const product of input.readSpmConfig(pkg)?.products ?? []) {
    for (const dependency of product.externalDependencies ?? []) {
      if (typeof dependency !== 'string') continue;
      const dependencyPackage = packageFromExternalDependency(dependency);
      if (!dependencyPackage || dependencyPackage === pkg) continue;
      const chain = sourceBuildChain(dependencyPackage, input, nextVisiting);
      if (chain) return `${pkg} → ${chain}`;
    }
  }
  return null;
}

/**
 * Every rule that edits an `ios/` file must name a package that builds from
 * source, or the patch is applied to node_modules and never compiled into the
 * app (#5296). One error per package.
 */
export function checkIosPatchesBuildFromSource(input: BuildFromSourceInput): string[] {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const rule of input.rules) {
    if (!rule.file.startsWith('ios/') || seen.has(rule.package)) continue;
    seen.add(rule.package);
    if (sourceBuildChain(rule.package, input)) continue;
    errors.push(
      `${rule.package}: patch edits ${rule.file}, but nothing builds ${rule.package} from source. Expo's ` +
        `precompiled modules link its prebuilt xcframework instead, so the patch applies to node_modules and never ` +
        `reaches the app. Add "${rule.package}" to expo.autolinking.buildFromSource in packages/mobile/package.json.`,
    );
  }
  return errors;
}

/** Android project metadata consumed by Expo's Gradle publication resolver. */
export interface AndroidModuleConfig {
  android?: {
    name?: string;
    path?: string;
    publication?: { repository?: string } | null;
    projects?: readonly {
      name: string;
      path: string;
      publication?: { repository?: string } | null;
    }[];
  };
}

/**
 * SDK 58 Android matches source patterns against Gradle project names, whereas
 * iOS matches npm package names. A scoped package can need both entries:
 * `@expo/ui` for iOS and `expo-ui` for Android. SettingsManager.kt uses a full
 * Regex.matches(project.name); ExpoAutolinkingPlugin.kt prints the package icon
 * only for prebuilt AAR dependencies, which never compile a Kotlin patch.
 * This guard is scoped to the Filters Expo UI patch (#7312); it does not audit
 * other Android libraries or change their source selection.
 */
export function checkExpoUiAndroidPatchesBuildFromSource(input: {
  rules: readonly PatchRule[];
  buildFromSource: readonly string[];
  readAndroidModuleConfig(pkg: string): AndroidModuleConfig | null;
}): string[] {
  const errors: string[] = [];
  const checkedProjects = new Set<string>();
  for (const rule of input.rules) {
    if (rule.package !== '@expo/ui' || !rule.file.startsWith('android/')) continue;
    const androidConfig = input.readAndroidModuleConfig(rule.package)?.android;
    // Ordinary native libraries and Expo projects without publications already
    // compile from source; no additional source-list entry is needed.
    if (!androidConfig) continue;
    const defaultProjectName = rule.package.replace(/^@/g, '').replace(/\W+/g, '-');
    const projects = [
      {
        name: androidConfig.name ?? defaultProjectName,
        path: androidConfig.path ?? 'android',
        publication: androidConfig.publication,
      },
      ...(androidConfig.projects ?? []),
    ];
    for (const project of projects) {
      if (!project.publication || !rule.file.startsWith(`${project.path}/`)) continue;
      const projectKey = `${rule.package}:${project.name}`;
      if (checkedProjects.has(projectKey)) continue;
      checkedProjects.add(projectKey);
      const buildsFromSource = input.buildFromSource.some((pattern) => {
        try {
          return new RegExp(`^(?:${pattern})$`).test(project.name);
        } catch {
          return false;
        }
      });
      if (buildsFromSource) continue;
      errors.push(
        `${rule.package}: patch edits ${rule.file}, but Android project "${project.name}" can link a prebuilt AAR. ` +
          `Add "${project.name}" to expo.autolinking.buildFromSource in packages/mobile/package.json; ` +
          `Android matches Gradle project names, not npm package names.`,
      );
    }
  }
  return errors;
}

/**
 * I/O abstracted so {@link checkPatchesApplied} can be unit-tested without a
 * real node_modules tree. The real implementation is {@link createNodeEnv}.
 */
export interface PatchCheckEnv {
  /** The pnpm-workspace.yaml `patchedDependencies` map. */
  patchedDependencies: Record<string, string>;
  /** Owning workspace, used in resolution failure diagnostics; defaults to mobile. */
  workspace?: string;
  /** Installed `version` of `pkg` as resolved from the owning workspace. Throws if unresolvable. */
  readInstalledVersion(pkg: string): string;
  /** Read `fileSubpath` from the installed `pkg` (resolved from the owning workspace). Throws if pkg unresolvable or file absent. */
  readInstalledFile(pkg: string, fileSubpath: string): string;
}

export interface CheckResult {
  /** Number of rules that were checked. */
  checked: number;
  /** Human-readable failure messages; empty means the check passed. */
  errors: string[];
}

/** "react-native-screens@4.25.2" -> "4.25.2"; "@scope/name@1.2.3" -> "1.2.3". */
export function versionFromKey(patchedKey: string): string {
  const at = patchedKey.lastIndexOf('@');
  return at > 0 ? patchedKey.slice(at + 1) : '';
}

/**
 * Pure check: verify every patch rule against the installed tree via `env`.
 * All filesystem/resolution access goes through `env`, so tests inject a fake.
 */
export function checkPatchesApplied(rules: readonly PatchRule[], env: PatchCheckEnv): CheckResult {
  const errors: string[] = [];
  let checked = 0;

  for (const rule of rules) {
    checked += 1;
    const patchPath = env.patchedDependencies[rule.patchedKey] ?? `patches/${rule.patchedKey}.patch`;

    // (1) The patch must still be configured at all.
    if (!Object.prototype.hasOwnProperty.call(env.patchedDependencies, rule.patchedKey)) {
      errors.push(
        `${rule.package}: patch no longer configured — expected key "${rule.patchedKey}" in ` +
          `pnpm-workspace.yaml "patchedDependencies". If you intentionally removed it, also delete the rule in ` +
          `scripts/mobile-patches-check.ts and its patch file.`,
      );
      continue;
    }

    // (2) The configured key must match the installed version — pnpm applies a
    //     patch only to its exact key, so any drift means an UNPATCHED install.
    const expectedVersion = versionFromKey(rule.patchedKey);
    let installedVersion: string;
    try {
      installedVersion = env.readInstalledVersion(rule.package);
    } catch (error) {
      errors.push(
        `${rule.package}: not resolvable from ${env.workspace ?? 'packages/mobile'} (${(error as Error).message}).`,
      );
      continue;
    }
    if (expectedVersion && installedVersion !== expectedVersion) {
      errors.push(
        `${rule.package}: version drift — installed ${installedVersion}, but "patchedDependencies" targets ` +
          `${expectedVersion}. pnpm keys patches by exact version, so this install is UNPATCHED. Regenerate the ` +
          `patch for ${installedVersion} (\`pnpm patch ${rule.package}@${installedVersion}\`, edit, then ` +
          `\`pnpm patch-commit <dir>\`), update the key + patch filename, ` +
          `then re-run this check.`,
      );
      continue;
    }

    // (3) The patch's sentinel symbols must be present in the installed source.
    let source: string;
    try {
      source = env.readInstalledFile(rule.package, rule.file);
    } catch (error) {
      errors.push(`${rule.package}: cannot read patched file ${rule.file} (${(error as Error).message}).`);
      continue;
    }
    const missing = rule.sentinels.filter((sentinel) => !source.includes(sentinel));
    if (missing.length > 0) {
      errors.push(
        `${rule.package}: patch NOT applied — ${rule.file} is missing ${missing.map((s) => `"${s}"`).join(', ')}. ` +
          `Run \`vp install\` to re-apply ${patchPath}; if it no longer applies cleanly, ` +
          `regenerate it with \`pnpm patch ${rule.package}\`.`,
      );
    }

    // (4) Ordered shape assertions: some native contracts depend on callback
    //     sequence, not just the presence of both calls. Keep this in the
    //     shipped check so a re-keyed patch cannot preserve every symbol while
    //     silently reversing the behavior.
    const orderedSentinels = rule.orderedSentinels ?? [];
    const orderedIndexes = orderedSentinels.map((sentinel) => source.indexOf(sentinel));
    const missingOrderedSentinels = orderedSentinels.filter((_, index) => orderedIndexes[index] === -1);
    if (missingOrderedSentinels.length > 0) {
      errors.push(
        `${rule.package}: patch order cannot be verified — ${rule.file} is missing ` +
          `${missingOrderedSentinels.map((sentinel) => `"${sentinel}"`).join(', ')}.`,
      );
    } else {
      for (let index = 1; index < orderedSentinels.length; index += 1) {
        if (orderedIndexes[index - 1] >= orderedIndexes[index]) {
          errors.push(
            `${rule.package}: ${rule.file} violates required source order — ` +
              `"${orderedSentinels[index - 1]}" must appear before "${orderedSentinels[index]}".`,
          );
        }
      }
    }

    // (5) Shape assertions: a symbol can survive a re-keyed patch while the
    //     dangerous line it replaced comes back with it.
    const forbiddenFragments = (rule.forbiddenSubstrings ?? []).filter((fragment) => source.includes(fragment));
    if (forbiddenFragments.length > 0) {
      errors.push(
        `${rule.package}: ${rule.file} contains forbidden source ${forbiddenFragments.map((fragment) => `"${fragment}"`).join(', ')}. ` +
          `Re-verify patches/${rule.patchedKey}.patch against the installed native SDK API.`,
      );
    }
    for (const forbidden of rule.forbiddenInMethod ?? []) {
      const body = extractObjCMethodBody(source, forbidden.method);
      if (body === null) {
        errors.push(
          `${rule.package}: cannot locate -[${forbidden.method}] in ${rule.file}, so its safety assertion could not ` +
            `run. Upstream moved or reshaped the anchor — re-verify patches/${rule.patchedKey}.patch by hand and ` +
            `update the rule in scripts/mobile-patches-check.ts. Do not delete the assertion to get green.`,
        );
        continue;
      }
      const found = forbidden.substrings.filter((substring) => body.includes(substring));
      if (found.length > 0) {
        errors.push(
          `${rule.package}: ${rule.file} has ${found.map((s) => `"${s}"`).join(', ')} inside -[${forbidden.method}], ` +
            `which the patch exists to remove — ${forbidden.why}`,
        );
      }
    }
  }

  return { checked, errors };
}

/** Real-filesystem env used when the script runs for real. */
export function createNodeEnv(
  workspacePackageJson: string,
  patchedDependencies: Record<string, string>,
  workspace = 'packages/mobile',
): PatchCheckEnv {
  const requireFromWorkspace = createRequire(workspacePackageJson);
  const packageManifests = new Map<string, string>();
  const resolvePackageJson = (pkg: string): string => {
    const cached = packageManifests.get(pkg);
    if (cached) return cached;
    let manifest: string;
    try {
      manifest = requireFromWorkspace.resolve(`${pkg}/package.json`);
    } catch {
      // Some native packages hide package.json through their exports map.
      // Resolve the owning workspace entry, then verify the containing package
      // name rather than guessing a workspace/store node_modules path.
      let directory = dirname(requireFromWorkspace.resolve(pkg));
      while (true) {
        const candidate = resolve(directory, 'package.json');
        if (existsSync(candidate)) {
          const candidateManifest = JSON.parse(readFileSync(candidate, 'utf8')) as { name?: string };
          if (candidateManifest.name === pkg) {
            manifest = candidate;
            break;
          }
        }
        const parent = dirname(directory);
        if (parent === directory) throw new Error(`Cannot locate package.json for resolved package '${pkg}'`);
        directory = parent;
      }
    }
    packageManifests.set(pkg, manifest);
    return manifest;
  };
  return {
    patchedDependencies,
    workspace,
    readInstalledVersion(pkg) {
      const { version } = JSON.parse(readFileSync(resolvePackageJson(pkg), 'utf8')) as { version?: string };
      if (!version) throw new Error(`no "version" field in ${pkg}/package.json`);
      return version;
    },
    readInstalledFile(pkg, fileSubpath) {
      return readFileSync(resolve(dirname(resolvePackageJson(pkg)), fileSubpath), 'utf8');
    },
  };
}

/** Read `pkg`'s installed spm.config.json through `env`; null when it has none or can't be resolved. */
export function readSpmConfigFrom(env: Pick<PatchCheckEnv, 'readInstalledFile'>, pkg: string): SpmConfig | null {
  let raw: string;
  try {
    raw = env.readInstalledFile(pkg, 'spm.config.json');
  } catch {
    return null;
  }
  return JSON.parse(raw) as SpmConfig;
}

/** Read only Expo module metadata; non-Expo packages need no publication check. */
export function readAndroidModuleConfigFrom(
  env: Pick<PatchCheckEnv, 'readInstalledFile'>,
  pkg: string,
): AndroidModuleConfig | null {
  let raw: string;
  try {
    raw = env.readInstalledFile(pkg, 'expo-module.config.json');
  } catch {
    return null;
  }
  return JSON.parse(raw) as AndroidModuleConfig;
}

/** Wire the real filesystem and run the check. Returns the process exit code. */
export function main(): number {
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const mobilePackageJson = resolve(repoRoot, 'packages', 'mobile', 'package.json');

  let patchedDependencies: Record<string, string>;
  try {
    const workspaceManifest = parseYaml(readFileSync(resolve(repoRoot, 'pnpm-workspace.yaml'), 'utf8')) as {
      patchedDependencies?: Record<string, string>;
    };
    patchedDependencies = workspaceManifest.patchedDependencies ?? {};
  } catch (error) {
    console.error(`[mobile-patches] FAILED — cannot read pnpm-workspace.yaml: ${(error as Error).message}`);
    return 1;
  }

  let patchFilenames: string[];
  try {
    patchFilenames = readdirSync(resolve(repoRoot, 'patches')).filter((name) => name.endsWith('.patch'));
  } catch (error) {
    console.error(`[mobile-patches] FAILED — cannot read patches/: ${(error as Error).message}`);
    return 1;
  }

  const env = createNodeEnv(mobilePackageJson, patchedDependencies);
  const { checked, errors } = checkPatchesApplied(RULES, env);
  const webEnv = createNodeEnv(resolve(repoRoot, 'packages/web/package.json'), patchedDependencies, 'packages/web');
  const webResult = checkPatchesApplied(WEB_RULES, webEnv);
  const inventoryErrors = checkPatchInventory({
    patchedDependencies,
    patchFilenames,
    nonNativePatchPaths: Object.values(NON_NATIVE_PATCHES).filter((patchPath) =>
      existsSync(resolve(repoRoot, patchPath)),
    ),
    guardedKeys: RULES.map((rule) => rule.patchedKey),
    allowUnguarded: UNGUARDED_PATCHES,
  });
  let buildFromSource: string[];
  let androidBuildFromSource: string[];
  try {
    const mobileManifest = JSON.parse(readFileSync(mobilePackageJson, 'utf8')) as {
      expo?: { autolinking?: { buildFromSource?: string[]; android?: { buildFromSource?: string[] } } };
    };
    buildFromSource = mobileManifest.expo?.autolinking?.buildFromSource ?? [];
    androidBuildFromSource = mobileManifest.expo?.autolinking?.android?.buildFromSource ?? buildFromSource;
  } catch (error) {
    console.error(`[mobile-patches] FAILED — cannot read packages/mobile/package.json: ${(error as Error).message}`);
    return 1;
  }
  const buildFromSourceErrors = checkIosPatchesBuildFromSource({
    rules: RULES,
    buildFromSource,
    readSpmConfig: (pkg) => readSpmConfigFrom(env, pkg),
  });

  const expoUiAndroidBuildFromSourceErrors = checkExpoUiAndroidPatchesBuildFromSource({
    rules: RULES,
    buildFromSource: androidBuildFromSource,
    readAndroidModuleConfig: (pkg) => readAndroidModuleConfigFrom(env, pkg),
  });

  const allErrors = [
    ...errors,
    ...webResult.errors,
    ...inventoryErrors,
    ...buildFromSourceErrors,
    ...expoUiAndroidBuildFromSourceErrors,
  ];

  if (allErrors.length > 0) {
    console.error('[mobile-patches] FAILED — patch(es) not applied:');
    for (const error of allErrors) console.error(`  ✗ ${error}`);
    return 1;
  }

  console.log(
    `[mobile-patches] OK — ${checked} native and ${webResult.checked} web patch rule(s) applied, ${patchFilenames.length} native patch file(s) accounted for.`,
  );
  return 0;
}

// Run only when executed directly (tsx scripts/mobile-patches-check.ts), not
// when imported by tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
