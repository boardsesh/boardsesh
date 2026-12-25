import Darwin
import Foundation

// No iCloud account is needed to check Foundation's queue contract.
private final class TestQuery: NSMetadataQuery {
    var finish = true
    var calls: [String] = []

    private func record(_ action: String) {
        precondition(operationQueue != nil && OperationQueue.current === operationQueue)
        calls.append(action)
    }

    override func start() -> Bool {
        record("start")
        if finish {
            operationQueue?.addOperation {
                NotificationCenter.default.post(name: .NSMetadataQueryDidFinishGathering, object: self)
            }
        }
        return true
    }

    override func disableUpdates() { record("disable") }
    override var results: [Any] {
        record("results")
        return []
    }
    override func stop() { record("stop") }
}

@main
enum AttemptFilesTests {
    private static func refused(_ operation: () throws -> Void) {
        do {
            try operation()
            preconditionFailure("unexpected access")
        } catch AttemptFailure.permission {
        } catch {
            preconditionFailure("wrong failure class")
        }
    }

    static func main() throws {
        let scratch = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: scratch) }
        let first = try AttemptFiles(owner: String(repeating: "a", count: 64), documents: scratch)
        let second = try AttemptFiles(owner: String(repeating: "2", count: 64), documents: scratch)
        refused { _ = try AttemptFiles(owner: "../user", documents: scratch) }
        let exclusion = try first.directory.resourceValues(forKeys: [.isExcludedFromBackupKey])
        // macOS can report false for a temporary folder even after it has written
        // the backup exclusion. Check the on-disk flag as well on this test host.
        let flag = "com.apple.metadata:com_apple_backup_excludeItem"
        let marked = getxattr(first.directory.path, flag, nil, 0, 0, 0) > 0
        precondition(exclusion.isExcludedFromBackup == true || marked)
        let id = UUID().uuidString
        let movie = first.directory.appendingPathComponent("\(id).mp4")
        try Data("abc".utf8).write(to: movie)
        let valid = try first.local(movie.absoluteString)
        precondition(valid.lastPathComponent == movie.lastPathComponent)
        let hash = try AttemptFiles.checksum(valid)
        precondition(hash == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        refused { _ = try second.local(movie.absoluteString) }
        refused { _ = try first.local(first.identity.absoluteString) }
        refused { _ = try first.local("https://example.com/test") }
        refused { _ = try first.local(first.directory.absoluteString + "%2e%2e/other") }
        let link = second.directory.appendingPathComponent("link")
        try FileManager.default.createSymbolicLink(at: link, withDestinationURL: movie)
        refused { _ = try second.local(link.absoluteString) }
        precondition(AttemptFiles.accepts("\(id).mp4"))
        precondition(AttemptFiles.accepts("\(id).1234567890123.json"))
        for invalid in ["../\(id).mp4", "\(id).json", "\(id)..json", "\(id).a.json", "attempts.db", "a.mp4"] {
            precondition(!AttemptFiles.accepts(invalid))
        }
        let quota = NSError(domain: NSCocoaErrorDomain, code: NSUbiquitousFileNotUploadedDueToQuotaError)
        precondition(AttemptFailure.classify(quota) == .full)
        precondition(AttemptFailure.classify(CocoaError(.fileReadNoPermission)) == .permission)
        let query = TestQuery()
        let listing = try AttemptMetadataSearch(query: query).gather(in: scratch, timeout: 2)
        precondition(listing.isEmpty && query.calls == ["start", "disable", "results", "stop"])
        let slow = TestQuery()
        slow.finish = false
        do {
            _ = try AttemptMetadataSearch(query: slow).gather(in: scratch, timeout: 0.01)
            preconditionFailure("unexpected successful query")
        } catch AttemptFailure.pending {
            precondition(slow.calls == ["start", "stop"])
        }
        print("Attempt file isolation, exclusion, digest, provider errors and metadata queue passed")
    }
}
