import CoreBluetooth
import Foundation
import XCTest

final class BoardBleEvidenceTests: XCTestCase {
    func testDataBeforeNameAndLateServiceDataSurviveUnchangedIdentity() {
        var scan = BoardBleEvidenceScan(scanId: "scan-a")
        scan.observe(deviceId: "one", localName: nil, cachedName: nil, serviceUuids: [], manufacturerData: "000123", serviceData: nil)
        scan.observe(deviceId: "one", localName: "MoonBoard", cachedName: "Old name", serviceUuids: [], manufacturerData: nil, serviceData: ["FFF0": "000012"])
        XCTAssertEqual(scan.devices["one"]?.manufacturerData, "000123")
        XCTAssertEqual(scan.devices["one"]?.serviceData["fff0"], "000012")
        XCTAssertEqual(scan.devices["one"]?.cachedName, "Old name")
        XCTAssertEqual(scan.devices["one"]?.localName, "MoonBoard")
        XCTAssertEqual((scan.dictionary(selectedDeviceId: "")["devices"] as? [[String: Any]])?.count, 1)
    }

    func testSameNameControllersRemainDistinctAndFrozenSnapshotRejectsLatePackets() {
        var scan = BoardBleEvidenceScan(scanId: "scan-a")
        for deviceId in ["one", "two"] {
            scan.observe(deviceId: deviceId, localName: "MoonBoard", cachedName: nil, serviceUuids: [], manufacturerData: "00", serviceData: nil)
        }
        scan.finish()
        scan.observe(deviceId: "one", localName: "MoonBoard", cachedName: nil, serviceUuids: [], manufacturerData: "ff", serviceData: nil)
        XCTAssertEqual(scan.devices.count, 2)
        XCTAssertEqual(scan.devices["one"]?.manufacturerData, "00")
        XCTAssertEqual(scan.dictionary(selectedDeviceId: "")["complete"] as? Bool, true)
    }

    func testSoIllNameVariantsRemainEligibleWithoutServiceUuid() {
        let names = ["So iLL Board", "So-iLL Board", "Soill Board", "SO ILL BOARD", "So \t-iLL Board"]
        for name in names {
            for useCachedName in [false, true] {
                var scan = BoardBleEvidenceScan(scanId: "soill")
                scan.observe(deviceId: "controller", localName: useCachedName ? nil : name,
                             cachedName: useCachedName ? name : nil, serviceUuids: [],
                             manufacturerData: "000123", serviceData: nil)
                let devices = scan.dictionary(selectedDeviceId: "")["devices"] as? [[String: Any]]
                XCTAssertEqual(devices?.count, 1, "\(name), cached: \(useCachedName)")
                XCTAssertEqual(devices?.first?["manufacturerData"] as? String, "000123")
            }
        }
    }

    func testUnrelatedSimilarNamesStayUnknown() {
        for name in ["Soiled sensor", "So il sensor"] {
            var scan = BoardBleEvidenceScan(scanId: "not-soill")
            scan.observe(deviceId: "sensor", localName: name, cachedName: nil, serviceUuids: [],
                         manufacturerData: "000123", serviceData: nil)
            let devices = scan.dictionary(selectedDeviceId: "")["devices"] as? [[String: Any]]
            XCTAssertEqual(devices?.count, 0, name)
        }
    }

    func testGenericUartIsUnknownUntilExplicitlySelected() {
        var scan = BoardBleEvidenceScan(scanId: "scan")
        scan.observe(deviceId: "unknown", localName: "Sensor", cachedName: nil, serviceUuids: ["6e400001-b5a3-f393-e0a9-e50e24dcca9e"], manufacturerData: "0000", serviceData: nil)
        XCTAssertEqual((scan.dictionary(selectedDeviceId: "")["devices"] as? [[String: Any]])?.count, 0)
        XCTAssertEqual((scan.dictionary(selectedDeviceId: "unknown")["devices"] as? [[String: Any]])?.count, 1)
    }

    func testRecognizedBoardSurvivesUnrelatedTrafficAndRawPayloadsAreBounded() {
        var scan = BoardBleEvidenceScan(scanId: "scan")
        scan.observe(deviceId: "board", localName: "Kilter Board", cachedName: nil, serviceUuids: [], manufacturerData: String(repeating: "ab", count: 600), serviceData: nil)
        for index in 0..<200 {
            scan.observe(deviceId: "sensor-\(index)", localName: nil, cachedName: nil, serviceUuids: [], manufacturerData: nil, serviceData: nil)
        }
        XCTAssertNotNil(scan.devices["board"])
        XCTAssertEqual(scan.devices["board"]?.manufacturerData?.count, 1024)
        XCTAssertEqual(scan.devices["board"]?.truncated, true)
        XCTAssertLessThanOrEqual(scan.devices.count, 129)
        XCTAssertGreaterThan(scan.droppedCount, 0)
    }

    func testNewScanCannotReuseOldObservation() {
        var oldScan = BoardBleEvidenceScan(scanId: "old")
        oldScan.observe(deviceId: "same-handle", localName: "MoonBoard", cachedName: nil, serviceUuids: [], manufacturerData: "ab", serviceData: nil)
        let newScan = BoardBleEvidenceScan(scanId: "new")
        XCTAssertTrue(newScan.devices.isEmpty)
        XCTAssertEqual(newScan.dictionary(selectedDeviceId: "same-handle")["scanId"] as? String, "new")
    }
}

/// Operation IDs follow the actual transport on the manager's serial queue.
@available(iOS 17.0, *)
final class BoardBleOperationEvidenceTests: XCTestCase {
    private var manager: BoardBleManager!
    private var scheduler: FakeBleTimerScheduler!

    override func setUp() {
        super.setUp()
        scheduler = FakeBleTimerScheduler()
        manager = BoardBleManager(timerScheduler: scheduler, createCentralManagerEagerly: false)
        let hooks = manager.testHooks
        hooks.sync {
            hooks.setConfiguration(nil)
            hooks.setStopScanOverride {}
            hooks.setCancelPeripheralConnectionOverride { _ in }
            hooks.setConnectPeripheralOverride { _ in }
            hooks.setCentralState(.poweredOn)
        }
    }

    override func tearDown() {
        manager = nil
        scheduler = nil
        super.tearDown()
    }

    func testDisconnectDuringDiscoverySettlesImmediatelyWithoutCancellingAgain() {
        let hooks = manager.testHooks
        let peripheral = FakeWritablePeripheral()
        var errors: [Error] = []
        var connections = 0
        var cancellations = 0
        var disconnects = 0
        hooks.sync {
            hooks.setConnectPeripheralOverride { _ in connections += 1 }
            hooks.setCancelPeripheralConnectionOverride { _ in cancellations += 1 }
            manager.setEventHandlers(
                owner: UUID(), onScanResult: nil, onDisconnect: { _, _ in disconnects += 1 }, onConnected: nil
            )
            hooks.setDiscoveredPeripheral(peripheral)
            hooks.connect(deviceId: peripheral.identifier.uuidString) { result in
                if case .failure(let error) = result { errors.append(error) }
            }
            hooks.fireDidConnect(peripheral: peripheral)
            let originalTimer = scheduler.lastOneShot(label: "connectTimeout")
            hooks.fireDidDisconnect(peripheral: peripheral, error: nil)
            XCTAssertEqual(errors.count, 1)
            XCTAssertEqual(errors.first as? BoardBleSetupFailure, .disconnected)
            XCTAssertFalse(hooks.hasPendingConnect)
            XCTAssertNil(hooks.peripheralGeneration(for: peripheral.identifier))
            XCTAssertEqual(originalTimer?.cancelled, true)
            XCTAssertEqual(disconnects, 0)
            guard errors.count == 1 else { return }
            hooks.connect(deviceId: peripheral.identifier.uuidString) { _ in }
            originalTimer?.fire()
            XCTAssertEqual(connections, 2)
            XCTAssertTrue(hooks.hasPendingConnect)
            XCTAssertTrue(hooks.managerCancellationBarrierIds.isEmpty)
            XCTAssertEqual(cancellations, 0)
        }
    }

    func testSilentFirstAttemptEndsAtFourSecondsAndWaitsForCancellationBeforeRetry() {
        let hooks = manager.testHooks
        let peripheral = FakeWritablePeripheral()
        var errors: [Error] = []
        var connections = 0
        var cancellations = 0
        hooks.sync {
            hooks.setConnectPeripheralOverride { _ in connections += 1 }
            hooks.setCancelPeripheralConnectionOverride { _ in cancellations += 1 }
            hooks.setDiscoveredPeripheral(peripheral)
            hooks.connect(deviceId: peripheral.identifier.uuidString, retryAvailable: true) { result in
                if case .failure(let error) = result { errors.append(error) }
            }
            let full = scheduler.lastOneShot(label: "connectTimeout")
            XCTAssertEqual(BoardBleConnectionDeadline.firstLinkTimeout, 4)
            scheduler.lastOneShot(label: "firstLinkTimeout")?.fire()
            XCTAssertEqual(errors.first as? BoardBleSetupFailure, .waitingForLink)
            XCTAssertEqual(full?.cancelled, true)
            XCTAssertEqual(cancellations, 1)
            hooks.connect(deviceId: peripheral.identifier.uuidString) { _ in }
            XCTAssertEqual(connections, 1)
            hooks.fireDidFailToConnect(peripheral: peripheral, error: nil)
            XCTAssertEqual(connections, 2)
            XCTAssertEqual(scheduler.oneShots(label: "firstLinkTimeout").count, 1)
            full?.fire()
            XCTAssertTrue(hooks.hasPendingConnect)
            XCTAssertEqual(errors.count, 1)
        }
    }

    func testDeferredFirstLinkDeadlineStartsWhenThePriorCancellationSettles() {
        let hooks = manager.testHooks
        let peripheral = FakeWritablePeripheral()
        var errors: [Error] = []
        hooks.sync {
            hooks.setDiscoveredPeripheral(peripheral)
            hooks.connect(deviceId: peripheral.identifier.uuidString) { _ in }
            manager.disconnect()
            hooks.connect(deviceId: peripheral.identifier.uuidString, retryAvailable: true) { result in
                if case .failure(let error) = result { errors.append(error) }
            }
            XCTAssertEqual(hooks.deferredConnectPeripheralId, peripheral.identifier)
            XCTAssertTrue(scheduler.oneShots(label: "firstLinkTimeout").isEmpty)
            hooks.fireDidDisconnect(peripheral: peripheral, error: nil)
            XCTAssertEqual(scheduler.oneShots(label: "firstLinkTimeout").count, 1)
            scheduler.lastOneShot(label: "firstLinkTimeout")?.fire()
            XCTAssertEqual(errors.first as? BoardBleSetupFailure, .waitingForLink)
            XCTAssertFalse(hooks.hasPendingConnect)
        }
    }

    func testLinkProgressKeepsOriginalSetupDeadline() {
        let hooks = manager.testHooks
        let peripheral = FakeWritablePeripheral()
        var errors: [Error] = []
        hooks.sync {
            hooks.setDiscoveredPeripheral(peripheral)
            hooks.connect(deviceId: peripheral.identifier.uuidString, retryAvailable: true) { result in
                if case .failure(let error) = result { errors.append(error) }
            }
            let early = scheduler.lastOneShot(label: "firstLinkTimeout")
            let full = scheduler.lastOneShot(label: "connectTimeout")
            hooks.fireDidConnect(peripheral: peripheral)
            XCTAssertEqual(early?.cancelled, true)
            early?.fire()
            XCTAssertTrue(errors.isEmpty)
            XCTAssertTrue(hooks.hasPendingConnect)
            XCTAssertEqual(full?.cancelled, false)
            full?.fire()
            XCTAssertEqual(errors.first as? BoardBleSetupFailure, .waitingForServices)
            XCTAssertFalse(hooks.hasPendingConnect)
        }
    }

    func testDiscoveryDeadlineReportsTheMissingWriteCharacteristicCallback() {
        var failure: Error?
        let deadline = BoardBleConnectionDeadline(scheduler: scheduler, overallTimeout: 8, retryAvailable: true) {
            failure = $0
        }
        deadline.didConnect()
        deadline.didFindService()
        scheduler.lastOneShot(label: "connectTimeout")?.fire()
        XCTAssertEqual(failure as? BoardBleSetupFailure, .waitingForCharacteristic)
    }

    func testSupersededFirstLinkTimerCannotCancelTheNewRequest() {
        let hooks = manager.testHooks
        let peripheral = FakeWritablePeripheral()
        hooks.sync {
            hooks.setDiscoveredPeripheral(peripheral)
            hooks.connect(deviceId: peripheral.identifier.uuidString, retryAvailable: true) { _ in }
            let early = scheduler.lastOneShot(label: "firstLinkTimeout")
            manager.disconnect()
            hooks.fireDidDisconnect(peripheral: peripheral, error: nil)
            hooks.connect(deviceId: peripheral.identifier.uuidString) { _ in }
            XCTAssertEqual(early?.cancelled, true)
            early?.fire()
            XCTAssertTrue(hooks.hasPendingConnect)
            XCTAssertTrue(hooks.managerCancellationBarrierIds.isEmpty)
        }
    }

    func testLateConnectAfterTimeoutDoesNotReportConnected() {
        let hooks = manager.testHooks
        let peripheral = FakeWritablePeripheral()
        var phases: [String] = []
        hooks.observeNativeDiagnostics { phase, _ in phases.append(phase) }
        hooks.sync {
            hooks.setDiscoveredPeripheral(peripheral)
            hooks.connect(deviceId: peripheral.identifier.uuidString) { _ in }
            guard let timeout = scheduler.lastOneShot(label: "connectTimeout") else {
                XCTFail("Expected a pending connection")
                return
            }
            timeout.fire()
            hooks.fireDidConnect(peripheral: peripheral)
            XCTAssertTrue(phases.contains("connect-failed"))
            XCTAssertFalse(phases.contains("connected"))
        }
    }

    func testDiagnosticIdsFollowQueuedWritesRatherThanLatestEnqueue() {
        let hooks = manager.testHooks
        let peripheral = FakeWritablePeripheral(canSendDefault: false, maxWriteValueLength: 20)
        let characteristic = CBMutableCharacteristic(
            type: CBUUID(string: "6E400002-B5A3-F393-E0A9-E50E24DCCA9E"),
            properties: .writeWithoutResponse,
            value: nil,
            permissions: [.writeable]
        )
        var events: [(phase: String, operationId: String)] = []
        hooks.observeNativeDiagnostics { phase, operationId in events.append((phase, operationId)) }
        hooks.sync {
            hooks.setConnection(peripheral: peripheral, characteristic: characteristic)
            manager.write(data: Data([1])) { _, _ in }
            manager.write(data: Data([2])) { _, _ in }
        }
        let enqueuedIds = hooks.sync { events.filter { $0.phase == "write-request" }.map { $0.operationId } }
        XCTAssertEqual(enqueuedIds.count, 2)
        XCTAssertNotEqual(enqueuedIds.first, enqueuedIds.last)
        hooks.sync {
            peripheral.canSendDefault = true
            guard let timer = scheduler.repeatingTimers.first else {
                XCTFail("Expected a write flow control timer")
                return
            }
            timer.fire()
        }
        hooks.sync {
            for _ in 0..<2 {
                guard let timer = scheduler.lastOneShot(label: "chunkDelay") else {
                    XCTFail("Expected a queued chunk timer")
                    return
                }
                timer.fire()
            }
        }
        let sentIds = hooks.sync { events.filter { $0.phase == "first-write-without-response" }.map { $0.operationId } }
        let completedIds = hooks.sync { events.filter { $0.phase == "write-completed" }.map { $0.operationId } }
        XCTAssertEqual(sentIds, enqueuedIds)
        XCTAssertEqual(completedIds, enqueuedIds)
    }
}
