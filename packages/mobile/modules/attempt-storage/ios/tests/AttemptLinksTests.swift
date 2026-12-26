import Foundation

@main
enum AttemptLinksTests {
    private static let manager = FileManager.default

    private static func fails(_ expected: AttemptFailure, line: UInt = #line, _ operation: () throws -> Void) {
        do {
            try operation()
            preconditionFailure("unexpected access", line: line)
        } catch { precondition(AttemptFailure.classify(error) == expected, "wrong failure class", line: line) }
    }

    private static func newId() -> String { UUID().uuidString.lowercased() }

    static func main() throws {
        let scratch = manager.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try manager.createDirectory(at: scratch, withIntermediateDirectories: true)
        defer { try? manager.removeItem(at: scratch) }
        testNames()
        for (name, test) in [
            ("account", testAccount), ("records", testRecords), ("versions", testVersions), ("waiting", testWaiting),
            ("stills", testStills), ("listing", testListing), ("symlinks", testSymlinks),
        ] as [(String, (AttemptFiles, TestHost) throws -> Void)] {
            let root = scratch.appendingPathComponent(name)
            let files = try AttemptFiles(owner: String(repeating: "a", count: 64), documents: root.appendingPathComponent("documents"))
            let host = TestHost(root.appendingPathComponent("icloud"))
            try test(files, host)
        }
        try testIndex(scratch)
        print("Attempt links names, account, versions, waiting, stills and listing passed")
    }

    private static func testNames() {
        let id = newId()
        precondition(LinkName("\(id).json") == .record && LinkName("\(id).12.jpg") == .still)
        for invalid in [
            "../\(id).json", "\(id).json\n", "\(id).1.json", "\(id).jpg", "\(id).a.jpg", "\(id).12345678901234567.jpg",
            "\(id).١.jpg", "\(id) 2.json", "\(id).mp4", "\(id.uppercased()).json", ".\(id).json.icloud", "a.json", "",
        ] { precondition(LinkName(invalid) == nil, invalid) }
        // Neither area can name a file of the other.
        for name in ["\(id).json", "\(id).12.jpg", "links"] { precondition(!AttemptFiles.accepts(name)) }
        for name in ["\(id).mp4", "\(id).12.json"] { precondition(LinkName(name) == nil) }
    }

    private static func testAccount(_ files: AttemptFiles, _ host: TestHost) throws {
        fails(.permission) { _ = try AttemptLinks(files, host: host) }
        // Being connected to personal storage is no consent for the list.
        let token = try NSKeyedArchiver.archivedData(withRootObject: TestAccount("first"), requiringSecureCoding: false)
        try token.write(to: files.identity)
        fails(.permission) { _ = try AttemptLinks(files, host: host) }
        let links = try AttemptLinks(files, host: host, connecting: true)
        precondition(links.folder.path.hasSuffix("/icloud/\(files.owner)/links"))
        _ = try AttemptLinks(files, host: host)

        host.account = TestAccount("second")
        fails(.permission) { _ = try AttemptLinks(files, host: host) }
        fails(.permission) { _ = try links.write("\(newId()).json", "{}", seen: []) }
        host.account = nil
        fails(.unavailable) { _ = try AttemptLinks(files, host: host, connecting: true) }
        host.account = TestAccount("first")
        let base = host.base
        host.base = nil
        fails(.unavailable) { _ = try AttemptLinks(files, host: host) }
        host.base = base

        let record = "\(newId()).json"
        let written = try AttemptLinks(files, host: host).write(record, "{}", seen: [])
        precondition(written)
        try AttemptLinks.disconnect(files)
        try AttemptLinks.disconnect(files)
        fails(.permission) { _ = try AttemptLinks(files, host: host) }
        precondition(manager.fileExists(atPath: files.identity.path))
        precondition(manager.fileExists(atPath: links.folder.appendingPathComponent(record).path))
        _ = try AttemptLinks(files, host: host, connecting: true)
        try manager.removeItem(at: files.identity)
        _ = try AttemptLinks(files, host: host)
    }

    private static func testRecords(_ files: AttemptFiles, _ host: TestHost) throws {
        let links = try AttemptLinks(files, host: host, connecting: true)
        let record = "\(newId()).json"
        let first = try links.write(record, "one", seen: [])
        // Asking again after a crash is no conflict with itself.
        let again = try links.write(record, "one", seen: [])
        let blind = try links.write(record, "two", seen: [])
        precondition(first && again && !blind)
        let seen = try versions(links, record)
        precondition(seen.map(\.text) == ["one"])
        let second = try links.write(record, "two", seen: seen.map(\.id))
        let late = try links.write(record, "three", seen: seen.map(\.id))
        let texts = try versions(links, record).map(\.text)
        precondition(second && !late && texts == ["two"])

        // Two edits made from the same version: one of them has to read again.
        let shared = "\(newId()).json"
        _ = try links.write(shared, "base", seen: [])
        let base = [AttemptLinks.digest(Data("base".utf8))], lock = NSLock()
        var winners = 0
        DispatchQueue.concurrentPerform(iterations: 8) { turn in
            guard (try? links.write(shared, "edit \(turn)", seen: base)) == true else { return }
            lock.lock()
            winners += 1
            lock.unlock()
        }
        precondition(winners == 1)

        fails(.transfer) { _ = try links.write(record, String(repeating: "x", count: 64 * 1024 + 1), seen: []) }
        fails(.transfer) { _ = try links.write(record, "", seen: []) }
        fails(.permission) { _ = try links.write("\(newId()).1.jpg", "x", seen: []) }
        fails(.permission) { _ = try links.read(["../\(record)"], within: 0) }

        // A record nobody can read still has an id, so it can be replaced.
        let url = links.folder.appendingPathComponent(record)
        for broken in [Data(repeating: 65, count: 64 * 1024 + 1), Data([0xff, 0xfe, 0xff])] {
            try broken.write(to: url)
            let unreadable = try versions(links, record)
            precondition(unreadable.count == 1 && unreadable[0].text == nil)
            let repaired = try links.write(record, "fixed", seen: unreadable.map(\.id))
            precondition(repaired)
        }

        // The climber emptied the app's iCloud storage.
        try manager.removeItem(at: links.folder.deletingLastPathComponent())
        let rebuilt = try links.write(record, "back", seen: [])
        precondition(rebuilt)

        // Another device's newer edit has to be read first.
        for presence in [LinkPresence.stale, .away] {
            host.away[record] = presence
            let over = try links.write(record, "over", seen: [AttemptLinks.digest(Data("back".utf8))])
            precondition(!over)
        }
    }

    private static func versions(_ links: AttemptLinks, _ name: String) throws -> [LinkContent] {
        let (records, pending) = try links.read([name], within: 0)
        precondition(records.count == 1 && records[0].name == name && pending.isEmpty)
        return records[0].versions
    }

    private static func addVersion(_ text: String, to url: URL) throws {
        let other = url.deletingLastPathComponent().appendingPathComponent("other")
        try Data(text.utf8).write(to: other)
        _ = try NSFileVersion.addOfItem(at: url, withContentsOf: other)
        try manager.removeItem(at: other)
    }

    private static func testVersions(_ files: AttemptFiles, _ host: TestHost) throws {
        let links = try AttemptLinks(files, host: host, connecting: true)
        let record = "\(newId()).json"
        let url = links.folder.appendingPathComponent(record)
        _ = try links.write(record, "mine", seen: [])
        try addVersion("iPad", to: url)
        let seen = try versions(links, record)
        precondition(seen.map(\.text) == ["mine", "iPad"])

        // Without every version JS could pick a winner that loses one.
        host.remoteVersions = true
        let partial = try links.read([record], within: 0)
        precondition(partial.records.isEmpty && partial.pending == [record])
        host.remoteVersions = false

        let won = try links.write(record, "winner", seen: seen.map(\.id))
        let kept = try versions(links, record).map(\.text)
        precondition(won && kept == ["winner", "iPad"])
        try addVersion("later", to: url)
        try links.settle(record, seen: seen.map(\.id))
        let left = try versions(links, record).map(\.text)
        precondition(left == ["winner", "later"])
        host.away[record] = .stale
        fails(.pending) { try links.settle(record, seen: []) }
    }

    private static func testWaiting(_ files: AttemptFiles, _ host: TestHost) throws {
        let links = try AttemptLinks(files, host: host, connecting: true)
        let names = (0..<300).map { _ in "\(newId()).json" }
        for name in names { _ = try links.write(name, name, seen: []) }
        let here = try links.read(names, within: 0)
        precondition(here.records.count == 300 && here.pending.isEmpty && host.fetched.isEmpty)

        for name in names { host.away[name] = .away }
        let gone = "\(newId()).json"
        let start = ProcessInfo.processInfo.systemUptime
        let all = try links.read(names + [gone], within: 30)
        precondition(all.records.count == 300 && all.pending == [gone])
        precondition(Set(host.fetched) == Set(names + [gone]) && host.fetched.count == 301)
        precondition(all.records.allSatisfy { $0.versions.map(\.text) == [$0.name] })
        precondition(ProcessInfo.processInfo.systemUptime - start < 25)

        // One total limit, and what is here does not wait for what isn't.
        host.arrivesOnFetch = false
        for name in names.prefix(200) { host.away[name] = .away }
        let slow = ProcessInfo.processInfo.systemUptime
        let some = try links.read(names, within: 0.5)
        precondition(some.records.count == 100 && Set(some.pending) == Set(names.prefix(200)))
        precondition(ProcessInfo.processInfo.systemUptime - slow < 15)
    }

    private static func testStills(_ files: AttemptFiles, _ host: TestHost) throws {
        let links = try AttemptLinks(files, host: host, connecting: true)
        let still = "\(newId()).3.jpg", missing = "\(newId()).3.jpg"
        let source = files.directory.appendingPathComponent("source.jpg")
        try Data("iPhone".utf8).write(to: source)
        try links.putStill(still, from: source)
        try Data("iPad".utf8).write(to: source)
        try links.putStill(still, from: source)
        let arrived = files.directory.appendingPathComponent("arrived.jpg")
        let other = files.directory.appendingPathComponent("other.jpg")
        let pending = try links.getStills([still: arrived, missing: other], within: 0)
        let contents = try String(contentsOf: arrived, encoding: .utf8)
        precondition(pending == [missing] && contents == "iPhone" && !manager.fileExists(atPath: other.path))
        fails(.transfer) { _ = try links.getStills([still: arrived], within: 0) }
        try Data(repeating: 1, count: 200 * 1024 + 1).write(to: source)
        fails(.transfer) { try links.putStill(missing, from: source) }
        fails(.permission) { try links.removeStill("\(newId()).json") }
        try links.removeStill(still)
        try links.removeStill(still)
        let left = try manager.contentsOfDirectory(atPath: links.folder.path)
        precondition(left.isEmpty)
    }

    private static func testListing(_ files: AttemptFiles, _ host: TestHost) throws {
        let links = try AttemptLinks(files, host: host, connecting: true)
        let mine = "\(newId()).json", remote = "\(newId()).json", still = "\(newId()).1.jpg"
        _ = try links.write(mine, "one", seen: [])
        try Data("x".utf8).write(to: links.folder.appendingPathComponent("stray.txt"))
        let quota = NSError(domain: NSCocoaErrorDomain, code: NSUbiquitousFileNotUploadedDueToQuotaError)
        let offline = NSError(domain: NSCocoaErrorDomain, code: NSUbiquitousFileUbiquityServerNotAvailable)
        let date = Date(timeIntervalSince1970: 1_700_000_000)
        host.indexed = [
            LinkFile(name: remote, changed: date, unsettled: true, uploadError: offline),
            LinkFile(name: still, changed: date, unsettled: true, uploadError: quota),
        ]
        let listing = try links.list()
        let found = Dictionary(uniqueKeysWithValues: listing.files.map { ($0.name, $0) })
        precondition(Set(found.keys) == [mine, remote, still] && listing.trouble == .full)
        precondition(found[remote]?.changed == date && found[remote]?.unsettled == true)
        precondition(found[still]?.unsettled == false && found[mine]?.unsettled == false)

        Thread.sleep(forTimeInterval: 0.02)
        _ = try links.write(mine, "two", seen: [AttemptLinks.digest(Data("one".utf8))])
        let after = try links.list().files.first { $0.name == mine }
        precondition(after!.changed > found[mine]!.changed)
        host.indexed = []
        let calm = try links.list()
        precondition(calm.trouble == nil && calm.files.map(\.name) == [mine])
    }

    private static func testSymlinks(_ files: AttemptFiles, _ host: TestHost) throws {
        let links = try AttemptLinks(files, host: host, connecting: true)
        let outside = host.base!.appendingPathComponent("outside")
        try manager.createDirectory(at: outside, withIntermediateDirectories: true)
        let secret = outside.appendingPathComponent("secret")
        try Data("secret".utf8).write(to: secret)
        let record = "\(newId()).json"
        try manager.createSymbolicLink(at: links.folder.appendingPathComponent(record), withDestinationURL: secret)
        fails(.permission) { _ = try links.read([record], within: 0) }
        fails(.permission) { _ = try links.write(record, "x", seen: []) }
        let listed = try links.list().files
        precondition(listed.isEmpty)
        try manager.removeItem(at: links.folder)
        try manager.createSymbolicLink(at: links.folder, withDestinationURL: outside)
        fails(.permission) { _ = try links.write("\(newId()).json", "x", seen: []) }
        fails(.permission) { _ = try links.list() }
        fails(.permission) { _ = try AttemptLinks(files, host: host, connecting: true) }
        let untouched = try manager.contentsOfDirectory(atPath: outside.path)
        precondition(untouched == ["secret"])
    }

    /// One query result, read the way each area reads it. The first is also what an older app does.
    private static func testIndex(_ scratch: URL) throws {
        let owner = scratch.appendingPathComponent("owner"), folder = owner.appendingPathComponent("links")
        try manager.createDirectory(at: folder, withIntermediateDirectories: true)
        let id = newId(), date = Date(timeIntervalSince1970: 5)
        func item(_ url: URL, _ more: [String: Any] = [:]) -> NSMetadataItem {
            TestItem(more.merging([NSMetadataItemURLKey: url, NSMetadataItemFSContentChangeDateKey: date]) { first, _ in first })
        }
        let items = [
            item(owner.appendingPathComponent("\(id).mp4")), item(owner.appendingPathComponent("\(id).12.json")), item(folder),
            item(folder.appendingPathComponent("\(id).json"), [NSMetadataUbiquitousItemHasUnresolvedConflictsKey: true]),
            item(folder.appendingPathComponent("\(id).12.jpg"), [
                NSMetadataUbiquitousItemDownloadingStatusKey: NSMetadataUbiquitousItemDownloadingStatusNotDownloaded,
            ]),
            item(folder.appendingPathComponent("\(id).12.json")),
        ]
        func query() -> TestQuery {
            let query = TestQuery()
            query.items = items
            return query
        }
        let old = try AttemptMetadataSearch(query: query()).gather(in: owner, timeout: 2)
        precondition(old == ["\(id).mp4", "\(id).12.json"])
        let new = try AttemptMetadataSearch(query: query()).gather(in: folder, timeout: 2, reading: ICloudLinksHost.file)
        precondition(new.map(\.name) == ["\(id).json", "\(id).12.jpg"] && new.map(\.unsettled) == [true, false])
        precondition(new.allSatisfy { $0.changed == date })
        let stale = ICloudLinksHost.file(TestItem([
            NSMetadataUbiquitousItemDownloadingStatusKey: NSMetadataUbiquitousItemDownloadingStatusDownloaded,
        ]), "\(id).json")
        precondition(stale?.unsettled == true)
    }
}
