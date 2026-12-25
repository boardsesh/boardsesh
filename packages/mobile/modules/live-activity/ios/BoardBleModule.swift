import CoreBluetooth
import ExpoModulesCore
import Foundation
import os.log

/// Expo Module bridge to `BoardBleManager`. Direct port of the Capacitor
/// `BoardBlePlugin` API surface (`isAvailable`, `startScan`, `stopScan`,
/// `connect`, `disconnect`, `write`, `cancelWrites`, `configureBoard`) plus
/// the listener events (`scanResult`, `disconnected`, `connected`).
///
/// The underlying `BoardBleManager` singleton is unchanged from the Capacitor
/// app, so the same Swift code that backs Dynamic Island intent writes via
/// `LiveActivityBleBridge` also backs JS-initiated scans/writes.
public class BoardBleModule: Module {
    private let logger = Logger(subsystem: "com.boardsesh.app", category: "BoardBleModule")

    /// Pending listener events queued while no JS listener is attached, mirroring
    /// Capacitor's `notifyListeners(..., retainUntilConsumed: true)` semantics.
    /// Drained on `OnStartObserving`.
    private struct PendingEvent {
        let name: String
        let body: [String: Any]
    }
    private let bufferQueue = DispatchQueue(label: "com.boardsesh.app.BoardBleModule.buffer")
    private var pendingEvents: [PendingEvent] = []
    private var hasListener = false
    private var isDraining = false
    /// Telemetry of the most recent FAILED JS-originated write (#3230). Expo's
    /// `promise.reject` can't carry structured data, so `write` stashes it here
    /// and JS fetches it via `getLastWriteDiagnostics` right after the reject.
    /// Native-origin writes (widget intents) never route through this module's
    /// `write`, so they can't overwrite a failure JS is about to fetch.
    /// Guarded by `bufferQueue`. The write completion (on the BLE queue)
    /// stashes with `bufferQueue.async` so the BLE queue never blocks on this
    /// queue; the serial FIFO still orders that stash before any
    /// `getLastWriteDiagnostics` read that follows the promise rejection.
    private var lastFailedWriteDiagnostics: [String: Any]?
    /// Names this instance's event handlers on the shared manager. Each JS
    /// runtime gets its own module, so after a reload the old instance's
    /// `OnDestroy` must not clear the handlers the new one installed (#7023).
    private let eventHandlerOwner = UUID()

    public func definition() -> ModuleDefinition {
        Name("BoardBle")

        // Boards this binary's Swift BLE layer (BoardBleEncoding packet
        // builders + BoardBleManager dispatch + preferredWriteType) can encode
        // and drive natively. JS rides OTA onto older binaries, so JS gates
        // every native board behaviour on this constant and treats its absence
        // as the pre-#3314 set (Aurora + MoonBoard, never Woods) — see
        // nativeBleSupportsBoard in packages/mobile/src/lib/ble/native-ios-adapter.ts.
        Constant("nativeBoardControlBoards") {
            ["kilter", "tension", "decoy", "touchstone", "grasshopper", "soill", "moonboard", "woods"]
        }

        Events("scanResult", "disconnected", "connected")

        // Expo creates every module at app start, so this is the first touch of
        // BoardBleManager.shared and decides whether CoreBluetooth starts now.
        // It does only when the climber has already answered the Bluetooth
        // question (state restoration needs it at launch); otherwise the first
        // scan creates it. See BoardBleManager.shouldCreateCentralManagerAtLaunch.
        OnCreate {
            BoardBleManager.shared.setEventHandlers(
                owner: self.eventHandlerOwner,
                onScanResult: { [weak self] result in
                    var body: [String: Any] = [
                        "device": [
                            "deviceId": result.deviceId,
                            "name": result.name ?? ""
                        ],
                        "localName": result.localName ?? "",
                        "rssi": result.rssi,
                        "serviceUuids": result.serviceUuids
                    ]
                    if let scanId = result.scanId { body["scanId"] = scanId }
                    if let cachedName = result.cachedName { body["cachedName"] = cachedName }
                    // Recon-only advertisement payload; omitted when absent so
                    // older JS/sanitize sees no empty fields.
                    if let manufacturerData = result.manufacturerData {
                        body["manufacturerData"] = manufacturerData
                    }
                    if let serviceData = result.serviceData {
                        body["serviceData"] = serviceData
                    }
                    self?.emitOrBuffer(name: "scanResult", body: body)
                },
                onDisconnect: { [weak self] deviceId, reason in
                    var body: [String: Any] = ["deviceId": deviceId]
                    if let reason {
                        // deviceId is authoritative — a reason dict must never
                        // overwrite keys the event body already carries.
                        body.merge(reason) { current, _ in current }
                    }
                    self?.emitOrBuffer(name: "disconnected", body: body)
                },
                onConnected: { [weak self] deviceId, deviceName in
                    self?.emitOrBuffer(name: "connected", body: [
                        "deviceId": deviceId,
                        "deviceName": deviceName ?? ""
                    ])
                }
            )
        }

        // A reload can destroy this module after the next runtime's module has
        // installed its own handlers, so clear only the handlers this instance
        // installed (#7023). See BoardBleManager.setEventHandlers.
        OnDestroy {
            BoardBleManager.shared.clearEventHandlers(owner: self.eventHandlerOwner)
        }

        OnStartObserving {
            self.bufferQueue.sync {
                self.hasListener = true
            }
            self.drainPendingEvents()
        }

        OnStopObserving {
            self.bufferQueue.sync {
                self.hasListener = false
            }
        }

        AsyncFunction("isAvailable") { () -> [String: Any] in
            return ["available": BoardBleManager.shared.isAvailable]
        }

        // The app's Bluetooth authorization, read from the class property
        // CoreBluetooth offers before any manager exists: no side effects, no
        // alert. JS reads it at launch to tell "never asked" apart from an
        // answer, and its presence is the JS feature gate for the deferred
        // Bluetooth question (older binaries ask at launch). Synchronous so the
        // provider can decide during its first render.
        Function("getBluetoothAuthorization") { () -> String in
            BoardBleManager.authorizationName(CBManager.authorization)
        }

        // Ask for Bluetooth at the climber's scan or connect tap: shows the
        // system alert when the question is unanswered, and resolves with the
        // answer (same names as getBluetoothAuthorization) once CoreBluetooth
        // reports it. Resolves at once when it was already answered.
        AsyncFunction("requestBluetoothAuthorization") { (promise: Promise) in
            BoardBleManager.shared.requestAuthorization { authorization in
                promise.resolve(BoardBleManager.authorizationName(authorization))
            }
        }

        AsyncFunction("startScanWithEvidence") { (services: [String], scanId: String, promise: Promise) in
            BoardBleManager.shared.startScanWithEvidence(serviceUuids: services, scanId: scanId) { result in
                switch result {
                case .success: promise.resolve(nil)
                case .failure(let error): promise.reject("BLE_SCAN_FAILED", error.localizedDescription)
                }
            }
        }

        AsyncFunction("getScanEvidence") { (scanId: String, selectedDeviceId: String) -> [String: Any]? in
            BoardBleManager.shared.scanEvidence(scanId: scanId, selectedDeviceId: selectedDeviceId)
        }

        AsyncFunction("getLastConnectDiagnosticsForDevice") { (deviceId: String, preparationToken: String) -> [String: Any]? in
            BoardBleManager.shared.takeConnectEvidence(deviceId: deviceId, preparationToken: preparationToken)
        }

        AsyncFunction("startScan") { (services: [String]?, promise: Promise) in
            BoardBleManager.shared.startScan(serviceUuids: services ?? []) { result in
                switch result {
                case .success:
                    promise.resolve(nil)
                case .failure(let error):
                    self.logger.error("BLE scan failed: \(error.localizedDescription, privacy: .public)")
                    promise.reject("BLE_SCAN_FAILED", error.localizedDescription)
                }
            }
        }

        AsyncFunction("stopScan") { () -> Void in
            BoardBleManager.shared.stopScan()
        }

        AsyncFunction("connect") { (deviceId: String, promise: Promise) in
            guard !deviceId.isEmpty else {
                promise.reject("BLE_BAD_ARG", "Missing required parameter: deviceId")
                return
            }
            BoardBleManager.shared.connect(deviceId: deviceId) { result in
                switch result {
                case .success:
                    promise.resolve(nil)
                case .failure(let error):
                    self.logger.error("BLE connect failed: \(error.localizedDescription, privacy: .public)")
                    promise.reject("BLE_CONNECT_FAILED", error.localizedDescription)
                }
            }
        }

        AsyncFunction("disconnect") { (promise: Promise) in
            BoardBleManager.shared.disconnect {
                promise.resolve(nil)
            }
        }

        // Disconnect Bluetooth when driving ends (2.7): free the board but keep
        // the pairing, so the Live Activity bulb and the next Put on board can
        // reconnect to it. Its own function, not an argument on `disconnect`:
        // JS gates on its presence, since an OTA bundle can run on an older
        // binary whose `disconnect` takes none.
        AsyncFunction("disconnectKeepingBoard") { (promise: Promise) in
            BoardBleManager.shared.disconnect(forgetBoard: false) {
                promise.resolve(nil)
            }
        }

        AsyncFunction("write") { (value: String, promise: Promise) in
            guard !value.isEmpty else {
                promise.reject("BLE_BAD_ARG", "Missing required parameter: value")
                return
            }
            BoardBleManager.shared.write(hex: value) { error, telemetry in
                if let error {
                    self.logger.error("BLE write failed: \(error.localizedDescription, privacy: .public)")
                    // async, not sync: this completion runs on the BLE queue and
                    // must never block on another queue. Ordering is still
                    // guaranteed — the stash block is enqueued on the serial
                    // bufferQueue before the reject reaches JS, so a subsequent
                    // getLastWriteDiagnostics read (also on bufferQueue) runs
                    // after it.
                    self.bufferQueue.async {
                        self.lastFailedWriteDiagnostics = telemetry?.analyticsDictionary
                    }
                    promise.reject("BLE_WRITE_FAILED", error.localizedDescription)
                } else {
                    // Additive: older JS bundles ignore the resolved value; older
                    // binaries resolve nil and newer JS treats that as "no
                    // diagnostics" (#3230).
                    promise.resolve(telemetry?.analyticsDictionary)
                }
            }
        }

        // Diagnostics for the most recent failed JS write (#3230). Presence of
        // this function is the JS feature gate, mirroring getConnectedDevice.
        // Clear-on-read: the stash describes exactly one failure, and a later
        // fetch must not re-attribute it to a different analytics event.
        AsyncFunction("getLastWriteDiagnostics") { () -> [String: Any]? in
            self.bufferQueue.sync {
                defer { self.lastFailedWriteDiagnostics = nil }
                return self.lastFailedWriteDiagnostics
            }
        }

        // Diagnostics for the most recent failed JS connect (#3480). Read right
        // after a `connect` rejection so the JS layer can attach the services the
        // board actually exposed to the Sentry `service_missing` report. Clear-on-
        // read (the manager clears its stash), mirroring getLastWriteDiagnostics.
        AsyncFunction("getLastConnectDiagnostics") { () -> [String: Any]? in
            guard let discoveredServices = BoardBleManager.shared.takeLastConnectFailureDiagnostics() else {
                return nil
            }
            return ["discoveredServices": discoveredServices]
        }

        AsyncFunction("cancelWrites") { () -> Void in
            BoardBleManager.shared.cancelWrites()
        }

        // Presence of this function doubles as the JS feature gate for the
        // newer native surface (unfiltered scanning, the `connected` event,
        // connection adoption) — see BoardBleNativeModule in src/index.ts.
        AsyncFunction("getConnectedDevice") { () -> [String: Any]? in
            guard let device = BoardBleManager.shared.connectedDeviceInfo else { return nil }
            let diagnostics = device.diagnostics
            let provenance = BoardBleManager.shared.connectRelightProvenance
            var snapshot: [String: Any] = [
                "deviceId": device.deviceId,
                "name": device.name ?? "",
                "configKey": device.configKey,
                // Write diagnostics (additive; older JS bundles ignore them).
                "characteristicProperties": diagnostics.characteristicProperties,
                "supportsWriteWithoutResponse": diagnostics.supportsWriteWithoutResponse,
                "chosenWriteType": diagnostics.chosenWriteType,
                "maxWriteWithResponse": diagnostics.maxWriteWithResponse,
                "maxWriteWithoutResponse": diagnostics.maxWriteWithoutResponse,
                // Implicit re-light provenance (additive; older JS ignores it).
                // See BoardBleManager.shouldPerformImplicitRelight (#4499).
                "connectOrigin": provenance.origin ?? "",
                "implicitRelightSuppressed": provenance.implicitRelightSuppressed
            ]
            if let evidence = device.controllerEvidence {
                snapshot["controllerEvidence"] = evidence
            }
            return snapshot
        }

        AsyncFunction("configureBoard") { (options: ConfigureBoardOptions) -> Void in
            BoardBleManager.shared.configure(
                options.configuration,
                appActive: options.appActive,
                configKey: options.configKey,
                deviceId: options.deviceId
            )
        }

        AsyncFunction("prepareBoardConnection") { (options: ConfigureBoardOptions, promise: Promise) in
            BoardBleManager.shared.prepareBoardConnection(
                options.configuration,
                configKey: options.configKey ?? ""
            ) { result in
                switch result {
                case .success(let token): promise.resolve(token)
                case .failure(let error): promise.reject("BLE_PREPARE_FAILED", error.localizedDescription)
                }
            }
        }

        AsyncFunction("connectPreparedBoard") { (deviceId: String, preparationToken: String, promise: Promise) in
            Self.connectPrepared(deviceId, preparationToken, retryAvailable: false, promise: promise)
        }

        AsyncFunction("connectPreparedBoardFirstAttempt") { (deviceId: String, preparationToken: String, promise: Promise) in
            Self.connectPrepared(deviceId, preparationToken, retryAvailable: true, promise: promise)
        }
    }

    private static func connectPrepared(
        _ deviceId: String, _ preparationToken: String, retryAvailable: Bool, promise: Promise
    ) {
        BoardBleManager.shared.connectPreparedBoard(
            deviceId: deviceId, preparationToken: preparationToken, retryAvailable: retryAvailable
        ) { result in
            switch result {
            case .success:
                promise.resolve(BoardBleManager.shared.preparedConnectionEvidence(
                    deviceId: deviceId, preparationToken: preparationToken
                ))
            case .failure(let error):
                let code = (error as? BoardBleSetupFailure)?.rawValue ?? "BLE_CONNECT_FAILED"
                promise.reject(code, error.localizedDescription)
            }
        }
    }

    private func emitOrBuffer(name: String, body: [String: Any]) {
        bufferQueue.sync {
            pendingEvents.append(PendingEvent(name: name, body: body))
            // Cap buffer growth in case the JS layer never attaches.
            // Scan results are the only high-volume event and they're
            // safely discarded if old.
            if pendingEvents.count > 200 {
                pendingEvents.removeFirst(pendingEvents.count - 200)
            }
        }
        drainPendingEvents()
    }

    /// Sends buffered events FIFO while a listener is attached. `sendEvent`
    /// runs OUTSIDE `bufferQueue` so a synchronously re-entrant emission can
    /// never deadlock the serial queue; `isDraining` keeps the drain
    /// single-flight so concurrent callers can't interleave events out of
    /// order.
    private func drainPendingEvents() {
        while true {
            let next: PendingEvent? = bufferQueue.sync {
                guard hasListener, !isDraining, !pendingEvents.isEmpty else { return nil }
                isDraining = true
                return pendingEvents.removeFirst()
            }
            guard let next else { return }
            sendEvent(next.name, next.body)
            let hasMore: Bool = bufferQueue.sync {
                isDraining = false
                return hasListener && !pendingEvents.isEmpty
            }
            if !hasMore { return }
        }
    }
}

/// Argument record for `configureBoard`. Keys mirror the Capacitor
/// `BoardBlePlugin.configureBoard` shape one-for-one.
struct ConfigureBoardOptions: Record {
    @Field var configKey: String? = nil
    @Field var deviceId: String? = nil
    @Field var boardName: String = ""
    @Field var layoutId: Int = 0
    @Field var sizeId: Int = 0
    @Field var apiLevel: Int?
    @Field var deviceName: String?
    @Field var colorOverrides: [String: String]?
    // MoonBoard grid rows (18 standard, 12 Mini) — see #3392.
    @Field var numRows: Int?
    // Whether the JS caller was in the foreground when it pushed this config.
    // Defaults to true so an older JS bundle running against this binary keeps
    // today's behaviour (mid-session colour re-lights still land) — see #4499.
    @Field var appActive: Bool = true
    // MoonBoard "V2" additional-LED feature — see BoardBleConfiguration.
    @Field var lightAdjacentHolds: Bool?
}

private extension ConfigureBoardOptions {
    var configuration: BoardBleConfiguration {
        BoardBleConfiguration(
            boardName: boardName, layoutId: layoutId, sizeId: sizeId,
            apiLevel: apiLevel, deviceName: deviceName, colorOverrides: colorOverrides ?? [:],
            numRows: numRows, lightAdjacentHolds: lightAdjacentHolds
        )
    }
}
