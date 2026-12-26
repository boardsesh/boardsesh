import Foundation

/// The library's ids of the videos in every open pick. Between the picker's module and the library's.
final class PickedIds: @unchecked Sendable {
    static let shared = PickedIds()

    private let lock = NSLock()
    private var jobs: [String: [String?]] = [:]

    func keep(_ ids: [String?], job: String) {
        lock.withLock { jobs[job] = ids }
    }

    func of(job: String) -> [String?]? {
        lock.withLock { jobs[job] }
    }

    func forget(jobs gone: some Sequence<String>) {
        lock.withLock { gone.forEach { jobs[$0] = nil } }
    }
}
