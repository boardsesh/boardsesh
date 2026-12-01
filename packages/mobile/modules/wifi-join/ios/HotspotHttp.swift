import Foundation
import Network

/**
 * HTTP/1.1 to a device on the joined hotspot (WLED at 4.3.2.1), over a TCP
 * connection pinned to the phone's own address on that hotspot: Wi-Fi only,
 * cellular prohibited, and the local endpoint bound to the hotspot address.
 * If the hotspot drops, the connection fails; iOS cannot route it over mobile
 * data or another Wi-Fi network instead, which an ordinary URLSession request
 * to the public address 4.3.2.1 could do.
 */
final class HotspotHttpExchange {
    struct Response {
        let status: Int
        let body: Data
    }
    enum Failure: String {
        case unavailable
        case timeout
        case cancelled
    }

    /// Largest response the installer reads (WLED settings and presets are a few kB to a few hundred kB).
    static let maxResponseBytes = 4 * 1024 * 1024
    private static let sendChunkBytes = 16 * 1024

    private let connection: NWConnection
    private let head: Data
    private let body: Data
    private let progress: ((Double) -> Void)?
    private let completion: (Result<Response, HotspotHttpError>) -> Void
    private let queue = DispatchQueue(label: "com.boardsesh.wifijoin.http")
    private var received = Data()
    private var finished = false
    private var timeout: DispatchWorkItem?

    init(
        host: String,
        port: UInt16,
        localAddress: String,
        head: Data,
        body: Data,
        progress: ((Double) -> Void)?,
        completion: @escaping (Result<Response, HotspotHttpError>) -> Void
    ) {
        let parameters = NWParameters.tcp
        parameters.requiredInterfaceType = .wifi
        parameters.prohibitedInterfaceTypes = [.cellular]
        parameters.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(localAddress), port: .any)
        connection = NWConnection(
            host: NWEndpoint.Host(host),
            port: NWEndpoint.Port(rawValue: port) ?? .http,
            using: parameters
        )
        self.head = head
        self.body = body
        self.progress = progress
        self.completion = completion
    }

    func start(timeoutMs: Int) {
        let deadline = DispatchWorkItem { [weak self] in self?.finish(.failure(HotspotHttpError(.timeout))) }
        timeout = deadline
        queue.asyncAfter(deadline: .now() + .milliseconds(timeoutMs), execute: deadline)
        connection.stateUpdateHandler = { [weak self] state in
            guard let self = self else { return }
            switch state {
            case .ready:
                self.send(self.head) { self.sendBody(offset: 0) }
            case .waiting, .failed:
                // No route over the pinned interface and address: never wait for another one.
                self.finish(.failure(HotspotHttpError(.unavailable)))
            case .cancelled:
                self.finish(.failure(HotspotHttpError(.cancelled)))
            default:
                break
            }
        }
        connection.start(queue: queue)
    }

    func cancel() {
        queue.async { self.finish(.failure(HotspotHttpError(.cancelled))) }
    }

    private func send(_ chunk: Data, then next: @escaping () -> Void) {
        connection.send(content: chunk, completion: .contentProcessed { [weak self] error in
            guard let self = self else { return }
            if error != nil {
                self.finish(.failure(HotspotHttpError(.unavailable)))
                return
            }
            next()
        })
    }

    private func sendBody(offset: Int) {
        guard !finished else { return }
        guard offset < body.count else {
            if !body.isEmpty { progress?(1) }
            receive()
            return
        }
        let end = min(body.count, offset + Self.sendChunkBytes)
        send(body.subdata(in: offset..<end)) { [weak self] in
            guard let self = self else { return }
            self.progress?(Double(end) / Double(self.body.count))
            self.sendBody(offset: end)
        }
    }

    private func receive() {
        connection.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] data, _, isComplete, error in
            guard let self = self, !self.finished else { return }
            if let data = data { self.received.append(data) }
            if self.received.count > Self.maxResponseBytes {
                self.finish(.failure(HotspotHttpError(.unavailable)))
                return
            }
            if let response = HotspotHttp.parse(self.received, complete: isComplete) {
                self.finish(.success(response))
                return
            }
            if isComplete || error != nil {
                self.finish(.failure(HotspotHttpError(.unavailable)))
                return
            }
            self.receive()
        }
    }

    private func finish(_ result: Result<Response, HotspotHttpError>) {
        guard !finished else { return }
        finished = true
        timeout?.cancel()
        connection.stateUpdateHandler = nil
        connection.cancel()
        completion(result)
    }
}

struct HotspotHttpError: Error {
    let failure: HotspotHttpExchange.Failure
    init(_ failure: HotspotHttpExchange.Failure) { self.failure = failure }
}

enum HotspotHttp {
    /// The request line and headers. `Connection: close` lets a response without a length end at EOF.
    static func head(method: String, host: String, path: String, headers: [(String, String)], contentLength: Int) -> Data {
        var lines = ["\(method) \(path) HTTP/1.1", "Host: \(host)", "Connection: close"]
        for (name, value) in headers { lines.append("\(name): \(value)") }
        if contentLength > 0 || method != "GET" { lines.append("Content-Length: \(contentLength)") }
        return Data((lines.joined(separator: "\r\n") + "\r\n\r\n").utf8)
    }

    /// WLED's `/update` form field, as a browser posts it.
    static func multipart(field: String, file: Data, boundary: String) -> Data {
        var data = Data()
        data.append(Data("--\(boundary)\r\n".utf8))
        data.append(Data("Content-Disposition: form-data; name=\"\(field)\"; filename=\"firmware.bin\"\r\n".utf8))
        data.append(Data("Content-Type: application/octet-stream\r\n\r\n".utf8))
        data.append(file)
        data.append(Data("\r\n--\(boundary)--\r\n".utf8))
        return data
    }

    /**
     * A complete response from what has arrived, or nil while more is expected.
     * Handles Content-Length, chunked transfer and, at end of stream, a body that
     * runs to the close.
     */
    static func parse(_ data: Data, complete: Bool) -> HotspotHttpExchange.Response? {
        let separator = Data("\r\n\r\n".utf8)
        guard let headerEnd = data.range(of: separator) else { return nil }
        guard let headerText = String(data: data.subdata(in: data.startIndex..<headerEnd.lowerBound), encoding: .isoLatin1)
        else { return nil }
        let lines = headerText.components(separatedBy: "\r\n")
        let statusParts = lines.first?.split(separator: " ") ?? []
        guard statusParts.count >= 2, statusParts[0].hasPrefix("HTTP/1."), let status = Int(statusParts[1]) else {
            return nil
        }
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            let name = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
            headers[name] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        let rest = data.subdata(in: headerEnd.upperBound..<data.endIndex)
        if headers["transfer-encoding"]?.lowercased().contains("chunked") == true {
            guard let body = dechunk(rest) else { return nil }
            return .init(status: status, body: body)
        }
        if let lengthText = headers["content-length"], let length = Int(lengthText), length >= 0 {
            guard rest.count >= length else { return nil }
            return .init(status: status, body: rest.prefix(length))
        }
        return complete ? .init(status: status, body: rest) : nil
    }

    /// The decoded body once the final zero-length chunk has arrived, else nil.
    static func dechunk(_ data: Data) -> Data? {
        var body = Data()
        var cursor = data.startIndex
        let lineEnd = Data("\r\n".utf8)
        while true {
            guard let sizeEnd = data.range(of: lineEnd, in: cursor..<data.endIndex) else { return nil }
            guard let sizeLine = String(data: data.subdata(in: cursor..<sizeEnd.lowerBound), encoding: .ascii),
                  let size = Int(sizeLine.split(separator: ";").first.map(String.init)?.trimmingCharacters(in: .whitespaces) ?? "", radix: 16)
            else { return nil }
            let chunkStart = sizeEnd.upperBound
            if size == 0 { return body }
            guard data.distance(from: chunkStart, to: data.endIndex) >= size + 2 else { return nil }
            let chunkEnd = data.index(chunkStart, offsetBy: size)
            body.append(data.subdata(in: chunkStart..<chunkEnd))
            cursor = data.index(chunkEnd, offsetBy: 2)
        }
    }
}
