import Foundation

enum LinkPresence {
    /// On this device, as new as iCloud knows it.
    case here
    /// On this device, while iCloud has a newer one.
    case stale
    /// Only in iCloud.
    case away
    case missing
}

struct LinkVersion {
    let url: URL
    let local: Bool
    let settle: () throws -> Void
}

struct LinkFile {
    let name: String
    var changed: Date
    var unsettled: Bool
    var uploadError: Error?
}

/// Everything that needs an Apple Account, so the rules in AttemptLinks run in tests without one.
protocol LinksHost {
    var token: NSObjectProtocol? { get }
    func container() -> URL?
    func presence(_ url: URL) throws -> LinkPresence
    func fetch(_ url: URL) throws
    func conflicts(_ url: URL) -> [LinkVersion]
    /// What iCloud knows is in the folder, also when it isn't on this device.
    func index(_ folder: URL) throws -> [LinkFile]
}

struct ICloudLinksHost: LinksHost {
    private let manager = FileManager.default

    var token: NSObjectProtocol? { manager.ubiquityIdentityToken }

    func container() -> URL? { manager.url(forUbiquityContainerIdentifier: "iCloud.com.boardsesh.app") }

    func presence(_ url: URL) throws -> LinkPresence {
        var fresh = url
        fresh.removeAllCachedResourceValues()
        let state: URLResourceValues
        do {
            state = try fresh.resourceValues(forKeys: [
                .ubiquitousItemDownloadingStatusKey, .ubiquitousItemDownloadingErrorKey,
            ])
        } catch CocoaError.fileNoSuchFile, CocoaError.fileReadNoSuchFile {
            return .missing
        }
        // A file written a moment ago has no status until iCloud picks it up.
        guard let status = state.ubiquitousItemDownloadingStatus else {
            return manager.fileExists(atPath: url.path) ? .here : .missing
        }
        if status == .current { return .here }
        if let error = state.ubiquitousItemDownloadingError { throw error }
        return status == .downloaded ? .stale : .away
    }

    func fetch(_ url: URL) throws { try manager.startDownloadingUbiquitousItem(at: url) }

    func conflicts(_ url: URL) -> [LinkVersion] {
        (NSFileVersion.unresolvedConflictVersionsOfItem(at: url) ?? []).map(Self.version)
    }

    static func version(_ version: NSFileVersion) -> LinkVersion {
        LinkVersion(url: version.url, local: version.hasLocalContents) {
            version.isResolved = true
            try version.remove()
        }
    }

    func index(_ folder: URL) throws -> [LinkFile] {
        try AttemptMetadataSearch().gather(in: folder, reading: Self.file)
    }

    static func file(_ item: NSMetadataItem, _ name: String) -> LinkFile? {
        guard LinkName(name) != nil else { return nil }
        let status = item.value(forAttribute: NSMetadataUbiquitousItemDownloadingStatusKey) as? String
        return LinkFile(
            name: name,
            changed: item.value(forAttribute: NSMetadataItemFSContentChangeDateKey) as? Date ?? .distantPast,
            unsettled: item.value(forAttribute: NSMetadataUbiquitousItemHasUnresolvedConflictsKey) as? Bool == true
                || status == NSMetadataUbiquitousItemDownloadingStatusDownloaded,
            uploadError: item.value(forAttribute: NSMetadataUbiquitousItemUploadingErrorKey) as? Error
        )
    }
}
