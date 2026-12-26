import Foundation
import Vision

/// Reserve before the async bridge call so a dismissal can cancel even a queued request.
/// A new reservation supersedes any remaining work for the previous review.
final class EndingScanner: @unchecked Sendable {
    private let lock = NSLock()
    private var current: String?
    private var task: Task<[String: Double], Error>?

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

    /// An empty result means manual review. A failed Vision request must not
    /// advance the batch or expose a provider message, file path or frame.
    static func result(for task: Task<[String: Double], Error>) async -> [String: Double] {
        do {
            return try await task.value
        } catch is CancellationError {
            return ["unavailable": 1]
        } catch {
            let failure = error as NSError
            guard failure.domain == VNErrorDomain else { return [:] }
            switch VNErrorCode(rawValue: failure.code) {
            case .invalidImage, .invalidFormat: return [:]
            default: return ["unavailable": 1]
            }
        }
    }

    func start(_ token: String, owner: String, id: String) -> Task<[String: Double], Error>? {
        lock.lock()
        defer { lock.unlock() }
        guard current == token, task == nil else { return nil }
        let next = Task.detached(priority: .utility) {
            try Task.checkCancellation()
            let result = try await AttemptEnding.review(AttemptFiles(owner: owner), id: id)
            try Task.checkCancellation()
            return result
        }
        task = next
        return next
    }
}
