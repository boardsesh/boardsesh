import Foundation
import Network

// Compile this harness with the production HotspotHttp.swift and
// HotspotRequestRegistry.swift. Network callbacks run on the exchange's queue;
// writes deliberately remain pending until a test acknowledges or rejects them.
private final class ControlledSocket: HotspotSocket {
    private let started = DispatchSemaphore(value: 0)
    private var queue: DispatchQueue?
    private var state: ((NWConnection.State) -> Void)?
    private var pendingWrites: [(NWError?) -> Void] = []
    private var pendingRead: ((Data?, Bool, NWError?) -> Void)?
    private var writes: [Data] = []
    private var cancellations = 0
    private(set) var starts = 0

    func start(queue: DispatchQueue, onState: @escaping (NWConnection.State) -> Void) {
        self.queue = queue
        state = onState
        starts += 1
        started.signal()
    }

    func write(_ data: Data, completion: @escaping (NWError?) -> Void) {
        writes.append(data)
        pendingWrites.append(completion)
    }

    func read(completion: @escaping (Data?, Bool, NWError?) -> Void) {
        precondition(pendingRead == nil, "only one receive may be outstanding")
        pendingRead = completion
    }

    func cancel() { cancellations += 1 }

    func waitForStart() {
        precondition(started.wait(timeout: .now() + 5) == .success, "connection did not start")
    }

    func emit(_ nextState: NWConnection.State) {
        queue!.sync { state!(nextState) }
    }

    func finishWrite(error: NWError? = nil) {
        queue!.sync {
            precondition(!pendingWrites.isEmpty, "no pending send completion")
            pendingWrites.removeFirst()(error)
        }
    }

    func deliver(_ bytes: Data?, complete: Bool = false, error: NWError? = nil) {
        queue!.sync {
            guard let completion = pendingRead else { preconditionFailure("receive was not armed") }
            pendingRead = nil
            completion(bytes, complete, error)
        }
    }

    func snapshot() -> (writes: [Data], reading: Bool, cancellations: Int) {
        queue!.sync { (writes, pendingRead != nil, cancellations) }
    }
}

private final class Observations {
    private let lock = NSLock()
    private let completed = DispatchSemaphore(value: 0)
    private var results: [Result<HotspotHttpExchange.Response, HotspotHttpError>] = []
    private var fractions: [Double] = []

    func finish(_ result: Result<HotspotHttpExchange.Response, HotspotHttpError>) {
        lock.lock()
        results.append(result)
        lock.unlock()
        completed.signal()
    }

    func progress(_ fraction: Double) {
        lock.lock()
        fractions.append(fraction)
        lock.unlock()
    }

    func waitForCompletion() {
        precondition(completed.wait(timeout: .now() + 5) == .success, "exchange did not complete")
    }

    func snapshot() -> (results: [Result<HotspotHttpExchange.Response, HotspotHttpError>], progress: [Double]) {
        lock.lock()
        defer { lock.unlock() }
        return (results, fractions)
    }

    func expectStatus(_ status: Int) {
        let snapshot = snapshot()
        guard snapshot.results.count == 1, case .success(let response) = snapshot.results[0] else {
            preconditionFailure("expected exactly one HTTP \(status) response")
        }
        precondition(response.status == status, "unexpected HTTP status \(response.status)")
    }

    func expectFailure(_ failure: HotspotHttpExchange.Failure) {
        let snapshot = snapshot()
        guard snapshot.results.count == 1, case .failure(let error) = snapshot.results[0] else {
            preconditionFailure("expected exactly one \(failure) failure")
        }
        precondition(error.failure == failure, "unexpected failure \(error.failure)")
    }
}

@main enum HotspotHttpTests {
    private static func bytes(_ text: String) -> Data { Data(text.utf8) }

    private static func exchange(
        socket: ControlledSocket, observations: Observations, body: Data = Data(),
        canWrite: @escaping () -> Bool = { true }
    ) -> HotspotHttpExchange {
        HotspotHttpExchange(
            socket: socket,
            head: HotspotHttp.head(method: "POST", host: "4.3.2.1", path: "/update", headers: [], contentLength: body.count),
            body: body, progress: observations.progress, canWrite: canWrite, completion: observations.finish
        )
    }

    private static func registryLifecycle() {
        let registry = HotspotRequestRegistry()
        let cancelledBeforeAttach = registry.reserve()
        precondition(registry.contains(cancelledBeforeAttach))
        precondition(registry.remove(cancelledBeforeAttach) == nil)
        precondition(!registry.contains(cancelledBeforeAttach))
        precondition(!registry.attach(cancelledBeforeAttach) { preconditionFailure("retired request attached") })

        let active = registry.reserve()
        let pending = registry.reserve()
        var cancellations = 0
        precondition(registry.attach(active) { cancellations += 1 })
        precondition(!registry.attach(active) { preconditionFailure("duplicate request attached") })
        let released = registry.removeAll()
        precondition(released.count == 1 && cancellations == 0, "cancellation must run outside the owner lock")
        released.forEach { $0() }
        precondition(cancellations == 1 && !registry.contains(active) && !registry.contains(pending))
        precondition(!registry.attach(pending) { preconditionFailure("old join request attached") })

        let newJoin = registry.reserve()
        precondition(newJoin != active && newJoin != pending && newJoin != cancelledBeforeAttach)
        precondition(registry.remove(active) == nil && registry.contains(newJoin), "old completion erased new join")
        precondition(registry.attach(newJoin) { cancellations += 1 })
        registry.remove(newJoin)?()
        precondition(cancellations == 2 && registry.removeAll().isEmpty)
    }

    private static func framing() {
        let response = bytes("HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello")
        for length in 0..<response.count {
            precondition(HotspotHttp.parse(Data(response.prefix(length)), complete: false) == nil,
                         "fragmented response completed at byte \(length)")
        }
        precondition(HotspotHttp.parse(response, complete: false)?.body == bytes("hello"))
        precondition(HotspotHttp.parse(response + bytes("ignored"), complete: false)?.body == bytes("hello"))
        precondition(HotspotHttp.parse(bytes("HTTP/1.0 200 OK\r\n\r\nclosed"), complete: false) == nil)
        precondition(HotspotHttp.parse(bytes("HTTP/1.0 200 OK\r\n\r\nclosed"), complete: true)?.body == bytes("closed"))

        let chunked = bytes("HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n2;extension=1\r\nhe\r\n3\r\nllo\r\n0\r\n\r\n")
        for length in 0..<chunked.count {
            precondition(HotspotHttp.parse(Data(chunked.prefix(length)), complete: false) == nil,
                         "chunked response completed before terminal CRLF at byte \(length)")
        }
        precondition(HotspotHttp.parse(chunked, complete: false)?.body == bytes("hello"))
        precondition(HotspotHttp.dechunk(bytes("1\r\na\r\n0\r\nChecksum: test\r\n\r\n")) == bytes("a"))

        // Signed/overflowing sizes previously trapped while indexing Data or
        // adding the chunk delimiter length. Malformed delimiters must fail too.
        for invalid in ["-1\r\nx\r\n0\r\n\r\n", "+1\r\nx\r\n0\r\n\r\n", "7fffffffffffffff\r\n",
                        "FFFFFFFFFFFFFFFFFFFFFFFF\r\n", "400001\r\n", "1\r\naXX0\r\n\r\n",
                        "0\r\n", "0\r\nChecksum: incomplete\r\n"] {
            precondition(HotspotHttp.dechunk(bytes(invalid)) == nil, "accepted malformed chunk \(invalid)")
        }
        for length in ["-1", "+1", "no", "99999999999999999999999999", "4194305"] {
            precondition(HotspotHttp.parse(bytes("HTTP/1.1 200 OK\r\nContent-Length: \(length)\r\n\r\na"), complete: true) == nil)
        }
    }

    private static func multipart() {
        let file = Data([0, 255, 13, 10, 128])
        let prefix = bytes("--test-boundary\r\nContent-Disposition: form-data; name=\"update\"; filename=\"firmware.bin\"\r\nContent-Type: application/octet-stream\r\n\r\n")
        let payload = HotspotHttp.multipart(field: "update", file: file, boundary: "test-boundary")
        precondition(payload == prefix + file + bytes("\r\n--test-boundary--\r\n"), "firmware bytes or multipart framing changed")
        let head = HotspotHttp.head(method: "POST", host: "4.3.2.1", path: "/update?install=1",
                                    headers: [("Content-Type", "multipart/form-data; boundary=test-boundary")], contentLength: payload.count)
        precondition(head == bytes("POST /update?install=1 HTTP/1.1\r\nHost: 4.3.2.1\r\nConnection: close\r\nContent-Type: multipart/form-data; boundary=test-boundary\r\nContent-Length: \(payload.count)\r\n\r\n"))
    }

    private static func gzipResponses() throws {
        let fixtures = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("fixtures")
        let compressedForm = try Data(contentsOf: fixtures.appendingPathComponent("wled-update-form.html.gz"))
        func response(_ compressed: Data) -> Data {
            bytes("HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nContent-Length: \(compressed.count)\r\n\r\n") + compressed
        }
        guard let decoded = HotspotHttp.parse(response(compressedForm), complete: false) else {
            preconditionFailure("WLED's gzip update form was not decoded")
        }
        let form = String(decoding: decoded.body, as: UTF8.self)
        precondition(form.contains("action='./update'") && form.contains("multipart/form-data"),
                     "the real WLED update form would fail installer preflight")
        let chunked = bytes("HTTP/1.1 200 OK\r\nContent-Encoding: gzip\r\nTransfer-Encoding: chunked\r\n\r\n")
            + bytes("\(String(compressedForm.count, radix: 16))\r\n") + compressedForm + bytes("\r\n0\r\n\r\n")
        precondition(HotspotHttp.parse(chunked, complete: false)?.body == decoded.body,
                     "chunk framing must be removed before gzip decoding")
        let closed = bytes("HTTP/1.0 200 OK\r\nContent-Encoding: gzip\r\n\r\n") + compressedForm
        precondition(HotspotHttp.parse(closed, complete: false) == nil)
        precondition(HotspotHttp.parse(closed, complete: true)?.body == decoded.body)

        var badChecksum = compressedForm
        badChecksum[badChecksum.count - 8] ^= 1
        for invalid in [Data(), bytes("not gzip"), Data(compressedForm.dropLast()), badChecksum, compressedForm + bytes("junk")] {
            precondition(HotspotHttp.parse(response(invalid), complete: true) == nil,
                         "malformed gzip exposed unverified response text")
        }
        let tooLarge = try Data(contentsOf: fixtures.appendingPathComponent("over-limit.txt.gz"))
        precondition(tooLarge.count < HotspotHttpExchange.maxResponseBytes)
        precondition(HotspotHttp.parse(response(tooLarge), complete: true) == nil, "gzip exceeded the decoded response cap")

        // Exercise the same decode through the real asynchronous receive path.
        let socket = ControlledSocket()
        let observations = Observations()
        let request = exchange(socket: socket, observations: observations)
        request.start(timeoutMs: 5_000)
        socket.waitForStart()
        socket.emit(.ready)
        socket.finishWrite()
        let wire = response(compressedForm)
        socket.deliver(Data(wire.dropLast()))
        precondition(observations.snapshot().results.isEmpty)
        socket.deliver(Data(wire.suffix(1)))
        observations.waitForCompletion()
        observations.expectStatus(200)
        guard case .success(let received) = observations.snapshot().results[0] else { preconditionFailure() }
        precondition(received.body == decoded.body)
    }

    private static func earlyRefusal() {
        for status in [401, 403] {
            for writeFailsFirst in [false, true] {
                let socket = ControlledSocket()
                let observations = Observations()
                let request = exchange(socket: socket, observations: observations, body: Data(repeating: 1, count: 40_000))
                request.start(timeoutMs: 5_000)
                socket.waitForStart()
                socket.emit(.ready)
                precondition(socket.snapshot().reading, "response must be read before the upload finishes")
                socket.finishWrite() // headers accepted; first firmware chunk remains in flight
                precondition(socket.snapshot().writes.count == 2)
                socket.deliver(bytes("HTTP/1.1 \(status) Refused\r\nContent-Length: 900\r\n"))
                precondition(observations.snapshot().results.isEmpty, "partial headers completed early")
                if writeFailsFirst {
                    socket.finishWrite(error: .posix(.ECONNRESET))
                    socket.emit(.failed(.posix(.ECONNRESET)))
                    precondition(observations.snapshot().results.isEmpty, "write failure discarded buffered HTTP response")
                }
                // WLED can reject before sending the advertised error body.
                socket.deliver(bytes("\r\n"), complete: true, error: .posix(.ECONNRESET))
                observations.waitForCompletion()
                observations.expectStatus(status)
                if !writeFailsFirst { socket.finishWrite() }
                socket.emit(.cancelled)
                precondition(socket.snapshot().writes.count == 2 && socket.snapshot().cancellations == 1)
                precondition(observations.snapshot().progress.isEmpty, "late acknowledgement reported rejected upload progress")
                observations.expectStatus(status)
            }
        }
    }

    private static func uploadCompletion() {
        let socket = ControlledSocket()
        let observations = Observations()
        let file = Data(repeating: 255, count: 40_000)
        let request = exchange(socket: socket, observations: observations, body: file)
        request.start(timeoutMs: 5_000)
        socket.waitForStart()
        socket.emit(.ready)
        socket.emit(.ready) // duplicate state must not send the request twice
        socket.finishWrite()
        socket.finishWrite()
        socket.finishWrite()
        socket.finishWrite()
        let writes = socket.snapshot().writes
        precondition(writes.count == 4 && writes.dropFirst().reduce(Data(), +) == file)
        precondition(observations.snapshot().progress.last == 1)
        socket.deliver(bytes("HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nOK"))
        observations.waitForCompletion()
        observations.expectStatus(200)

        let prematureSocket = ControlledSocket()
        let prematureObservations = Observations()
        let premature = exchange(socket: prematureSocket, observations: prematureObservations, body: file)
        premature.start(timeoutMs: 5_000)
        prematureSocket.waitForStart()
        prematureSocket.emit(.ready)
        prematureSocket.deliver(bytes("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"))
        prematureObservations.waitForCompletion()
        prematureObservations.expectFailure(.unavailable)
        prematureSocket.finishWrite()
        precondition(prematureSocket.snapshot().writes.count == 1, "early success allowed unsent firmware")
    }

    private static func cancellationAndTimeout() {
        let socket = ControlledSocket()
        let observations = Observations()
        let request = exchange(socket: socket, observations: observations, body: Data(repeating: 1, count: 40_000))
        request.start(timeoutMs: 5_000)
        socket.waitForStart()
        socket.emit(.ready)
        socket.finishWrite()
        request.cancel()
        observations.waitForCompletion()
        observations.expectFailure(.cancelled)
        socket.finishWrite()
        socket.deliver(bytes("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"))
        socket.emit(.cancelled)
        observations.expectFailure(.cancelled)
        precondition(socket.snapshot().writes.count == 2 && observations.snapshot().progress.isEmpty)

        let deniedSocket = ControlledSocket()
        let deniedObservations = Observations()
        let denied = exchange(socket: deniedSocket, observations: deniedObservations, canWrite: { false })
        denied.start(timeoutMs: 5_000)
        deniedObservations.waitForCompletion()
        deniedObservations.expectFailure(.cancelled)
        precondition(deniedSocket.starts == 0, "retired reservation opened a connection")

        let releasedRegistry = HotspotRequestRegistry()
        let reserved = releasedRegistry.reserve()
        let releaseSocket = ControlledSocket()
        let releaseObservations = Observations()
        let release = exchange(socket: releaseSocket, observations: releaseObservations, body: Data(repeating: 1, count: 40_000),
                               canWrite: { releasedRegistry.contains(reserved) })
        release.start(timeoutMs: 5_000)
        releaseSocket.waitForStart()
        releaseSocket.emit(.ready)
        // The owner removes the reservation before its asynchronous cancel runs.
        _ = releasedRegistry.removeAll()
        releaseSocket.finishWrite()
        releaseObservations.waitForCompletion()
        releaseObservations.expectFailure(.cancelled)
        precondition(releaseSocket.snapshot().writes.count == 1, "released request sent a firmware chunk")

        let staleId = releasedRegistry.reserve()
        let staleSocket = ControlledSocket()
        let staleObservations = Observations()
        let stale = exchange(socket: staleSocket, observations: staleObservations,
                             canWrite: { releasedRegistry.contains(staleId) })
        stale.start(timeoutMs: 5_000)
        staleSocket.waitForStart()
        staleSocket.emit(.ready)
        staleSocket.finishWrite()
        _ = releasedRegistry.removeAll()
        staleSocket.deliver(bytes("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n"))
        staleObservations.waitForCompletion()
        staleObservations.expectFailure(.cancelled)

        let timeoutSocket = ControlledSocket()
        let timeoutObservations = Observations()
        let timeout = exchange(socket: timeoutSocket, observations: timeoutObservations)
        timeout.start(timeoutMs: 25)
        timeoutSocket.waitForStart()
        timeoutObservations.waitForCompletion()
        timeoutObservations.expectFailure(.timeout)
        precondition(timeoutSocket.snapshot().cancellations == 1)
    }

    static func main() throws {
        registryLifecycle()
        framing()
        multipart()
        try gzipResponses()
        earlyRefusal()
        uploadCompletion()
        cancellationAndTimeout()
        print("PASS hotspot HTTP framing, gzip, upload refusal, cancellation and reservation lifecycle")
    }
}
