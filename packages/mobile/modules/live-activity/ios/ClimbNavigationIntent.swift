import ActivityKit
import AppIntents
import os.log

@available(iOS 17.0, *)
enum ClimbNavigationDirection: String {
    case next
    case previous

    /// Returns the new queue index, or nil if navigation is out of bounds.
    func newIndex(from currentIndex: Int, count: Int) -> Int? {
        switch self {
        case .next:
            let candidate = currentIndex + 1
            return candidate < count ? candidate : nil
        case .previous:
            let candidate = currentIndex - 1
            return (candidate >= 0 && candidate < count) ? candidate : nil
        }
    }
}

/// What the intent selected before yielding to the server, ActivityKit or
/// Bluetooth. A later press can commit and post while this one is suspended.
struct WidgetNavigationTarget {
    let sessionId: String
    let index: Int
    let itemUuid: String

    private func matches(_ items: [SharedQueueItem], session: String?) -> Bool {
        session == sessionId && items.indices.contains(index) && items[index].uuid == itemUuid
    }

    /// Before committing, the starting item can still be current or the
    /// server echo can already have moved to our target. Once committed,
    /// only the target itself remains valid.
    func isCurrent(in defaults: UserDefaults, orStartingItem startingItem: SharedQueueItem? = nil) -> Bool {
        let (items, currentIndex) = SharedQueueState.load(from: defaults)
        guard matches(items, session: defaults.string(forKey: SharedConstants.sessionIdKey)),
              items.indices.contains(currentIndex) else { return false }
        return currentIndex == index || items[currentIndex].uuid == startingItem?.uuid
    }

    /// Validate again at the Darwin observer, before either a WebSocket
    /// fallback or JS sees a move. Older builds only posted the direction.
    static func currentQueue(for move: [String: Any]?, in defaults: UserDefaults)
        -> (items: [SharedQueueItem], currentIndex: Int)? {
        let queue = SharedQueueState.load(from: defaults)
        guard let move else { return queue }
        guard let sessionId = move["sessionId"] as? String,
              let index = move["currentIndex"] as? Int,
              let itemUuid = move["queueItemUuid"] as? String,
              index == queue.currentIndex else { return nil }
        let target = WidgetNavigationTarget(sessionId: sessionId, index: index, itemUuid: itemUuid)
        guard target.matches(queue.items, session: defaults.string(forKey: SharedConstants.sessionIdKey))
        else { return nil }
        return queue
    }
}

/// Shared body for `NextClimbIntent.perform()` and
/// `PreviousClimbIntent.perform()`. Compiled into both the `App` and
/// `BoardseshWidgets` targets so the same code runs whether iOS routes the
/// intent to the main app process (the desired path) or to the widget
/// extension as a fallback.
@available(iOS 17.0, *)
enum ClimbNavigationIntent {
    private static let logger = Logger(subsystem: "com.boardsesh.app", category: "LiveActivityIntent")

    /// CorrelationId the backend's `/api/widget/navigate` handler uses when it
    /// broadcasts `CurrentClimbChanged` after a successful HTTP widget call.
    /// Kept in sync with `widget-navigate.ts`'s `'widget-navigate'` literal —
    /// changing one without the other breaks the JS reducer's own-echo
    /// suppression and causes the BLE-paired phone to re-fire the BLE write.
    static let httpSuccessCorrelationId = "widget-navigate"

    static func perform(direction: ClimbNavigationDirection, label: String) async {
        #if !WIDGET_EXTENSION
        let diagnosticKind: LiveActivityIntentDiagnosticKind = direction == .next ? .nextClimb : .previousClimb
        let diagnosticRun = LiveActivityIntentDiagnostics.begin(kind: diagnosticKind)
        var completionClass = LiveActivityIntentCompletionClass.success
        defer { diagnosticRun.complete(completionClass) }
        #endif

        // One notice per intent firing — production TestFlight builds need
        // this signal to diagnose "widget UI moved but wall didn't" reports.
        // Volume is bounded by user taps so the log isn't noisy.
        logger.notice("\(label).perform() running bundle=\(Bundle.main.bundleIdentifier ?? "unknown", privacy: .public) process=\(ProcessInfo.processInfo.processName, privacy: .public) direction=\(direction.rawValue, privacy: .public)")

        guard let defaults = SharedConstants.sharedDefaults else {
            #if !WIDGET_EXTENSION
            completionClass = .sharedDefaultsUnavailable
            #endif
            return
        }
        // No navigationAllowed gate: the widget only shows Prev/Next when this
        // device holds the board (connectedByMe — see SessionFooter) or lights
        // it through the phone that does (relayedByMe), so reaching here means
        // we may drive. Gating visibility rather than the intent fixes
        // Prev/Next no-op'ing when the persisted navigationAllowed flag drifted
        // from the shown state. `wallControl` is still read below to decide whether
        // the party-session server POST runs.
        let wallControl = SharedWidgetWallControlState.load(from: defaults)
        // Relay mode (#7220): this phone lights the board through the phone
        // that holds it (JS said so, `SharedBoardRelay`), so it has no link to
        // write. The press moves the queue as usual and then goes to JS, which
        // relays the climb (`startRelayedPressDrive`): one relay path, owned
        // by the app's relay engine, which needs the app's open socket. No
        // Bluetooth write, and no drive recorded here: JS starts the drive at
        // the holder's echo.
        let relaying = SharedBoardRelay.isRelaying(in: defaults)

        let (items, currentIndex) = SharedQueueState.load(from: defaults)
        guard let sessionId = defaults.string(forKey: SharedConstants.sessionIdKey),
              let newIndex = direction.newIndex(from: currentIndex, count: items.count) else {
            #if !WIDGET_EXTENSION
            completionClass = .navigationOutOfBounds
            #endif
            return
        }

        let newItem = items[newIndex]
        let target = WidgetNavigationTarget(sessionId: sessionId, index: newIndex, itemUuid: newItem.uuid)

        // The press is in flight from here until just before the Darwin post
        // (`SharedLockScreenPress`): JS's timed-drive end check waits for it
        // instead of ending a drive the press may renew, and letting go of the
        // board under it (Disconnect Bluetooth when driving ends). Only the
        // app process writes the board, so only it stamps.
        #if !WIDGET_EXTENSION
        let pressId = SharedLockScreenPress.begin(in: defaults, asksServer: wallControl.requiresServerAuthorization)
        #endif

        let navigationResult: WidgetNavigationResult
        if wallControl.requiresServerAuthorization {
            #if !WIDGET_EXTENSION
            diagnosticRun.mark(.networkStarted)
            #endif
            navigationResult = await WidgetNetworking.sendNavigation(action: direction.rawValue, currentIndex: newIndex)
            #if !WIDGET_EXTENSION
            switch navigationResult {
            case .success:
                diagnosticRun.mark(.networkFinishedSuccess)
            case .serverRejected:
                diagnosticRun.mark(.networkFinishedTerminal)
            case .retryableFailure:
                diagnosticRun.mark(.networkFinishedRetryable)
                completionClass = .retryableNetworkFailure
            }
            #endif
        } else {
            navigationResult = .success
        }

        // The session or target slot may have changed during the network wait.
        let startingItem = items.indices.contains(currentIndex) ? items[currentIndex] : nil
        let stillAvailable = !wallControl.requiresServerAuthorization ||
            target.isCurrent(in: defaults, orStartingItem: startingItem)
        guard navigationResult != .serverRejected, stillAvailable else {
            #if !WIDGET_EXTENSION
            completionClass = stillAvailable ? .serverRejected : .navigationOutOfBounds
            // No write and no Darwin post: JS never hears this press. Settled,
            // not removed: an earlier press whose stamp this one covered may
            // still be writing the board.
            SharedLockScreenPress.settle(pressId, in: defaults)
            #endif
            logger.notice("\(label).perform() rejected or superseded, skipping local widget, BLE and JS updates")
            return
        }

        SharedQueueState.saveCurrentIndex(newIndex, to: defaults)

        // A relaying phone's card stays the relaying card (held, plus the
        // relay read from the App Group at render); everyone else's shows
        // the bulb lit, since Prev/Next are only shown when this device
        // drives the wall.
        let storedConnection = SharedWidgetWallControlState.loadBoardConnection(from: defaults)
        let newState = ClimbSessionAttributes.ContentState(
            climbName: newItem.climbName,
            climbDifficulty: VGradeFormatter.formatVGrade(newItem.difficulty),
            angle: newItem.angle,
            currentIndex: newIndex,
            totalClimbs: items.count,
            hasNext: newIndex < items.count - 1,
            hasPrevious: newIndex > 0,
            climbUuid: newItem.climbUuid,
            queueItemUuid: newItem.uuid,
            mirrored: newItem.mirrored,
            supportsMirroring: defaults.bool(forKey: SharedConstants.supportsMirroringKey),
            boardConnection: relaying ? "heldByPeer" : "connectedByMe",
            holderDisplayName: relaying ? storedConnection.holderDisplayName : nil
        )

        for activity in Activity<ClimbSessionAttributes>.activities {
            guard activity.activityState == .active else { continue }
            let content = ActivityContent(state: newState, staleDate: Date().addingTimeInterval(SharedConstants.liveActivityStaleInterval))
            await activity.update(content)
        }
        #if !WIDGET_EXTENSION
        diagnosticRun.mark(.activityKitUpdated)
        #endif

        // Direct BLE writes happen only after the server accepts party-session
        // navigation, or for local-only sessions. Retryable HTTP failures use
        // the Darwin/WebSocket fallback, whose mutation path owns repainting.
        #if !WIDGET_EXTENSION
        let bleWriteTask: Task<Bool, Never>?
        if navigationResult == .success, !relaying, target.isCurrent(in: defaults) {
            diagnosticRun.mark(.bleStarted)
            bleWriteTask = Task {
                await LiveActivityBleBridge.writeBoardForIntent(items: items, currentIndex: newIndex)
            }
        } else {
            bleWriteTask = nil
        }
        #endif

        // Wait for the native BLE write to drain before waking JS via the
        // Darwin notification. Without this, the JS-side BluetoothAutoSender
        // can dispatch its own write for the same climb while BoardBleManager
        // is still chunking out the intent's packet — at best it interleaves
        // wastefully on the UART, at worst it stalls a marginal connection.
        // Serializing here means BoardBleManager's queue has fully drained
        // by the time AutoSender's write enqueues, so the same-content
        // re-send is a fast no-op against the wall's last-frame buffer.
        #if !WIDGET_EXTENSION
        if let bleWriteTask {
            let writeSucceeded = await bleWriteTask.value
            diagnosticRun.mark(writeSucceeded ? .bleFinishedSuccess : .bleFinishedFailure)
            if !writeSucceeded {
                completionClass = .bleFailure
            }
            // The press lit the wall, so it starts or renews a drive (2.7)
            // the way a climb that lights in the app would, from the Stop
            // driving after settings JS mirrored into the App Group (Right
            // away starts none: the press lit its one climb). Written before
            // the Darwin post so JS, if it is running, adopts it with the
            // move. The optimistic frame above went out before the drive
            // existed, so redraw once more.
            if writeSucceeded, target.isCurrent(in: defaults), SharedLightingWindowRuntime.recordPress(in: defaults) != nil {
                await LiveActivityManager.shared.rerenderForLightingWindow()
            }
        }
        #endif

        // Settle once any drive is stored. A later press can already own the
        // timed-drive stamp, so keep this press's time with its own move.
        let settledAt = Date()
        #if !WIDGET_EXTENSION
        SharedLockScreenPress.settle(pressId, in: defaults, now: settledAt)
        #endif

        // Publish one snapshot after the last await. Neither the Darwin
        // handler nor a buffered JS listener should read a newer press's
        // index or timestamp. HTTP success uses the server's own-echo ID.
        guard target.isCurrent(in: defaults) else { return }
        let usesServerEcho = navigationResult == .success && wallControl.requiresServerAuthorization
        let move: [String: Any] = [
            "action": direction.rawValue,
            "sessionId": target.sessionId,
            "currentIndex": target.index,
            "queueItemUuid": target.itemUuid,
            "relayed": relaying,
            "correlationId": usesServerEcho ? httpSuccessCorrelationId : UUID().uuidString,
            "needsMutationFallback": navigationResult == .retryableFailure,
            "pressSettledAtMs": settledAt.timeIntervalSince1970 * 1000
        ]
        defaults.set(move, forKey: SharedConstants.widgetNavigateActionKey)
        postQueueNavigateDarwinNotification()
        #if !WIDGET_EXTENSION
        diagnosticRun.mark(.darwinPosted)
        #endif
    }

    private static func postQueueNavigateDarwinNotification() {
        let name = SharedConstants.queueNavigateNotification as CFString
        CFNotificationCenterPostNotification(
            CFNotificationCenterGetDarwinNotifyCenter(),
            CFNotificationName(name),
            nil, nil, true
        )
    }
}
