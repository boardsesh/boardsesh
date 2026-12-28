import Foundation
import os

/// Reserve before the async bridge call so a dismissal can cancel even a queued request.
/// A new reservation supersedes any remaining work for the previous review.
final class EndingScanner: @unchecked Sendable {
    private let lock = NSLock()
    private var current: String?
    private var task: Task<[String: Double], Error>?
    /// The device of the read in progress, and whether the app moved under it.
    private var read = ScanRead()
    /// Which processor the next video is read on (`PoseCompute`), asked once as its read starts. On the main thread,
    /// with the start of the read, so it can't miss the app going to the background (`appEnteredBackground`).
    private let compute: @MainActor @Sendable () -> PoseCompute

    init(compute: @escaping @MainActor @Sendable () -> PoseCompute = { .automatic }) {
        self.compute = compute
    }

    /// On the main thread, when the app goes to the background. Stops a read whose processor Vision chose in front.
    func appEnteredBackground() {
        lock.lock()
        defer { lock.unlock() }
        if read.enteredBackground() { task?.cancel() }
    }

    private func began(_ token: String, on device: PoseCompute) {
        lock.lock()
        defer { lock.unlock() }
        if current == token { read.start(on: device) }
    }

    /// The bridge's answer for this token's read: the reading, which device read it, and whether the app moved.
    func result(for task: Task<[String: Double], Error>, token: String) async -> [String: Double] {
        let reading = await Self.result(for: task)
        let finished = (try? await task.value) != nil
        lock.lock()
        let isCurrent = current == token
        let seen = read
        lock.unlock()
        guard isCurrent else { return reading }
        // For the phone checks (Console.app): which processor read each video. Never the video or its rank.
        Self.log.info(
            "ending read device=\(seen.device?.code ?? -1, privacy: .public) moved=\(seen.movedAway, privacy: .public)")
        return seen.annotate(reading, finished: finished)
    }

    private static let log = Logger(subsystem: "com.boardsesh.app", category: "ending-scan")

    func reserve() -> String {
        lock.lock()
        defer { lock.unlock() }
        task?.cancel()
        task = nil
        // The next token starts with nothing known about its read: what the last one saw of the app is not its own.
        read = ScanRead()
        let token = UUID().uuidString
        current = token
        return token
    }

    func cancel(_ token: String) {
        lock.lock()
        defer { lock.unlock() }
        guard current == token else { return }
        task?.cancel()
        current = nil
        task = nil
    }

    /// An empty result is a completed read without a release. Skip a file that
    /// failed to decode, but pause the batch on a retryable Vision interruption.
    /// Never expose a provider message, file path or frame.
    static func result(for task: Task<[String: Double], Error>) async -> [String: Double] {
        do {
            return try await task.value
        } catch is CancellationError {
            return ["unavailable": 1]
        } catch PoseError.cooling(let sawPair) {
            var result = ["unavailable": 1.0, "cooling": 1.0]
            if sawPair { result["reviewOnlyInterrupted"] = 1 }
            return result
        } catch PoseError.interruptedAfterPair {
            return ["unavailable": 1, "reviewOnlyInterrupted": 1]
        } catch {
            return AttemptEnding.visionInterrupted(error) ? ["unavailable": 1] : ["unreadable": 1]
        }
    }

    func start(_ token: String, owner: String, id: String) -> Task<[String: Double], Error>? {
        start(token) { try await AttemptEnding.review(AttemptFiles(owner: owner), id: id) }
    }

    func start(
        _ token: String, operation: @escaping @Sendable () async throws -> [String: Double]
    ) -> Task<[String: Double], Error>? {
        lock.lock()
        defer { lock.unlock() }
        guard current == token, task == nil else { return nil }
        let compute = self.compute
        read = ScanRead()
        let next = Task.detached(priority: .utility) { [self] in
            try Task.checkCancellation()
            let device = await MainActor.run {
                let device = compute()
                self.began(token, on: device)
                return device
            }
            let result = try await PoseCompute.$current.withValue(device) { try await operation() }
            try Task.checkCancellation()
            return result
        }
        task = next
        return next
    }
}
