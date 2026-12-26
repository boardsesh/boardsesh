import Foundation

/// One immutable file per clip and one per association revision. The private iCloud
/// data scope keeps implementation files out of the user-editable Documents folder.
struct AttemptCloud {
    let files: AttemptFiles
    let folder: URL
    private let manager = FileManager.default
    private let identity: NSObjectProtocol

    init(_ files: AttemptFiles, connecting: Bool = false) throws {
        self.files = files
        guard let token = manager.ubiquityIdentityToken else { throw AttemptFailure.unavailable }
        identity = token
        if !connecting {
            // The token lives outside the area addressable by any transfer. Never
            // adopt a different signed-in Apple account on a background retry.
            guard let archive = try? Data(contentsOf: files.identity),
                  let previous = try? NSKeyedUnarchiver.unarchivedObject(
                    ofClasses: [type(of: token as AnyObject)], from: archive
                  ), token.isEqual(previous) else { throw AttemptFailure.permission }
        }
        guard let base = manager.url(forUbiquityContainerIdentifier: "iCloud.com.boardsesh.app")
        else { throw AttemptFailure.unavailable }
        folder = base.appendingPathComponent(files.owner, isDirectory: true)
        try checkIdentity()
        if connecting {
            try manager.createDirectory(at: folder, withIntermediateDirectories: true)
            let archive = try NSKeyedArchiver.archivedData(withRootObject: token, requiringSecureCoding: false)
            try archive.write(to: files.identity, options: .atomic)
        }
    }

    private func checkIdentity() throws {
        guard identity.isEqual(manager.ubiquityIdentityToken) else { throw AttemptFailure.permission }
    }

    private func remote(_ name: String) throws -> URL {
        guard AttemptFiles.accepts(name) else { throw AttemptFailure.permission }
        let url = folder.appendingPathComponent(name)
        guard url.resolvingSymlinksInPath().deletingLastPathComponent().path == folder.resolvingSymlinksInPath().path,
              (try? folder.resourceValues(forKeys: [.isSymbolicLinkKey]))?.isSymbolicLink != true
        else { throw AttemptFailure.permission }
        return url
    }

    // A different accessor URL means the document moved under us. Never follow it
    // outside the selected account. Don't inspect upload state inside a coordinator.
    private func coordinate(_ url: URL, writing: NSFileCoordinator.WritingOptions? = nil,
                            operation: (URL) throws -> Void) throws {
        let coordinator = NSFileCoordinator()
        var coordinationError: NSError?
        var result: Result<Void, Error>?
        withoutActuallyEscaping(operation) { operation in
            let accessor: (URL) -> Void = { target in
                result = Result {
                    try checkIdentity()
                    guard target.standardizedFileURL.path == url.standardizedFileURL.path else {
                        throw AttemptFailure.permission
                    }
                    try operation(target)
                }
            }
            if let writing {
                coordinator.coordinate(writingItemAt: url, options: writing, error: &coordinationError, byAccessor: accessor)
            } else {
                coordinator.coordinate(readingItemAt: url, options: [], error: &coordinationError, byAccessor: accessor)
            }
        }
        if let coordinationError { throw coordinationError }
        guard let result else { throw AttemptFailure.transfer }
        try result.get()
    }

    private func uploaded(_ url: URL) throws -> Bool {
        let properties = try url.resourceValues(forKeys: [
            .ubiquitousItemIsUploadedKey, .ubiquitousItemUploadingErrorKey, .ubiquitousItemHasUnresolvedConflictsKey,
        ])
        if let error = properties.ubiquitousItemUploadingError { throw error }
        if properties.ubiquitousItemHasUnresolvedConflicts == true { throw AttemptFailure.transfer }
        return properties.ubiquitousItemIsUploaded == true
    }

    func put(_ name: String, from source: URL) throws {
        let target = try remote(name)
        // A previous put may already have evicted the movie while its manifest was pending.
        if manager.isUbiquitousItem(at: target) { try download(target) }
        try coordinate(target, writing: []) { destination in
            if manager.fileExists(atPath: destination.path) || manager.isUbiquitousItem(at: destination) {
                guard try AttemptFiles.checksum(destination) == AttemptFiles.checksum(source)
                else { throw AttemptFailure.transfer }
                return
            }
            // A killed transfer may strand a partial copy. Leave it in the OS's
            // backup-excluded temporary directory, never in the permanent archive.
            let stage = manager.temporaryDirectory.appendingPathComponent(".attempt-upload-\(UUID().uuidString)")
            defer { try? manager.removeItem(at: stage) }
            try manager.copyItem(at: source, to: stage)
            try manager.moveItem(at: stage, to: destination)
        }
        try wait(target, until: uploaded)
        // Best effort. iCloud owns this cache, the archive still has its own copy.
        try? manager.evictUbiquitousItem(at: target)
    }

    private func wait(_ url: URL, until ready: (URL) throws -> Bool) throws {
        // Background worker only. A later foreground sync retries long transfers.
        let deadline = ProcessInfo.processInfo.systemUptime + 10
        var fresh = url
        while true {
            fresh.removeAllCachedResourceValues()
            if try ready(fresh) { return }
            guard ProcessInfo.processInfo.systemUptime < deadline else { throw AttemptFailure.pending }
            Thread.sleep(forTimeInterval: 0.25)
            try checkIdentity()
        }
    }

    private func download(_ source: URL) throws {
        try manager.startDownloadingUbiquitousItem(at: source)
        try wait(source) { fresh in
            let state = try fresh.resourceValues(forKeys: [
                .ubiquitousItemDownloadingStatusKey, .ubiquitousItemDownloadingErrorKey,
            ])
            if let error = state.ubiquitousItemDownloadingError { throw error }
            return state.ubiquitousItemDownloadingStatus == .current
        }
    }

    func get(_ name: String, to destination: URL) throws {
        let source = try remote(name)
        try download(source)
        try coordinate(source) { url in
            let properties = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
            guard properties.isRegularFile == true, properties.isSymbolicLink != true,
                  !name.hasSuffix(".json") || (properties.fileSize ?? .max) <= 64 * 1024
            else { throw AttemptFailure.transfer }
            try manager.copyItem(at: url, to: destination)
        }
        try? manager.evictUbiquitousItem(at: source)
    }

    func remove(_ name: String) throws {
        let target = try remote(name)
        do {
            try coordinate(target, writing: .forDeleting) { url in
                try manager.removeItem(at: url)
            }
        } catch CocoaError.fileNoSuchFile, CocoaError.fileReadNoSuchFile {
            // A cancelled transfer may never have created the document.
            try checkIdentity()
        }
    }

    func list() throws -> [String] {
        // Directory enumeration misses placeholders on a replacement device.
        let names = try AttemptMetadataSearch().gather(in: folder)
        try checkIdentity()
        return names
    }
}

/// The synchronous transfer worker waits outside the query queue, leaving it
/// free to deliver the gathering notification. Start, snapshot and stop all run
/// on the query's serial operation queue. Each search is used only once.
final class AttemptMetadataSearch: @unchecked Sendable {
    private let query: NSMetadataQuery
    private let queue = OperationQueue()
    private var started = false

    init(query: NSMetadataQuery = NSMetadataQuery()) {
        self.query = query
        queue.maxConcurrentOperationCount = 1
        query.operationQueue = queue
        query.searchScopes = [NSMetadataQueryUbiquitousDataScope]
        query.predicate = NSPredicate(format: "%K LIKE '*'", NSMetadataItemFSNameKey)
    }

    func gather(in folder: URL, timeout: TimeInterval = 20) throws -> [String] {
        try gather(in: folder, timeout: timeout) { _, name in AttemptFiles.accepts(name) ? name : nil }
    }

    /// Only files directly in `folder`, never those of a folder inside it.
    func gather<Entry>(in folder: URL, timeout: TimeInterval = 20,
                       reading: @escaping (NSMetadataItem, String) -> Entry?) throws -> [Entry] {
        let entries = Gathered<Entry>()
        let finished = DispatchSemaphore(value: 0)
        let center = NotificationCenter.default
        let observer = center.addObserver(forName: .NSMetadataQueryDidFinishGathering, object: query, queue: nil) { _ in
            finished.signal()
        }
        defer { center.removeObserver(observer) }
        // The operation barriers also synchronize access to started and entries.
        queue.addOperations([BlockOperation { self.started = self.query.start() }], waitUntilFinished: true)
        guard started else { throw AttemptFailure.unavailable }
        let gathered = finished.wait(timeout: .now() + timeout) == .success
        let parent = folder.resolvingSymlinksInPath().path
        let snapshot = BlockOperation {
            defer { self.query.stop() }
            guard gathered else { return }
            self.query.disableUpdates()
            entries.found = self.query.results.compactMap { result in
                guard let item = result as? NSMetadataItem,
                      let url = item.value(forAttribute: NSMetadataItemURLKey) as? URL,
                      url.deletingLastPathComponent().resolvingSymlinksInPath().path == parent
                else { return nil }
                return reading(item, url.lastPathComponent)
            }
        }
        queue.addOperations([snapshot], waitUntilFinished: true)
        guard gathered else { throw AttemptFailure.pending }
        return entries.found
    }
}

private final class Gathered<Entry>: @unchecked Sendable {
    var found: [Entry] = []
}
