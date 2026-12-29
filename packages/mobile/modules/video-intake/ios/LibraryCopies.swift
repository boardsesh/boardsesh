import AVFoundation
import Foundation
import Photos
import UniformTypeIdentifiers

/// Videos of the library as files to copy, by the ids that an earlier pick gave us. Shows nothing and asks nothing.
enum LibraryCopies {
    /// One item for each id, in that order. `reason` for the ones that can't be copied.
    static func items(_ ids: [String]) -> [[String: Any]] {
        let canRead = LibraryAccess.now.canRead
        let found = LibraryVideos.find(ids)
        return ids.enumerated().map { index, id in
            guard found[id] == nil else { return ["index": index] }
            // With limited access, one that left the selection looks the same as one that was deleted.
            return ["index": index, "reason": canRead ? "gone" : "access"]
        }
    }

    /// The same video as the picker gives with `.current`, or a copy that is made again would be another one. Compared
    /// file by file on iOS 26.5 and 27.0: `docs/product/attempt-archive.md`, "After a restart".
    static func source(_ id: String) -> WrittenSource {
        WrittenSource { file in
            guard let asset = LibraryVideos.find([id])[id] else { throw IntakeFailure.lost }
            let resources = PHAssetResource.assetResources(for: asset)
            // Photos keeps an edited video as a file of its own.
            if let edited = resources.first(where: { $0.type == .fullSizeVideo }) { return try stream(edited, to: file) }
            guard let filmed = resources.first(where: { $0.type == .video }) else { throw IntakeFailure.unreadable }
            guard asset.mediaSubtypes.contains(.videoHighFrameRate) else { return try stream(filmed, to: file) }
            slowMotion(asset, filmed: filmed, to: file)
        }
    }

    private static func stream(_ resource: PHAssetResource, to file: IncomingFile) throws {
        try file.open(UTType(resource.uniformTypeIdentifier)?.preferredFilenameExtension ?? "mov")
        let options = PHAssetResourceRequestOptions()
        // The picker gets them from iCloud as well.
        options.isNetworkAccessAllowed = true
        // Also for one that is on the phone: then it is the part of the bytes that was handed over.
        options.progressHandler = file.moved
        let manager = PHAssetResourceManager.default()
        let request = manager.requestData(
            for: resource, options: options, dataReceivedHandler: file.add, completionHandler: file.end)
        file.onStop { manager.cancelDataRequest(request) }
    }

    /// Photos has no file of slow motion, only what was filmed and which part to stretch. The picker renders that into
    /// a file that plays slowly, and so does this. With the slow part turned off, it is the file as it was filmed.
    private static func slowMotion(_ asset: PHAsset, filmed: PHAssetResource, to file: IncomingFile) {
        let manager = PHImageManager.default()
        let options = PHVideoRequestOptions()
        options.version = .current
        options.deliveryMode = .highQualityFormat
        options.isNetworkAccessAllowed = true
        // A download is the first half, and rendering the second. One that is here already starts at 1.
        let download = Download()
        options.progressHandler = { fraction, _, _, _ in
            if fraction < 1 { download.isNeeded = true }
            if download.isNeeded { file.moved(fraction / 2) }
        }
        let looking = manager.requestAVAsset(forVideo: asset, options: options) { found, _, info in
            file.attempt {
                guard let found else { throw reason(info) }
                if found is AVURLAsset { return try stream(filmed, to: file) }
                let preparing = manager.requestExportSession(
                    forVideo: asset, options: options, exportPreset: AVAssetExportPresetHighestQuality
                ) { session, info in
                    file.attempt {
                        guard let session else { throw reason(info) }
                        try render(session, to: file) { file.moved(download.isNeeded ? 0.5 + $0 / 2 : $0) }
                    }
                }
                file.onStop { manager.cancelImageRequest(preparing) }
            }
        }
        file.onStop { manager.cancelImageRequest(looking) }
    }

    private final class Download: @unchecked Sendable {
        private let lock = NSLock()
        private var needed = false
        var isNeeded: Bool {
            get { lock.withLock { needed } }
            set { lock.withLock { needed = newValue } }
        }
    }

    private static func reason(_ info: [AnyHashable: Any]?) -> Error {
        info?[PHImageErrorKey] as? Error ?? IntakeFailure.unreadable
    }

    private static func render(
        _ session: AVAssetExportSession, to file: IncomingFile, moved: @escaping (Double) -> Void
    ) throws {
        session.outputURL = try file.place("mov")
        session.outputFileType = .mov
        let watching = Task {
            while !Task.isCancelled {
                moved(Double(session.progress))
                try await Task.sleep(nanoseconds: 250_000_000)
            }
        }
        session.exportAsynchronously {
            watching.cancel()
            file.end(session.status == .completed ? nil : session.error ?? IntakeFailure.unreadable)
        }
        file.onStop { session.cancelExport() }
    }
}
