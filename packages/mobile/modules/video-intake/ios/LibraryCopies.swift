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

    static func source(_ id: String, files: IntakeFiles) -> StreamedSource {
        StreamedSource(files: files) { try stream(id) }
    }

    /// The video as it looks in Photos: with the edits when there are any, otherwise as it was filmed.
    private static func stream(_ id: String) throws -> MovieStream {
        guard let asset = LibraryVideos.find([id])[id] else { throw IntakeFailure.lost }
        let resources = PHAssetResource.assetResources(for: asset)
        guard let resource = resources.first(where: { $0.type == .fullSizeVideo })
            ?? resources.first(where: { $0.type == .video })
        else { throw IntakeFailure.unreadable }
        let type = UTType(resource.uniformTypeIdentifier)
        return MovieStream(fileExtension: type?.preferredFilenameExtension ?? "mov") { moved, piece, ended in
            let options = PHAssetResourceRequestOptions()
            // The picker gets them from iCloud as well.
            options.isNetworkAccessAllowed = true
            options.progressHandler = moved
            let manager = PHAssetResourceManager.default()
            let request = manager.requestData(
                for: resource, options: options, dataReceivedHandler: piece, completionHandler: ended)
            return { manager.cancelDataRequest(request) }
        }
    }
}
