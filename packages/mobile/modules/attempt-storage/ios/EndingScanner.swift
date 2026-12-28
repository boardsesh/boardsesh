import Foundation

/// Reserve before the async bridge call so a dismissal can cancel even a queued request.
/// A new reservation supersedes any remaining work for the previous review.
final class EndingScanner: @unchecked Sendable {
    private let lock = NSLock()
    private var current: String?
    private var task: Task<[String: Double], Error>?
    /// Which processor the next video is read on (`PoseCompute`), asked once as its read starts.
    private let compute: @Sendable () async -> PoseCompute

    init(compute: @escaping @Sendable () async -> PoseCompute = { .automatic }) {
        self.compute = compute
    }

    func reserve() -> String {
        lock.lock()
        defer { lock.unlock() }
        task?.cancel()
        task = nil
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
        let next = Task.detached(priority: .utility) {
            try Task.checkCancellation()
            let device = await compute()
            let result = try await PoseCompute.$current.withValue(device) { try await operation() }
            try Task.checkCancellation()
            return result
        }
        task = next
        return next
    }
}
