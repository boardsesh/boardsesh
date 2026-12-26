import Foundation
import Photos

/// The only things the library says when it fails. A system error can hold a file name or an asset id.
enum LibraryFailure: String, Error {
    case cloud, offline, full, access, gone, unreadable, cancelled, busy, unavailable

    static func classify(_ error: Error?, isOffline: () -> Bool = PhoneNetwork.isOffline) -> LibraryFailure {
        if let failure = error as? LibraryFailure { return failure }
        if error is CancellationError { return .cancelled }
        if IntakeFailure.causes(of: error).contains(where: isRefused) { return .access }
        switch IntakeFailure.classify(error, isFull: IntakeFiles().isFull, isOffline: isOffline) {
        case .offline: return .offline
        case .full: return .full
        case .cancelled: return .cancelled
        case .unreadable, .lost: return .unreadable
        }
    }

    /// For anything that happens on the phone alone. In a gym without signal the network is not to blame for it.
    static let noNetworkNeeded = { false }

    private static func isRefused(_ error: NSError) -> Bool {
        error.domain == PHPhotosErrorDomain && [
            PHPhotosError.accessRestricted.rawValue, PHPhotosError.accessUserDenied.rawValue,
        ].contains(error.code)
    }
}

enum LibraryAccess: String {
    case unasked, all, limited, denied, blocked

    /// Asking for the status never shows anything.
    static var now: LibraryAccess { LibraryAccess(PHPhotoLibrary.authorizationStatus(for: .readWrite)) }

    init(_ status: PHAuthorizationStatus) {
        switch status {
        case .notDetermined: self = .unasked
        case .authorized: self = .all
        case .limited: self = .limited
        case .restricted: self = .blocked
        default: self = .denied
        }
    }

    /// Any other look at the library could make iOS ask, or show nothing at all.
    var canRead: Bool { self == .all || self == .limited }
}

/// Videos of the phone's library, found by an id that the climber's own pick gave us. The rest of the library is
/// never listed, except in `chosenInThePrompt`. `video-library-promise.test.ts` keeps it that way.
enum LibraryVideos {
    private static let scheme = "ph://"

    static func link(_ id: String) -> String { scheme + id }

    static func id(of link: String) -> String? {
        guard link.hasPrefix(scheme), link.count > scheme.count else { return nil }
        return String(link.dropFirst(scheme.count))
    }

    static func find(_ ids: [String]) -> [String: PHAsset] {
        guard LibraryAccess.now.canRead, !ids.isEmpty else { return [:] }
        var found: [String: PHAsset] = [:]
        PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil).enumerateObjects { asset, _, _ in
            if asset.mediaType == .video { found[asset.localIdentifier] = asset }
        }
        return found
    }

    static func find(link: String) throws -> PHAsset {
        guard LibraryAccess.now.canRead else { throw LibraryFailure.access }
        guard let id = id(of: link), let asset = find([id])[id] else { throw LibraryFailure.gone }
        return asset
    }

    /// The selection the climber made a moment ago, in the prompt itself. iOS hands it over in no other way. Only
    /// for the import, right after that prompt.
    static func chosenInThePrompt() -> [PHAsset] {
        guard LibraryAccess.now == .limited else { return [] }
        var chosen: [PHAsset] = []
        PHAsset.fetchAssets(with: .video, options: nil).enumerateObjects { asset, _, _ in chosen.append(asset) }
        return chosen
    }

    static func describe(_ asset: PHAsset) -> [String: Any?] {
        var editedAt: Date?
        if #available(iOS 18, macOS 15, *) { editedAt = asset.adjustmentTimestamp }
        return [
            "link": link(asset.localIdentifier),
            "takenMs": asset.creationDate.map(milliseconds),
            "version": [
                "durationMs": Int((asset.duration * 1000).rounded()),
                "width": asset.pixelWidth,
                "height": asset.pixelHeight,
                "edited": asset.hasAdjustments,
                "editedAtMs": editedAt.map(milliseconds),
                "bytes": nil,
            ] as [String: Any?],
        ]
    }

    static func look(_ links: [String]) -> [[String: Any?]] {
        guard LibraryAccess.now.canRead else { return links.map { _ in ["state": "access"] } }
        let found = find(links.compactMap(id))
        return links.map { link in
            guard let asset = id(of: link).flatMap({ found[$0] }) else { return ["state": "gone"] }
            return ["state": "here", "video": describe(asset)]
        }
    }

    /// Ids that every device on the same iCloud Photos knows. The phone looks these up slowly, so a few at a time.
    static func sharedIds(_ links: [String]) -> [String?] {
        // Only ids that are certain to exist: the phone has been seen to crash on others.
        let known = Array(find(links.compactMap(id)).keys)
        var shared: [String: String] = [:]
        for part in batches(known) {
            for (local, answer) in PHPhotoLibrary.shared().cloudIdentifierMappings(forLocalIdentifiers: part) {
                guard let cloud = try? answer.get() else { continue }
                if #available(iOS 18.2, macOS 15.2, *) {
                    shared[local] = cloud.archivalStringValue
                } else {
                    shared[local] = cloud.stringValue
                }
            }
        }
        return links.map { id(of: $0).flatMap { shared[$0] } }
    }

    /// nil before iOS 27: the only way back there falls back to comparing the content of the climber's videos.
    static func fromSharedIds(_ ids: [String]) -> [String?]? {
        guard #available(iOS 27, macOS 27, *) else { return nil }
        guard LibraryAccess.now.canRead else { return ids.map { _ in nil } }
        var links: [PHCloudIdentifier: String] = [:]
        let clouds = ids.map { PHCloudIdentifier(archivalStringValue: $0) }
        for part in batches(clouds.compactMap { $0 }) {
            for (cloud, answer) in PHPhotoLibrary.shared().localIdentifierMappings(forSynced: part) {
                links[cloud] = (try? answer.get()).map(link)
            }
        }
        return clouds.map { cloud in cloud.flatMap { links[$0] } }
    }

    private static func batches<Item>(_ items: [Item]) -> [[Item]] {
        stride(from: 0, to: items.count, by: 100).map { Array(items[$0..<min($0 + 100, items.count)]) }
    }

    private static func milliseconds(_ date: Date) -> Double { (date.timeIntervalSince1970 * 1000).rounded() }
}
