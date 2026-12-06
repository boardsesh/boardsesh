import Foundation
import Network
import zlib

protocol HotspotSocket {
    func start(queue: DispatchQueue, onState: @escaping (NWConnection.State) -> Void)
    func write(_ data: Data, completion: @escaping (NWError?) -> Void)
    func read(completion: @escaping (Data?, Bool, NWError?) -> Void)
    func cancel()
}

extension NWConnection: HotspotSocket {
    func start(queue: DispatchQueue, onState: @escaping (NWConnection.State) -> Void) {
        stateUpdateHandler = onState
        start(queue: queue)
    }
    func write(_ data: Data, completion: @escaping (NWError?) -> Void) {
        send(content: data, completion: .contentProcessed(completion))
    }
    func read(completion: @escaping (Data?, Bool, NWError?) -> Void) {
        receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { data, _, complete, error in
            completion(data, complete, error)
        }
    }
}

/**
 * HTTP/1.1 to a device on the joined hotspot (WLED at 4.3.2.1), over a TCP
 * connection pinned to the phone's own address on that hotspot: Wi-Fi only,
 * cellular prohibited, and the local endpoint bound to the hotspot address.
 * The socket cannot fall back to a cellular/default route when that source
 * address goes away. Its local address does not identify an individual AP.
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

    private let connection: HotspotSocket
    private let head: Data
    private let body: Data
    private let progress: ((Double) -> Void)?
    private let canWrite: () -> Bool
    private let completion: (Result<Response, HotspotHttpError>) -> Void
    private let queue = DispatchQueue(label: "com.boardsesh.wifijoin.http")
    private var received = Data()
    private var finished = false
    private var receiving = false
    private var finalWriteSubmitted = false
    private var timeout: DispatchWorkItem?

    convenience init(
        host: String,
        localAddress: String,
        head: Data,
        body: Data,
        progress: ((Double) -> Void)?,
        canWrite: @escaping () -> Bool,
        completion: @escaping (Result<Response, HotspotHttpError>) -> Void
    ) {
        let parameters = NWParameters.tcp
        parameters.requiredInterfaceType = .wifi
        parameters.prohibitedInterfaceTypes = [.cellular]
        parameters.requiredLocalEndpoint = .hostPort(host: NWEndpoint.Host(localAddress), port: .any)
        let socket = NWConnection(host: NWEndpoint.Host(host), port: .http, using: parameters)
        self.init(socket: socket, head: head, body: body, progress: progress, canWrite: canWrite, completion: completion)
    }

    init(
        socket: HotspotSocket,
        head: Data,
        body: Data,
        progress: ((Double) -> Void)?,
        canWrite: @escaping () -> Bool,
        completion: @escaping (Result<Response, HotspotHttpError>) -> Void
    ) {
        self.connection = socket
        self.head = head
        self.body = body
        self.progress = progress
        self.canWrite = canWrite
        self.completion = completion
    }

    func start(timeoutMs: Int) {
        queue.async { self.startOnQueue(timeoutMs: timeoutMs) }
    }

    private func startOnQueue(timeoutMs: Int) {
        guard !finished else { return }
        guard canWrite() else {
            finish(.failure(HotspotHttpError(.cancelled)))
            return
        }
        let deadline = DispatchWorkItem { [weak self] in self?.finish(.failure(HotspotHttpError(.timeout))) }
        timeout = deadline
        queue.asyncAfter(deadline: .now() + .milliseconds(timeoutMs), execute: deadline)
        connection.start(queue: queue) { [weak self] state in
            guard let self = self, !self.finished else { return }
            switch state {
            case .ready:
                guard !self.receiving else { return }
                self.receiving = true
                self.receive()
                self.finalWriteSubmitted = self.body.isEmpty
                self.send(self.head) { self.sendBody(offset: 0) }
            case .waiting:
                // No route over the pinned interface and address: never wait for another one.
                self.finish(.failure(HotspotHttpError(.unavailable)))
            case .failed:
                // Buffered HTTP response bytes can arrive in the outstanding read
                // after a write or TCP failure. Let it settle the exchange.
                if !self.receiving { self.finish(.failure(HotspotHttpError(.unavailable))) }
            case .cancelled:
                self.finish(.failure(HotspotHttpError(.cancelled)))
            default:
                break
            }
        }
    }

    func cancel() {
        queue.async { self.finish(.failure(HotspotHttpError(.cancelled))) }
    }

    private func send(_ chunk: Data, then next: @escaping () -> Void) {
        guard !finished else { return }
        guard canWrite() else {
            finish(.failure(HotspotHttpError(.cancelled)))
            return
        }
        connection.write(chunk) { [weak self] error in
            guard let self = self, !self.finished, error == nil else { return }
            next()
        }
    }

    private func sendBody(offset: Int) {
        guard !finished else { return }
        guard offset < body.count else { return }
        let end = min(body.count, offset + Self.sendChunkBytes)
        finalWriteSubmitted = end == body.count
        send(body.subdata(in: offset..<end)) { [weak self] in
            guard let self = self else { return }
            self.progress?(Double(end) / Double(self.body.count))
            self.sendBody(offset: end)
        }
    }

    private func receive() {
        connection.read { [weak self] data, isComplete, error in
            guard let self = self, !self.finished else { return }
            guard self.canWrite() else {
                self.finish(.failure(HotspotHttpError(.cancelled)))
                return
            }
            if let data = data { self.received.append(data) }
            if self.received.count > Self.maxResponseBytes {
                self.finish(.failure(HotspotHttpError(.unavailable)))
                return
            }
            if let response = HotspotHttp.parse(self.received, complete: isComplete) {
                if (200...299).contains(response.status) && !self.finalWriteSubmitted {
                    self.finish(.failure(HotspotHttpError(.unavailable)))
                    return
                }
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
        guard data.count <= HotspotHttpExchange.maxResponseBytes else { return nil }
        let separator = Data("\r\n\r\n".utf8)
        guard let headerEnd = data.range(of: separator) else { return nil }
        guard let headerText = String(data: data.subdata(in: data.startIndex..<headerEnd.lowerBound), encoding: .isoLatin1)
        else { return nil }
        let lines = headerText.components(separatedBy: "\r\n")
        let statusParts = lines.first?.split(separator: " ") ?? []
        guard statusParts.count >= 2, statusParts[0].hasPrefix("HTTP/1."), let status = Int(statusParts[1]) else {
            return nil
        }
        // WLED rejects a locked update from its request headers, closes, and
        // may leave its error page incomplete while firmware bytes are in flight.
        if status == 401 || status == 403 { return .init(status: status, body: Data()) }
        var headers: [String: String] = [:]
        for line in lines.dropFirst() {
            guard let colon = line.firstIndex(of: ":") else { continue }
            let name = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
            headers[name] = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
        }
        let rest = data.subdata(in: headerEnd.upperBound..<data.endIndex)
        let body: Data
        if headers["transfer-encoding"]?.lowercased().contains("chunked") == true {
            guard let decoded = dechunk(rest) else { return nil }
            body = decoded
        } else if let lengthText = headers["content-length"] {
            guard !lengthText.isEmpty, lengthText.utf8.allSatisfy({ (48...57).contains($0) }),
                  let length = Int(lengthText), rest.count >= length else { return nil }
            body = rest.prefix(length)
        } else {
            guard complete else { return nil }
            body = rest
        }
        switch headers["content-encoding"]?.lowercased() {
        case nil, "identity":
            return .init(status: status, body: body)
        case "gzip":
            guard let decoded = gunzip(body) else { return nil }
            return .init(status: status, body: decoded)
        default:
            return nil
        }
    }

    /// WLED serves the update form gzipped even without Accept-Encoding. zlib
    /// validates the gzip wrapper, CRC and trailer before we expose its text.
    private static func gunzip(_ data: Data) -> Data? {
        var stream = z_stream()
        let initialized = inflateInit2_(&stream, MAX_WBITS + 16, ZLIB_VERSION, Int32(MemoryLayout<z_stream>.size))
        guard initialized == Z_OK else { return nil }
        defer { inflateEnd(&stream) }
        return data.withUnsafeBytes { input -> Data? in
            guard let bytes = input.bindMemory(to: UInt8.self).baseAddress else { return nil }
            stream.next_in = UnsafeMutablePointer(mutating: bytes)
            stream.avail_in = uInt(data.count)
            var decoded = Data()
            var buffer = [UInt8](repeating: 0, count: 16 * 1024)
            while true {
                let status = buffer.withUnsafeMutableBufferPointer { output -> Int32 in
                    stream.next_out = output.baseAddress
                    stream.avail_out = uInt(output.count)
                    return inflate(&stream, Z_NO_FLUSH)
                }
                let count = buffer.count - Int(stream.avail_out)
                guard count <= HotspotHttpExchange.maxResponseBytes - decoded.count else { return nil }
                decoded.append(contentsOf: buffer.prefix(count))
                if status == Z_STREAM_END { return stream.avail_in == 0 ? decoded : nil }
                guard status == Z_OK else { return nil }
            }
        }
    }

    /// The decoded body once the final zero-length chunk has arrived, else nil.
    static func dechunk(_ data: Data) -> Data? {
        var body = Data()
        var cursor = data.startIndex
        let lineEnd = Data("\r\n".utf8)
        while true {
            guard let sizeEnd = data.range(of: lineEnd, in: cursor..<data.endIndex) else { return nil }
            let sizeBytes = data[cursor..<sizeEnd.lowerBound].prefix { $0 != 59 }
            guard !sizeBytes.isEmpty,
                  sizeBytes.allSatisfy({ (48...57).contains($0) || (65...70).contains($0) || (97...102).contains($0) }),
                  let size = Int(String(decoding: sizeBytes, as: UTF8.self), radix: 16)
            else { return nil }
            let chunkStart = sizeEnd.upperBound
            if size == 0 {
                // WLED sends an empty trailer section. Also permit complete
                // trailer fields followed by a blank line.
                let trailers = data[chunkStart...]
                guard trailers.starts(with: lineEnd) || trailers.range(of: Data("\r\n\r\n".utf8)) != nil else { return nil }
                return body
            }
            let remaining = data.distance(from: chunkStart, to: data.endIndex)
            guard size <= remaining, remaining - size >= 2 else { return nil }
            let chunkEnd = data.index(chunkStart, offsetBy: size)
            guard data[chunkEnd...].starts(with: lineEnd) else { return nil }
            body.append(data.subdata(in: chunkStart..<chunkEnd))
            cursor = data.index(chunkEnd, offsetBy: 2)
        }
    }
}
