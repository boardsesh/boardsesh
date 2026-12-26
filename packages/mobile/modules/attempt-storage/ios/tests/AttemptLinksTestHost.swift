import Foundation

@objc(TestAppleAccount)
final class TestAccount: NSObject, NSSecureCoding {
    static let supportsSecureCoding = true
    let name: String
    init(_ name: String) { self.name = name }
    required init?(coder: NSCoder) { name = coder.decodeObject(of: NSString.self, forKey: "name") as String? ?? "" }
    func encode(with coder: NSCoder) { coder.encode(name as NSString, forKey: "name") }
    override func isEqual(_ other: Any?) -> Bool { (other as? TestAccount)?.name == name }
}

/// A folder on this Mac in place of iCloud. The versions are real NSFileVersions.
final class TestHost: LinksHost {
    var account: TestAccount? = TestAccount("first")
    var base: URL?
    var away: [String: LinkPresence] = [:]
    var arrivesOnFetch = true
    var fetched: [String] = []
    var remoteVersions = false
    var indexed: [LinkFile] = []

    init(_ base: URL) { self.base = base }
    var token: NSObjectProtocol? { account }
    func container() -> URL? { base }
    func presence(_ url: URL) throws -> LinkPresence {
        away[url.lastPathComponent] ?? (FileManager.default.fileExists(atPath: url.path) ? .here : .missing)
    }
    func fetch(_ url: URL) throws {
        fetched.append(url.lastPathComponent)
        guard try presence(url) != .missing else { throw CocoaError(.fileNoSuchFile) }
        if arrivesOnFetch { away[url.lastPathComponent] = nil }
    }
    func conflicts(_ url: URL) -> [LinkVersion] {
        (NSFileVersion.otherVersionsOfItem(at: url) ?? []).map {
            let version = ICloudLinksHost.version($0)
            return LinkVersion(url: version.url, local: !remoteVersions, settle: version.settle)
        }
    }
    func index(_ folder: URL) throws -> [LinkFile] { indexed }
}

final class TestItem: NSMetadataItem {
    private let values: [String: Any]
    init(_ values: [String: Any]) {
        self.values = values
        super.init()
    }
    override func value(forAttribute key: String) -> Any? { values[key] }
}

final class TestQuery: NSMetadataQuery {
    var items: [NSMetadataItem] = []
    override func start() -> Bool {
        operationQueue?.addOperation {
            NotificationCenter.default.post(name: .NSMetadataQueryDidFinishGathering, object: self)
        }
        return true
    }
    override func disableUpdates() {}
    override var results: [Any] { items }
    override func stop() {}
}
