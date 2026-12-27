import Foundation

struct BoardBleScanResult {
    let deviceId: String
    let name: String?
    let rssi: Int
    /// Service UUIDs from the advertisement packet. The JS layer filters scan
    /// results by these (plus name patterns) now that the scan itself runs
    /// unfiltered — a native service-UUID filter would hide MoonBoard
    /// controllers, which don't reliably advertise the UART service UUID.
    let serviceUuids: [String]
    /// Advertisement manufacturer-specific data, lowercase hex. Captured for
    /// PostHog reconnaissance: newer Kilter-built boxes advertise a bare name
    /// with no `#serial@apiLevel` suffix, so the serial / LED generation may
    /// ride here (or in `serviceData`) instead. `nil` when the packet carries
    /// none. We parse nothing from it yet — this is recon only.
    let manufacturerData: String?
    /// Advertisement service-data, `{ uuid: hexBytes }`. The undocumented custom
    /// GATT UUIDs (d9b1fad4…/191b6169…/73a2a497…) would surface here if the box
    /// advertises them. `nil`/empty when the packet carries none.
    let serviceData: [String: String]?
    var localName: String? = nil
    var cachedName: String? = nil
    var scanId: String? = nil
}

/// Value-only, bounded observations. Never owns peripherals or performs BLE work.
struct BoardBleEvidenceDevice {
    let deviceId: String
    var localName: String?
    var cachedName: String?
    var serviceUuids: [String] = []
    var manufacturerData: String?
    var serviceData: [String: String] = [:]
    var observedAt = Date.distantPast
    var manufacturerDataOriginalBytes: Int?
    var serviceDataOriginalBytes: [String: Int] = [:]
    var truncated = false

    var eligible: Bool {
        let name = (localName ?? cachedName ?? "").lowercased()
        // Match the shared Aurora parser's whitespace/hyphen normalization
        // for the multi-word So iLL brand. This remains a name hint only.
        let normalizedName = name.filter { !$0.isWhitespace && $0 != "-" }
        let isSoillName = normalizedName.hasPrefix("soill")
        let brands = ["moonboard", "kilter", "tension", "woods", "grasshopper", "touchstone", "decoy", "soill"]
        let specificServices = ["4488b571-7806-4df6-bcff-a2897e4953ff", "2c9285bc-dfd0-4fd8-a13d-393660f8a060", "7a112233-4455-6677-8899-aabbccddee01"]
        return isSoillName || brands.contains(where: { brand in
            guard name.hasPrefix(brand) else { return false }
            guard let boundary = name.dropFirst(brand.count).first else { return true }
            return boundary.isWhitespace || "#@-".contains(boundary)
        }) || serviceUuids.contains(where: specificServices.contains)
    }

    var dictionary: [String: Any] {
        var result: [String: Any] = ["deviceId": deviceId, "serviceUuids": serviceUuids,
                                    "observedAt": ISO8601DateFormatter().string(from: observedAt), "advertisementStatus": "observed", "truncated": truncated]
        if let localName { result["localName"] = localName }
        if let cachedName { result["cachedName"] = cachedName }
        if let manufacturerData { result["manufacturerData"] = manufacturerData }
        if let manufacturerDataOriginalBytes { result["manufacturerDataOriginalBytes"] = manufacturerDataOriginalBytes }
        if !serviceDataOriginalBytes.isEmpty { result["serviceDataOriginalBytes"] = serviceDataOriginalBytes }
        if !serviceData.isEmpty { result["serviceData"] = serviceData }
        return result
    }
}

struct BoardBleEvidenceScan {
    let scanId: String
    private(set) var complete = false
    private(set) var devices: [String: BoardBleEvidenceDevice] = [:]
    private var order: [String] = []
    private(set) var droppedCount = 0

    init(scanId: String) { self.scanId = scanId }

    mutating func finish() { complete = true }

    mutating func observe(deviceId: String, localName: String?, cachedName: String?, serviceUuids: [String],
                          manufacturerData: String?, serviceData: [String: String]?, now: Date = Date()) {
        guard !complete else { return }
        if devices[deviceId] == nil, devices.count >= 158 {
            // Recognized records survive unrelated traffic; only 128 pending
            // observations and 30 recognized boards can occupy the buffer.
            guard let victim = order.first(where: { devices[$0]?.eligible == false }) else {
                droppedCount += 1
                return
            }
            devices.removeValue(forKey: victim)
            order.removeAll { $0 == victim }
            droppedCount += 1
        }
        var device = devices[deviceId] ?? BoardBleEvidenceDevice(deviceId: deviceId)
        if let localName { device.localName = String(localName.prefix(256)); device.truncated = device.truncated || localName.count > 256 }
        if let cachedName { device.cachedName = String(cachedName.prefix(256)); device.truncated = device.truncated || cachedName.count > 256 }
        let uuids = Set(device.serviceUuids + serviceUuids.map { $0.lowercased() }).sorted()
        device.serviceUuids = Array(uuids.prefix(32))
        device.truncated = device.truncated || uuids.count > 32
        if let manufacturerData {
            device.manufacturerData = String(manufacturerData.prefix(1024))
            device.manufacturerDataOriginalBytes = manufacturerData.count / 2
            device.truncated = device.truncated || manufacturerData.count > 1024
        }
        for (uuid, bytes) in (serviceData ?? [:]).sorted(by: { $0.key < $1.key }) {
            let key = uuid.lowercased()
            guard device.serviceData[key] != nil || device.serviceData.count < 16 else { device.truncated = true; continue }
            device.serviceData[key] = String(bytes.prefix(1024))
            device.serviceDataOriginalBytes[key] = bytes.count / 2
            device.truncated = device.truncated || bytes.count > 1024
        }
        device.observedAt = now
        // Enforce independent pending/eligible budgets after a packet promotes
        // an anonymous peripheral into a board candidate.
        let eligibleCount = devices.values.filter(\.eligible).count - (devices[deviceId]?.eligible == true ? 1 : 0)
        if device.eligible, eligibleCount >= 30 { droppedCount += 1; return }
        if !device.eligible, devices[deviceId] == nil,
           devices.values.filter({ !$0.eligible }).count >= 128,
           let victim = order.first(where: { devices[$0]?.eligible == false }) {
            devices.removeValue(forKey: victim)
            order.removeAll { $0 == victim }
            droppedCount += 1
        }
        devices[deviceId] = device
        order.removeAll { $0 == deviceId }
        order.append(deviceId)
    }

    func dictionary(selectedDeviceId: String) -> [String: Any] {
        var candidates = devices.values.filter { $0.eligible && $0.deviceId != selectedDeviceId }.sorted { $0.deviceId < $1.deviceId }
        candidates = Array(candidates.prefix(30))
        if let selected = devices[selectedDeviceId] { candidates.insert(selected, at: 0) }
        return ["version": 1, "scanId": scanId, "complete": complete,
                "devices": candidates.map(\.dictionary), "droppedCount": droppedCount]
    }
}

/// Connect-time BLE write diagnostics, surfaced to JS (Sentry tags + analytics)
/// so a "bulb lights but the board doesn't respond" report can be diagnosed
/// without Console.app: we can see whether the characteristic advertised
/// `.writeWithoutResponse` (firmware) or not (which on iOS 26.x routed Aurora to
/// the stalling write-with-response path), and the negotiated write lengths.
struct BoardBleConnectionDiagnostics {
    let characteristicProperties: Int   // CBCharacteristicProperties.rawValue
    let supportsWriteWithoutResponse: Bool
    let chosenWriteType: String         // "withoutResponse" | "withResponse"
    let maxWriteWithResponse: Int
    let maxWriteWithoutResponse: Int
}

/// Who enqueued a write: the JS bridge (`BoardBleModule.write`) or native code
/// (widget intents, stall-recovery re-lights, clear-on-connect). Surfaced in the
/// per-write telemetry so PostHog can segment the two populations.
enum BoardBleWriteOrigin: String {
    case js
    case native
}

/// Who asked for the connection currently being brought up. Stamped at every
/// `connectOnBleQueue` CALL SITE — never inside it, because that funnel is
/// shared by the automatic paths, so a flag set there could not tell a human
/// apart from a retry. Read at the single write-ready success point to decide
/// whether the wall may be re-lit from the persisted shared queue without
/// anyone asking for it (#4499).
enum BoardBleConnectOrigin: String {
    /// `connect(deviceId:)` over the JS bridge — the in-app device picker or an
    /// in-app silent reconnect the user triggered.
    case userConnect
    /// The Live Activity lightbulb / `ReconnectBoardIntent`.
    case liveActivityIntent
    /// Automatic link cycling after a write stall (#3181).
    case writeStallRecovery
    /// CoreBluetooth state restoration adopted a link this process never
    /// requested. Never authorises an implicit re-light.
    case restored
}

enum BoardBleWriteTypeSource: String {
    case defaultWithoutResponse
    case watchdogFallback
    case learnedPersistentFallback
    case moonboardCharacteristic
    // Woods mandates acknowledged writes up front (spec §8) — its own source so
    // telemetry doesn't mislabel a Woods write as a MoonBoard characteristic.
    case woodsProtocol
    // Proactive: the box advertises a bare Aurora name with no `#serial@apiLevel`
    // suffix (a mid-2025+ Kilter-built, write-with-response-only box). We start
    // this connection on with-response instead of eating the without-response
    // stall first. Name-driven, so a healthy serial'd box never trips it.
    case bareNameHint
}

/// Per-write transport telemetry (#3230): how a single queued write moved
/// through the without-response flow-control machinery. Attached to the JS
/// write promise (success) or stashed for `getLastWriteDiagnostics` (failure)
/// so `Climb Sent to Board` events carry a measurable before/after for the
/// iOS 26.5 `peripheralIsReady` stall.
struct BoardBleWriteTelemetry {
    let origin: String
    let initialWriteType: String
    var finalWriteType: String
    var writeTypeSource: String
    var chunkSize: Int
    var chunkCount: Int
    let negotiatedMaxWriteWithoutResponse: Int
    let startedAt: DispatchTime     // internal timing anchor; not surfaced
    var parkCount = 0               // times a chunk parked on canSendWriteWithoutResponse
    var peripheralIsReadyFired = false
    var lastResumeSource: String?   // "callback" | "poll"
    var maxParkMs = 0
    var totalParkMs = 0
    var watchdogTripped = false
    var canSendAtTrip: Bool?        // canSendWriteWithoutResponse when the watchdog fired
    var durationMs = 0

    var writeType: String { finalWriteType }

    var analyticsDictionary: [String: Any] {
        var dictionary: [String: Any] = [
            "origin": origin,
            "writeType": finalWriteType,
            "initialWriteType": initialWriteType,
            "finalWriteType": finalWriteType,
            "writeTypeSource": writeTypeSource,
            "chunkSize": chunkSize,
            "chunkCount": chunkCount,
            "negotiatedMaxWriteWithoutResponse": negotiatedMaxWriteWithoutResponse,
            "parkCount": parkCount,
            "peripheralIsReadyFired": peripheralIsReadyFired,
            "maxParkMs": maxParkMs,
            "totalParkMs": totalParkMs,
            "watchdogTripped": watchdogTripped,
            "durationMs": durationMs,
        ]
        if let lastResumeSource {
            dictionary["lastResumeSource"] = lastResumeSource
        }
        if let canSendAtTrip {
            dictionary["canSendAtTrip"] = canSendAtTrip
        }
        return dictionary
    }
}
