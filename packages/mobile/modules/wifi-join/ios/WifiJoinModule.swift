import Darwin
import ExpoModulesCore
import Foundation
import NetworkExtension

/**
 * Joins a device's own hotspot (WLED-AP) with NEHotspotConfiguration. iOS shows
 * its "Join Wi-Fi network" alert; `joinOnce` keeps the network only while the
 * app is in the foreground. A join counts once a Wi-Fi interface has an IPv4
 * address on the host's /24. Each HTTP exchange binds that local address to a
 * Wi-Fi-only socket. The subnet check reads interface addresses and does not
 * distinguish two controllers using the same subnet.
 */
public class WifiJoinModule: Module {
    private let lock = NSLock()
    private var generation = 0
    private var configuredSsid: String?
    private var subnet: UInt32?
    private var joined = false
    private let requests = HotspotRequestRegistry()
    private let guestJoin = GuestNetworkJoin(system: HotspotGuestNetworkSystem())

    public func definition() -> ModuleDefinition {
        Name("WifiJoin")

        // Resolves { joined } and never rejects, so no platform message reaches JS.
        AsyncFunction("join") { (ssid: String, passphrase: String?, timeoutMs: Int, hostIp: String, promise: Promise) in
            guard let hostSubnet = Self.subnet24(of: hostIp) else {
                promise.resolve(["joined": false, "error": "failed"])
                return
            }
            let (current, oldRequests): (Int, [() -> Void]) = self.locked {
                self.generation += 1
                self.configuredSsid = ssid
                self.subnet = hostSubnet
                self.joined = false
                return (self.generation, self.requests.removeAll())
            }
            oldRequests.forEach { $0() }
            let configuration: NEHotspotConfiguration
            if let passphrase = passphrase, !passphrase.isEmpty {
                configuration = NEHotspotConfiguration(ssid: ssid, passphrase: passphrase, isWEP: false)
            } else {
                configuration = NEHotspotConfiguration(ssid: ssid)
            }
            configuration.joinOnce = true
            let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000)
            NEHotspotConfigurationManager.shared.apply(configuration) { error in
                if let failure = Self.joinError(error) {
                    self.forget(generation: current, removeConfiguration: false)
                    promise.resolve(["joined": false, "error": failure])
                    return
                }
                // apply() can report success before (or without) associating, e.g.
                // when the hotspot is out of range. Wait for a local address.
                self.poll(generation: current, subnet: hostSubnet, deadline: deadline, promise: promise)
            }
        }.runOnQueue(.main)

        AsyncFunction("release") { () in
            self.forget(generation: nil, removeConfiguration: true)
        }.runOnQueue(.main)

        Events("onUploadProgress")

        // A synchronous reservation exists before JS can abort or native file
        // preparation can begin. A release/rejoin retires the reservation too.
        Function("reserveRequest") { () -> String? in
            self.locked { self.joined ? self.requests.reserve() : nil }
        }

        // Requests to the hotspot device, pinned to the phone's address on the hotspot.
        // Resolves { status, body } or { error }; never rejects.
        AsyncFunction("request") { (options: HotspotRequestOptions, promise: Promise) in
            var headers: [(String, String)] = [("Accept", options.accept)]
            if let contentType = options.contentType { headers.append(("Content-Type", contentType)) }
            self.exchange(
                id: options.id, url: options.url, method: options.method, headers: headers,
                body: Data((options.body ?? "").utf8), timeoutMs: options.timeoutMs, progress: nil, promise: promise
            )
        }

        // WLED's /update form upload of a local file, with progress events.
        AsyncFunction("upload") { (options: HotspotUploadOptions, promise: Promise) in
            let id = options.id
            guard self.locked({ self.requests.contains(id) }) else {
                promise.resolve(["error": "cancelled"])
                return
            }
            guard let fileUrl = URL(string: options.fileUri), fileUrl.isFileURL,
                  let file = try? Data(contentsOf: fileUrl) else {
                promise.resolve(["error": "unavailable"])
                return
            }
            let boundary = "boardsesh-\(UUID().uuidString)"
            let payload = HotspotHttp.multipart(field: options.field, file: file, boundary: boundary)
            self.exchange(
                id: id, url: options.url, method: "POST",
                headers: [("Accept", "text/html"), ("Content-Type", "multipart/form-data; boundary=\(boundary)")],
                body: payload, timeoutMs: options.timeoutMs,
                progress: { fraction in self.sendEvent("onUploadProgress", ["id": id, "fraction": fraction]) },
                promise: promise
            )
        }

        Function("cancelRequest") { (id: String) in
            let cancel = self.locked { self.requests.remove(id) }
            cancel?()
        }

        Function("isJoined") { () -> Bool in
            let target: UInt32? = self.locked { self.joined ? self.subnet : nil }
            guard let target = target else { return false }
            return Self.hasWifiAddress(in: target)
        }

        Function("canJoinGuest") { () -> Bool in true }

        // A gym's guest Wi-Fi, which stays on the phone. Resolves { outcome, confirmed, accessPoint } and never rejects.
        AsyncFunction("joinGuest") { (ssid: String, passphrase: String?, confirmWithinMs: Int, promise: Promise) in
            // Adding a network takes the phone off a hotspot in use, in the middle of an install.
            guard self.locked({ self.configuredSsid == nil }) else {
                promise.resolve(["outcome": GuestJoinOutcome.failed.rawValue, "confirmed": false])
                return
            }
            let seconds = Double(confirmWithinMs) / 1000
            self.guestJoin.join(ssid: ssid, passphrase: passphrase, confirmWithin: seconds) { outcome, accessPoint in
                var answer: [String: Any] = [
                    "outcome": outcome.rawValue,
                    "confirmed": outcome == .joined || outcome == .alreadyJoined,
                ]
                answer["accessPoint"] = accessPoint
                promise.resolve(answer)
            }
        }.runOnQueue(.main)

        // Which of these networks the phone is on, as { ssid, accessPoint }, or null. Nothing of any other network
        // reaches JS.
        AsyncFunction("currentNetworkAmong") { (ssids: [String], promise: Promise) in
            HotspotGuestNetworkSystem().currentNetwork { network in
                guard let network = network, ssids.contains(network.ssid) else {
                    promise.resolve(nil)
                    return
                }
                var answer = ["ssid": network.ssid]
                answer["accessPoint"] = network.accessPoint
                promise.resolve(answer)
            }
        }.runOnQueue(.main)

        OnDestroy {
            DispatchQueue.main.async { [guestJoin = self.guestJoin] in guestJoin.cancel() }
            self.forget(generation: nil, removeConfiguration: true)
        }
    }

    private func exchange(
        id: String, url: String, method: String, headers: [(String, String)], body: Data, timeoutMs: Int,
        progress: ((Double) -> Void)?, promise: Promise
    ) {
        let target: UInt32? = locked { self.requests.contains(id) ? self.subnet : nil }
        guard let target = target else {
            promise.resolve(["error": "cancelled"])
            return
        }
        guard let parsed = URLComponents(string: url), parsed.scheme == "http", let host = parsed.host,
              host == "4.3.2.1", parsed.port == nil || parsed.port == 80,
              parsed.user == nil, parsed.password == nil, parsed.fragment == nil,
              let hostSubnet = Self.subnet24(of: host), hostSubnet == target,
              let localAddress = Self.wifiAddress(in: target)
        else {
            // Not on the hotspot, or not a request to its device: nothing is sent.
            promise.resolve(["error": "unavailable"])
            return
        }
        var path = parsed.percentEncodedPath.isEmpty ? "/" : parsed.percentEncodedPath
        if let query = parsed.percentEncodedQuery { path += "?\(query)" }
        let head = HotspotHttp.head(method: method, host: host, path: path, headers: headers, contentLength: body.count)
        let exchange = HotspotHttpExchange(
            host: host,
            localAddress: localAddress,
            head: head,
            body: body,
            progress: progress,
            canWrite: { self.locked { self.requests.contains(id) } }
        ) { result in
            _ = self.locked { self.requests.remove(id) }
            switch result {
            case .success(let response):
                promise.resolve(["status": response.status, "body": String(decoding: response.body, as: UTF8.self)])
            case .failure(let error):
                promise.resolve(["error": error.failure.rawValue])
            }
        }
        guard locked({ requests.attach(id, cancel: exchange.cancel) }) else {
            promise.resolve(["error": "cancelled"])
            return
        }
        exchange.start(timeoutMs: max(1_000, min(timeoutMs, 180_000)))
    }

    private func poll(generation current: Int, subnet target: UInt32, deadline: Date, promise: Promise) {
        let stillCurrent: Bool = locked { self.generation == current }
        guard stillCurrent else {
            promise.resolve(["joined": false, "error": "failed"])
            return
        }
        if Self.hasWifiAddress(in: target) {
            let confirmed = locked {
                guard generation == current else { return false }
                joined = true
                return true
            }
            if confirmed { promise.resolve(["joined": true]) }
            else { promise.resolve(["joined": false, "error": "failed"]) }
            return
        }
        if Date() >= deadline {
            forget(generation: current, removeConfiguration: true)
            promise.resolve(["joined": false, "error": "timeout"])
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            self.poll(generation: current, subnet: target, deadline: deadline, promise: promise)
        }
    }

    /// Clears state for `generation` (or unconditionally when nil) and drops the configuration.
    private func forget(generation expected: Int?, removeConfiguration: Bool) {
        let (ssid, cancellations): (String?, [() -> Void]) = locked {
            if let expected = expected, expected != self.generation { return (nil, []) }
            self.generation += 1
            let previous = self.configuredSsid
            self.configuredSsid = nil
            self.subnet = nil
            self.joined = false
            // Leaving the hotspot ends every request pinned to it.
            return (previous, self.requests.removeAll())
        }
        cancellations.forEach { $0() }
        if removeConfiguration, let ssid = ssid {
            NEHotspotConfigurationManager.shared.removeConfiguration(forSSID: ssid)
        }
    }

    private func locked<Result>(_ body: () -> Result) -> Result {
        lock.lock()
        defer { lock.unlock() }
        return body()
    }

    private static func joinError(_ error: Error?) -> String? {
        guard let error = error as NSError? else { return nil }
        guard error.domain == NEHotspotConfigurationErrorDomain,
              let code = NEHotspotConfigurationError(rawValue: error.code) else { return "failed" }
        switch code {
        case .alreadyAssociated: return nil
        case .userDenied: return "user-denied"
        case .invalidWPAPassphrase, .invalidWEPPassphrase: return "wrong-password"
        default: return "failed"
        }
    }

    /// The /24 network of a dotted IPv4 address, in host byte order.
    private static func subnet24(of address: String) -> UInt32? {
        var parsed = in_addr()
        guard inet_pton(AF_INET, address, &parsed) == 1 else { return nil }
        return UInt32(bigEndian: parsed.s_addr) & 0xFFFF_FF00
    }

    private static func hasWifiAddress(in target: UInt32) -> Bool {
        wifiAddress(in: target) != nil
    }

    /// The phone's own IPv4 address on a Wi-Fi interface in the target /24, dotted.
    private static func wifiAddress(in target: UInt32) -> String? {
        var interfaces: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&interfaces) == 0, let first = interfaces else { return nil }
        defer { freeifaddrs(interfaces) }
        var cursor: UnsafeMutablePointer<ifaddrs>? = first
        while let entry = cursor {
            defer { cursor = entry.pointee.ifa_next }
            let flags = Int32(entry.pointee.ifa_flags)
            guard (flags & IFF_UP) != 0, (flags & IFF_RUNNING) != 0,
                  let socketAddress = entry.pointee.ifa_addr,
                  socketAddress.pointee.sa_family == UInt8(AF_INET),
                  String(cString: entry.pointee.ifa_name).hasPrefix("en") else { continue }
            let address = socketAddress.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
                UInt32(bigEndian: $0.pointee.sin_addr.s_addr)
            }
            if address & 0xFFFF_FF00 == target {
                return [24, 16, 8, 0].map { String((address >> UInt32($0)) & 0xFF) }.joined(separator: ".")
            }
        }
        return nil
    }
}

struct HotspotRequestOptions: Record {
    @Field var id: String = ""
    @Field var url: String = ""
    @Field var method: String = "GET"
    @Field var body: String?
    @Field var contentType: String?
    @Field var accept: String = "application/json"
    @Field var timeoutMs: Int = 8_000
}

struct HotspotUploadOptions: Record {
    @Field var id: String = ""
    @Field var url: String = ""
    @Field var fileUri: String = ""
    @Field var field: String = "update"
    @Field var timeoutMs: Int = 120_000
}
