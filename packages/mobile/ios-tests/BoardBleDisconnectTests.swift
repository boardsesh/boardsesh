import CoreBluetooth
import XCTest

/// Characterization coverage for `didDisconnectPeripheral`. The tests drive the
/// same queue-bound helper as CoreBluetooth's delegate callback, with no native
/// Bluetooth stack or timing sleeps.
@available(iOS 17.0, *)
final class BoardBleDisconnectTests: XCTestCase {
    private var scheduler: FakeBleTimerScheduler!
    private var manager: BoardBleManager!
    private var cancelledPeripheralIds: [UUID] = []
    private var connectedPeripheralIds: [UUID] = []
    private var stopScanCallCount = 0
    private let uartWriteCharacteristicUuid = CBUUID(string: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E")

    override func setUp() {
        super.setUp()
        cancelledPeripheralIds = []
        connectedPeripheralIds = []
        stopScanCallCount = 0
        scheduler = FakeBleTimerScheduler()
        manager = BoardBleManager(timerScheduler: scheduler, createCentralManagerEagerly: false)
        manager.testHooks.sync {
            manager.testHooks.setConfiguration(nil)
            manager.testHooks.setStopScanOverride { [weak self] in
                self?.stopScanCallCount += 1
            }
            manager.testHooks.setCancelPeripheralConnectionOverride { [weak self] peripheral in
                self?.cancelledPeripheralIds.append(peripheral.identifier)
            }
            manager.testHooks.setConnectPeripheralOverride { [weak self] peripheral in
                self?.connectedPeripheralIds.append(peripheral.identifier)
            }
            manager.testHooks.setCentralState(.poweredOn)
        }
    }

    override func tearDown() {
        manager.testHooks.sync {
            manager.testHooks.setStopScanOverride(nil)
            manager.testHooks.setCancelPeripheralConnectionOverride(nil)
            manager.testHooks.setConnectPeripheralOverride(nil)
            manager.testHooks.setCentralState(nil)
        }
        manager = nil
        scheduler = nil
        super.tearDown()
    }

    private func makeWriteCharacteristic() -> CBMutableCharacteristic {
        CBMutableCharacteristic(
            type: uartWriteCharacteristicUuid,
            properties: .write,
            value: nil,
            permissions: [.writeable]
        )
    }

    private func moonboardConfiguration() -> BoardBleConfiguration {
        BoardBleConfiguration(
            boardName: "moonboard",
            layoutId: 0,
            sizeId: 0,
            apiLevel: nil,
            deviceName: nil,
            colorOverrides: [:],
            numRows: nil
        )
    }

    private func installConnection(
        peripheral: FakeWritablePeripheral,
        onDisconnect: @escaping (String, [String: Any]?) -> Void
    ) {
        manager.testHooks.sync {
            manager.testHooks.setConfiguration(moonboardConfiguration())
            manager.setEventHandlers(
                owner: UUID(),
                onScanResult: nil,
                onDisconnect: onDisconnect,
                onConnected: nil
            )
            manager.testHooks.setConnection(
                peripheral: peripheral,
                characteristic: makeWriteCharacteristic()
            )
        }
    }

    private func enqueueTwoWrites(onSettle: @escaping (Error?) -> Void) {
        manager.testHooks.sync {
            manager.write(data: Data([0x01])) { error, _ in onSettle(error) }
            manager.write(data: Data([0x02])) { error, _ in onSettle(error) }
        }
    }

    private func fireLatestOneShot(label: String) {
        manager.testHooks.sync {
            guard let timer = scheduler.lastOneShot(label: label) else {
                XCTFail("expected a scheduled \(label) timer")
                return
            }
            timer.fire()
        }
    }

    // MARK: - Event handler ownership across a JS reload (#7023)

    /// A reload creates the new runtime's BoardBleModule, which installs its
    /// handlers, before the old runtime's module is destroyed. The old module's
    /// destroy must leave the new module's handlers alone; when it cleared them,
    /// scan results and connection events stopped reaching JS until a restart.
    func testDestroyingOlderModuleKeepsNewerModuleHandlers() {
        let peripheral = FakeWritablePeripheral()
        let olderModuleOwner = UUID()
        let newerModuleOwner = UUID()
        var olderModuleDisconnects: [String] = []
        var newerModuleDisconnects: [String] = []
        manager.testHooks.sync {
            manager.testHooks.setConfiguration(moonboardConfiguration())
            manager.setEventHandlers(
                owner: olderModuleOwner,
                onScanResult: nil,
                onDisconnect: { deviceId, _ in olderModuleDisconnects.append(deviceId) },
                onConnected: nil
            )
            manager.setEventHandlers(
                owner: newerModuleOwner,
                onScanResult: nil,
                onDisconnect: { deviceId, _ in newerModuleDisconnects.append(deviceId) },
                onConnected: nil
            )
            manager.clearEventHandlers(owner: olderModuleOwner)
            manager.testHooks.setConnection(
                peripheral: peripheral,
                characteristic: makeWriteCharacteristic()
            )
        }

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)

        XCTAssertEqual(newerModuleDisconnects, [peripheral.identifier.uuidString])
        XCTAssertTrue(olderModuleDisconnects.isEmpty)
    }

    /// The module that installed the current handlers still clears them on its
    /// own destroy, so a torn-down runtime never receives events.
    func testDestroyingCurrentModuleClearsItsHandlers() {
        let peripheral = FakeWritablePeripheral()
        let moduleOwner = UUID()
        var disconnects: [String] = []
        manager.testHooks.sync {
            manager.testHooks.setConfiguration(moonboardConfiguration())
            manager.setEventHandlers(
                owner: moduleOwner,
                onScanResult: nil,
                onDisconnect: { deviceId, _ in disconnects.append(deviceId) },
                onConnected: nil
            )
            manager.clearEventHandlers(owner: moduleOwner)
            manager.testHooks.setConnection(
                peripheral: peripheral,
                characteristic: makeWriteCharacteristic()
            )
        }

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)

        XCTAssertTrue(disconnects.isEmpty)
    }

    func testIntentionalDisconnectConsumesMarkerAndSuppressesEvent() {
        let peripheral = FakeWritablePeripheral()
        var disconnectEventCount = 0
        installConnection(peripheral: peripheral) { _, _ in disconnectEventCount += 1 }

        manager.testHooks.sync { manager.disconnect() }

        let intentionalGeneration = manager.testHooks.sync {
            manager.testHooks.intentionalDisconnectGeneration(for: peripheral.identifier)
        }
        XCTAssertNotNil(intentionalGeneration)
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.peripheralGeneration(for: peripheral.identifier) },
            intentionalGeneration
        )
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier])
        XCTAssertEqual(stopScanCallCount, 1)
        XCTAssertNil(manager.connectedDeviceId)
        XCTAssertEqual(disconnectEventCount, 0)

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)

        XCTAssertNil(
            manager.testHooks.sync {
                manager.testHooks.intentionalDisconnectGeneration(for: peripheral.identifier)
            }
        )
        XCTAssertNil(
            manager.testHooks.sync { manager.testHooks.peripheralGeneration(for: peripheral.identifier) }
        )
        XCTAssertEqual(disconnectEventCount, 0)
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier])
        XCTAssertEqual(stopScanCallCount, 1)
    }

    func testStaleDifferentPeripheralDisconnectLeavesCurrentWriteQueueUntouched() {
        let currentPeripheral = FakeWritablePeripheral()
        let stalePeripheral = FakeWritablePeripheral()
        var disconnectEventCount = 0
        var settledErrors: [Error?] = []
        installConnection(peripheral: currentPeripheral) { _, _ in disconnectEventCount += 1 }
        enqueueTwoWrites { settledErrors.append($0) }
        // Seed a generation for the stale peripheral so the guard's cleanup line
        // (removing a non-current peripheral's entry) has something to remove.
        manager.testHooks.sync {
            manager.testHooks.setPeripheralGeneration(7, for: stalePeripheral.identifier)
        }

        let pendingWatchdog = scheduler.lastOneShot(label: "writeAckWatchdog")
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.writeQueueDepth }, 2)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingWriteAck })

        manager.testHooks.fireDidDisconnect(peripheral: stalePeripheral, error: nil)

        XCTAssertNil(
            manager.testHooks.sync { manager.testHooks.peripheralGeneration(for: stalePeripheral.identifier) }
        )
        XCTAssertEqual(manager.connectedDeviceId, currentPeripheral.identifier.uuidString)
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.writeQueueDepth }, 2)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.isWriting })
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingWriteAck })
        XCTAssertFalse(pendingWatchdog?.cancelled ?? true)
        XCTAssertEqual(disconnectEventCount, 0)
        XCTAssertTrue(settledErrors.isEmpty)

        manager.testHooks.fireWriteAck(error: nil)
        manager.testHooks.fireWriteAck(error: nil)

        XCTAssertEqual(settledErrors.count, 2)
        XCTAssertTrue(settledErrors.allSatisfy { $0 == nil })
        XCTAssertEqual(currentPeripheral.writtenChunks.count, 2)
    }

    func testCurrentCleanDisconnectSettlesQueueCancelsWatchdogAndEmitsOnce() {
        let peripheral = FakeWritablePeripheral()
        var disconnectEvents: [(deviceId: String, body: [String: Any]?)] = []
        var settledErrors: [Error?] = []
        installConnection(peripheral: peripheral) { deviceId, body in
            disconnectEvents.append((deviceId: deviceId, body: body))
        }
        enqueueTwoWrites { settledErrors.append($0) }
        let pendingWatchdog = scheduler.lastOneShot(label: "writeAckWatchdog")

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)

        XCTAssertNil(manager.connectedDeviceId)
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.writeQueueDepth }, 0)
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.isWriting })
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.hasPendingWriteAck })
        XCTAssertTrue(pendingWatchdog?.cancelled ?? false)
        XCTAssertEqual(settledErrors.count, 2)
        XCTAssertTrue(settledErrors.allSatisfy {
            $0?.localizedDescription == BoardBleError.notConnected.localizedDescription
        })
        XCTAssertEqual(disconnectEvents.count, 1)
        XCTAssertEqual(disconnectEvents.first?.deviceId, peripheral.identifier.uuidString)
        XCTAssertNil(disconnectEvents.first?.body)
        // No auto-reconnect on an unexpected drop: these boards are
        // last-connection-wins, so a silent re-grab would steal the wall back.
        // The manager must not cancel, rescan, or reconnect on this path.
        XCTAssertTrue(cancelledPeripheralIds.isEmpty)
        XCTAssertEqual(stopScanCallCount, 0)

        manager.testHooks.fireWriteAck(error: nil)
        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)
        pendingWatchdog?.fire()
        XCTAssertEqual(settledErrors.count, 2)
        XCTAssertEqual(disconnectEvents.count, 1)
        XCTAssertTrue(cancelledPeripheralIds.isEmpty)
        XCTAssertEqual(stopScanCallCount, 0)
    }

    func testCurrentErrorDisconnectForwardsNSErrorToWritesAndEvent() {
        let peripheral = FakeWritablePeripheral()
        let disconnectError = NSError(
            domain: "BoardBleDisconnectTests",
            code: 37,
            userInfo: [NSLocalizedDescriptionKey: "Radio link vanished"]
        )
        var disconnectEvents: [(deviceId: String, body: [String: Any]?)] = []
        var settledErrors: [Error?] = []
        installConnection(peripheral: peripheral) { deviceId, body in
            disconnectEvents.append((deviceId: deviceId, body: body))
        }
        enqueueTwoWrites { settledErrors.append($0) }
        let pendingWatchdog = scheduler.lastOneShot(label: "writeAckWatchdog")

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: disconnectError)

        XCTAssertNil(manager.connectedDeviceId)
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.writeQueueDepth }, 0)
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.isWriting })
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.hasPendingWriteAck })
        XCTAssertTrue(pendingWatchdog?.cancelled ?? false)
        XCTAssertEqual(settledErrors.count, 2)
        for settledError in settledErrors {
            let nsError = settledError as? NSError
            XCTAssertEqual(nsError?.domain, disconnectError.domain)
            XCTAssertEqual(nsError?.code, disconnectError.code)
            XCTAssertEqual(nsError?.localizedDescription, disconnectError.localizedDescription)
        }
        XCTAssertEqual(disconnectEvents.count, 1)
        XCTAssertEqual(disconnectEvents.first?.deviceId, peripheral.identifier.uuidString)
        XCTAssertEqual(disconnectEvents.first?.body?["errorDomain"] as? String, disconnectError.domain)
        XCTAssertEqual(disconnectEvents.first?.body?["errorCode"] as? Int, disconnectError.code)
        XCTAssertEqual(
            disconnectEvents.first?.body?["errorDescription"] as? String,
            disconnectError.localizedDescription
        )
        // No auto-reconnect on an error drop either (same board-stealing rule).
        XCTAssertTrue(cancelledPeripheralIds.isEmpty)
        XCTAssertEqual(stopScanCallCount, 0)

        manager.testHooks.fireWriteAck(error: nil)
        pendingWatchdog?.fire()
        XCTAssertEqual(settledErrors.count, 2)
        XCTAssertEqual(disconnectEvents.count, 1)
        XCTAssertTrue(cancelledPeripheralIds.isEmpty)
        XCTAssertEqual(stopScanCallCount, 0)
    }

    func testImmediateSamePeripheralReconnectWaitsForCancellationCallback() {
        let peripheral = FakeWritablePeripheral()
        var disconnectEventCount = 0
        var disconnectCompletionCalled = false
        var connectResults: [Result<Void, Error>] = []
        installConnection(peripheral: peripheral) { _, _ in disconnectEventCount += 1 }

        manager.testHooks.sync {
            manager.disconnect { disconnectCompletionCalled = true }
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { connectResults.append($0) }
        }

        XCTAssertTrue(disconnectCompletionCalled)
        XCTAssertTrue(connectedPeripheralIds.isEmpty)
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.deferredConnectPeripheralId }, peripheral.identifier)
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([peripheral.identifier])
        )

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)

        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
        XCTAssertNil(manager.testHooks.sync { manager.testHooks.deferredConnectPeripheralId })
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertNotNil(scheduler.lastOneShot(label: "connectTimeout"))
        XCTAssertEqual(disconnectEventCount, 0)
        XCTAssertTrue(connectResults.isEmpty)

        manager.testHooks.fireConnectionReady(
            peripheral: peripheral,
            characteristic: makeWriteCharacteristic()
        )
        XCTAssertEqual(connectResults.count, 1)
        if case .failure(let error) = connectResults[0] {
            XCTFail("expected reconnect success, got \(error)")
        }
        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
        XCTAssertEqual(disconnectEventCount, 0)
    }

    func testCancelledConnectingPeripheralSettlesBarrierThroughDidFailToConnect() {
        let peripheral = FakeWritablePeripheral()
        var firstConnectError: Error?
        var reconnectResults: [Result<Void, Error>] = []
        manager.testHooks.sync {
            manager.testHooks.setDiscoveredPeripheral(peripheral)
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { firstConnectError = error }
            }
            manager.disconnect()
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { reconnectResults.append($0) }
        }

        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
        XCTAssertEqual(
            firstConnectError?.localizedDescription,
            BoardBleError.notConnected.localizedDescription
        )
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.deferredConnectPeripheralId }, peripheral.identifier)

        manager.testHooks.fireDidFailToConnect(peripheral: peripheral, error: BoardBleError.notConnected)

        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier, peripheral.identifier])
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertTrue(reconnectResults.isEmpty)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })
    }

    func testDifferentPeripheralConnectsImmediatelyWhileOldBarrierRemains() {
        let oldPeripheral = FakeWritablePeripheral()
        let newPeripheral = FakeWritablePeripheral()
        var disconnectEventCount = 0
        installConnection(peripheral: oldPeripheral) { _, _ in disconnectEventCount += 1 }

        manager.testHooks.sync {
            manager.disconnect()
            manager.testHooks.setDiscoveredPeripheral(newPeripheral)
            manager.testHooks.connect(deviceId: newPeripheral.identifier.uuidString) { _ in }
        }

        XCTAssertEqual(connectedPeripheralIds, [newPeripheral.identifier])
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([oldPeripheral.identifier])
        )

        manager.testHooks.fireDidDisconnect(peripheral: oldPeripheral, error: nil)

        XCTAssertEqual(connectedPeripheralIds, [newPeripheral.identifier])
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })
        XCTAssertEqual(disconnectEventCount, 0)
    }

    func testNewestSamePeripheralDeferredRequestSupersedesOlderWaiter() {
        let peripheral = FakeWritablePeripheral()
        var firstError: Error?
        var secondResults: [Result<Void, Error>] = []
        installConnection(peripheral: peripheral) { _, _ in }

        manager.testHooks.sync {
            manager.disconnect()
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { firstError = error }
            }
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { secondResults.append($0) }
        }

        XCTAssertEqual(firstError?.localizedDescription, BoardBleError.superseded.localizedDescription)
        XCTAssertTrue(secondResults.isEmpty)
        XCTAssertTrue(connectedPeripheralIds.isEmpty)

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)

        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
        XCTAssertTrue(secondResults.isEmpty)
    }

    func testExplicitDisconnectRejectsDeferredConnectWithoutConsumingBarrier() {
        let peripheral = FakeWritablePeripheral()
        var deferredError: Error?
        installConnection(peripheral: peripheral) { _, _ in }

        manager.testHooks.sync {
            manager.disconnect()
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { deferredError = error }
            }
            manager.disconnect()
        }

        XCTAssertEqual(deferredError?.localizedDescription, BoardBleError.notConnected.localizedDescription)
        XCTAssertNil(manager.testHooks.sync { manager.testHooks.deferredConnectPeripheralId })
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([peripheral.identifier])
        )

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)
        XCTAssertTrue(connectedPeripheralIds.isEmpty)
    }

    func testBarrierWatchdogRejectsWaiterButFreshConnectDisplacesExpiredBarrier() {
        let peripheral = FakeWritablePeripheral()
        var deferredError: Error?
        var retryResults: [Result<Void, Error>] = []
        installConnection(peripheral: peripheral) { _, _ in }

        manager.testHooks.sync {
            manager.disconnect()
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { deferredError = error }
            }
        }
        fireLatestOneShot(label: "managerCancellationBarrierWatchdog")

        // At expiry the parked waiter is rejected (its promise must settle) and
        // the barrier is retained: expiry alone is not evidence CoreBluetooth
        // delivered the terminal callback.
        XCTAssertEqual(deferredError?.localizedDescription, BoardBleError.connectTimedOut.localizedDescription)
        XCTAssertTrue(connectedPeripheralIds.isEmpty)
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([peripheral.identifier])
        )

        // A fresh explicit connect AFTER expiry must proceed as a normal
        // pending connect — never insta-fail — and displaces the expired
        // barrier (gone from the map, tombstoned for one late callback).
        manager.testHooks.sync {
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { retryResults.append($0) }
        }
        XCTAssertTrue(retryResults.isEmpty)
        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.displacedCancellationPeripheralIds },
            Set([peripheral.identifier])
        )
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertNotNil(scheduler.lastOneShot(label: "connectTimeout"))

        // The retry's own didConnect retires the tombstone (in-order delivery:
        // the old attempt's callback cannot arrive after it) and the connection
        // completes normally.
        manager.testHooks.fireDidConnect(peripheral: peripheral)
        XCTAssertTrue(
            manager.testHooks.sync { manager.testHooks.displacedCancellationPeripheralIds.isEmpty }
        )
        manager.testHooks.fireConnectionReady(
            peripheral: peripheral,
            characteristic: makeWriteCharacteristic()
        )
        XCTAssertEqual(retryResults.count, 1)
        if case .failure(let error) = retryResults[0] {
            XCTFail("expected the post-expiry connect to succeed, got \(error)")
        }
    }

    func testConnectTimeoutThenExpiredBarrierDoesNotWedgeRetry() {
        let peripheral = FakeWritablePeripheral()
        var firstConnectError: Error?
        var retryResults: [Result<Void, Error>] = []
        var disconnectEventCount = 0
        manager.testHooks.sync {
            manager.setEventHandlers(
                owner: UUID(),
                onScanResult: nil,
                onDisconnect: { _, _ in disconnectEventCount += 1 },
                onConnected: nil
            )
            manager.testHooks.setDiscoveredPeripheral(peripheral)
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { firstConnectError = error }
            }
        }
        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])

        // Out of range: the connect timeout fires and cancels the pending
        // OS-level connect, registering the cancellation barrier.
        fireLatestOneShot(label: "connectTimeout")
        XCTAssertEqual(
            firstConnectError?.localizedDescription,
            BoardBleError.connectTimedOut.localizedDescription
        )
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier])
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([peripheral.identifier])
        )

        // Cancelling a PENDING connect legitimately yields NO terminal
        // callback, so the barrier watchdog expires with nothing to consume.
        fireLatestOneShot(label: "managerCancellationBarrierWatchdog")
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([peripheral.identifier])
        )

        // The user walks back into range and retries. The retry must proceed
        // as a normal pending connect, not insta-fail for the rest of the app
        // session (the pre-fix wedge).
        manager.testHooks.sync {
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { retryResults.append($0) }
        }
        XCTAssertTrue(retryResults.isEmpty)
        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier, peripheral.identifier])
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })

        // A late didDisconnect for the OLD cancelled attempt is a no-op: it
        // must not fail the retry, emit a disconnect event, or cancel the
        // retry's OS-level connect.
        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)
        XCTAssertTrue(retryResults.isEmpty)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertEqual(disconnectEventCount, 0)
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier])
        XCTAssertTrue(
            manager.testHooks.sync { manager.testHooks.displacedCancellationPeripheralIds.isEmpty }
        )

        // The retry completes as a normal connect.
        manager.testHooks.fireDidConnect(peripheral: peripheral)
        manager.testHooks.fireConnectionReady(
            peripheral: peripheral,
            characteristic: makeWriteCharacteristic()
        )
        XCTAssertEqual(retryResults.count, 1)
        if case .failure(let error) = retryResults[0] {
            XCTFail("expected the retry to succeed, got \(error)")
        }
        XCTAssertEqual(disconnectEventCount, 0)
    }

    func testConnectTimeoutThenExpiredBarrierSwallowsAmbiguousDidFailUntilRetryTimesOut() {
        let peripheral = FakeWritablePeripheral()
        let lateFailure = NSError(
            domain: "BoardBleDisconnectTests",
            code: 92,
            userInfo: [NSLocalizedDescriptionKey: "Ambiguous terminal failure"]
        )
        var firstConnectError: Error?
        var retryResults: [Result<Void, Error>] = []
        var disconnectEventCount = 0
        var connectedEventCount = 0
        manager.testHooks.sync {
            manager.setEventHandlers(
                owner: UUID(),
                onScanResult: nil,
                onDisconnect: { _, _ in disconnectEventCount += 1 },
                onConnected: { _, _ in connectedEventCount += 1 }
            )
            manager.testHooks.setDiscoveredPeripheral(peripheral)
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { firstConnectError = error }
            }
        }

        // Attempt A times out, its cancellation barrier expires without a
        // terminal callback, and retry B displaces the expired barrier.
        fireLatestOneShot(label: "connectTimeout")
        XCTAssertEqual(
            firstConnectError?.localizedDescription,
            BoardBleError.connectTimedOut.localizedDescription
        )
        fireLatestOneShot(label: "managerCancellationBarrierWatchdog")
        manager.testHooks.sync {
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { retryResults.append($0) }
        }

        let retryGeneration = manager.testHooks.sync {
            manager.testHooks.peripheralGeneration(for: peripheral.identifier)
        }
        let retryTimeout = scheduler.lastOneShot(label: "connectTimeout")
        XCTAssertNotNil(retryGeneration)
        XCTAssertFalse(retryTimeout?.cancelled ?? true)
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.displacedCancellationPeripheralIds },
            Set([peripheral.identifier])
        )

        // CoreBluetooth supplies no attempt identity. This first terminal
        // callback after displacement is unattributable and conservatively
        // swallowed, even though it could be B's genuine failure. B keeps its
        // generation, timeout, pending completion, and concrete OS-level connect;
        // B's still-live timeout settles it once.
        manager.testHooks.fireDidFailToConnect(peripheral: peripheral, error: lateFailure)

        XCTAssertTrue(retryResults.isEmpty)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertEqual(manager.connectedDeviceId, peripheral.identifier.uuidString)
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.peripheralGeneration(for: peripheral.identifier) },
            retryGeneration
        )
        XCTAssertFalse(retryTimeout?.cancelled ?? true)
        XCTAssertEqual(disconnectEventCount, 0)
        XCTAssertEqual(connectedEventCount, 0)
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier])
        XCTAssertTrue(
            manager.testHooks.sync { manager.testHooks.displacedCancellationPeripheralIds.isEmpty }
        )
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })

        // The still-live retry timeout is the only settlement path. It fails B
        // exactly once, issues B's one required cancellation, clears the
        // tombstone, and installs B's new cancellation barrier for the next
        // terminal callback.
        manager.testHooks.sync {
            retryTimeout?.fire()
        }
        XCTAssertEqual(retryResults.count, 1)
        if case .failure(let error) = retryResults[0] {
            XCTAssertEqual(error.localizedDescription, BoardBleError.connectTimedOut.localizedDescription)
        } else {
            XCTFail("expected retry B to time out")
        }
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertNil(manager.connectedDeviceId)
        XCTAssertNil(
            manager.testHooks.sync { manager.testHooks.peripheralGeneration(for: peripheral.identifier) }
        )
        XCTAssertTrue(
            manager.testHooks.sync { manager.testHooks.displacedCancellationPeripheralIds.isEmpty }
        )
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([peripheral.identifier])
        )
        XCTAssertEqual(scheduler.oneShots(label: "managerCancellationBarrierWatchdog").count, 2)
        XCTAssertFalse(scheduler.lastOneShot(label: "managerCancellationBarrierWatchdog")?.cancelled ?? true)
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier, peripheral.identifier])
        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier, peripheral.identifier])
        XCTAssertEqual(connectedEventCount, 0)
        XCTAssertEqual(disconnectEventCount, 0)

        // A duplicate fire is inert at the timer itself (FakeOneShotTimer
        // mirrors a real one-shot DispatchSourceTimer), so it cannot settle B,
        // reconnect, disconnect, or cancel again.
        manager.testHooks.sync {
            retryTimeout?.fire()
        }
        XCTAssertEqual(retryResults.count, 1)
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier, peripheral.identifier])
        XCTAssertEqual(connectedEventCount, 0)
        XCTAssertEqual(disconnectEventCount, 0)
    }

    func testRetryTimeoutClearsDisplacedTombstoneBeforeRegisteringNewBarrier() {
        let peripheral = FakeWritablePeripheral()
        var firstConnectError: Error?
        var retryResults: [Result<Void, Error>] = []
        var disconnectEventCount = 0
        manager.testHooks.sync {
            manager.setEventHandlers(
                owner: UUID(),
                onScanResult: nil,
                onDisconnect: { _, _ in disconnectEventCount += 1 },
                onConnected: nil
            )
            manager.testHooks.setDiscoveredPeripheral(peripheral)
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { firstConnectError = error }
            }
        }

        fireLatestOneShot(label: "connectTimeout")
        XCTAssertEqual(
            firstConnectError?.localizedDescription,
            BoardBleError.connectTimedOut.localizedDescription
        )
        fireLatestOneShot(label: "managerCancellationBarrierWatchdog")
        manager.testHooks.sync {
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { retryResults.append($0) }
        }
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.displacedCancellationPeripheralIds },
            Set([peripheral.identifier])
        )

        // Retry B also times out before either attempt reports a terminal
        // callback. Its new barrier owns the next callback, so A's displaced
        // tombstone must not survive alongside it.
        fireLatestOneShot(label: "connectTimeout")

        XCTAssertEqual(retryResults.count, 1)
        if case .failure(let error) = retryResults[0] {
            XCTAssertEqual(error.localizedDescription, BoardBleError.connectTimedOut.localizedDescription)
        } else {
            XCTFail("expected retry B to time out")
        }
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier, peripheral.identifier])
        XCTAssertTrue(
            manager.testHooks.sync { manager.testHooks.displacedCancellationPeripheralIds.isEmpty }
        )
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([peripheral.identifier])
        )
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertNil(
            manager.testHooks.sync { manager.testHooks.peripheralGeneration(for: peripheral.identifier) }
        )
        XCTAssertEqual(disconnectEventCount, 0)

        manager.testHooks.fireDidFailToConnect(peripheral: peripheral, error: BoardBleError.notConnected)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })
        XCTAssertEqual(retryResults.count, 1)
        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier, peripheral.identifier])
        XCTAssertEqual(disconnectEventCount, 0)
    }

    func testDisplacedDidDisconnectSwallowThenGenuineDidFailSettlesRetryImmediately() {
        let peripheral = FakeWritablePeripheral()
        let genuineFailure = NSError(
            domain: "BoardBleDisconnectTests",
            code: 93,
            userInfo: [NSLocalizedDescriptionKey: "Genuine retry failure"]
        )
        var firstConnectError: Error?
        var retryResults: [Result<Void, Error>] = []
        var disconnectEventCount = 0
        manager.testHooks.sync {
            manager.setEventHandlers(
                owner: UUID(),
                onScanResult: nil,
                onDisconnect: { _, _ in disconnectEventCount += 1 },
                onConnected: nil
            )
            manager.testHooks.setDiscoveredPeripheral(peripheral)
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { firstConnectError = error }
            }
        }

        // Attempt A times out, its cancellation barrier expires without a
        // terminal callback, and retry B displaces the expired barrier.
        fireLatestOneShot(label: "connectTimeout")
        XCTAssertEqual(
            firstConnectError?.localizedDescription,
            BoardBleError.connectTimedOut.localizedDescription
        )
        fireLatestOneShot(label: "managerCancellationBarrierWatchdog")
        manager.testHooks.sync {
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { retryResults.append($0) }
        }
        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier, peripheral.identifier])

        // A's late didDisconnect is the one unattributable callback after the
        // displacement: swallowed, tombstone consumed, retry B untouched.
        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)
        XCTAssertTrue(retryResults.isEmpty)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertEqual(disconnectEventCount, 0)
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier])
        XCTAssertTrue(
            manager.testHooks.sync { manager.testHooks.displacedCancellationPeripheralIds.isEmpty }
        )

        // The swallow is single-shot: B's own genuine didFailToConnect now
        // settles B immediately with the real error — no timeout wait.
        manager.testHooks.fireDidFailToConnect(peripheral: peripheral, error: genuineFailure)
        XCTAssertEqual(retryResults.count, 1)
        if case .failure(let error) = retryResults[0] {
            XCTAssertEqual(error.localizedDescription, genuineFailure.localizedDescription)
        } else {
            XCTFail("expected retry B to fail with the genuine error")
        }
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertNil(manager.connectedDeviceId)
        XCTAssertNil(
            manager.testHooks.sync { manager.testHooks.peripheralGeneration(for: peripheral.identifier) }
        )
        XCTAssertTrue(scheduler.lastOneShot(label: "connectTimeout")?.cancelled ?? false)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier])
        XCTAssertEqual(disconnectEventCount, 0)
    }

    func testDisplacedDidFailSwallowThenRetryDidConnectSucceeds() {
        let peripheral = FakeWritablePeripheral()
        let lateFailure = NSError(
            domain: "BoardBleDisconnectTests",
            code: 94,
            userInfo: [NSLocalizedDescriptionKey: "Late displaced failure"]
        )
        var firstConnectError: Error?
        var retryResults: [Result<Void, Error>] = []
        var disconnectEventCount = 0
        manager.testHooks.sync {
            manager.setEventHandlers(
                owner: UUID(),
                onScanResult: nil,
                onDisconnect: { _, _ in disconnectEventCount += 1 },
                onConnected: nil
            )
            manager.testHooks.setDiscoveredPeripheral(peripheral)
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { firstConnectError = error }
            }
        }

        // Attempt A times out, its cancellation barrier expires without a
        // terminal callback, and retry B displaces the expired barrier.
        fireLatestOneShot(label: "connectTimeout")
        XCTAssertEqual(
            firstConnectError?.localizedDescription,
            BoardBleError.connectTimedOut.localizedDescription
        )
        fireLatestOneShot(label: "managerCancellationBarrierWatchdog")
        manager.testHooks.sync {
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { retryResults.append($0) }
        }

        // A late didFailToConnect (the release-note scenario) is swallowed and
        // must not knock out retry B: no settlement, no OS-level cancel.
        manager.testHooks.fireDidFailToConnect(peripheral: peripheral, error: lateFailure)
        XCTAssertTrue(retryResults.isEmpty)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier])
        XCTAssertTrue(
            manager.testHooks.sync { manager.testHooks.displacedCancellationPeripheralIds.isEmpty }
        )

        // B's own didConnect + readiness completes the reconnect end-to-end.
        manager.testHooks.fireDidConnect(peripheral: peripheral)
        manager.testHooks.fireConnectionReady(
            peripheral: peripheral,
            characteristic: makeWriteCharacteristic()
        )
        XCTAssertEqual(retryResults.count, 1)
        if case .failure(let error) = retryResults[0] {
            XCTFail("expected retry B to succeed after the swallowed late failure, got \(error)")
        }
        XCTAssertEqual(manager.connectedDeviceId, peripheral.identifier.uuidString)
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier])
        XCTAssertEqual(disconnectEventCount, 0)
    }

    func testStaleDidConnectUnderActiveBarrierStillIssuesConcreteCancel() {
        var connectedDiagnostics = 0
        manager.testHooks.observeNativeDiagnostics { phase, _ in
            if phase == "connected" { connectedDiagnostics += 1 }
        }
        let peripheral = FakeWritablePeripheral()
        var firstConnectError: Error?
        var disconnectEventCount = 0
        manager.testHooks.sync {
            manager.setEventHandlers(
                owner: UUID(),
                onScanResult: nil,
                onDisconnect: { _, _ in disconnectEventCount += 1 },
                onConnected: nil
            )
            manager.testHooks.setDiscoveredPeripheral(peripheral)
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { firstConnectError = error }
            }
        }
        fireLatestOneShot(label: "connectTimeout")
        XCTAssertEqual(
            firstConnectError?.localizedDescription,
            BoardBleError.connectTimedOut.localizedDescription
        )
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier])
        XCTAssertEqual(scheduler.oneShots(label: "managerCancellationBarrierWatchdog").count, 1)

        // The OS finished the connect anyway, racing the cancel: the system now
        // holds a live connection no generation owns. The corrective cancel
        // must go out even though this UUID's barrier is already registered —
        // skipping it left the connection blocking the wall.
        manager.testHooks.fireDidConnect(peripheral: peripheral)
        XCTAssertEqual(connectedDiagnostics, 0)
        XCTAssertEqual(cancelledPeripheralIds, [peripheral.identifier, peripheral.identifier])
        // No second barrier: the existing one still owns the terminal callback.
        XCTAssertEqual(scheduler.oneShots(label: "managerCancellationBarrierWatchdog").count, 1)
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([peripheral.identifier])
        )

        // Cancelling a CONNECTED peripheral yields exactly one didDisconnect,
        // which the existing barrier consumes silently.
        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })
        XCTAssertEqual(disconnectEventCount, 0)
        // No auto-reconnect follows the corrective cancel.
        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
    }

    func testDeferredConnectSupersedesPendingDifferentBoardConnect() {
        let barrieredPeripheral = FakeWritablePeripheral()
        let otherPeripheral = FakeWritablePeripheral()
        var otherConnectError: Error?
        var deferredResults: [Result<Void, Error>] = []
        var disconnectEventCount = 0
        installConnection(peripheral: barrieredPeripheral) { _, _ in disconnectEventCount += 1 }

        manager.testHooks.sync {
            manager.disconnect()
            manager.testHooks.setDiscoveredPeripheral(otherPeripheral)
            manager.testHooks.connect(deviceId: otherPeripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { otherConnectError = error }
            }
        }
        XCTAssertEqual(connectedPeripheralIds, [otherPeripheral.identifier])
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        let otherConnectTimeout = scheduler.lastOneShot(label: "connectTimeout")

        manager.testHooks.sync {
            manager.testHooks.connect(deviceId: barrieredPeripheral.identifier.uuidString) { deferredResults.append($0) }
        }

        // Deferring behind the barrier must settle the in-flight different-board
        // connect NOW — left alone it keeps racing for up to the connect
        // timeout and can light the wall before the deferred connect wins.
        XCTAssertEqual(
            otherConnectError?.localizedDescription,
            BoardBleError.superseded.localizedDescription
        )
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertTrue(otherConnectTimeout?.cancelled ?? false)
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.deferredConnectPeripheralId },
            barrieredPeripheral.identifier
        )
        XCTAssertNil(manager.connectedDeviceId)

        // The superseded board's late didConnect is stale → corrective cancel.
        manager.testHooks.fireDidConnect(peripheral: otherPeripheral)
        XCTAssertEqual(
            cancelledPeripheralIds,
            [barrieredPeripheral.identifier, otherPeripheral.identifier]
        )

        // The barrier settles → the deferred same-board connect starts.
        manager.testHooks.fireDidDisconnect(peripheral: barrieredPeripheral, error: nil)
        XCTAssertEqual(
            connectedPeripheralIds,
            [otherPeripheral.identifier, barrieredPeripheral.identifier]
        )
        XCTAssertTrue(deferredResults.isEmpty)
        XCTAssertEqual(disconnectEventCount, 0)
    }

    func testBluetoothUnavailableRejectsDeferredConnectAndClearsCancellationState() {
        let peripheral = FakeWritablePeripheral()
        var deferredError: Error?
        installConnection(peripheral: peripheral) { _, _ in }

        manager.testHooks.sync {
            manager.disconnect()
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { deferredError = error }
            }
        }
        let barrierWatchdog = scheduler.lastOneShot(label: "managerCancellationBarrierWatchdog")

        manager.testHooks.fireCentralStateUpdate(.poweredOff)

        XCTAssertEqual(
            deferredError?.localizedDescription,
            BoardBleError.bluetoothUnavailable.localizedDescription
        )
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })
        XCTAssertNil(manager.testHooks.sync { manager.testHooks.deferredConnectPeripheralId })
        XCTAssertNil(
            manager.testHooks.sync {
                manager.testHooks.intentionalDisconnectGeneration(for: peripheral.identifier)
            }
        )
        XCTAssertTrue(barrierWatchdog?.cancelled ?? false)
    }

    func testBluetoothUnavailableClearsExpiredBarrierWithoutResettlingWaiter() {
        let peripheral = FakeWritablePeripheral()
        var deferredResults: [Result<Void, Error>] = []
        installConnection(peripheral: peripheral) { _, _ in }

        manager.testHooks.sync {
            manager.disconnect()
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { deferredResults.append($0) }
        }
        let barrierWatchdog = scheduler.lastOneShot(label: "managerCancellationBarrierWatchdog")
        fireLatestOneShot(label: "managerCancellationBarrierWatchdog")

        XCTAssertEqual(deferredResults.count, 1)
        if case .failure(let error) = deferredResults[0] {
            XCTAssertEqual(error.localizedDescription, BoardBleError.connectTimedOut.localizedDescription)
        } else {
            XCTFail("expected the expired barrier to time out its waiter")
        }
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([peripheral.identifier])
        )

        manager.testHooks.fireCentralStateUpdate(.poweredOff)

        XCTAssertEqual(deferredResults.count, 1)
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds.isEmpty })
        XCTAssertNil(manager.testHooks.sync { manager.testHooks.deferredConnectPeripheralId })
        XCTAssertNil(
            manager.testHooks.sync {
                manager.testHooks.intentionalDisconnectGeneration(for: peripheral.identifier)
            }
        )
        XCTAssertTrue(barrierWatchdog?.cancelled ?? false)
    }

    func testWriteStallSamePeripheralWaiterJoinsExactlyOneRecoveryReconnect() {
        let peripheral = FakeWritablePeripheral()
        var writeError: Error?
        var reconnectResults: [Result<Void, Error>] = []
        var disconnectEventCount = 0
        installConnection(peripheral: peripheral) { _, _ in disconnectEventCount += 1 }

        manager.testHooks.sync {
            manager.write(data: Data([0x01])) { error, _ in writeError = error }
        }
        fireLatestOneShot(label: "writeAckWatchdog")
        manager.testHooks.sync {
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { reconnectResults.append($0) }
        }

        XCTAssertEqual(writeError?.localizedDescription, BoardBleError.writeTimedOut.localizedDescription)
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.writeStallRecoveries }, 1)
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.deferredConnectPeripheralId }, peripheral.identifier)
        XCTAssertTrue(connectedPeripheralIds.isEmpty)

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)

        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertTrue(
            scheduler.lastOneShot(label: "writeStallRecoveryWatchdog")?.cancelled ?? false
        )
        XCTAssertEqual(disconnectEventCount, 0)

        manager.testHooks.fireConnectionReady(
            peripheral: peripheral,
            characteristic: makeWriteCharacteristic()
        )
        XCTAssertEqual(reconnectResults.count, 1)
        if case .failure(let error) = reconnectResults[0] {
            XCTFail("expected recovery success, got \(error)")
        }
        XCTAssertNil(manager.testHooks.sync { manager.testHooks.writeStallRecoveringPeripheralId })
        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
        XCTAssertEqual(disconnectEventCount, 0)
    }

    func testWriteStallAutomaticReconnectFailurePreservesFailureEvent() {
        let peripheral = FakeWritablePeripheral()
        let reconnectError = NSError(
            domain: "BoardBleDisconnectTests",
            code: 91,
            userInfo: [NSLocalizedDescriptionKey: "Recovery connect failed"]
        )
        var disconnectBodies: [[String: Any]?] = []
        installConnection(peripheral: peripheral) { _, body in disconnectBodies.append(body) }

        manager.testHooks.sync {
            manager.write(data: Data([0x01])) { _, _ in }
        }
        fireLatestOneShot(label: "writeAckWatchdog")
        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)

        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.writeStallRecoveries }, 1)
        XCTAssertTrue(disconnectBodies.isEmpty)

        manager.testHooks.fireDidFailToConnect(peripheral: peripheral, error: reconnectError)

        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.hasPendingConnect })
        XCTAssertNil(manager.testHooks.sync { manager.testHooks.writeStallRecoveringPeripheralId })
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.writeStallRecoveries }, 0)
        XCTAssertEqual(disconnectBodies.count, 1)
        XCTAssertEqual(disconnectBodies[0]?["context"] as? String, "write_stall_recovery_failed")
        XCTAssertEqual(
            disconnectBodies[0]?["errorDescription"] as? String,
            reconnectError.localizedDescription
        )
    }

    func testDifferentPeripheralSupersedesDeferredWriteStallReconnect() {
        let recoveringPeripheral = FakeWritablePeripheral()
        let winningPeripheral = FakeWritablePeripheral()
        var recoveringWaiterError: Error?
        installConnection(peripheral: recoveringPeripheral) { _, _ in }

        manager.testHooks.sync {
            manager.write(data: Data([0x01])) { _, _ in }
        }
        fireLatestOneShot(label: "writeAckWatchdog")
        manager.testHooks.sync {
            manager.testHooks.connect(deviceId: recoveringPeripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { recoveringWaiterError = error }
            }
            manager.testHooks.setDiscoveredPeripheral(winningPeripheral)
            manager.testHooks.connect(deviceId: winningPeripheral.identifier.uuidString) { _ in }
        }

        XCTAssertEqual(
            recoveringWaiterError?.localizedDescription,
            BoardBleError.superseded.localizedDescription
        )
        XCTAssertEqual(connectedPeripheralIds, [winningPeripheral.identifier])
        XCTAssertNil(manager.testHooks.sync { manager.testHooks.writeStallRecoveringPeripheralId })
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.writeStallRecoveries }, 0)
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.managerCancellationBarrierIds },
            Set([recoveringPeripheral.identifier])
        )

        manager.testHooks.fireDidDisconnect(peripheral: recoveringPeripheral, error: nil)
        XCTAssertEqual(connectedPeripheralIds, [winningPeripheral.identifier])
    }

    /// The phone suspended between the stall's cancel and its `didDisconnect`.
    /// Both watchdogs bounding that gap are GCD work items that thaw alongside
    /// the callback, so the arriving disconnect must be judged by the STALL's
    /// wall clock. A recovery that old is abandoned outright rather than
    /// reconnected: these boards are last-connection-wins, so grabbing the link
    /// back days later takes the wall from whoever is on it now (#4499).
    func testStaleWriteStallRecoveryDoesNotStealTheBoardBack() {
        let peripheral = FakeWritablePeripheral()
        var disconnectEvents: [(String, [String: Any]?)] = []
        installConnection(peripheral: peripheral) { deviceId, body in
            disconnectEvents.append((deviceId, body))
        }

        manager.testHooks.sync {
            manager.write(data: Data([0x01])) { _, _ in }
        }
        fireLatestOneShot(label: "writeAckWatchdog")
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.writeStallRecoveringPeripheralId },
            peripheral.identifier
        )
        XCTAssertTrue(connectedPeripheralIds.isEmpty)

        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.rewindWriteStallRecovery(by: 3600) })

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)

        // Nothing was grabbed.
        XCTAssertTrue(connectedPeripheralIds.isEmpty)
        XCTAssertNil(manager.testHooks.sync { manager.testHooks.writeStallRecoveringPeripheralId })
        XCTAssertEqual(manager.testHooks.sync { manager.testHooks.writeStallRecoveries }, 0)
        XCTAssertFalse(manager.testHooks.sync { manager.testHooks.hasPendingConnect })

        // JS hears about it, so the lightbulb reflects a dark wall.
        XCTAssertEqual(disconnectEvents.count, 1)
        XCTAssertEqual(disconnectEvents.first?.0, peripheral.identifier.uuidString)
        XCTAssertEqual(
            disconnectEvents.first?.1?["context"] as? String,
            "write_stall_recovery_stale"
        )
    }

    /// The staleness guard lives in the recovery arm on purpose, so a queued
    /// USER connect still wins the barrier no matter how old the stall is — a
    /// human asked for that one. This fails if the check is ever hoisted to the
    /// top of consumeManagerCancellationBarrierOnBleQueue.
    func testStaleWriteStallStillHonoursAQueuedUserConnect() {
        let peripheral = FakeWritablePeripheral()
        var disconnectEvents: [(String, [String: Any]?)] = []
        installConnection(peripheral: peripheral) { deviceId, body in
            disconnectEvents.append((deviceId, body))
        }

        manager.testHooks.sync {
            manager.write(data: Data([0x01])) { _, _ in }
        }
        fireLatestOneShot(label: "writeAckWatchdog")
        let threeDays: TimeInterval = 3 * 86_400
        XCTAssertTrue(manager.testHooks.sync { manager.testHooks.rewindWriteStallRecovery(by: threeDays) })

        // The user taps the board in the picker while the stall is still parked.
        manager.testHooks.sync {
            manager.testHooks.connect(deviceId: peripheral.identifier.uuidString) { _ in }
        }
        XCTAssertEqual(
            manager.testHooks.sync { manager.testHooks.deferredConnectPeripheralId },
            peripheral.identifier
        )

        manager.testHooks.fireDidDisconnect(peripheral: peripheral, error: nil)

        XCTAssertEqual(connectedPeripheralIds, [peripheral.identifier])
        XCTAssertTrue(disconnectEvents.isEmpty)
    }
}
