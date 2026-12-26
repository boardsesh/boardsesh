import CryptoKit
import Foundation

/// `<uuid>.json` is a record that changes, `<uuid>.<digits>.jpg` a still that never does.
enum LinkName {
    case record, still

    // Lower case only: two spellings of one id would be two files.
    private static let id = "[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}"

    init?(_ name: String) {
        func matches(_ ending: String) -> Bool {
            name.range(of: "\\A\(Self.id)\(ending)\\z", options: .regularExpression) != nil
        }
        if matches("\\.json") { self = .record } else if matches("\\.[0-9]{1,16}\\.jpg") { self = .still } else { return nil }
    }

    var limit: Int { self == .record ? 64 * 1024 : 200 * 1024 }
}

struct LinkContent {
    let id: String
    /// Null when it can't be a record: too big, or not text.
    let text: String?
}

/// The list of linked videos in the climber's own iCloud. Kept apart from AttemptCloud:
/// its own folder, its own mark, and files that are small enough to stay on the device.
struct AttemptLinks {
    let folder: URL
    private let host: LinksHost
    private let identity: NSObjectProtocol
    private let manager = FileManager.default

    static func mark(_ files: AttemptFiles) -> URL {
        files.identity.deletingLastPathComponent().appendingPathComponent(".icloud-links-\(files.owner)")
    }

    static func disconnect(_ files: AttemptFiles) throws {
        let mark = mark(files)
        if FileManager.default.fileExists(atPath: mark.path) { try FileManager.default.removeItem(at: mark) }
    }

    init(_ files: AttemptFiles, host: LinksHost = ICloudLinksHost(), connecting: Bool = false) throws {
        self.host = host
        guard let token = host.token else { throw AttemptFailure.unavailable }
        identity = token
        let mark = Self.mark(files)
        if !connecting {
            // Never adopt a different Apple Account on a background retry.
            guard let archive = try? Data(contentsOf: mark),
                  let previous = try? NSKeyedUnarchiver.unarchivedObject(
                    ofClasses: [type(of: token as AnyObject)], from: archive
                  ), token.isEqual(previous) else { throw AttemptFailure.permission }
        }
        guard let base = host.container() else { throw AttemptFailure.unavailable }
        folder = base.appendingPathComponent(files.owner, isDirectory: true)
            .appendingPathComponent("links", isDirectory: true)
        try checkIdentity()
        if connecting {
            try prepareFolder()
            let archive = try NSKeyedArchiver.archivedData(withRootObject: token, requiringSecureCoding: false)
            try archive.write(to: mark, options: .atomic)
        }
    }

    private func checkIdentity() throws {
        guard identity.isEqual(host.token) else { throw AttemptFailure.permission }
    }

    private func refuseSymlinks(_ urls: [URL]) throws {
        for var url in urls {
            url.removeAllCachedResourceValues()
            if (try? url.resourceValues(forKeys: [.isSymbolicLinkKey]))?.isSymbolicLink == true { throw AttemptFailure.permission }
        }
    }

    // The climber can empty the app's iCloud storage in Settings at any time.
    private func prepareFolder() throws {
        try refuseSymlinks([folder.deletingLastPathComponent(), folder])
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    private func remote(_ name: String, _ kind: LinkName) throws -> URL {
        guard LinkName(name) == kind else { throw AttemptFailure.permission }
        let url = folder.appendingPathComponent(name)
        try refuseSymlinks([folder.deletingLastPathComponent(), folder, url])
        return url
    }

    private func coordinate(_ url: URL, writing: NSFileCoordinator.WritingOptions? = nil,
                            within seconds: TimeInterval = 5, operation: (URL) throws -> Void) throws {
        let coordinator = NSFileCoordinator()
        // iCloud can hold a coordinated file for as long as a download takes.
        let limit = DispatchWorkItem { coordinator.cancel() }
        DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + seconds, execute: limit)
        defer { limit.cancel() }
        var refusal: NSError?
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
                coordinator.coordinate(writingItemAt: url, options: writing, error: &refusal, byAccessor: accessor)
            } else {
                coordinator.coordinate(readingItemAt: url, options: [], error: &refusal, byAccessor: accessor)
            }
        }
        if let refusal { throw refusal.code == NSUserCancelledError ? AttemptFailure.pending : refusal }
        guard let result else { throw AttemptFailure.pending }
        try result.get()
    }

    private func bytes(_ url: URL, _ kind: LinkName) throws -> Data? {
        var fresh = url
        fresh.removeAllCachedResourceValues()
        let properties = try fresh.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard properties.isRegularFile == true, properties.isSymbolicLink != true else { throw AttemptFailure.permission }
        guard (properties.fileSize ?? .max) <= kind.limit else { return nil }
        return try Data(contentsOf: url)
    }

    static func digest(_ bytes: Data) -> String {
        SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }

    private func content(_ url: URL) throws -> LinkContent {
        guard let bytes = try bytes(url, .record) else {
            return LinkContent(id: try AttemptFiles.checksum(url), text: nil)
        }
        return LinkContent(id: Self.digest(bytes), text: String(data: bytes, encoding: .utf8))
    }

    func list() throws -> (files: [LinkFile], trouble: AttemptFailure?) {
        let index = try host.index(folder)
        try checkIdentity()
        try refuseSymlinks([folder.deletingLastPathComponent(), folder])
        var found = Dictionary(index.map { ($0.name, $0) }) { first, _ in first }
        // The index runs behind on what this device wrote a moment ago.
        let keys: Set<URLResourceKey> = [
            .contentModificationDateKey, .isRegularFileKey, .ubiquitousItemHasUnresolvedConflictsKey,
        ]
        for url in (try? manager.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys))) ?? [] {
            let name = url.lastPathComponent
            guard LinkName(name) != nil, let properties = try? url.resourceValues(forKeys: keys) else { continue }
            guard properties.isRegularFile == true else {
                found[name] = nil
                continue
            }
            var file = found[name] ?? LinkFile(name: name, changed: .distantPast, unsettled: false)
            file.changed = properties.contentModificationDate ?? file.changed
            file.unsettled = file.unsettled || properties.ubiquitousItemHasUnresolvedConflicts == true
            found[name] = file
        }
        // Any version of a still will do.
        for (name, file) in found where file.unsettled && LinkName(name) == .still { found[name]?.unsettled = false }
        let troubles = found.values.compactMap(\.uploadError).map(AttemptFailure.classify)
        return (Array(found.values), troubles.contains(.full) ? .full : troubles.first)
    }

    /// Takes what is here at once and waits for the rest together. Answers the names that did not come.
    private func arrive(_ names: [String], _ kind: LinkName, within seconds: TimeInterval,
                        take: (String, URL) throws -> Void) throws -> [String] {
        let start = ProcessInfo.processInfo.systemUptime
        let deadline = start + min(max(seconds, 0), 30)
        var waiting = try names.map { ($0, try remote($0, kind)) }
        var lost: [String] = []
        var asked = false
        while true {
            waiting = try waiting.filter { name, url in
                let presence = try? host.presence(url)
                if presence == .here {
                    // Reading is quick, unless iCloud holds on to every file.
                    guard ProcessInfo.processInfo.systemUptime < deadline + 10 else {
                        lost.append(name)
                        return false
                    }
                    do { try take(name, url) } catch {
                        let failure = AttemptFailure.classify(error)
                        if failure == .permission || failure == .full { throw failure }
                        // One bad file must not hold back the others.
                        lost.append(name)
                    }
                    return false
                }
                // The error of an earlier download can linger for a moment after asking again.
                let failed = asked
                    ? presence == nil && ProcessInfo.processInfo.systemUptime > start + 1
                    : (try? host.fetch(url)) == nil
                if failed { lost.append(name) }
                return !failed
            }
            asked = true
            let left = deadline - ProcessInfo.processInfo.systemUptime
            guard !waiting.isEmpty, left > 0 else { break }
            Thread.sleep(forTimeInterval: min(0.25, left))
            try checkIdentity()
        }
        return lost + waiting.map(\.0)
    }

    /// The current version first. A record counts as arrived only with every other version iCloud kept.
    func read(_ names: [String], within seconds: TimeInterval)
        throws -> (records: [(name: String, versions: [LinkContent])], pending: [String]) {
        var records: [(name: String, versions: [LinkContent])] = []
        let pending = try arrive(names, .record, within: seconds) { name, url in
            // Coordinating a version brings it in. Whether that worked is checked below.
            for version in host.conflicts(url) where !version.local {
                try? coordinate(version.url, within: 2) { _ in }
            }
            var versions: [LinkContent] = []
            try coordinate(url) { current in
                versions = [try content(current)]
                for version in host.conflicts(url) {
                    guard version.local else { throw AttemptFailure.pending }
                    versions.append(try content(version.url))
                }
            }
            records.append((name, versions))
        }
        return (records, pending)
    }

    /// False when the record is no longer one of the versions in `seen`: writing would lose the other one.
    func write(_ name: String, _ text: String, seen: [String]) throws -> Bool {
        let target = try remote(name, .record)
        let bytes = Data(text.utf8)
        guard !bytes.isEmpty, bytes.count <= LinkName.record.limit else { throw AttemptFailure.transfer }
        let presence = try host.presence(target)
        guard presence == .here || presence == .missing else { return false }
        try prepareFolder()
        var written = false
        try coordinate(target, writing: .forReplacing) { destination in
            if manager.fileExists(atPath: destination.path) {
                let current = try content(destination).id
                written = current == Self.digest(bytes)
                guard !written, seen.contains(current) else { return }
            }
            try bytes.write(to: destination, options: .atomic)
            written = true
        }
        return written
    }

    /// Removes the other versions JS has read. One that came in since stays for the next read.
    func settle(_ name: String, seen: [String]) throws {
        let target = try remote(name, .record)
        guard try host.presence(target) == .here else { throw AttemptFailure.pending }
        try coordinate(target, writing: []) { _ in
            for version in host.conflicts(target) where version.local {
                if seen.contains(try content(version.url).id) { try version.settle() }
            }
        }
    }

    /// The first still under a name stays. The other device may have made its own from the same video.
    func putStill(_ name: String, from source: URL) throws {
        let target = try remote(name, .still)
        guard let bytes = try bytes(source, .still), !bytes.isEmpty else { throw AttemptFailure.transfer }
        guard try host.presence(target) == .missing else { return }
        try prepareFolder()
        try coordinate(target, writing: .forReplacing) { destination in
            guard !manager.fileExists(atPath: destination.path) else { return }
            try bytes.write(to: destination, options: .atomic)
        }
    }

    /// Each destination has to be new. Answers the names that did not come.
    func getStills(_ destinations: [String: URL], within seconds: TimeInterval) throws -> [String] {
        guard destinations.values.allSatisfy({ !manager.fileExists(atPath: $0.path) }) else { throw AttemptFailure.transfer }
        return try arrive(Array(destinations.keys), .still, within: seconds) { name, url in
            try coordinate(url) { source in
                guard let bytes = try bytes(source, .still), let destination = destinations[name]
                else { throw AttemptFailure.transfer }
                try bytes.write(to: destination, options: .atomic)
            }
        }
    }

    func removeStill(_ name: String) throws {
        let target = try remote(name, .still)
        guard try host.presence(target) != .missing else { return }
        do {
            try coordinate(target, writing: .forDeleting) { try manager.removeItem(at: $0) }
        } catch CocoaError.fileNoSuchFile, CocoaError.fileReadNoSuchFile {
            // The other device was first.
        }
    }
}
